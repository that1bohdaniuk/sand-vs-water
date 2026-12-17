/** Measures how long named GPU passes take, without making the frame wait for the answer. */
export class PassTimer<Name extends string> {
  /** Latest measured milliseconds per pass. Empty if the GPU can't measure. */
  readonly ms: Partial<Record<Name, number>> = {};

  private readonly querySet?: GPUQuerySet;
  private readonly resolveBuffer?: GPUBuffer;
  private readonly readBuffer?: GPUBuffer;
  private readonly measured = new Set<Name>();
  private busy = false;

  constructor(private readonly device: GPUDevice, private readonly names: readonly Name[]) {
    if (!device.features.has('timestamp-query')) return;
    const count = names.length * 2;
    this.querySet = device.createQuerySet({ type: 'timestamp', count });
    this.resolveBuffer = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.readBuffer = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  }

  get supported(): boolean {
    return this.querySet !== undefined;
  }

  /** Pass this to beginComputePass / beginRenderPass. */
  writes(name: Name): GPUComputePassTimestampWrites | undefined {
    if (!this.querySet) return undefined;
    this.measured.add(name);
    const i = this.names.indexOf(name) * 2;
    return { querySet: this.querySet, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1 };
  }

  /** Call once at the end of a frame. */
  collect(): void {
    const measured = [...this.measured];
    this.measured.clear();
    const { querySet, resolveBuffer, readBuffer } = this;
    if (!querySet || !resolveBuffer || !readBuffer || this.busy) return;

    const encoder = this.device.createCommandEncoder();
    encoder.resolveQuerySet(querySet, 0, querySet.count, resolveBuffer, 0);
    encoder.copyBufferToBuffer(resolveBuffer, 0, readBuffer, 0, readBuffer.size);
    this.device.queue.submit([encoder.finish()]);

    this.busy = true;
    readBuffer.mapAsync(GPUMapMode.READ).then(() => {
      const times = new BigUint64Array(readBuffer.getMappedRange());
      for (const name of measured) {
        const i = this.names.indexOf(name) * 2;
        this.ms[name] = Number(times[i + 1] - times[i]) / 1e6;
      }
      readBuffer.unmap();
      this.busy = false;
    }, () => {
      // Device lost. The error screen already says so.
    });
  }
}
