import { createFields, locate, type FieldName, type Fields } from './fields';
import { lame, maxDiffusion, maxSpeed, params, sandSubstepSeconds, substepSeconds } from './params';
import common from './shaders/common.wgsl?raw';
import deformCode from './shaders/deform.wgsl?raw';
import diffuseCode from './shaders/diffuse.wgsl?raw';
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

/** Heights in metres per cell (x east, y south). `water` starts as pure water, `mixed` inside the sand. */
export type Scene = {
  name: string;
  terrain?: (x: number, y: number) => number;
  sand?: (x: number, y: number) => number;
  water?: (x: number, y: number) => number;
  mixed?: (x: number, y: number) => number;
};

export type Stats = { water: number; sand: number; maxSpeed: number; hasNaN: boolean };

/** Gives timestamp writes for a named pass, or nothing when that pass isn't being timed. */
export type Profiler = (name: string) => GPUComputePassTimestampWrites | undefined;

/** One compute dispatch: it writes to scratch buffers, which are then copied over `targets`. */
type Pass = { name: string; pipeline: GPUComputePipeline; group: GPUBindGroup; copies: [GPUBuffer, GPUBuffer][] };

/** The shader parameters (common.wgsl's Params) for a time step of `dt` seconds. */
export function packUniforms(dt: number): ArrayBuffer {
  const data = new ArrayBuffer(96);
  new Uint32Array(data, 0, 1)[0] = params.grid;
  const { shear, lambda } = lame();
  new Float32Array(data, 4, 20).set([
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
  ]);
  return data;
}

export class Simulator {
  readonly fields: Fields;

  private readonly waterUniforms: GPUBuffer;
  private readonly sandUniforms: GPUBuffer;
  private readonly pourUniforms: GPUBuffer;
  private readonly pourPipeline: GPUComputePipeline;
  private readonly pours: { water: GPUBindGroup; sand: GPUBindGroup };
  private readonly water: Pass[];
  private readonly sand: Pass[];

  constructor(private readonly device: GPUDevice) {
    this.fields = createFields(device);
    const uniform = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.waterUniforms = uniform(96);
    this.sandUniforms = uniform(96);
    this.pourUniforms = uniform(32);

    const pipeline = (code: string, constants?: Record<string, number>) => device.createComputePipeline({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: common + plasticity + code }), constants },
    });
    const bind = (p: GPUComputePipeline, buffers: GPUBuffer[]) => device.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    const { scratch, zero, deform, stress } = this.fields;
    const pass = (name: string, p: GPUComputePipeline, inputs: GPUBuffer[], targets: GPUBuffer[], uniforms = this.waterUniforms): Pass => ({
      name,
      pipeline: p,
      group: bind(p, [uniforms, ...inputs, ...scratch.slice(0, targets.length)]),
      copies: targets.map((target, k) => [scratch[k], target]),
    });

    const { H, hs, hw, hwMixed: hm } = this.fields.height;
    const { w: velW, wMixed: velM, s: velS } = this.fields.velocity;
    const height = pipeline(heightCode);
    const velocity = [0, 1, 2].map((layer) => pipeline(velocityCode, { layer }));
    const split = [
      pass('split water', pipeline(splitVelocityCode), [hs, hw, hm, velW, velM], [velW, velM]),
      pass('split water', pipeline(splitHeightCode), [hs, hw, hm], [hw, hm]),
    ];
    const sand = this.sandUniforms;

    // Algorithm 1 of the paper, one water substep. Pass names group the paper's steps for timing.
    this.water = [
      pass('diffuse water', pipeline(diffuseCode), [hm, velM], [hm, velM]),
      pass('water height', height, [hw, velW], [hw]),
      pass('water height', height, [hm, velM], [hm]),
      ...split,
      pass('water velocity', velocity[0], [H, hm, hw, zero, velW], [velW]),
      pass('water velocity', velocity[1], [H, zero, hm, hw, velM], [velM]),
    ];
    // The `for i ← 1 to T` loop, with a sand time step of 1/T.
    this.sand = [
      pass('extrapolate boundary', pipeline(extrapolateCode), [hs, velS, deform], [velS, deform], sand),
      pass('sand height', pipeline(sandHeightCode), [hs, velS, deform], [hs, deform], sand),
      pass('sand velocity', velocity[2], [H, zero, hs, hw, velS], [velS], sand),
      pass('sand velocity', pipeline(exchangeCode), [hs, hm, velS, velM], [velS, velM], sand),
      pass('project deformation', pipeline(projectStressCode), [hs, hw, hm, deform], [deform, stress], sand),
      pass('evolve deformation', pipeline(internalForceCode), [hs, stress, velS], [velS], sand),
      pass('evolve deformation', pipeline(deformCode), [hs, deform, velS], [deform], sand),
      ...split,
      pass('friction', pipeline(frictionCode), [hs, hm, velS], [velS], sand),
    ];

    this.pourPipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: pourCode }) },
    });
    this.pours = {
      water: bind(this.pourPipeline, [this.pourUniforms, hw]),
      sand: bind(this.pourPipeline, [this.pourUniforms, hs]),
    };
  }

  load(scene: Scene): void {
    const n = params.grid;
    const grid = (f?: (x: number, y: number) => number) => {
      const values = new Float32Array(n * n);
      if (f) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) values[y * n + x] = f(x, y);
      return values;
    };
    const { queue } = this.device;
    const { height, velocity, deform } = this.fields;
    queue.writeBuffer(height.H, 0, grid(scene.terrain));
    queue.writeBuffer(height.hs, 0, grid(scene.sand));
    queue.writeBuffer(height.hw, 0, grid(scene.water));
    queue.writeBuffer(height.hwMixed, 0, grid(scene.mixed));
    for (const buffer of Object.values(velocity)) queue.writeBuffer(buffer, 0, new Float32Array(2 * n * n));
    const undeformed = new Float32Array(4 * n * n);
    for (let i = 0; i < n * n; i++) undeformed.set([0, 1, 0, 1], 4 * i);
    queue.writeBuffer(deform, 0, undeformed);
  }

  /** Adds `volume` cubic metres of water, spread over the cells within `radius` cells of (x, y). */
  addWater(x: number, y: number, radius: number, volume: number): void {
    this.pour(this.pours.water, x, y, radius, volume);
  }

  /** Adds `volume` cubic metres of sand, spread over the cells within `radius` cells of (x, y). */
  addSand(x: number, y: number, radius: number, volume: number): void {
    this.pour(this.pours.sand, x, y, radius, volume);
  }

  step(profile?: Profiler): void {
    const { queue } = this.device;
    queue.writeBuffer(this.waterUniforms, 0, packUniforms(substepSeconds()));
    queue.writeBuffer(this.sandUniforms, 0, packUniforms(sandSubstepSeconds()));

    const encoder = this.device.createCommandEncoder();
    for (let w = 0; w < params.waterSubsteps; w++) {
      const passes = [...this.water, ...Array.from({ length: params.sandSubsteps }, () => this.sand).flat()];
      for (const p of passes) {
        const compute = encoder.beginComputePass({ timestampWrites: profile?.(p.name) });
        this.dispatch(compute, p.pipeline, p.group);
        compute.end();
        for (const [from, to] of p.copies) encoder.copyBufferToBuffer(from, 0, to, 0, to.size);
      }
    }
    queue.submit([encoder.finish()]);
  }

  /** Copies a whole field back to the CPU. For tests and debugging, never per frame. */
  async readField(name: FieldName): Promise<Float32Array> {
    const { buffer, stride, offset } = locate(this.fields, name);
    const all = await this.readBuffer(buffer);
    return stride === 1 ? all : all.filter((_, i) => i % stride === offset);
  }

  async stats(): Promise<Stats> {
    const { height, velocity, deform } = this.fields;
    const [hw, hm, hs, ...rest] = await Promise.all(
      [height.hw, height.hwMixed, height.hs, velocity.w, velocity.wMixed, velocity.s, deform].map((b) => this.readBuffer(b)));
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

  private pour(group: GPUBindGroup, x: number, y: number, radius: number, volume: number): void {
    const n = params.grid;
    const clampCell = (c: number) => Math.min(n - 1, Math.max(0, Math.floor(c)));
    const cx = clampCell(x);
    const cy = clampCell(y);
    const r = Math.max(0, Math.floor(radius));

    // Count the cells inside the grid, so a pour at an edge still adds the full volume.
    let cells = 0;
    for (let j = Math.max(0, cy - r); j <= Math.min(n - 1, cy + r); j++) {
      for (let i = Math.max(0, cx - r); i <= Math.min(n - 1, cx + r); i++) {
        if ((i - cx) ** 2 + (j - cy) ** 2 <= r * r) cells++;
      }
    }

    const data = new ArrayBuffer(32);
    new Int32Array(data, 0, 3).set([cx, cy, r]);
    new Float32Array(data, 12, 1)[0] = volume / (cells * params.cellSize ** 2);
    new Uint32Array(data, 16, 1)[0] = n;
    this.device.queue.writeBuffer(this.pourUniforms, 0, data);
    const encoder = this.device.createCommandEncoder();
    const compute = encoder.beginComputePass();
    this.dispatch(compute, this.pourPipeline, group);
    compute.end();
    this.device.queue.submit([encoder.finish()]);
  }

  private dispatch(pass: GPUComputePassEncoder, pipeline: GPUComputePipeline, group: GPUBindGroup) {
    const groups = Math.ceil(params.grid / 8);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(groups, groups);
  }
}
