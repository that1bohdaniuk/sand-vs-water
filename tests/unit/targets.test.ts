import { describe, expect, it } from 'vitest';
import { outsideTargets, sourceRate, targetLayout, Targets, waveAt, type TargetSample } from '../../src/game/targets';

const dt = 1 / 60;
const dry: TargetSample = { fieldWetShare: 0, wellLiters: 0, houseDepth: 0 };
/** Feeds the same sample for `seconds`; returns the last states by kind. */
const feed = (targets: Targets, seconds: number, sample: Partial<TargetSample>) => {
  let states = targets.states;
  for (let k = 0; k < Math.round(seconds / dt); k++) states = targets.update({ ...dry, ...sample }, dt);
  return Object.fromEntries(states.map((s) => [s.kind, s]));
};

describe('sourceRate', () => {
  it('runs in three growing waves with lulls between, and not outside the flood', () => {
    expect([10, 55, 70, 120, 140].map(sourceRate)).toEqual([30, 5, 40, 5, 50]);
    expect([-1, 180, 200].map(sourceRate)).toEqual([0, 0, 0]);
  });

  it('says which wave runs and when the next one starts', () => {
    expect(waveAt(10)).toEqual({ wave: 1, lull: false, untilNext: 55 });
    expect(waveAt(55)).toEqual({ wave: 1, lull: true, untilNext: 10 });
    expect(waveAt(140)).toEqual({ wave: 3, lull: false, untilNext: null });
  });
});

describe('Targets', () => {
  it('the field is ruined after 3 s with over half of it wet', () => {
    const t = new Targets();
    expect(feed(t, 2.9, { fieldWetShare: 0.51 }).field.ruined).toBe(false);
    expect(feed(t, 0.1, { fieldWetShare: 0.51 }).field).toEqual({ kind: 'field', damage: 1, ruined: true });
  });

  it('the field survives with less than half of it wet', () => {
    expect(feed(new Targets(), 10, { fieldWetShare: 0.49 }).field).toEqual({ kind: 'field', damage: 0, ruined: false });
  });

  it('drying out before 3 s resets the field and the house', () => {
    const t = new Targets();
    const wet = { fieldWetShare: 0.6, houseDepth: 0.06 };
    expect(feed(t, 2.9, wet).field.damage).toBeGreaterThan(0.9);
    const dried = feed(t, dt, {});
    expect([dried.field.damage, dried.house.damage]).toEqual([0, 0]);
    const again = feed(t, 2.9, wet);
    expect([again.field.ruined, again.house.ruined]).toEqual([false, false]);
  });

  it('the well is ruined at 20 L, the house after 3 s at 5.1 cm', () => {
    const t = new Targets();
    expect(feed(t, 1, { wellLiters: 19.9 }).well.ruined).toBe(false);
    expect(feed(t, dt, { wellLiters: 20 }).well.ruined).toBe(true);
    expect(feed(new Targets(), 5, { houseDepth: 0.049 }).house.ruined).toBe(false);
    const h = new Targets();
    expect(feed(h, 2.9, { houseDepth: 0.051 }).house.ruined).toBe(false);
    expect(feed(h, 0.1, { houseDepth: 0.051 }).house.ruined).toBe(true);
  });

  it('a ruined target stays ruined after the water leaves', () => {
    const t = new Targets();
    feed(t, 4, { fieldWetShare: 1, wellLiters: 30, houseDepth: 0.2 });
    expect(Object.values(feed(t, 5, {})).map((s) => [s.ruined, s.damage])).toEqual([[true, 1], [true, 1], [true, 1]]);
  });
});

describe('where the targets are', () => {
  it('matches the design in metres', () => {
    const { field, well, house } = targetLayout();
    expect([field.x0, field.x1, field.y0, field.y1]).toEqual([0, 2, 13.25, 14.75]);
    expect([well.x, well.y, well.radius]).toEqual([expect.closeTo(4.2, 9), 21, 0.2]);
    expect([house.x0, house.x1, house.y0, house.y1].map((v) => +v.toFixed(6))).toEqual([2.2, 3, 27.6, 28.4]);
  });

  it('a point on a target moves just past its nearest edge; others stay', () => {
    const layout = targetLayout();
    expect(outsideTargets({ x: 3, y: 5 }, layout, 0.05)).toEqual({ x: 3, y: 5 });
    // The field touches the left wall, so the way out is never to the left.
    expect(outsideTargets({ x: 0.1, y: 14 }, layout, 0.05)).toEqual({ x: 0.1, y: expect.closeTo(14.8, 9) });
    const out = outsideTargets({ x: 4.3, y: 21 }, layout, 0.05);
    expect(out.x).toBeCloseTo(4.45, 9);
    expect(outsideTargets({ x: 2.95, y: 28 }, layout, 0.05).x).toBeCloseTo(3.05, 9);
  });
});
