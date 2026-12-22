import { cellsPer5cm, params } from '../sim/params';
import type { Scene } from '../sim/simulator';

/** Radius of a pile and the distance between rows of them, in 5 cm cells. */
const radius = 14;
const rowSpacing = 64;
const height = 0.3;

/** Saturations shown in the paper's Figure 4, in its order. */
export const figure4Saturations = [0, 0.03, 0.07, 0.25, 0.3, 0.32, 0.35, 0.45];

type Pile = { x: number; y: number; phi: number };

/** Cylinders of sand on flat ground, each soaked to saturation φ = water / (water + sand). */
function cylinders(name: string, list: Pile[]): Scene {
  const at = (x: number, y: number) => list.find((p) => Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) < radius * cellsPer5cm());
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
  return cylinders(`pile ${phi}`, [{ x: params.gridWidth / 2, y: params.gridHeight / 2, phi }]);
}

/**
 * The eight piles of Figure 4, two abreast down the middle of the strip, in the figure's reading
 * order: φ = 0 and 0.03 first, 0.45 last.
 */
export const figure4 = (): Scene => cylinders(
  'Figure 4 piles',
  figure4Saturations.map((phi, k) => ({
    x: params.gridWidth * (0.25 + 0.5 * (k % 2)),
    y: params.gridHeight / 2 + rowSpacing * cellsPer5cm() * (Math.floor(k / 2) - 1.5),
    phi,
  })),
);
