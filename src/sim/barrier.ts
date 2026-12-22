import type { Vec2 } from '../game/hand';

/**
 * The cell faces a thin wall from `from` to `to` (metres) blocks on a grid of `width` x `height`
 * cells of `dx` metres: cell index * 2 for its east face, plus 1 for its south face. A face is
 * blocked when the wall crosses the line between the centres of the two cells it lies between. Any
 * way from cell to cell past the wall crosses it on such a line, so the staircase has no leaks at
 * its corners, at any angle.
 */
export function blockedFaces(from: Vec2, to: Vec2, width: number, height: number, dx: number): number[] {
  const [wx, wy] = [to.x - from.x, to.y - from.y];
  const length2 = wx * wx + wy * wy;
  if (length2 === 0) return [];
  // Which side of the wall's line a cell's centre is on (sign), and by how much. Always worked out from
  // the cell's own numbers, so a centre right on the line is on the same side for all its faces.
  const side = (x: number, y: number) => wx * ((y + 0.5) * dx - from.y) - wy * ((x + 0.5) * dx - from.x);
  const low = (a: number, b: number) => Math.max(0, Math.floor(Math.min(a, b) / dx) - 1);
  const high = (a: number, b: number, n: number) => Math.min(n - 1, Math.floor(Math.max(a, b) / dx) + 1);
  const faces: number[] = [];
  for (let y = low(from.y, to.y); y <= high(from.y, to.y, height); y++) {
    for (let x = low(from.x, to.x); x <= high(from.x, to.x, width); x++) {
      const a = side(x, y);
      for (const axis of [0, 1]) {
        if (axis === 0 ? x === width - 1 : y === height - 1) continue;
        const b = side(x + 1 - axis, y + axis);
        if (a >= 0 === b >= 0) continue;
        const t = a / (a - b);
        const [px, py] = [(x + 0.5 + (1 - axis) * t) * dx, (y + 0.5 + axis * t) * dx];
        const along = ((px - from.x) * wx + (py - from.y) * wy) / length2;
        if (along >= 0 && along <= 1) faces.push(2 * (y * width + x) + axis);
      }
    }
  }
  return faces;
}
