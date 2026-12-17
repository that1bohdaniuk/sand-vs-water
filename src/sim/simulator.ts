import { createFields, type FieldName, type Fields } from './fields';
import { maxSpeed, params } from './params';
import common from './shaders/common.wgsl?raw';
import heightCode from './shaders/height.wgsl?raw';
import pourCode from './shaders/pour.wgsl?raw';
import velocityCode from './shaders/velocity.wgsl?raw';

/** Ground height and starting water depth in metres, per cell (x east, y south). */
export type Scene = {
  name: string;
  terrain?: (x: number, y: number) => number;
  water?: (x: number, y: number) => number;
};

export type Stats = { water: number; sand: number; maxSpeed: number; hasNaN: boolean };

export class Simulator {
  readonly fields: Fields;

  private readonly uniforms: GPUBuffer;
  private readonly pourUniforms: GPUBuffer;
  private readonly heightPipeline: GPUComputePipeline;
  private readonly velocityPipeline: GPUComputePipeline;
  private readonly pourPipeline: GPUComputePipeline;
  private readonly heightGroups: GPUBindGroup[];
  private readonly velocityGroups: GPUBindGroup[];
  private readonly pourGroup: GPUBindGroup;

  constructor(private readonly device: GPUDevice) {
    this.fields = createFields(device);
    const uniform = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.uniforms = uniform(32);
    this.pourUniforms = uniform(32);

    const pipeline = (code: string) => device.createComputePipeline({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code }) },
    });
    this.heightPipeline = pipeline(common + heightCode);
    this.velocityPipeline = pipeline(common + velocityCode);
    this.pourPipeline = pipeline(pourCode);

    const group = (p: GPUComputePipeline, buffers: GPUBuffer[]) => device.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    const { H, hw, uw, vw } = this.fields;
    this.heightGroups = [0, 1].map((k) => group(this.heightPipeline, [this.uniforms, hw[k], uw[k], vw[k], hw[1 - k]]));
    this.velocityGroups = [0, 1].map((k) =>
      group(this.velocityPipeline, [this.uniforms, H, hw[1 - k], uw[k], vw[k], uw[1 - k], vw[1 - k]]));
    this.pourGroup = group(this.pourPipeline, [this.pourUniforms, hw[0]]);
  }

  load(scene: Scene): void {
    const n = params.grid;
    const ground = new Float32Array(n * n);
    const water = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        ground[y * n + x] = scene.terrain?.(x, y) ?? 0;
        water[y * n + x] = scene.water?.(x, y) ?? 0;
      }
    }
    const still = new Float32Array(n * n);
    const { queue } = this.device;
    queue.writeBuffer(this.fields.H, 0, ground);
    queue.writeBuffer(this.fields.hw[0], 0, water);
    queue.writeBuffer(this.fields.uw[0], 0, still);
    queue.writeBuffer(this.fields.vw[0], 0, still);
  }

  /** Adds `volume` cubic metres of water, spread over the cells within `radius` cells of (x, y). */
  addWater(x: number, y: number, radius: number, volume: number): void {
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
    this.run((pass) => this.dispatch(pass, this.pourPipeline, this.pourGroup));
  }

  step(timestampWrites?: GPUComputePassTimestampWrites): void {
    if (params.waterSubsteps % 2 !== 0) throw new Error('waterSubsteps must be even');
    const data = new ArrayBuffer(32);
    new Uint32Array(data, 0, 1)[0] = params.grid;
    new Float32Array(data, 4, 5).set([
      params.stepMs / 1000 / params.waterSubsteps,
      params.cellSize,
      params.gravity,
      maxSpeed(),
      params.dryDepth,
    ]);
    this.device.queue.writeBuffer(this.uniforms, 0, data);

    this.run((pass) => {
      for (let i = 0; i < params.waterSubsteps; i++) {
        this.dispatch(pass, this.heightPipeline, this.heightGroups[i % 2]);
        this.dispatch(pass, this.velocityPipeline, this.velocityGroups[i % 2]);
      }
    }, timestampWrites);
  }

  /** Copies a whole field back to the CPU. For tests and debugging, never per frame. */
  async readField(name: FieldName): Promise<Float32Array> {
    const source = name === 'H' ? this.fields.H : this.fields[name][0];
    const staging = this.device.createBuffer({ size: source.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(source, 0, staging, 0, source.size);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    return values;
  }

  async stats(): Promise<Stats> {
    const [hw, uw, vw] = await Promise.all([this.readField('hw'), this.readField('uw'), this.readField('vw')]);
    let depth = 0;
    let speed = 0;
    let hasNaN = false;
    for (let i = 0; i < hw.length; i++) {
      depth += hw[i];
      speed = Math.max(speed, Math.abs(uw[i]), Math.abs(vw[i]));
      hasNaN ||= !Number.isFinite(hw[i]) || !Number.isFinite(uw[i]) || !Number.isFinite(vw[i]);
    }
    return { water: depth * params.cellSize ** 2, sand: 0, maxSpeed: speed, hasNaN };
  }

  private run(record: (pass: GPUComputePassEncoder) => void, timestampWrites?: GPUComputePassTimestampWrites) {
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass({ timestampWrites });
    record(pass);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  private dispatch(pass: GPUComputePassEncoder, pipeline: GPUComputePipeline, group: GPUBindGroup) {
    const groups = Math.ceil(params.grid / 8);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(groups, groups);
  }
}
