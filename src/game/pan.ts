import { gameplay, params } from '../sim/params';

/**
 * Where along the strip the camera looks, in metres from the top end. It stays still while the
 * pointer is in the middle of the view, and scrolls only while the pointer is in the band at the
 * top or bottom edge (gameplay.cameraPanZone): towards the tap at the top, the far end at the
 * bottom, faster the closer the pointer is to the edge.
 */
export class PanCamera {
  constructor(public y: number) {}

  /** `pointerY` is the pointer's height on the view, -1 (bottom) to 1 (top), or null when it is off the view. */
  update(pointerY: number | null, dt: number): void {
    if (pointerY === null) return;
    const inner = 1 - 2 * gameplay.cameraPanZone;
    const depth = Math.min(1, (Math.abs(pointerY) - inner) / (1 - inner));
    if (depth <= 0) return;
    // Up on the screen is towards the tap, where y is smaller.
    const length = params.gridHeight * params.cellSize;
    const margin = gameplay.cameraEndMargin;
    this.y = Math.min(length - margin, Math.max(margin, this.y - Math.sign(pointerY) * depth * gameplay.cameraPanSpeed * dt));
  }
}
