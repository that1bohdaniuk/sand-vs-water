import { createFields, locate, type FieldName, type Fields, type PairName } from './fields';
import { gameplay, lame, maxDiffusion, maxSpeed, params, sandSubstepSeconds, substepSeconds, type Params } from './params';
import type { Action } from '../game/gesture';
import type { Team } from '../game/hand';
import { outsideTargets, type TargetLayout, type TargetSample } from '../game/targets';
import brushCode from './shaders/brush.wgsl?raw';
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
import plateLoadCode from './shaders/plate-load.wgsl?raw';
import pourCode from './shaders/pour.wgsl?raw';
import projectStressCode from './shaders/project-stress.wgsl?raw';
import { blockedFaces } from './barrier';
import sandHeightCode from './shaders/sand-height.wgsl?raw';
import splitHeightCode from './shaders/split-height.wgsl?raw';
import splitVelocityCode from './shaders/split-velocity.wgsl?raw';
import targetsCode from './shaders/targets.wgsl?raw';
import velocityCode from './shaders/velocity.wgsl?raw';

/** A point or direction in metres (or m/s): x across the sandbox, y along it from the tap end. */
export type Vec2 = { x: number; y: number };

/** What one hand carries, in cubic metres: sand, the water inside that sand, water on its own, and how much of the sand is clay. */
export type Load = { sand: number; sandWater: number; water: number; clay?: number };

/** Most hands the brushes keep loads for (brush.wgsl's `loads`). */
export const maxHands = 4;

/** Load slots: one per hand, then one per hand for a ball it threw that is still in the air. */
const loadSlots = 2 * maxHands;

/** A thrown ball on its way: where from and to (metres), and how far along, 0 to 1. */
export type Flight = { hand: number; team: Team; from: Vec2; landing: Vec2; progress: number };

/** brush.wgsl's entry points: what moves sand, what moves water, and shove/push. */
type BrushEntry = 'sandMain' | 'waterMain' | 'pushMain';

/** brush.wgsl's action kinds. */
const brushKinds: Record<Action['kind'] | 'launch', number> = { idle: 0, grab: 1, carve: 2, pour: 3, draw: 4, pat: 5, shove: 6, throw: 7, launch: 8 };

/** Which entry points an action needs, in order, for each team (the water hand never touches sand). */
function brushEntries(team: Team, kind: Action['kind']): BrushEntry[] {
  if (kind === 'idle') return [];
  if (kind === 'shove') return ['pushMain'];
  if (team === 'water') return kind === 'pat' ? [] : ['waterMain'];
  return kind === 'pat' ? ['sandMain'] : ['sandMain', 'waterMain'];
}

/** Bytes of brush.wgsl's Brush. */
const brushBytes = 176;

/**
 * Where a throw from `from` along `dir` with `strength` lands, metres: up to `gameplay.throwRange`
 * away, stopped at the edge of the grid (on the last cell's centre).
 */
export function throwLanding(from: Vec2, dir: Vec2, strength: number, width = params.gridWidth, height = params.gridHeight): Vec2 {
  const range = gameplay.throwRange * strength;
  const dx = params.cellSize;
  const clamp = (v: number, n: number) => Math.min((n - 0.5) * dx, Math.max(0.5 * dx, v));
  return { x: clamp(from.x + dir.x * range, width), y: clamp(from.y + dir.y * range, height) };
}

/** How far past a target's edge a ball of sand thrown at it lands, metres. */
const sandMargin = 0.05;

/** A rectangle of cells (corners included) that adds water at `rate` cubic metres per second. */
export type Inlet = { x0: number; y0: number; x1: number; y1: number; rate: number };

/**
 * Heights in metres per cell (x east, y south). `clay` is how much of `sand` is clay. `water` starts as pure water, `mixed` inside the
 * sand. `params` override the current parameters when the scene loads. With `drain`, the far
 * row (the last y) is open: pure water reaching it leaves and counts in `goalLiters`. With
 * `targets`, water running into the well leaves too, and no hand can change the sand on a target.
 */
export type Scene = {
  /** The sluice: its gate stands across the strip `y` metres from the top, up to the elevation `top`, with a spring behind it. */
  sluice?: { y: number; top: number; spring: Inlet };
  name: string;
  terrain?: (x: number, y: number) => number;
  sand?: (x: number, y: number) => number;
  clay?: (x: number, y: number) => number;
  water?: (x: number, y: number) => number;
  mixed?: (x: number, y: number) => number;
  inlet?: Inlet;
  drain?: boolean;
  targets?: TargetLayout;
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
  /** Whether the pass reads the barriers. */
  barriers?: boolean;
};

type Pass = { name: string; pipeline: GPUComputePipeline; groups: GPUBindGroup[]; workgroups: [number, number] };

type Parity = Record<PairName, number>;

/** Shovels whose load is measured (barriers 0 to 3), the most faces each may block, and bytes of plate-load.wgsl's Plate. */
const plates = 4;
const plateFaces = 120;
const plateBytes = 32 + 4 * plateFaces;

/** The sluice gate's barrier id. */
const gateBarrier = plates;

/** common.wgsl's NO_BARRIER. */
const noBarrier = -1000;

/** A barrier: the faces it blocks (cell index * 2, plus 1 for the south face) up to `top`, and the way across it. */
type Barrier = { faces: number[]; top: number; normal: Vec2 };

/** Bytes of common.wgsl's Params, rounded up to a multiple of 16. */
const uniformBytes = 128;

/**
 * The shader parameters (common.wgsl's Params) for a grid of `width` x `height` cells and a time
 * step of `dt` seconds. Water and sand substeps both split water between the layers; only water
 * substeps soak water in (`soak`), so it soaks for the elapsed time once, not twice.
 */
export function packUniforms(dt: number, width = params.gridWidth, height = params.gridHeight, soak = true): ArrayBuffer {
  const data = new ArrayBuffer(uniformBytes);
  new Uint32Array(data, 0, 2).set([width, height]);
  const { shear, lambda } = lame();
  new Float32Array(data, 8, 30).set([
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
    gameplay.clayCohesion,
    gameplay.clayExchange,
    gameplay.clayFriction,
    gameplay.claySeepage,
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
  /** Where the targets are, and what targets.wgsl measured on them. */
  private readonly targetUniforms: GPUBuffer;
  private readonly targetSampleBuffer: GPUBuffer;
  /** The well's drain and the measuring pass, for each buffer arrangement. */
  private readonly wellPasses: Pass[];
  private readonly measurePasses: Pass[];
  /** What each hand holds (brush.wgsl's Load), and each hand's brush settings. */
  private readonly loadBuffer: GPUBuffer;
  /** Per cell: the barrier tops on its east and south faces and the ground's height (common.wgsl's `barrier`), and a copy here. */
  private readonly barrierTexture: GPUTexture;
  private readonly barrierData: Float32Array<ArrayBuffer>;
  private readonly barriers = new Map<number, Barrier>();
  /** Where the shovels stand and the loads on them (plate-load.wgsl). */
  private readonly plateBuffer: GPUBuffer;
  private readonly plateLoads: GPUBuffer;
  private readonly platePasses: Pass[];
  private readonly brushUniforms: GPUBuffer[];
  private readonly brushPipelines: Record<BrushEntry, GPUComputePipeline>;
  /** Bind groups by entry point, then hand, then buffer arrangement. */
  private readonly brushGroups: Record<BrushEntry, GPUBindGroup[][]>;
  /** Actions to apply at the start of the next step, by hand. */
  private pending: ({ team: Team; action: Action } | undefined)[] = [];
  /** Balls in the air, by the hand that threw them; each lands when its steps run out. */
  private airborne: ({ team: Team; action: Action; landing: Vec2; steps: number; left: number } | undefined)[] = [];
  private phase = 0;
  private inlet?: Inlet;
  private spring?: Inlet;
  /** How far from the top the sluice's chamber reaches, metres; 0 without one. */
  private chamber = 0;
  private drain = false;
  private targets?: TargetLayout;

  constructor(private readonly device: GPUDevice) {
    this.width = params.gridWidth;
    this.height = params.gridHeight;
    if (this.width % 8 !== 0 || this.height % 8 !== 0) throw new Error('grid width and height must be multiples of 8 (tile size)');
    this.fields = createFields(device, this.width, this.height);
    const uniform = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.waterUniforms = uniform(uniformBytes);
    this.sandUniforms = uniform(uniformBytes);
    this.pourUniforms = uniform(48);

    this.barrierTexture = device.createTexture({
      size: [this.width, this.height], format: 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.barrierData = new Float32Array(4 * this.width * this.height);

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
    const waterSubstep: PassSpec[] = [
      { ...spec('diffuse water', pipeline(diffuseCode), ['hwMixed', 'velM', 'hs', 'pack'], ['hwMixed', 'velM']), barriers: true },
      { ...spec('water height', height, ['hw', 'velW', 'hs'], ['hw']), barriers: true },
      { ...spec('water height', height, ['hwMixed', 'velM', zero], ['hwMixed']), barriers: true },
      ...split,
      { ...spec('water velocity', velocity[0], [H, 'hwMixed', 'hw', zero, 'velW', 'hs'], ['velW']), barriers: true },
      { ...spec('water velocity', velocity[1], [H, zero, 'hwMixed', 'hw', 'velM', 'hs'], ['velM']), barriers: true },
    ];
    // The `for i ← 1 to T` loop, with a sand time step of 1/T.
    const sandSubstep: PassSpec[] = [
      spec('extrapolate boundary', pipeline(extrapolateCode), ['hs', 'velS', 'deform'], ['velS', 'deform'], sand),
      { ...spec('sand height', pipeline(sandHeightCode), ['hs', 'velS', 'deform', 'pack'], ['hs', 'deform', 'pack'], sand), barriers: true },
      { ...spec('sand velocity', velocity[2], [H, zero, 'hs', 'hw', 'velS', 'hs'], ['velS'], sand), barriers: true },
      spec('sand velocity', pipeline(exchangeCode), ['hs', 'hwMixed', 'velS', 'velM', 'pack'], ['velS', 'velM'], sand),
      spec('project deformation', pipeline(projectStressCode), ['hs', 'hw', 'hwMixed', 'deform', 'pack'], ['deform', stress], sand),
      { ...spec('evolve deformation', pipeline(internalForceCode), ['hs', stress, 'velS'], ['velS'], sand), barriers: true },
      spec('evolve deformation', pipeline(deformCode), ['hs', 'deform', 'velS'], ['deform'], sand),
      ...sandSplit,
      spec('friction', pipeline(frictionCode), ['hs', 'hwMixed', 'velS', 'pack'], ['velS'], sand),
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

    this.plateBuffer = device.createBuffer({ size: plates * plateBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.plateLoads = device.createBuffer({ size: 4 * plates, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    const plateLoad = pipeline(plateLoadCode);
    this.platePasses = this.parities.map((parity) => ({
      name: 'shovel loads',
      pipeline: plateLoad,
      groups: [device.createBindGroup({
        layout: plateLoad.getBindGroupLayout(0),
        entries: [water, this.plateBuffer, H, ...(['hs', 'hw', 'hwMixed', 'velW'] as const).map((n) => this.fields.pairs[n][parity[n]]), this.plateLoads]
          .map((buffer, binding) => ({ binding, resource: { buffer } })),
      })],
      workgroups: [plates, 1],
    }));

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

    this.targetUniforms = uniform(64);
    this.targetSampleBuffer = device.createBuffer({ size: 24, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    const targetsModule = device.createShaderModule({ code: common + targetsCode });
    const targetPasses = (name: string, entryPoint: string) => {
      const p = device.createComputePipeline({ layout: 'auto', compute: { module: targetsModule, entryPoint } });
      return this.parities.map((parity): Pass => ({
        name,
        pipeline: p,
        groups: [device.createBindGroup({
          layout: p.getBindGroupLayout(0),
          entries: [water, this.targetUniforms, this.fields.pairs.hw[parity.hw], this.targetSampleBuffer].map((buffer, binding) => ({ binding, resource: { buffer } })),
        })],
        workgroups: [1, 1],
      }));
    };
    this.wellPasses = targetPasses('drain', 'wellMain');
    this.measurePasses = targetPasses('measure targets', 'measureMain');

    this.loadBuffer = device.createBuffer({ size: 16 * loadSlots, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    this.brushUniforms = Array.from({ length: loadSlots }, () => uniform(brushBytes));
    const brushModule = device.createShaderModule({ code: common + plasticity + brushCode });
    const entries: BrushEntry[] = ['sandMain', 'waterMain', 'pushMain'];
    this.brushPipelines = Object.fromEntries(entries.map((entryPoint) =>
      [entryPoint, device.createComputePipeline({ layout: 'auto', compute: { module: brushModule, entryPoint } })])) as Record<BrushEntry, GPUComputePipeline>;
    // Each entry point's own storage buffers (see brush.wgsl's bindings).
    const brushFields: Record<BrushEntry, Record<number, PairName | GPUBuffer>> = {
      sandMain: { 2: 'hs', 3: 'hwMixed', 4: 'deform', 5: 'pack', 6: this.loadBuffer, 7: activity, 8: H },
      waterMain: { 2: 'hs', 6: this.loadBuffer, 7: activity, 9: 'hw', 11: 'velW' },
      pushMain: { 2: 'hs', 7: activity, 9: 'hw', 10: 'velS', 11: 'velW' },
    };
    this.brushGroups = Object.fromEntries(entries.map((entry) => {
      const p = this.brushPipelines[entry];
      return [entry, this.brushUniforms.map((brushUniform) => this.parities.map((parity) => device.createBindGroup({
        layout: p.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: water } },
          { binding: 1, resource: { buffer: brushUniform } },
          ...Object.entries(brushFields[entry]).map(([binding, f]) => ({
            binding: Number(binding),
            resource: { buffer: f instanceof GPUBuffer ? f : this.fields.pairs[f][parity[f]] },
          })),
        ],
      })))];
    })) as Record<BrushEntry, GPUBindGroup[][]>;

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
    this.spring = scene.sluice?.spring;
    this.chamber = scene.sluice?.y ?? 0;
    this.drain = scene.drain ?? false;
    this.targets = scene.targets;
    const { queue } = this.device;
    queue.writeBuffer(this.targetSampleBuffer, 0, new Uint32Array(6));
    if (this.targets) {
      const { field, well, house } = this.targets;
      queue.writeBuffer(this.targetUniforms, 0, new Float32Array([
        field.x0, field.y0, field.x1, field.y1, house.x0, house.y0, house.x1, house.y1, well.x, well.y, well.radius, gameplay.fieldDepth,
        0, 0, this.chamber > 0 ? this.width * params.cellSize : 0, this.chamber,
      ]));
    }
    queue.writeBuffer(this.goal, 0, new Uint32Array(2));
    queue.writeBuffer(this.loadBuffer, 0, new Uint32Array(4 * loadSlots));
    this.pending = [];
    this.airborne = [];
    const ground = grid(scene.terrain);
    queue.writeBuffer(this.fields.H, 0, ground);
    this.barriers.clear();
    for (let i = 0; i < cells; i++) this.barrierData.set([noBarrier, noBarrier, ground[i], 0], 4 * i);
    this.uploadBarriers(0, height - 1);
    queue.writeBuffer(this.plateBuffer, 0, new Uint32Array((plates * plateBytes) / 4));
    if (scene.sluice) {
      const { y, top } = scene.sluice;
      this.setBarrier(gateBarrier, { x: 0, y }, { x: width * params.cellSize, y }, top);
    }
    queue.writeBuffer(this.current('hs'), 0, grid(scene.sand));
    queue.writeBuffer(this.current('hw'), 0, grid(scene.water));
    queue.writeBuffer(this.current('hwMixed'), 0, grid(scene.mixed));
    for (const v of ['velW', 'velM', 'velS'] as const) queue.writeBuffer(this.current(v), 0, new Float32Array(2 * cells));
    const undeformed = new Float32Array(4 * cells);
    for (let i = 0; i < cells; i++) undeformed.set([0, 1, 0, 1], 4 * i);
    queue.writeBuffer(this.current('deform'), 0, undeformed);
    const clay = grid(scene.clay);
    const packAndClay = new Float32Array(2 * cells);
    for (let i = 0; i < cells; i++) packAndClay[2 * i + 1] = clay[i];
    queue.writeBuffer(this.current('pack'), 0, packAndClay);
    this.wake();
  }

  /**
   * Stands barrier `id` from `from` to `to` (metres), blocking sand and water from bedrock up to the
   * elevation `top` (metres); one with the same id moves. Ids 0 to 3 are the shovels.
   */
  setBarrier(id: number, from: Vec2, to: Vec2, top: number): void {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const normal = length > 0 ? { x: -(to.y - from.y) / length, y: (to.x - from.x) / length } : { x: 0, y: 0 };
    this.replaceBarrier(id, { faces: blockedFaces(from, to, this.width, this.height, params.cellSize), top, normal });
  }

  /** Takes barrier `id` away, if it stands. */
  clearBarrier(id: number): void {
    if (this.barriers.has(id)) this.replaceBarrier(id);
  }

  /** Opens the sluice's gate until the scene loads again. */
  openGate(): void {
    this.clearBarrier(gateBarrier);
  }

  private replaceBarrier(id: number, barrier?: Barrier): void {
    const changed = new Set([...(this.barriers.get(id)?.faces ?? []), ...(barrier?.faces ?? [])]);
    this.barriers.delete(id);
    if (barrier) this.barriers.set(id, barrier);
    if (id < plates) {
      const data = new ArrayBuffer(plateBytes);
      if (barrier) {
        const faces = barrier.faces.slice(0, plateFaces);
        new Float32Array(data, 0, 4).set([barrier.normal.x, barrier.normal.y, barrier.top - gameplay.shovelHeight, barrier.top]);
        new Uint32Array(data, 16, 1)[0] = faces.length;
        new Uint32Array(data, 32).set(faces);
      }
      this.device.queue.writeBuffer(this.plateBuffer, id * plateBytes, data);
    }
    if (changed.size === 0) return;
    // Where barriers cross, the higher one counts.
    const slot = (face: number) => 4 * (face >> 1) + (face & 1);
    for (const face of changed) this.barrierData[slot(face)] = noBarrier;
    for (const b of this.barriers.values()) {
      for (const face of b.faces) if (changed.has(face)) this.barrierData[slot(face)] = Math.max(this.barrierData[slot(face)], b.top);
    }
    const rows = [...changed].map((face) => Math.floor((face >> 1) / this.width));
    this.uploadBarriers(Math.min(...rows), Math.max(...rows));
    this.wake();
  }

  /** Copies rows `first` to `last` of the barriers to the GPU. */
  private uploadBarriers(first: number, last: number): void {
    const row = 4 * this.width;
    this.device.queue.writeTexture(
      { texture: this.barrierTexture, origin: [0, first] },
      this.barrierData.subarray(first * row, (last + 1) * row),
      { bytesPerRow: 4 * row }, [this.width, last - first + 1]);
  }

  /**
   * The load on each shovel now, newtons, positive along its normal (to the left of from → to, seen
   * with y down). One tiny GPU pass and an async 16-byte readback.
   */
  async shovelLoads(): Promise<number[]> {
    this.device.queue.writeBuffer(this.waterUniforms, 0, packUniforms(substepSeconds(), this.width, this.height));
    this.runAlone(this.platePasses[this.phase]);
    return [...await this.readBuffer(this.plateLoads)];
  }

  /** Submits one pass by itself. */
  private runAlone({ pipeline, groups, workgroups }: Pass): void {
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, groups[0]);
    pass.dispatchWorkgroups(...workgroups);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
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
   * Has hand `hand`, of `team`, do `action` at the start of the next step (see gesture.ts). Call it
   * once per step for each hand; an idle action does nothing.
   */
  apply(hand: number, team: Team, action: Action): void {
    if (hand < 0 || hand >= maxHands) throw new Error(`hand must be 0 to ${maxHands - 1}`);
    this.pending[hand] = { team, action: structuredClone(action) };
  }

  /** Lands every ball in the air now, without stepping. For tests. */
  landFlights(): void {
    for (const f of this.airborne) if (f) f.left = 0;
    this.flushBrushes();
  }

  /** The balls in the air, for drawing them. */
  get flights(): Flight[] {
    return this.airborne.flatMap((f, hand) => f
      ? [{ hand, team: f.team, from: f.action.from, landing: f.landing, progress: 1 - f.left / f.steps }]
      : []);
  }

  /** Applies the actions waiting for the next step now, without stepping (balls in the air stay there). For tests. */
  flushBrushes(): void {
    this.device.queue.writeBuffer(this.waterUniforms, 0, packUniforms(substepSeconds(), this.width, this.height));
    const encoder = this.device.createCommandEncoder();
    this.encodeBrushes(encoder);
    this.device.queue.submit([encoder.finish()]);
  }

  /** Hand `hand` starts holding this (m³), replacing what it held. For tests. */
  setLoad(hand: number, load: Load): void {
    this.device.queue.writeBuffer(this.loadBuffer, 16 * hand, new Float32Array([load.sand, load.sandWater, load.water, load.clay ?? 0]));
  }

  /**
   * What each hand carries, in cubic metres: entries 0-3 are the hands, entry 4 + k the ball hand
   * k threw that is still in the air. Small and async.
   */
  get loads(): Promise<Load[]> {
    return this.readBuffer(this.loadBuffer).then((data) =>
      Array.from({ length: loadSlots }, (_, k) => ({ sand: data[4 * k], sandWater: data[4 * k + 1], water: data[4 * k + 2], clay: data[4 * k + 3] })));
  }

  step(timing?: StepTiming): void {
    const { queue } = this.device;
    for (const inlet of [this.inlet, this.spring]) {
      if (!inlet) continue;
      const { x0, y0, x1, y1, rate } = inlet;
      this.pour(this.current('hw'), { x0, y0, x1, y1 }, (rate * params.stepMs) / 1000);
    }
    queue.writeBuffer(this.waterUniforms, 0, packUniforms(substepSeconds(), this.width, this.height));
    queue.writeBuffer(this.sandUniforms, 0, packUniforms(sandSubstepSeconds(), this.width, this.height, false));

    const encoder = this.device.createCommandEncoder();
    this.encodeBrushes(encoder, timing && 'perPass' in timing ? timing.perPass : undefined, true);
    const passes = [
      ...(this.drain ? [this.drainPasses[this.phase]] : []),
      ...(this.targets ? [this.wellPasses[this.phase]] : []),
      ...this.sequences[this.phase],
    ];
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

  /** Sets how fast the scene's source pours, m³/s (the flood's rising pressure). No source, no change. */
  setInletRate(rate: number): void {
    if (this.inlet) this.inlet = { ...this.inlet, rate };
  }

  /** Sets how fast the sluice's spring runs, m³/s. */
  setSpringRate(rate: number): void {
    if (this.spring) this.spring = { ...this.spring, rate };
  }

  /** Litres of water that have left through the open far edge since the scene loaded. Small and async. */
  get goalLiters(): Promise<number> {
    return this.readBuffer(this.goal).then((data) => {
      const [low, high] = new Uint32Array(data.buffer);
      return (high * 2 ** 32 + low) / 1e6;
    });
  }

  /**
   * What is on the targets now (all zero without targets). One small GPU pass and an async 24-byte
   * readback: ask about every 10 frames.
   */
  async targetSample(): Promise<TargetSample> {
    if (!this.targets) return { fieldWetShare: 0, wellLiters: 0, houseDepth: 0, chamberDepth: 0 };
    this.device.queue.writeBuffer(this.waterUniforms, 0, packUniforms(substepSeconds(), this.width, this.height));
    this.runAlone(this.measurePasses[this.phase]);
    const data = await this.readBuffer(this.targetSampleBuffer);
    const [low, high] = new Uint32Array(data.buffer);
    return { fieldWetShare: data[2], wellLiters: (high * 2 ** 32 + low) / 1e6, houseDepth: data[3], chamberDepth: data[4] };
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

  /**
   * Records the pending actions, one small dispatch per entry point each needs, and clears them.
   * A throw launches the ball into its own slot; it lands `gameplay.throwFlight` seconds later
   * (counted in steps, when `tick`), or at once if the same hand throws again first.
   */
  private encodeBrushes(encoder: GPUCommandEncoder, perPass?: (name: string) => GPUComputePassTimestampWrites | undefined, tick = false): void {
    const dt = params.stepMs / 1000;
    const land = (hand: number) => {
      const f = this.airborne[hand]!;
      this.airborne[hand] = undefined;
      this.encodeBrush(encoder, maxHands + hand, f.team, f.action, brushEntries(f.team, 'throw'), perPass, f.landing);
    };
    this.airborne.forEach((f, hand) => {
      if (!f) return;
      if (tick) f.left--;
      if (f.left <= 0) land(hand);
    });
    this.pending.forEach((use, hand) => {
      if (!use) return;
      const { team, action } = use;
      if (action.kind !== 'throw') {
        this.encodeBrush(encoder, hand, team, action, brushEntries(team, action.kind), perPass);
        return;
      }
      if (this.airborne[hand]) land(hand);
      this.encodeBrush(encoder, hand, team, action, ['waterMain'], perPass, undefined, 'launch');
      const steps = Math.max(1, Math.round(gameplay.throwFlight / dt));
      let landing = throwLanding(action.from, action.dir, action.strength, this.width, this.height);
      // Sand thrown at a target lands beside it: hands can't put sand on one.
      if (team === 'sand' && this.targets) landing = outsideTargets(landing, this.targets, sandMargin);
      if (team === 'sand' && this.chamber > 0) landing.y = Math.max(landing.y, this.chamber + sandMargin);
      this.airborne[hand] = { team, action, landing, steps, left: steps };
    });
    this.pending = [];
  }

  /** Records one brush dispatch per entry point in `run` for load slot `slot`. */
  private encodeBrush(
    encoder: GPUCommandEncoder, slot: number, team: Team, action: Action, run: BrushEntry[],
    perPass?: (name: string) => GPUComputePassTimestampWrites | undefined, landing?: Vec2, kind: Action['kind'] | 'launch' = action.kind,
  ): void {
    if (run.length === 0) return;
    const g = gameplay;
    const dx = params.cellSize;
    const dt = params.stepMs / 1000;
    const litres = 0.001;
    const thrown = landing !== undefined;
    const at = landing ?? action.to;
    const from = thrown ? at : action.from;
    const to = at;
    const strokeSpeed = Math.hypot(action.to.x - action.from.x, action.to.y - action.from.y) / dt;
    const data = new ArrayBuffer(brushBytes);
    new Float32Array(data, 0, 22).set([
      from.x / dx, from.y / dx, to.x / dx, to.y / dx, action.dir.x, action.dir.y, at.x / dx, at.y / dx,
      (kind === 'draw' ? g.ridgeWidth / 2 : g.brushRadius) / dx,
      Math.min(0.99, Math.max(0, g.brushFalloff)),
      action.strength, dt,
      g.sandRate * litres, g.waterRate * litres,
      g.sandCarry * litres, (team === 'water' ? g.waterCarry : g.sandTeamWater) * litres,
      g.bankWidth / dx, action.targetHeight ?? 0, g.patRate, g.packBonus / g.packTime, g.packBonus,
      thrown ? g.throwRange / g.throwFlight : strokeSpeed,
    ]);
    new Uint32Array(data, 88, 6).set([
      brushKinds[kind], slot, team === 'water' ? 1 : 0, action.targetHeight === undefined ? 0 : 1,
      action.to.y < 0 ? 1 : 0, params.idleSteps,
    ]);
    if (this.targets) {
      const { field, well, house } = this.targets;
      new Float32Array(data, 112, 12).set([field.x0, field.y0, field.x1, field.y1, house.x0, house.y0, house.x1, house.y1, well.x, well.y, well.radius, 0]);
    }
    new Float32Array(data, 156, 2).set([this.chamber, g.clayPace]);
    this.device.queue.writeBuffer(this.brushUniforms[slot], 0, data);
    for (const entry of run) {
      const pass = encoder.beginComputePass({ timestampWrites: perPass?.('brushes') });
      pass.setPipeline(this.brushPipelines[entry]);
      pass.setBindGroup(0, this.brushGroups[entry][slot][this.phase]);
      pass.dispatchWorkgroups(1);
      pass.end();
    }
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
          entries: [
            { binding: 0, resource: { buffer: this.fields.active } },
            ...(s.barriers ? [{ binding: 1, resource: this.barrierTexture.createView() }] : []),
          ],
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
