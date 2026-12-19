import { gameplay, params } from '../sim/params';
import type { Scene } from '../sim/simulator';

export type Difficulty = 'easy' | 'normal' | 'hard';

const drops: Record<Difficulty, () => number> = {
  easy: () => gameplay.dropEasy,
  normal: () => gameplay.dropNormal,
  hard: () => gameplay.dropHard,
};

/** Side slope of the basin's rim, metres of height per metre, and half the width of its crest, metres. */
const rimSlope = 0.5;
const crestHalfWidth = 0.15;

/**
 * A rim is never perfectly even. A repeatable ±4% wobble along it gives the water a few weak
 * spots, as in the dam scenes.
 */
function unevenness(cell: number): number {
  // Tuned on 5 cm cells; measured in those, the wobble keeps its shape at any resolution.
  const x = (cell * params.cellSize) / 0.05;
  return 0.04 * (0.5 * Math.sin(x * 0.173) + 0.3 * Math.sin(x * 0.419 + 1.3) + 0.2 * Math.sin(x * 0.051 + 2.1));
}

/**
 * The game's sandbox: an even bed of wet sand on ground that falls steadily from the top row
 * (y = 0, where the tap is) to the far row, which is open: water reaching it leaves the sandbox
 * and counts towards the water team's goal. The difficulty sets how far the ground falls.
 *
 * At the top end a sand rim across the strip holds a basin of water, and a source pours into it
 * the whole round (gameplay.basin*, rimHeight, sourceRate): left alone it rises and spills, so the
 * sand team has to raise the rim or lead the water off, and the water team has water to work with.
 * The basin's floor starts soaked, as sand under standing water is. `basin: false` leaves it out.
 *
 * Water soaks into the sand at a limited rate instead of at once (params.soakInstantly), so water
 * runs over the wet sand instead of vanishing into it. Values are read from `gameplay` each time the
 * scene loads, so the debug panel's changes apply on Reset.
 */
export function sandbox(difficulty: Difficulty, { basin = true } = {}): Scene {
  const terrain = (_x: number, y: number) => (drops[difficulty]() * (params.gridHeight - 1 - y)) / (params.gridHeight - 1);
  const rimRow = () => Math.round(gameplay.basinLength / params.cellSize);
  const rim = (x: number, y: number) => {
    if (!basin) return 0;
    const fromCrest = Math.max(0, Math.abs(y + 0.5 - rimRow()) * params.cellSize - crestHalfWidth);
    return Math.max(0, gameplay.rimHeight * (1 + unevenness(x)) - rimSlope * fromCrest);
  };
  const sand = (x: number, y: number) => gameplay.bedDepth + rim(x, y);
  // The lake's level: the lowest point of the rim's crest, less the freeboard.
  const lakeTop = () => terrain(0, rimRow()) + gameplay.bedDepth + gameplay.rimHeight * 0.96 - gameplay.basinFreeboard;
  const water = (x: number, y: number) => (basin && y < rimRow() ? Math.max(0, lakeTop() - terrain(x, y) - sand(x, y)) : 0);
  const phi = () => gameplay.startSaturation;
  return {
    name: `Sandbox: ${difficulty}`,
    terrain,
    sand,
    water,
    // φ = mixed / (mixed + sand), so mixed = sand · φ / (1 - φ). Under the lake the sand is full.
    mixed: (x, y) => (water(x, y) > 0 ? sand(x, y) : (sand(x, y) * phi()) / (1 - phi())),
    inlet: basin ? { x0: 0, y0: 0, x1: params.gridWidth - 1, y1: 3, rate: gameplay.sourceRate / 1000 } : undefined,
    drain: true,
    params: { soakInstantly: false },
  };
}
