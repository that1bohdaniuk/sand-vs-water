import { cellsPer5cm, gameplay, in5cmCells, params, strip } from '../sim/params';
import { targetLayout } from '../game/targets';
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
 * spots, as in the dam scenes. `x` counts 5 cm cells, so the spots stay put at every quality.
 */
function unevenness(x: number): number {
  return 0.04 * (0.5 * Math.sin(x * 0.173) + 0.3 * Math.sin(x * 0.419 + 1.3) + 0.2 * Math.sin(x * 0.051 + 2.1));
}

/**
 * The game's sandbox: an even bed of wet sand on ground that falls steadily from the top row
 * (y = 0, where the tap is) to the far row, which is open: water reaching it leaves the sandbox.
 * The difficulty sets how far the ground falls. The three targets lie along the way (targets.ts).
 *
 * At the top end is the sluice's chamber, empty behind its gate until its spring runs in the flood
 * (gameplay.chamber*, gate*, spring*). Below it a sand rim across the strip holds a basin of water, and a source pours into it
 * through the flood (gameplay.basin*, rimHeight, wave*Rate): left alone it rises and spills, so the
 * sand team has to raise the rim or lead the water off, and the water team has water to work with.
 * The floors of both start soaked, as sand under standing water is. `basin: false` leaves both
 * out, `sluice: false` the sluice (the basin then starts at the top edge), `targets: false` the targets.
 *
 * Two small patches of the bed are clay (gameplay.clay*).
 *
 * Water soaks into the sand at a limited rate instead of at once (params.soakInstantly), so water
 * runs over the wet sand instead of vanishing into it. Values are read from `gameplay` each time the
 * scene loads, so the debug panel's changes apply on Reset.
 */
export function sandbox(difficulty: Difficulty, { basin = true, targets = true, sluice = true } = {}): Scene {
  const terrain = (_x: number, y: number) => (drops[difficulty]() * (params.gridHeight - 1 - y)) / (params.gridHeight - 1);
  // The first row below the gate.
  const gateRow = () => (basin && sluice ? Math.round(gameplay.chamberLength / params.cellSize) : 0);
  const rimRow = () => gateRow() + Math.round(gameplay.basinLength / params.cellSize);
  const rim = (x: number, y: number) => {
    if (!basin) return 0;
    const fromCrest = Math.max(0, Math.abs(y + 0.5 - rimRow()) * params.cellSize - crestHalfWidth);
    return Math.max(0, gameplay.rimHeight * (1 + unevenness(in5cmCells(x))) - rimSlope * fromCrest);
  };
  const sand = (x: number, y: number) => gameplay.bedDepth + rim(x, y);
  // The lake's level: the lowest point of the rim's crest, less the freeboard.
  const lakeTop = () => terrain(0, rimRow()) + gameplay.bedDepth + gameplay.rimHeight * 0.96 - gameplay.basinFreeboard;
  const water = (x: number, y: number) => (basin && y >= gateRow() && y < rimRow() ? Math.max(0, lakeTop() - terrain(x, y) - sand(x, y)) : 0);
  // Two patches of clay, as deep as the bed: one near the right side, one near the left.
  const clay = (x: number, y: number) => {
    const { claySize: size, clayFromSide: side, clayY1, clayY2 } = gameplay;
    const [px, py] = [(x + 0.5) * params.cellSize, (y + 0.5) * params.cellSize];
    const patch = (left: number, middle: number) => px > left && px < left + size && Math.abs(py - middle) < size / 2;
    return patch(strip.width - side - size, clayY1) || patch(side, clayY2) ? gameplay.bedDepth : 0;
  };
  const phi = () => gameplay.startSaturation;
  return {
    name: `Sandbox: ${difficulty}`,
    terrain,
    sand,
    clay,
    water,
    // φ = mixed / (mixed + sand), so mixed = sand · φ / (1 - φ). Under the lake and in the chamber the sand is full.
    mixed: (x, y) => (water(x, y) > 0 || y < gateRow() ? sand(x, y) : (sand(x, y) * phi()) / (1 - phi())),
    inlet: basin ? { x0: 0, y0: gateRow(), x1: params.gridWidth - 1, y1: gateRow() + 4 * cellsPer5cm() - 1, rate: 0 } : undefined,
    get sluice() {
      if (gateRow() === 0) return undefined;
      return {
        y: gateRow() * params.cellSize,
        top: terrain(0, gateRow()) + gameplay.bedDepth + gameplay.gateHeight,
        // The spring wells up in the chamber's left end.
        spring: { x0: 2 * cellsPer5cm(), y0: 2 * cellsPer5cm(), x1: 8 * cellsPer5cm() - 1, y1: gateRow() - 2 * cellsPer5cm() - 1, rate: 0 },
      };
    },
    drain: true,
    get targets() { return targets ? targetLayout() : undefined; },
    params: { soakInstantly: false },
  };
}
