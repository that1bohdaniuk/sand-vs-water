import { describe, expect, it } from 'vitest';
import { ballOf, Ghost, soundLevels } from '../../src/game/feel';
import type { Action } from '../../src/game/gesture';
import { gameplay } from '../../src/sim/params';

const L = 0.001;
const empty = { sand: 0, sandWater: 0, water: 0 };
const act = (kind: Action['kind'], strength: number, from = { x: 2, y: 5 }, to = from): Action =>
  ({ kind, strength, from, to, dir: { x: 0, y: 0 } });

describe('ballOf', () => {
  it('knows how much of its sand is clay', () => {
    expect(ballOf({ sand: 10 * L, sandWater: 0, water: 0, clay: 4 * L }, 'sand').clay).toBeCloseTo(0.4);
    expect(ballOf({ sand: 0, sandWater: 0, water: 10 * L, clay: 0 }, 'water').clay).toBe(0);
  });

  it('is a sphere of what the hand holds, so twice the volume is 2^(1/3) the radius', () => {
    const small = ballOf({ sand: 10 * L, sandWater: 0, water: 0 }, 'sand');
    const big = ballOf({ sand: 20 * L, sandWater: 0, water: 0 }, 'sand');
    expect(small.radius).toBeCloseTo(Math.cbrt((3 * 10 * L) / (4 * Math.PI)), 6);
    expect(big.radius / small.radius).toBeCloseTo(Math.cbrt(2), 6);
  });

  it('is nothing when empty, and still shows for a pinch', () => {
    expect(ballOf(empty, 'sand').radius).toBe(0);
    expect(ballOf({ sand: 0.01 * L, sandWater: 0, water: 0 }, 'sand').radius).toBeGreaterThan(0.02);
  });

  it('is full at each team\'s capacity, and not just below it', () => {
    expect(ballOf({ sand: gameplay.sandCarry * L, sandWater: 0, water: 0 }, 'sand').full).toBe(true);
    expect(ballOf({ sand: 0.9 * gameplay.sandCarry * L, sandWater: 0, water: 0 }, 'sand').full).toBe(false);
    expect(ballOf({ sand: 0, sandWater: 0, water: gameplay.waterCarry * L }, 'water').full).toBe(true);
    expect(ballOf({ sand: 0, sandWater: 0, water: gameplay.sandTeamWater * L }, 'sand').full).toBe(true);
    expect(ballOf({ sand: 0, sandWater: 0, water: gameplay.sandTeamWater * L }, 'water').full).toBe(false);
  });

  it('is coloured by its share of sand and wetness, and pours with the pour or draw strength', () => {
    const mixed = ballOf({ sand: 10 * L, sandWater: 2 * L, water: 10 * L }, 'sand', act('pour', 0.4));
    expect(mixed.sandShare).toBeCloseTo(0.5, 6);
    expect(mixed.wetness).toBeCloseTo(0.5, 6);
    expect(mixed.pouring).toBeCloseTo(0.4, 6);
    expect(ballOf({ sand: 10 * L, sandWater: 0, water: 0 }, 'sand', act('draw', 1)).pouring).toBe(1);
    expect(ballOf({ sand: 10 * L, sandWater: 0, water: 0 }, 'sand', act('grab', 1)).pouring).toBe(0);
  });
});

describe('Ghost', () => {
  const sand = { sand: 10 * L, sandWater: 0, water: 0 };

  it('hovers under the tip with sand in hand, and shows nothing with an empty hand', () => {
    const g = new Ghost();
    const shape = g.update(act('idle', 0), sand, { x: 1, y: 1 });
    expect(shape?.segments).toEqual([[{ x: 1, y: 1 }, { x: 1, y: 1 }]]);
    expect(shape?.halfWidth).toBeCloseTo(gameplay.brushRadius, 9);
    expect(g.update(act('idle', 0), empty, { x: 1, y: 1 })).toBeNull();
    expect(g.update(act('grab', 1), sand, { x: 1, y: 1 })).toBeNull();
  });

  it('follows a drawn stroke as a ridge as wide as the one it builds, keeping the last 16 segments', () => {
    const g = new Ghost();
    let shape = null;
    for (let k = 0; k < 100; k++) {
      const from = { x: 1, y: 1 + 0.05 * k };
      const to = { x: 1, y: 1 + 0.05 * (k + 1) };
      shape = g.update(act('draw', 1, from, to), sand, to);
    }
    expect(shape!.segments.length).toBe(16);
    expect(shape!.halfWidth).toBeCloseTo(gameplay.ridgeWidth / 2, 9);
    // It ends at the tip, and its points are about ghostSpacing apart.
    expect(shape!.segments[15][1]).toEqual({ x: 1, y: 1 + 0.05 * 100 });
    const [a, b] = shape!.segments[5];
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThanOrEqual(gameplay.ghostSpacing - 1e-9);
    // A new stroke starts a new ghost.
    expect(g.update(act('idle', 0), sand, { x: 3, y: 3 })!.segments).toHaveLength(1);
  });

  it('is water coloured when the hand will pour water', () => {
    const g = new Ghost();
    expect(g.update(act('pour', 1), { sand: 0, sandWater: 0, water: 5 * L }, { x: 1, y: 1 })!.water).toBe(true);
  });
});

describe('soundLevels', () => {
  const ball = ballOf({ sand: 10 * L, sandWater: 0, water: 0 }, 'sand');

  it('is silent when idle', () => {
    const s = soundLevels(act('idle', 0), ball, 'sand');
    expect([s.grab.gain, s.carve.gain, s.pour.gain]).toEqual([0, 0, 0]);
  });

  it('plays one voice per action, louder and higher with strength', () => {
    const soft = soundLevels(act('carve', 0.1), ball, 'sand');
    const hard = soundLevels(act('carve', 1), ball, 'sand');
    expect(hard.carve.gain).toBeGreaterThan(soft.carve.gain);
    expect(hard.carve.pitch).toBeGreaterThan(soft.carve.pitch);
    expect(hard.grab.gain + hard.pour.gain).toBe(0);
    expect(soundLevels(act('grab', 1), ball, 'sand').grab.gain).toBeGreaterThan(0);
    expect(soundLevels(act('pour', 1), ball, 'sand').pour.gain).toBeGreaterThan(0);
  });

  it('stops grabbing when the ball is full, and pours nothing from an empty hand', () => {
    const full = ballOf({ sand: gameplay.sandCarry * L, sandWater: 0, water: 0 }, 'sand');
    expect(soundLevels(act('grab', 1), full, 'sand').grab.gain).toBe(0);
    expect(soundLevels(act('pour', 1), ballOf(empty, 'sand'), 'sand').pour.gain).toBe(0);
  });

  it('sounds like water when pouring water, even from the sand hand', () => {
    const water = ballOf({ sand: 0, sandWater: 0, water: 3 * L }, 'sand');
    expect(soundLevels(act('pour', 1), water, 'sand').water).toBe(true);
    expect(soundLevels(act('pour', 1), ball, 'water').water).toBe(false);
  });
});
