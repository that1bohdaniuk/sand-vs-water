import { createFields, locate, type FieldName, type Fields, type PairName } from './fields';
import { gameplay, lame, maxDiffusion, maxSpeed, params, sandSubstepSeconds, substepSeconds, type Params } from './params';
import { readReport, toolInfo, toolNumbers, toolRadius, type Tool, type ToolFamily, type ToolReport } from './tools';
import activeTilesCode from './shaders/active-tiles.wgsl?raw';
import activityCode from './shaders/activity.wgsl?raw';
import common from './shaders/common.wgsl?raw';
import deformCode from './shaders/deform.wgsl?raw';
import diffuseCode from './shaders/diffuse.wgsl?raw';
import drainCode from './shaders/drain.wgsl?raw';
import exchangeCode from './shaders/exchange.wgsl?raw';
import extrapolateCode from './shaders/extrapolate.wgsl?raw';
import frictionCode from './shaders/friction.wgsl?raw';
import heightCode from './shaders/height.wgsl?raw';
import internalForceCode from './shaders/internal-force.wgsl?raw';
import plasticity from './shaders/plasticity.wgsl?raw';
import pourCode from './shaders/pour.wgsl?raw';
import projectStressCode from './shaders/project-stress.wgsl?raw';
import sandHeightCode from './shaders/sand-height.wgsl?raw';
import splitHeightCode from './shaders/split-height.wgsl?raw';
import splitVelocityCode from './shaders/split-velocity.wgsl?raw';
import velocityCode from './shaders/velocity.wgsl?raw';
import toolCarryCode from './shaders/tool-carry.wgsl?raw';
import toolCommon from './shaders/tool-common.wgsl?raw';
import toolPackCode from './shaders/tool-pack.wgsl?raw';
import toolSandCommon from './shaders/tool-sand-common.wgsl?raw';
import toolTrenchCode from './shaders/tool-trench.wgsl?raw';
import toolVelocityCode from './shaders/tool-velocity.wgsl?raw';
import toolWaterCode from './shaders/tool-water.wgsl?raw';

/** A point or direction in metres (or m/s): x across the sandbox, y along it from the tap end. */
export type Vec2 = { x: number; y: number };

/** What one hand carries, in cubic metres: sand, the water inside that sand, and water on its own. */
export type Load = { sand: number; sandWater: number; water: number };

/** Most hands the tools keep loads for (tool-common.wgsl's `loads`). */
export const maxHands = 4;

type PendingTool = { tool: Tool; at: Vec2; dir: Vec2; held: boolean };

/** A rectangle of cells (corners included) that adds water at `rate` cubic metres per second. */
export type Inlet = { x0: number; y0: number; x1: number; y1: number; rate: number };

/**
 * Heights in metres per cell (x east, y south). `water` starts as pure water, `mixed` inside the
 * sand. `params` override the current parameters when the scene loads. With `drain`, the far
 * row (the last y) is open: pure water reaching it leaves and counts in `goalLiters`.
 */
export type Scene = {
  name: string;
  terrain?: (x: number, y: number) => number;
  sand?: (x: number, y: number) => number;
  water?: (x: number, y: number) => number;
  mixed?: (x: number, y: number) => number;
  inlet?: Inlet;
  drain?: boolean;
  params?: Partial<Params>;
};

export type Stats = { water: number; sand: number; maxSpeed: number; hasNaN: boolean };

/**
 * How to time a step: each pass on its own (gives timestamp writes per pass name), or the whole
 * step as one span. Chrome rounds timestamps to 0.1 ms unless its WebGPU developer features are
 * on, so only the whole-step span is accurate in a normal browser.
 */
export type StepTiming =
  | { perPass: (name: string) => GPUComputePassTimestampWrites | undefined }
  | { whole: GPUComputePassTimestampWrites | undefined };

/** A field a pass reads or writes: one of a pair, or a single buffer. */
type Ref = PairName | GPUBuffer;

/**
 * One compute dispatch. It reads the current buffer of each pair in `inputs` and writes the other
 * buffer of each pair in `outputs`, which then becomes current. Single buffers are used as they are.
 */
type PassSpec = {
  name: string;
  pipeline: GPUComputePipeline;
  inputs: Ref[];
  outputs: Ref[];
  uniforms: GPUBuffer;
  /** One thread per cell, or per 8x8 tile. */
  over?: 'cells' | 'tiles';
  /** Whether the pass leaves idle tiles alone (and so binds the active-tile flags). */
  idleAware?: boolean;
};

type Pass = { name: string; pipeline: GPUComputePipeline; groups: GPUBindGroup[]; workgroups: [number, number] };

type Parity = Record<PairName, number>;

/** Bytes of common.wgsl's Params, rounded up to a multiple of 16. */
const uniformBytes = 112;

/**
 * The shader parameters (common.wgsl's Params) for a grid of `width` x `height` cells and a time
 * step of `dt` seconds. Water and sand substeps both split water between the layers; only water
 * substeps soak water in (`soak`), so it soaks for the elapsed time once, not twice.
 */
export function packUniforms(dt: number, width = params.gridWidth, height = params.gridHeight, soak = true): ArrayBuffer {
  const data = new ArrayBuffer(uniformBytes);
  new Uint32Array(data, 0, 2).set([width, height]);
  const { shear, lambda } = lame();
  new Float32Array(data, 8, 26).set([
    dt,
    params.cellSize,
    params.gravity,
    maxSpeed(),
    params.dryDepth,
    params.friction,
    params.exchange,
    // Faster seepage would make water from nothing (see maxDiffusion).
    Math.min(params.diffusion, maxDiffusion()),
    params.waterDensity,
    params.sandDensity,
    params.internalFriction,
    params.cohesion0,
    params.cohesion1,
    params.cohesion2,
    params.phi1,
    params.phi2,
    params.phi3,
    shear,
    lambda,
    params.stressDepth,
    params.idleSpeed,
    params.idleSteps,
    params.skipIdleTiles ? 1 : 0,
    soak ? params.infiltration : 0,
    params.infiltrationDepth,
    params.soakInstantly ? 1 : 0,
  ]);
  return data;
}

export class Simulator {
  /** Cells across (x) and along (y) the sandbox, fixed when the simulator is created. */
  readonly width: number;
  readonly height: number;
  readonly fields: Fields;

  private readonly waterUniforms: GPUBuffer;
  private readonly sandUniforms: GPUBuffer;
  private readonly pourUniforms: GPUBuffer;
  private readonly pourPipeline: GPUComputePipeline;
  /** The step's passes, prepared for both buffer arrangements: steps alternate between them. */
  private readonly sequences: Pass[][];
  private readonly parities: Parity[];
  /** The drain pass for each buffer arrangement, run before the step when the scene drains. */
  private readonly drainPasses: Pass[];
  /** Microlitres that left through the far edge since the scene loaded (see drain.wgsl). */
  private readonly goal: GPUBuffer;
  /** What each hand carries (tool-common.wgsl's Load), and each hand's tool settings. */
  private readonly loadBuffer: GPUBuffer;
  /** What each hand's tool did last (tool-common.wgsl's Report). */
  private readonly reportBuffer: GPUBuffer;
  private readonly toolUniforms: GPUBuffer[];
  private readonly toolPipelines: Record<ToolFamily, GPUComputePipeline>;
  /** Bind groups by family, then hand, then buffer arrangement. */
  private readonly toolGroups: Record<ToolFamily, GPUBindGroup[][]>;
  /** Tools to apply at the start of the next step, by hand. */
  private pending: (PendingTool | undefined)[] = [];
  private phase = 0;
  private inlet?: Inlet;
  private drain = false;

  constructor(private readonly device: GPUDevice) {
    this.width = params.gridWidth;
    this.height = params.gridHeight;
    if (this.width % 8 !== 0 || this.height % 8 !== 0) throw new Error('grid width and height must be multiples of 8 (tile size)');
    this.fields = createFields(device, this.width, this.height);
    const uniform = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.waterUniforms = uniform(uniformBytes);
    this.sandUniforms = uniform(uniformBytes);
    this.pourUniforms = uniform(48);

    const pipeline = (code: string, constants?: Record<string, number>) => device.createComputePipeline({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: common + plasticity + code }), constants },
    });
    const { H, zero, stress, activity, active } = this.fields;
    const water = this.waterUniforms;
    const sand = this.sandUniforms;
    const spec = (name: string, p: GPUComputePipeline, inputs: Ref[], outputs: Ref[], uniforms = water): PassSpec =>
      ({ name, pipeline: p, inputs, outputs, uniforms });

    const height = pipeline(heightCode);
    const velocity = [0, 1, 2].map((layer) => pipeline(velocityCode, { layer }));
    const split = [
      spec('split water', pipeline(splitVelocityCode), ['hs', 'hw', 'hwMixed', 'velW', 'velM'], ['velW', 'velM']),
      spec('split water', pipeline(splitHeightCode), ['hs', 'hw', 'hwMixed'], ['hw', 'hwMixed']),
    ];
    const sandSplit = split.map((p) => ({ ...p, uniforms: sand }));

    // Which tiles to simulate this step.
    const tiles: PassSpec[] = [
      { ...spec('active tiles', pipeline(activityCode), ['velW', 'velM', 'velS', 'hs', 'hw', 'hwMixed'], [activity]), idleAware: false },
      { ...spec('active tiles', pipeline(activeTilesCode), [activity], [active]), over: 'tiles', idleAware: false },
    ];
    // Algorithm 1 of the paper, one water substep. Pass names group the paper's steps for timing.
    const waterSubstep = [
      spec('diffuse water', pipeline(diffuseCode), ['hwMixed', 'velM'], ['hwMixed', 'velM']),
      spec('water height', height, ['hw', 'velW'], ['hw']),
      spec('water height', height, ['hwMixed', 'velM'], ['hwMixed']),
      ...split,
      spec('water velocity', velocity[0], [H, 'hwMixed', 'hw', zero, 'velW', 'hs'], ['velW']),
      spec('water velocity', velocity[1], [H, zero, 'hwMixed', 'hw', 'velM', 'hs'], ['velM']),
    ];
    // The `for i ← 1 to T` loop, with a sand time step of 1/T.
    const sandSubstep = [
      spec('extrapolate boundary', pipeline(extrapolateCode), ['hs', 'velS', 'deform'], ['velS', 'deform'], sand),
      spec('sand height', pipeline(sandHeightCode), ['hs', 'velS', 'deform', 'pack'], ['hs', 'deform', 'pack'], sand),
      spec('sand velocity', velocity[2], [H, zero, 'hs', 'hw', 'velS', 'hs'], ['velS'], sand),
      spec('sand velocity', pipeline(exchangeCode), ['hs', 'hwMixed', 'velS', 'velM'], ['velS', 'velM'], sand),
      spec('project deformation', pipeline(projectStressCode), ['hs', 'hw', 'hwMixed', 'deform', 'pack'], ['deform', stress], sand),
      spec('evolve deformation', pipeline(internalForceCode), ['hs', stress, 'velS'], ['velS'], sand),
      spec('evolve deformation', pipeline(deformCode), ['hs', 'deform', 'velS'], ['deform'], sand),
      ...sandSplit,
      spec('friction', pipeline(frictionCode), ['hs', 'hwMixed', 'velS'], ['velS'], sand),
    ];
    const step: PassSpec[] = [];
    step.push(...tiles);
    for (let w = 0; w < params.waterSubsteps; w++) {
      step.push(...waterSubstep);
      for (let t = 0; t < params.sandSubsteps; t++) step.push(...sandSubstep);
    }

    // Each step flips the same pairs, so two arrangements alternate: start, then where it ends.
    const start = Object.fromEntries(Object.keys(this.fields.pairs).map((k) => [k, 0])) as Parity;
    const first = this.prepare(step, start);
    const second = this.prepare(step, first.end);
    if (Object.entries(second.end).some(([k, v]) => v !== start[k as PairName])) throw new Error('step does not alternate');
    this.sequences = [first.passes, second.passes];
    this.parities = [start, first.end];

    this.goal = device.createBuffer({ size: 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    const drain = pipeline(drainCode);
    this.drainPasses = this.parities.map((parity) => ({
      name: 'drain',
      pipeline: drain,
      groups: [device.createBindGroup({
        layout: drain.getBindGroupLayout(0),
        entries: [water, this.fields.pairs.hw[parity.hw], this.goal].map((buffer, binding) => ({ binding, resource: { buffer } })),
      })],
      workgroups: [1, 1],
    }));

    this.loadBuffer = device.createBuffer({ size: 16 * maxHands, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    this.reportBuffer = device.createBuffer({ size: 32 * maxHands, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    this.toolUniforms = Array.from({ length: maxHands }, () => uniform(64));
    const toolPipeline = (...code: string[]) => device.createComputePipeline({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: [common, plasticity, toolCommon, ...code].join('') }) },
    });
    this.toolPipelines = {
      carry: toolPipeline(toolSandCommon, toolCarryCode),
      trench: toolPipeline(toolSandCommon, toolTrenchCode),
      pack: toolPipeline(toolPackCode),
      velocity: toolPipeline(toolVelocityCode),
      water: toolPipeline(toolWaterCode),
    };
    // Each family's own fields from binding 2 on (see its shader), and whether it uses the loads.
    const toolFields: Record<ToolFamily, { fields: PairName[]; loads: boolean }> = {
      carry: { fields: ['hs', 'hwMixed', 'deform', 'pack'], loads: true },
      trench: { fields: ['hs', 'hwMixed', 'deform', 'pack'], loads: false },
      pack: { fields: ['hs', 'pack'], loads: false },
      velocity: { fields: ['hs', 'hw', 'velS', 'velW'], loads: false },
      water: { fields: ['hs', 'hw', 'hwMixed'], loads: true },
    };
    this.toolGroups = Object.fromEntries(Object.entries(toolFields).map(([family, { fields, loads }]) => {
      const p = this.toolPipelines[family as ToolFamily];
      return [family, this.toolUniforms.map((toolUniform) => this.parities.map((parity) => {
        const entries: GPUBindGroupEntry[] = [
          { binding: 0, resource: { buffer: water } },
          { binding: 1, resource: { buffer: toolUniform } },
          ...fields.map((f, k) => ({ binding: 2 + k, resource: { buffer: this.fields.pairs[f][parity[f]] } })),
          { binding: 9, resource: { buffer: activity } },
          { binding: 10, resource: { buffer: this.reportBuffer } },
        ];
        if (loads) entries.push({ binding: 8, resource: { buffer: this.loadBuffer } });
        return device.createBindGroup({ layout: p.getBindGroupLayout(0), entries });
      }))];
    })) as Record<ToolFamily, GPUBindGroup[][]>;

    this.pourPipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: pourCode }) },
    });
  }

  /** The buffer holding a field's current values. */
  current(name: PairName): GPUBuffer {
    return this.fields.pairs[name][this.parities[this.phase][name]];
  }

  /** Loads a scene. With `applyParams` false, the scene's own parameters are not applied. */
  load(scene: Scene, { applyParams = true } = {}): void {
    const { width, height } = this;
    const cells = width * height;
    const grid = (f?: (x: number, y: number) => number) => {
      const values = new Float32Array(cells);
      if (f) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) values[y * width + x] = f(x, y);
      return values;
    };
    this.phase = 0;
    if (applyParams) Object.assign(params, scene.params);
    this.inlet = scene.inlet;
    this.drain = scene.drain ?? false;
    const { queue } = this.device;
    queue.writeBuffer(this.goal, 0, new Uint32Array(2));
    queue.writeBuffer(this.loadBuffer, 0, new Uint32Array(4 * maxHands));
    queue.writeBuffer(this.reportBuffer, 0, new Uint32Array(8 * maxHands));
    this.pending = [];
    queue.writeBuffer(this.fields.H, 0, grid(scene.terrain));
    queue.writeBuffer(this.current('hs'), 0, grid(scene.sand));
    queue.writeBuffer(this.current('hw'), 0, grid(scene.water));
    queue.writeBuffer(this.current('hwMixed'), 0, grid(scene.mixed));
    for (const v of ['velW', 'velM', 'velS'] as const) queue.writeBuffer(this.current(v), 0, new Float32Array(2 * cells));
    const undeformed = new Float32Array(4 * cells);
    for (let i = 0; i < cells; i++) undeformed.set([0, 1, 0, 1], 4 * i);
    queue.writeBuffer(this.current('deform'), 0, undeformed);
    queue.writeBuffer(this.current('pack'), 0, new Float32Array(cells));
    this.wake();
  }

  /** Simulates every tile again, for instance after a parameter changed. */
  wake(): void {
    const tiles = (this.width / 8) * (this.height / 8);
    this.device.queue.writeBuffer(this.fields.activity, 0, new Uint32Array(tiles).fill(params.idleSteps));
    this.device.queue.writeBuffer(this.fields.active, 0, new Uint32Array(tiles).fill(1));
  }

  /** How many tiles the last step simulated. For tests and debugging, never per frame. */
  async activeTiles(): Promise<number> {
    const flags = new Uint32Array((await this.readBuffer(this.fields.active)).buffer);
    return flags.reduce((sum, f) => sum + (f ? 1 : 0), 0);
  }

  /** Adds `volume` cubic metres of water, spread over the cells within `radius` cells of (x, y). */
  addWater(x: number, y: number, radius: number, volume: number): void {
    this.pour(this.current('hw'), { x, y, radius }, volume);
  }

  /** Adds `volume` cubic metres of sand, spread over the cells within `radius` cells of (x, y). */
  addSand(x: number, y: number, radius: number, volume: number): void {
    this.pour(this.current('hs'), { x, y, radius }, volume);
  }

  /**
   * Has hand `hand` use `tool` at the start of the next step: at `at` (metres), with the hand moving
   * at `dir` (m/s), and the button `held` or not. Call it once per step for each hand.
   */
  applyTool(hand: number, tool: Tool, at: Vec2, dir: Vec2, held: boolean): void {
    if (hand < 0 || hand >= maxHands) throw new Error(`hand must be 0 to ${maxHands - 1}`);
    this.pending[hand] = { tool, at: { ...at }, dir: { ...dir }, held };
  }

  /** Applies the tools waiting for the next step now, without stepping. For tests. */
  flushTools(): void {
    this.device.queue.writeBuffer(this.waterUniforms, 0, packUniforms(substepSeconds(), this.width, this.height));
    const encoder = this.device.createCommandEncoder();
    this.encodeTools(encoder);
    this.device.queue.submit([encoder.finish()]);
  }

  /** What each hand carries, in cubic metres. Small and async. */
  get loads(): Promise<Load[]> {
    return this.readBuffer(this.loadBuffer).then((data) =>
      Array.from({ length: maxHands }, (_, k) => ({ sand: data[4 * k], sandWater: data[4 * k + 1], water: data[4 * k + 2] })));
  }

  /** What each hand's tool did on its last step, and its last success. Small and async. */
  get reports(): Promise<ToolReport[]> {
    return this.readBuffer(this.reportBuffer).then((data) => {
      const words = new Uint32Array(data.buffer);
      return Array.from({ length: maxHands }, (_, k) => readReport(words, data, k));
    });
  }

  step(timing?: StepTiming): void {
    const { queue } = this.device;
    if (this.inlet) {
      const { x0, y0, x1, y1, rate } = this.inlet;
      this.pour(this.current('hw'), { x0, y0, x1, y1 }, (rate * params.stepMs) / 1000);
    }
    queue.writeBuffer(this.waterUniforms, 0, packUniforms(substepSeconds(), this.width, this.height));
    queue.writeBuffer(this.sandUniforms, 0, packUniforms(sandSubstepSeconds(), this.width, this.height, false));

    const encoder = this.device.createCommandEncoder();
    this.encodeTools(encoder, timing && 'perPass' in timing ? timing.perPass : undefined);
    const passes = this.drain ? [this.drainPasses[this.phase], ...this.sequences[this.phase]] : this.sequences[this.phase];
    passes.forEach((p, k) => {
      let timestampWrites: GPUComputePassTimestampWrites | undefined;
      if (timing && 'perPass' in timing) timestampWrites = timing.perPass(p.name);
      if (timing && 'whole' in timing && timing.whole && (k === 0 || k === passes.length - 1)) {
        timestampWrites = {
          querySet: timing.whole.querySet,
          beginningOfPassWriteIndex: k === 0 ? timing.whole.beginningOfPassWriteIndex : undefined,
          endOfPassWriteIndex: k === passes.length - 1 ? timing.whole.endOfPassWriteIndex : undefined,
        };
      }
      const compute = encoder.beginComputePass({ timestampWrites });
      compute.setPipeline(p.pipeline);
      p.groups.forEach((g, k) => compute.setBindGroup(k, g));
      compute.dispatchWorkgroups(...p.workgroups);
      compute.end();
    });
    queue.submit([encoder.finish()]);
    this.phase = 1 - this.phase;
  }

  /** Litres of water that have left through the open far edge since the scene loaded. Small and async. */
  get goalLiters(): Promise<number> {
    return this.readBuffer(this.goal).then((data) => {
      const [low, high] = new Uint32Array(data.buffer);
      return (high * 2 ** 32 + low) / 1e6;
    });
  }

  /**
   * Height of the sand surface (ground plus sand) at a point in metres, clamped to the grid. A tiny
   * async readback of one cell, for the height a pat stroke flattens toward.
   */
  async surfaceHeightAt(at: Vec2): Promise<number> {
    const cx = Math.min(this.width - 1, Math.max(0, Math.floor(at.x / params.cellSize)));
    const cy = Math.min(this.height - 1, Math.max(0, Math.floor(at.y / params.cellSize)));
    const offset = 4 * (cy * this.width + cx);
    const staging = this.device.createBuffer({ size: 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(this.fields.H, offset, staging, 0, 4);
    encoder.copyBufferToBuffer(this.current('hs'), offset, staging, 4, 4);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const [ground, sand] = new Float32Array(staging.getMappedRange());
    staging.destroy();
    return ground + sand;
  }

  /** Copies a whole field back to the CPU. For tests and debugging, never per frame. */
  async readField(name: FieldName): Promise<Float32Array> {
    const { field, stride, offset } = locate(name);
    const all = await this.readBuffer(field === 'H' ? this.fields.H : this.current(field));
    return stride === 1 ? all : all.filter((_, i) => i % stride === offset);
  }

  async stats(): Promise<Stats> {
    const names = ['hw', 'hwMixed', 'hs', 'velW', 'velM', 'velS', 'deform'] as const;
    const [hw, hm, hs, ...rest] = await Promise.all(names.map((b) => this.readBuffer(this.current(b))));
    const deformation = rest.pop()!;
    let water = 0;
    let sand = 0;
    let speed = 0;
    let hasNaN = deformation.some((d) => !Number.isFinite(d));
    for (let i = 0; i < hw.length; i++) {
      water += hw[i] + hm[i];
      sand += hs[i];
      hasNaN ||= !Number.isFinite(hw[i] + hm[i] + hs[i]);
    }
    for (const field of rest) {
      for (const s of field) {
        speed = Math.max(speed, Math.abs(s));
        hasNaN ||= !Number.isFinite(s);
      }
    }
    const area = params.cellSize ** 2;
    return { water: water * area, sand: sand * area, maxSpeed: speed, hasNaN };
  }

  /** Records the pending tools, one dispatch each, on the current buffers, and clears them. */
  private encodeTools(encoder: GPUCommandEncoder, perPass?: (name: string) => GPUComputePassTimestampWrites | undefined): void {
    this.pending.forEach((use, hand) => {
      if (!use) return;
      const { family, id } = toolInfo[use.tool];
      const { rate, capacity } = toolNumbers(use.tool);
      const data = new ArrayBuffer(64);
      new Float32Array(data, 0, 8).set([
        use.at.x / params.cellSize, use.at.y / params.cellSize, use.dir.x, use.dir.y,
        toolRadius(use.tool), params.stepMs / 1000, rate, capacity,
      ]);
      new Uint32Array(data, 32, 5).set([hand, id, use.held ? 1 : 0, use.at.y < 0 ? 1 : 0, params.idleSteps]);
      new Float32Array(data, 52, 2).set([gameplay.trenchHalfWidth, gameplay.trenchBankWidth]);
      this.device.queue.writeBuffer(this.toolUniforms[hand], 0, data);
      const pass = encoder.beginComputePass({ timestampWrites: perPass?.('tools') });
      pass.setPipeline(this.toolPipelines[family]);
      pass.setBindGroup(0, this.toolGroups[family][hand][this.phase]);
      pass.dispatchWorkgroups(1);
      pass.end();
    });
    this.pending = [];
  }

  /** Binds every pass of a step for a starting arrangement of the pairs; returns where it ends. */
  private prepare(specs: PassSpec[], start: Parity): { passes: Pass[]; end: Parity } {
    const parity = { ...start };
    const buffer = (ref: Ref, write: boolean) =>
      ref instanceof GPUBuffer ? ref : this.fields.pairs[ref][write ? 1 - parity[ref] : parity[ref]];
    const passes = specs.map((s): Pass => {
      const buffers = [s.uniforms, ...s.inputs.map((r) => buffer(r, false)), ...s.outputs.map((r) => buffer(r, true))];
      for (const r of s.outputs) if (!(r instanceof GPUBuffer)) parity[r] = 1 - parity[r];
      const groups = [this.device.createBindGroup({
        layout: s.pipeline.getBindGroupLayout(0),
        entries: buffers.map((b, binding) => ({ binding, resource: { buffer: b } })),
      })];
      if (s.idleAware !== false) {
        groups.push(this.device.createBindGroup({
          layout: s.pipeline.getBindGroupLayout(1),
          entries: [{ binding: 0, resource: { buffer: this.fields.active } }],
        }));
      }
      // 8x8 threads per workgroup, one per cell or per tile.
      const per = s.over === 'tiles' ? 64 : 8;
      const workgroups: [number, number] = [Math.ceil(this.width / per), Math.ceil(this.height / per)];
      return { name: s.name, pipeline: s.pipeline, groups, workgroups };
    });
    return { passes, end: parity };
  }

  private async readBuffer(buffer: GPUBuffer): Promise<Float32Array> {
    const staging = this.device.createBuffer({ size: buffer.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(buffer, 0, staging, 0, buffer.size);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    return values;
  }

  /** Adds `volume` cubic metres to `target`, spread evenly over a disc or a rectangle of cells. */
  private pour(
    target: GPUBuffer,
    region: { x: number; y: number; radius: number } | { x0: number; y0: number; x1: number; y1: number },
    volume: number,
  ): void {
    const { width, height } = this;
    const clampX = (c: number) => Math.min(width - 1, Math.max(0, Math.floor(c)));
    const clampY = (c: number) => Math.min(height - 1, Math.max(0, Math.floor(c)));
    const data = new ArrayBuffer(48);
    const ints = new Int32Array(data);
    let cells = 0;
    if ('radius' in region) {
      const cx = clampX(region.x);
      const cy = clampY(region.y);
      const r = Math.max(0, Math.floor(region.radius));
      // Count the cells inside the grid, so a pour at an edge still adds the full volume.
      for (let j = Math.max(0, cy - r); j <= Math.min(height - 1, cy + r); j++) {
        for (let i = Math.max(0, cx - r); i <= Math.min(width - 1, cx + r); i++) {
          if ((i - cx) ** 2 + (j - cy) ** 2 <= r * r) cells++;
        }
      }
      ints.set([cx, cy, r], 4);
    } else {
      const [x0, x1] = [clampX(region.x0), clampX(region.x1)].sort((a, b) => a - b);
      const [y0, y1] = [clampY(region.y0), clampY(region.y1)].sort((a, b) => a - b);
      cells = (x1 - x0 + 1) * (y1 - y0 + 1);
      ints.set([x0, y0, x1, y1]);
      new Uint32Array(data, 44, 1)[0] = 1;
    }
    new Float32Array(data, 28, 1)[0] = volume / (cells * params.cellSize ** 2);
    new Uint32Array(data, 32, 3).set([width, height, params.idleSteps]);
    this.device.queue.writeBuffer(this.pourUniforms, 0, data);
    const group = this.device.createBindGroup({
      layout: this.pourPipeline.getBindGroupLayout(0),
      entries: [this.pourUniforms, target, this.fields.activity].map((b, binding) => ({ binding, resource: { buffer: b } })),
    });
    const encoder = this.device.createCommandEncoder();
    const compute = encoder.beginComputePass();
    compute.setPipeline(this.pourPipeline);
    compute.setBindGroup(0, group);
    compute.dispatchWorkgroups(width / 8, height / 8);
    compute.end();
    this.device.queue.submit([encoder.finish()]);
  }
}
