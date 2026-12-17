import { createFields, locate, type FieldName, type Fields } from './fields';
import { maxDiffusion, maxSpeed, params, substepSeconds } from './params';
import common from './shaders/common.wgsl?raw';
import diffuseCode from './shaders/diffuse.wgsl?raw';
import exchangeCode from './shaders/exchange.wgsl?raw';
import frictionCode from './shaders/friction.wgsl?raw';
import heightCode from './shaders/height.wgsl?raw';
import pourCode from './shaders/pour.wgsl?raw';
import splitHeightCode from './shaders/split-height.wgsl?raw';
import splitVelocityCode from './shaders/split-velocity.wgsl?raw';
import velocityCode from './shaders/velocity.wgsl?raw';

/** Heights in metres per cell (x east, y south). Water starts as pure water. */
export type Scene = {
  name: string;
  terrain?: (x: number, y: number) => number;
  sand?: (x: number, y: number) => number;
  water?: (x: number, y: number) => number;
};

export type Stats = { water: number; sand: number; maxSpeed: number; hasNaN: boolean };

/** One compute dispatch: it writes to scratch buffers, which are then copied over `targets`. */
type Pass = { pipeline: GPUComputePipeline; group: GPUBindGroup; copies: [GPUBuffer, GPUBuffer][] };

export class Simulator {
  readonly fields: Fields;

  private readonly uniforms: GPUBuffer;
  private readonly pourUniforms: GPUBuffer;
  private readonly pourPipeline: GPUComputePipeline;
  private readonly pours: { water: GPUBindGroup; sand: GPUBindGroup };
  private readonly substep: Pass[];

  constructor(private readonly device: GPUDevice) {
    this.fields = createFields(device);
    const uniform = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.uniforms = uniform(48);
    this.pourUniforms = uniform(32);

    const pipeline = (code: string, constants?: Record<string, number>) => device.createComputePipeline({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: common + code }), constants },
    });
    const bind = (p: GPUComputePipeline, buffers: GPUBuffer[]) => device.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    const { scratch, zero } = this.fields;
    const pass = (p: GPUComputePipeline, inputs: GPUBuffer[], targets: GPUBuffer[]): Pass => ({
      pipeline: p,
      group: bind(p, [this.uniforms, ...inputs, ...scratch.slice(0, targets.length)]),
      copies: targets.map((target, k) => [scratch[k], target]),
    });

    const { H, hs, hw, hwMixed: hm } = this.fields.height;
    const { w: velW, wMixed: velM, s: velS } = this.fields.velocity;
    const height = pipeline(heightCode);
    const velocity = [0, 1, 2].map((layer) => pipeline(velocityCode, { layer }));
    const splitVelocity = pass(pipeline(splitVelocityCode), [hs, hw, hm, velW, velM], [velW, velM]);
    const splitHeight = pass(pipeline(splitHeightCode), [hs, hw, hm], [hw, hm]);

    // Algorithm 1 of the paper. Elastoplasticity and T sand substeps arrive in Task 4.
    this.substep = [
      // Diffuse_Mixed_Water (§4.1.1)
      pass(pipeline(diffuseCode), [hm, velM], [hm, velM]),
      // Integrate_Water_Height (§4.1.2): predictor, then corrector with momentum exchange
      pass(height, [hw, velW], [hw]),
      pass(height, [hm, velM], [hm]),
      splitVelocity,
      splitHeight,
      // Integrate_Water_Velocity (§4.1.3)
      pass(velocity[0], [H, hm, hw, zero, velW], [velW]),
      pass(velocity[1], [H, zero, hm, hw, velM], [velM]),
      // Integrate_Sand_Height (§4.2.1)
      pass(height, [hs, velS], [hs]),
      // Integrate_Sand_Velocity (§4.2.3), including drag between sand and the water in it
      pass(velocity[2], [H, zero, hs, hw, velS], [velS]),
      pass(pipeline(exchangeCode), [hs, hm, velS, velM], [velS, velM]),
      // Compute_Momentum_Exchange (§4.1.2): the sand moved, so split the water again
      splitVelocity,
      splitHeight,
      // Apply_Frictional_Force (§4.2.4)
      pass(pipeline(frictionCode), [hs, hm, velS], [velS]),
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
    const { height, velocity } = this.fields;
    queue.writeBuffer(height.H, 0, grid(scene.terrain));
    queue.writeBuffer(height.hs, 0, grid(scene.sand));
    queue.writeBuffer(height.hw, 0, grid(scene.water));
    queue.writeBuffer(height.hwMixed, 0, grid());
    for (const buffer of Object.values(velocity)) queue.writeBuffer(buffer, 0, new Float32Array(2 * n * n));
  }

  /** Adds `volume` cubic metres of water, spread over the cells within `radius` cells of (x, y). */
  addWater(x: number, y: number, radius: number, volume: number): void {
    this.pour(this.pours.water, x, y, radius, volume);
  }

  /** Adds `volume` cubic metres of sand, spread over the cells within `radius` cells of (x, y). */
  addSand(x: number, y: number, radius: number, volume: number): void {
    this.pour(this.pours.sand, x, y, radius, volume);
  }

  step(timestampWrites?: GPUComputePassTimestampWrites): void {
    const data = new ArrayBuffer(48);
    new Uint32Array(data, 0, 1)[0] = params.grid;
    new Float32Array(data, 4, 10).set([
      substepSeconds(),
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
    ]);
    this.device.queue.writeBuffer(this.uniforms, 0, data);

    const encoder = this.device.createCommandEncoder();
    const passes = Array.from({ length: params.waterSubsteps }, () => this.substep).flat();
    passes.forEach((p, k) => {
      // The timer measures the whole step: it starts with the first pass and stops after the last.
      const timed = k === 0 || k === passes.length - 1;
      const writes = timestampWrites && timed ? {
        querySet: timestampWrites.querySet,
        beginningOfPassWriteIndex: k === 0 ? timestampWrites.beginningOfPassWriteIndex : undefined,
        endOfPassWriteIndex: k === passes.length - 1 ? timestampWrites.endOfPassWriteIndex : undefined,
      } : undefined;
      const compute = encoder.beginComputePass({ timestampWrites: writes });
      this.dispatch(compute, p.pipeline, p.group);
      compute.end();
      for (const [from, to] of p.copies) encoder.copyBufferToBuffer(from, 0, to, 0, to.size);
    });
    this.device.queue.submit([encoder.finish()]);
  }

  /** Copies a whole field back to the CPU. For tests and debugging, never per frame. */
  async readField(name: FieldName): Promise<Float32Array> {
    const { buffer, stride, offset } = locate(this.fields, name);
    const staging = this.device.createBuffer({ size: buffer.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(buffer, 0, staging, 0, buffer.size);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const all = new Float32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    return stride === 1 ? all : all.filter((_, i) => i % stride === offset);
  }

  async stats(): Promise<Stats> {
    const names: FieldName[] = ['hw', 'hwMixed', 'hs', 'uw', 'vw', 'uwMixed', 'vwMixed', 'us', 'vs'];
    const [hw, hm, hs, ...speeds] = await Promise.all(names.map((name) => this.readField(name)));
    let water = 0;
    let sand = 0;
    let speed = 0;
    let hasNaN = false;
    for (let i = 0; i < hw.length; i++) {
      water += hw[i] + hm[i];
      sand += hs[i];
      hasNaN ||= !Number.isFinite(hw[i] + hm[i] + hs[i]);
      for (const field of speeds) {
        speed = Math.max(speed, Math.abs(field[i]));
        hasNaN ||= !Number.isFinite(field[i]);
      }
    }
    const area = params.cellSize ** 2;
    return { water: water * area, sand: sand * area, maxSpeed: speed, hasNaN };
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
