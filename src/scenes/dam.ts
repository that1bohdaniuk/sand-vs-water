import { params, type Params } from '../sim/params';
import type { Scene } from '../sim/simulator';

/**
 * Figure 8 of the paper: a reservoir on a shelf, fed by an inlet along the far edge, held back by
 * a sand dam across the whole width. Below the dam the ground slopes down towards the camera.
 * Presets raise the sand-water exchange c_e and the friction μ together, as in the figure.
 */
export type DamPreset = 'low' | 'medium' | 'high';

export const damPresets: Record<DamPreset, Partial<Params>> = {
  low: { exchange: 1e3, friction: 0.3 },
  medium: { exchange: 3e4, friction: 0.6 },
  // High breaks by seepage before a watertight dam would overflow (the dam test checks this).
  high: { exchange: 1.5e5, friction: 1.0 },
};

const shelfEnd = 110;
const shelfHeight = 1.2;
const damCentre = 96;
const damHeight = 0.35;
const crestHalfWidth = 3;
/** Side slope of the dam, metres of height per metre. */
const damSlope = 0.5;
const startLevel = 0.25;

/** First row behind the dam's downstream foot: water past here has got through or over it. */
export const damLine = Math.ceil(damCentre + crestHalfWidth + damHeight / (damSlope * params.cellSize)) + 8;

function ground(_x: number, y: number): number {
  return y < shelfEnd ? shelfHeight : Math.max(0, shelfHeight - (y - shelfEnd) * 0.01);
}

/**
 * A real dam is never perfectly even. A repeatable ±4% wobble along the crest gives the water a
 * few weak spots, so it breaks through in channels as in Figure 8 instead of along a straight line.
 */
function unevenness(x: number): number {
  return 0.04 * (0.5 * Math.sin(x * 0.173) + 0.3 * Math.sin(x * 0.419 + 1.3) + 0.2 * Math.sin(x * 0.051 + 2.1));
}

function damSand(x: number, y: number): number {
  const fromCrest = Math.max(0, Math.abs(y + 0.5 - damCentre) - crestHalfWidth) * params.cellSize;
  return Math.max(0, damHeight * (1 + unevenness(x)) - damSlope * fromCrest);
}

export function dam(preset: DamPreset): Scene {
  return {
    name: `Dam: ${preset}`,
    terrain: ground,
    sand: damSand,
    // The reservoir starts below the crest, against the dam's upstream face.
    water: (x, y) => (y < damCentre ? Math.max(0, startLevel - damSand(x, y)) : 0),
    // 0.2 m³/s was tuned on a 256-cell-wide grid. Scaled by the width, the reservoir rises equally
    // fast on any grid, so the dam seeps and breaks on the same schedule.
    inlet: { x0: 0, y0: 0, x1: params.gridWidth - 1, y1: 3, rate: 0.2 * (params.gridWidth / 256) },
    params: damPresets[preset],
  };
}

/** The same dam made of ground instead of sand: it never leaks, so water only gets past by overflowing. */
export function rigidDam(): Scene {
  const scene = dam('high');
  return { ...scene, name: 'Dam: watertight', terrain: (x, y) => ground(x, y) + damSand(x, y), sand: undefined };
}
