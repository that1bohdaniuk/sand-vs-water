import { gameplay, strip } from '../sim/params';
import type { Vec2 } from './hand';

/** What the simulator measures on the three targets, for `Targets.update`. */
export type TargetSample = {
  /** Share of the field's area under at least `gameplay.fieldDepth` of water, 0 to 1. */
  fieldWetShare: number;
  /** Litres that have run into the well since the round began. */
  wellLiters: number;
  /** Mean depth of the water standing on the house, metres. */
  houseDepth: number;
  /** Mean depth of the water in the sluice's chamber, metres. */
  chamberDepth?: number;
};

/** A target: `damage` runs from 0 (whole) to 1, where it is ruined for the rest of the round. */
export type TargetState = { kind: 'field' | 'well' | 'house'; damage: number; ruined: boolean };

/** Corners of a rectangle on the sandbox, metres. */
export type Rect = { x0: number; y0: number; x1: number; y1: number };

/** Where the targets are, metres. */
export type TargetLayout = { field: Rect; well: { x: number; y: number; radius: number }; house: Rect };

/** Where the targets are with the current gameplay numbers: field on the left side, well near the right, house in the middle. */
export function targetLayout(): TargetLayout {
  const g = gameplay;
  const middle = strip.width / 2;
  return {
    field: { x0: 0, x1: g.fieldWidth, y0: g.fieldY - g.fieldLength / 2, y1: g.fieldY + g.fieldLength / 2 },
    well: { x: strip.width - g.wellFromSide, y: g.wellY, radius: g.wellWidth / 2 },
    house: { x0: middle - g.houseSize / 2, x1: middle + g.houseSize / 2, y0: g.houseY - g.houseSize / 2, y1: g.houseY + g.houseSize / 2 },
  };
}

/** `p`, or the point `margin` metres past the nearest edge of the target it is on. */
export function outsideTargets(p: Vec2, { field, well, house }: TargetLayout, margin: number): Vec2 {
  for (const r of [field, house]) {
    if (p.x < r.x0 || p.x > r.x1 || p.y < r.y0 || p.y > r.y1) continue;
    // Never out through a side of the sandbox. On a tie the way out is down the strip.
    const ways = [
      { d: r.y1 - p.y, to: { x: p.x, y: r.y1 + margin } },
      { d: p.y - r.y0, to: { x: p.x, y: r.y0 - margin } },
      { d: r.x1 - p.x, to: { x: r.x1 + margin, y: p.y } },
      { d: p.x - r.x0, to: { x: r.x0 - margin, y: p.y } },
    ].filter(({ to }) => to.x > 0 && to.x < strip.width && to.y > 0 && to.y < strip.length);
    return ways.reduce((a, b) => (b.d < a.d - 1e-9 ? b : a)).to;
  }
  const [dx, dy] = [p.x - well.x, p.y - well.y];
  const d = Math.hypot(dx, dy);
  if (d > well.radius) return { x: p.x, y: p.y };
  const out = well.radius + margin;
  return d > 1e-9 ? { x: well.x + (dx / d) * out, y: well.y + (dy / d) * out } : { x: well.x, y: well.y + out };
}

/** The three waves' rates, L/s. */
const waveRates = () => [gameplay.wave1Rate, gameplay.wave2Rate, gameplay.wave3Rate];

/**
 * Which wave (1 to 3) `floodTime` seconds into the flood belongs to, whether it is the lull after
 * that wave, and the seconds until the next wave starts (null in the last one).
 */
export function waveAt(floodTime: number): { wave: number; lull: boolean; untilNext: number | null } {
  const cycle = gameplay.waveTime + gameplay.lullTime;
  const k = Math.min(waveRates().length - 1, Math.max(0, Math.floor(floodTime / cycle)));
  const last = k === waveRates().length - 1;
  return { wave: k + 1, lull: !last && floodTime - k * cycle >= gameplay.waveTime, untilNext: last ? null : (k + 1) * cycle - floodTime };
}

/** Litres per second the source pours `floodTime` seconds into the flood: three growing waves with lulls between; 0 outside it. */
export function sourceRate(floodTime: number): number {
  if (floodTime < 0 || floodTime >= gameplay.floodTime) return 0;
  const { wave, lull } = waveAt(floodTime);
  return lull ? gameplay.lullRate : waveRates()[wave - 1];
}

/**
 * Judges the targets from what the simulator measures (design spec, "Targets"). The field and the
 * house are ruined after `gameplay.targetHold` seconds in a row under water, the well once enough
 * has run into it. A ruined target stays ruined.
 */
export class Targets {
  states: TargetState[] = (['field', 'well', 'house'] as const).map((kind) => ({ kind, damage: 0, ruined: false }));

  /** How many are ruined. */
  get ruined(): number {
    return this.states.filter((s) => s.ruined).length;
  }

  /** Advances the damage by `dt` seconds with this on the targets. */
  update(sample: TargetSample, dt: number): TargetState[] {
    const g = gameplay;
    const held = (wet: boolean, before: number) => (wet ? before + dt / g.targetHold : 0);
    this.states = this.states.map((s) => {
      if (s.ruined) return s;
      const damage = s.kind === 'field' ? held(sample.fieldWetShare > g.fieldShare, s.damage)
        : s.kind === 'house' ? held(sample.houseDepth > g.houseDepth, s.damage)
        : sample.wellLiters / g.wellLimit;
      const ruined = damage >= 1 - 1e-6;
      return { kind: s.kind, damage: ruined ? 1 : damage, ruined };
    });
    return this.states;
  }
}
