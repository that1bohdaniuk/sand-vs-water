/** Up to this many passes are timed per frame. */
const SLOTS = 512;

/**
 * Measures how long GPU passes take, summed by name, without making a frame wait for the answer.
 * A name may be used by many passes per frame; their times add up.
 */
export class PassTimer {
  private readonly querySet?: GPUQuerySet;
  private readonly resolveBuffer?: GPUBuffer;
  private readonly readBuffer?: GPUBuffer;
  /** Names of the slots used this frame, in order. */
  private slots: string[] = [];
  private busy = false;
  private totals = new Map<string, number>();
  /** Per name, how many measured frames included it. */
  private frames = new Map<string, number>();

  constructor(private readonly device: GPUDevice) {
    if (!device.features.has('timestamp-query')) return;
    this.querySet = device.createQuerySet({ type: 'timestamp', count: SLOTS * 2 });
    this.resolveBuffer = device.createBuffer({ size: SLOTS * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.readBuffer = device.createBuffer({ size: SLOTS * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  }

  get supported(): boolean {
    return this.querySet !== undefined;
  }

  /** Pass this to beginComputePass / beginRenderPass. */
  writes = (name: string): GPUComputePassTimestampWrites | undefined => {
    if (!this.querySet || this.busy || this.slots.length >= SLOTS) return undefined;
    const i = this.slots.length * 2;
    this.slots.push(name);
    return { querySet: this.querySet, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1 };
  };

  /** Call once at the end of a frame. */
  collect(): void {
    const names = this.slots;
    this.slots = [];
    const { querySet, resolveBuffer, readBuffer } = this;
    if (!querySet || !resolveBuffer || !readBuffer || this.busy || names.length === 0) return;

    const encoder = this.device.createCommandEncoder();
    encoder.resolveQuerySet(querySet, 0, names.length * 2, resolveBuffer, 0);
    encoder.copyBufferToBuffer(resolveBuffer, 0, readBuffer, 0, names.length * 16);
    this.device.queue.submit([encoder.finish()]);

    this.busy = true;
    readBuffer.mapAsync(GPUMapMode.READ, 0, names.length * 16).then(() => {
      const times = new BigUint64Array(readBuffer.getMappedRange(0, names.length * 16));
      names.forEach((name, k) => {
        const ms = Number(times[2 * k + 1] - times[2 * k]) / 1e6;
        this.totals.set(name, (this.totals.get(name) ?? 0) + ms);
      });
      for (const name of new Set(names)) this.frames.set(name, (this.frames.get(name) ?? 0) + 1);
      readBuffer.unmap();
      this.busy = false;
    }, () => {
      // Device lost. The error screen already says so.
    });
  }

  /** Average milliseconds per frame that measured each name, since the last call; then starts over. */
  takeAverages(): Map<string, number> {
    const averages = new Map([...this.totals].map(([name, total]) => [name, total / (this.frames.get(name) ?? 1)]));
    this.totals = new Map();
    this.frames = new Map();
    return averages;
  }
}
