import { gameplay, params } from '../sim/params';

/**
 * Where the camera looks on the sandbox, in metres: x across, y along from the top end. It stays
 * still while the pointer is in the middle of the view, and scrolls only while the pointer is in
 * a band along an edge (gameplay.cameraPanZone): up towards the tap, down towards the far end,
 * left and right across, faster the closer the pointer is to the edge.
 */
export class PanCamera {
  constructor(public x: number, public y: number) {}

  /** `pointer` is where the pointer is on the view, -1 to 1 each way (y up), or null when it is off the view. */
  update(pointer: [number, number] | null, dt: number): void {
    if (!pointer) return;
    const step = gameplay.cameraPanSpeed * dt;
    const margin = gameplay.cameraEndMargin;
    const width = params.gridWidth * params.cellSize;
    const length = params.gridHeight * params.cellSize;
    const clamp = (v: number, high: number) => Math.min(Math.max(margin, high - margin), Math.max(margin, v));
    this.x = clamp(this.x + Math.sign(pointer[0]) * depth(pointer[0]) * step, width);
    // Up on the screen is towards the tap, where y is smaller.
    this.y = clamp(this.y - Math.sign(pointer[1]) * depth(pointer[1]) * step, length);
  }
}

/** How far into an edge band a screen coordinate is: 0 inside the middle, 1 at the edge. */
function depth(screen: number): number {
  const inner = 1 - 2 * gameplay.cameraPanZone;
  return Math.max(0, Math.min(1, (Math.abs(screen) - inner) / (1 - inner)));
}
