export type Scene = { name: string };

export type Stats = { water: number; sand: number; maxSpeed: number; hasNaN: boolean };

export class Simulator {
  constructor(private readonly device: GPUDevice) {}

  load(_scene: Scene): void {
    // There are no fields to fill yet. Water arrives in Task 2.
  }

  step(timestampWrites?: GPUComputePassTimestampWrites): void {
    const encoder = this.device.createCommandEncoder();
    // Empty until Task 2 adds the first compute shader.
    encoder.beginComputePass({ timestampWrites }).end();
    this.device.queue.submit([encoder.finish()]);
  }

  /** An empty sandbox holds nothing. Task 2 computes these from the GPU fields. */
  async stats(): Promise<Stats> {
    return { water: 0, sand: 0, maxSpeed: 0, hasNaN: false };
  }
}
