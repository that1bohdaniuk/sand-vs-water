import type { Scene } from '../sim/simulator';
import { params } from '../sim/params';

const bump = (x: number, y: number, cx: number, cy: number) =>
  0.35 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 18 ** 2);

/** A hillside falling towards the camera into a flat pool area, with two mounds in the way. */
export function slopeHeight(x: number, y: number): number {
  const n = params.grid;
  const ramp = 1.5 * Math.max(0, 0.75 - y / n) / 0.75;
  const valley = 0.25 * ((x - n / 2) / (n / 2)) ** 2;
  return ramp + valley + bump(x, y, 95, 105) + bump(x, y, 165, 150);
}

export const slope: Scene = { name: 'slope', terrain: slopeHeight };
