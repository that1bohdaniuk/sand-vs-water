import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, strips } from './helpers';

// Shared by the tests below, all in metres.
const lib = `
  const L = 0.001;
  const { gameplay: g } = await import('/src/sim/params.ts');
  const { targetLayout } = await import('/src/game/targets.ts');
  const targets = targetLayout();
  const dx = params.cellSize;
  const at = (c) => (c + 0.5) * dx;
  const inRect = (r, x, y) => at(x) > r.x0 && at(x) < r.x1 && at(y) > r.y0 && at(y) < r.y1;
  const inWell = (x, y) => Math.hypot(at(x) - targets.well.x, at(y) - targets.well.y) < targets.well.radius;
  const onTarget = (x, y) => inRect(targets.field, x, y) || inRect(targets.house, x, y) || inWell(x, y);
  const act = (sim, hand, team, a, n = 1) => { for (let k = 0; k < n; k++) { sim.apply(hand, team, a); sim.flushBrushes(); } };
`;

for (const grid of strips) test.describe(gridName(grid), () => {
test.beforeEach(({ page }) => setup(page, grid));

test('water running into the well leaves the grid and is counted there', async ({ page }) => {
  const r = await inPage<{ well: number; removed: number; left: number; goal: number }>(page, `
    ${lib}
    // A pond around the well, on bare ground.
    const sim = makeSim({ targets, water: (x, y) => (Math.hypot(at(x) - targets.well.x, at(y) - targets.well.y) < 0.8 ? 0.1 : 0) });
    const before = (await sim.stats()).water;
    await run(sim, 300);
    let left = 0;
    (await sim.readField('hw')).forEach((d, i) => { if (inWell(i % nx, Math.floor(i / nx))) left = Math.max(left, d); });
    return { well: (await sim.targetSample()).wellLiters, removed: 1000 * (before - (await sim.stats()).water), left, goal: await sim.goalLiters };
  `);
  expect(r.well).toBeGreaterThan(20);
  expect(Math.abs(r.well - r.removed) / r.removed).toBeLessThan(1e-3);
  // What the last step let in is all there is.
  expect(r.left).toBeLessThan(0.02);
  expect(r.goal).toBe(0);
});

test('the sample gives the share of the field under 3 cm or more, and the mean depth on the house', async ({ page }) => {
  const r = await inPage<{ sample: { fieldWetShare: number; houseDepth: number; wellLiters: number }; dry: object }>(page, `
    ${lib}
    // The field: a quarter deep, a quarter too shallow to count, the rest dry. The house: half at 8 cm.
    const mid = (targets.field.y0 + targets.field.y1) / 2;
    const sim = makeSim({ targets, water: (x, y) => {
      if (inRect(targets.field, x, y)) return at(x) < 1 ? (at(y) < mid ? 0.04 : 0.02) : 0;
      if (inRect(targets.house, x, y)) return at(x) < 2.6 ? 0.08 : 0;
      return 0;
    } });
    const sample = await sim.targetSample();
    return { sample, dry: await makeSim({ targets }).targetSample() };
  `);
  expect(r.dry).toEqual({ fieldWetShare: 0, wellLiters: 0, houseDepth: 0, chamberDepth: 0 });
  expect(r.sample.fieldWetShare).toBeCloseTo(0.25, 2);
  expect(r.sample.houseDepth).toBeCloseTo(0.04, 3);
  expect(r.sample.wellLiters).toBe(0);
});

test('no hand action changes the sand on a target, and a ball thrown at one lands beside it', async ({ page }) => {
  const r = await inPage<{ changed: Record<string, number>; besideField: number; thrown: number; lost: number; pushed: number }>(page, `
    ${lib}
    const sand = (x, y) => 0.2 + 0.0005 * y / scale + 0.01 * Math.sin(x / scale);
    const aims = { field: { x: 1, y: 14 }, 'edge of the field': { x: 2, y: 14 }, well: { x: 4.2, y: 21 }, house: { x: 2.6, y: 28 }, 'edge of the house': { x: 2.2, y: 28 } };
    const changed = {};
    let besideField = 0;
    const largest = async (sim, before) => {
      let worst = 0;
      (await sim.readField('hs')).forEach((h, i) => { if (onTarget(i % nx, Math.floor(i / nx))) worst = Math.max(worst, Math.abs(h - before[i])); });
      return worst;
    };
    for (const [name, p] of Object.entries(aims)) {
      const sim = makeSim({ targets, sand });
      const before = await sim.readField('hs');
      for (const kind of ['grab', 'carve', 'pour', 'draw', 'pat', 'shove']) {
        sim.setLoad(0, { sand: 0.02, sandWater: 0, water: 0 });
        const to = { x: p.x + 0.04, y: p.y };
        act(sim, 0, 'sand', { kind, strength: 1, from: p, to, dir: { x: 1, y: 0 }, targetHeight: 0.1 }, 5);
        changed[name + ', ' + kind] = await largest(sim, before);
      }
      if (name === 'edge of the field') {
        const after = await sim.readField('hs');
        after.forEach((h, i) => { besideField = Math.max(besideField, Math.abs(h - before[i])); });
      }
    }
    const sim = makeSim({ targets, sand });
    const before = await sim.readField('hs');
    const total = (await sim.stats()).sand;
    sim.setLoad(1, { sand: 0.02, sandWater: 0, water: 0 });
    // 3 m down the strip from here is the middle of the field.
    act(sim, 1, 'sand', { kind: 'throw', strength: 1, from: { x: 1, y: 11 }, to: { x: 1, y: 11 }, dir: { x: 0, y: 1 } });
    sim.landFlights();
    changed['throw'] = await largest(sim, before);
    const thrown = (await sim.stats()).sand - total;
    const lost = (await sim.loads).reduce((s, l) => s + l.sand, 0);
    // Shoving across the field sets nothing on it moving.
    const still = makeSim({ targets, sand: () => 0.2 });
    act(still, 0, 'sand', { kind: 'shove', strength: 1, from: { x: 1, y: 14 }, to: { x: 1.05, y: 14 }, dir: { x: 1, y: 0 } });
    const pushed = fieldMax((await still.readField('us')).map(Math.abs));
    return { changed, besideField, thrown, lost, pushed };
  `);
  for (const [name, change] of Object.entries(r.changed)) expect.soft(change, name).toBe(0);
  // The brush still works beside the target.
  expect(r.besideField).toBeGreaterThan(1e-3);
  // Summed over the whole strip in 32 bits, 20 L shows to about a tenth of a litre.
  expect(Math.abs(r.thrown - 0.02)).toBeLessThan(2e-4);
  expect(r.lost).toBe(0);
  expect(r.pushed).toBe(0);
});

test('sand sliding onto the field may cover it, and the wet share still counts the water on top', async ({ page }) => {
  const r = await inPage<{ covered: number; share: number; expected: number; hasNaN: boolean }>(page, `
    ${lib}
    const f = targets.field;
    // A steep loose pile above the field, and water poured onto part of it once the pile has slid.
    const sim = makeSim({ targets, sand: (x, y) => (at(x) < 2 && at(y) > f.y0 - 0.6 && at(y) < f.y0 ? 0.6 : 0), params: { cohesion0: 0, friction: 0.2, soakInstantly: false } });
    await run(sim, 180);
    sim.addWater(1 / dx, f.y1 / dx - 6 * scale, 8 * scale, 0.1);
    await run(sim, 5);
    const [hs, hw] = [await sim.readField('hs'), await sim.readField('hw')];
    let covered = 0, wet = 0, cells = 0;
    hs.forEach((s, i) => { if (inRect(f, i % nx, Math.floor(i / nx))) { cells++; if (s > 0.01) covered++; if (hw[i] >= g.fieldDepth) wet++; } });
    const { fieldWetShare } = await sim.targetSample();
    return { covered: covered / cells, share: fieldWetShare, expected: wet / cells, hasNaN: (await sim.stats()).hasNaN };
  `);
  expect(r.hasNaN).toBe(false);
  expect(r.covered).toBeGreaterThan(0.05);
  expect(r.share).toBeGreaterThan(0);
  expect(r.share).toBeLessThan(1);
  expect(r.share).toBeCloseTo(r.expected, 4);
});
});
