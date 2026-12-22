import type { Scene } from '../sim/simulator';
import { cellsPer5cm, params } from '../sim/params';

const bump = (x: number, y: number, cx: number, cy: number) =>
  0.35 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (18 * cellsPer5cm()) ** 2);

/** A hillside falling towards the camera into a flat pool area, with two mounds in the way. */
export function slopeHeight(x: number, y: number): number {
  const width = params.gridWidth;
  const length = params.gridHeight;
  const ramp = 1.5 * Math.max(0, 0.75 - y / length) / 0.75;
  const valley = 0.25 * ((x - width / 2) / (width / 2)) ** 2;
  return ramp + valley + bump(x, y, 0.37 * width, 0.41 * length) + bump(x, y, 0.645 * width, 0.586 * length);
}

export const slope: Scene = { name: 'slope', terrain: slopeHeight };
