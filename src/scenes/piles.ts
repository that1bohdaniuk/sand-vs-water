import { params } from '../sim/params';
import type { Scene } from '../sim/simulator';

const radius = 14;
const height = 0.3;

/** Saturations shown in the paper's Figure 4, in its order. */
export const figure4Saturations = [0, 0.03, 0.07, 0.25, 0.3, 0.32, 0.35, 0.45];

type Pile = { x: number; y: number; phi: number };

/** Cylinders of sand on flat ground, each soaked to saturation φ = water / (water + sand). */
function cylinders(name: string, list: Pile[]): Scene {
  const at = (x: number, y: number) => list.find((p) => Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) < radius);
  return {
    name,
    sand: (x, y) => (at(x, y) ? height : 0),
    mixed: (x, y) => {
      const pile = at(x, y);
      return pile ? (height * pile.phi) / (1 - pile.phi) : 0;
    },
  };
}

/** One pile in the middle of the sandbox (paper Figure 4, one panel). */
export function piles(phi: number): Scene {
  return cylinders(`pile ${phi}`, [{ x: params.grid / 2, y: params.grid / 2, phi }]);
}

/** The eight piles of Figure 4: top row φ = 0, 0.03, 0.07, 0.25, bottom row 0.30 to 0.45. */
export const figure4: Scene = cylinders(
  'Figure 4 piles',
  figure4Saturations.map((phi, k) => ({ x: 32 + 64 * (k % 4), y: 80 + 96 * Math.floor(k / 4), phi })),
);
