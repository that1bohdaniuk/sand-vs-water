import { test, expect } from '@playwright/test';
import { conservationGrids, gridName, inPage, setup, square } from './helpers';

// Conservation holds on the square grid the physics was tuned on and on the game's strip, at both qualities.
for (const grid of conservationGrids) test.describe(`closed walls, ${gridName(grid)}`, () => {
  test.beforeEach(({ page }) => setup(page, grid));

  test('a sandbox at rest stops simulating, and keeps its water and sand', async ({ page }) => {
    const r = await inPage<{ before: number; quiet: number; water: number[]; sand: number[] }>(page, `
      params.skipIdleTiles = true;
      // A dry sand disc that slumps and stops, and a lake already at rest in a pit.
      const pit = (x, y) => Math.hypot(x - nx * 0.75, y - ny / 2) < 30 * scale;
      const sim = makeSim({
        terrain: (x, y) => (pit(x, y) ? 0 : 0.3),
        sand: (x, y) => (Math.hypot(x - nx / 4, y - ny / 2) < 20 * scale ? 0.1 : 0),
        water: (x, y) => (pit(x, y) ? 0.2 : 0),
      });
      const start = await sim.stats();
      const before = await sim.activeTiles();
      await run(sim, 1500);
      const end = await sim.stats();
      return { before, quiet: await sim.activeTiles(), water: [start.water, end.water], sand: [start.sand, end.sand] };
    `);
    expect(r.before).toBe((grid.width / 8) * (grid.height / 8));
    expect(r.quiet).toBeLessThan(0.1 * r.before);
    expect(Math.abs(r.water[1] - r.water[0]) / r.water[0]).toBeLessThan(1e-3);
    expect(Math.abs(r.sand[1] - r.sand[0]) / r.sand[0]).toBeLessThan(1e-3);
  });

  // A coarse idle threshold lets slowly flowing water fall asleep right next to fast water,
  // which exposes anything that leaks across the border or forgets what a sleeping tile held.
  const slowAndFast = `
    params.idleSpeed = 0.05;
    const sim = makeSim({
      terrain: (x, y) => (ny - y) * 0.0004 / scale,
      water: () => 0.05,
      sand: (x, y) => (Math.hypot(x - nx / 2, y - ny * 0.7) < 25 * scale ? 0.15 : 0),
    });
  `;

  test('water is conserved across the border between sleeping and simulated tiles', async ({ page }) => {
    const r = await inPage<{ before: number; after: number; active: number }>(page, `
      ${slowAndFast}
      const before = (await sim.stats()).water;
      let active = 0;
      for (let k = 0; k < 600; k++) {
        sim.addWater(nx / 4, 40 * scale, 4 * scale, params.pourPerStep);
        sim.step();
        // Early on, before the water has reached across the smallest grid.
        if (k === 120) active = await sim.activeTiles();
      }
      return { before: before + 600 * params.pourPerStep, after: (await sim.stats()).water, active };
    `);
    expect(r.active).toBeGreaterThan(0);
    expect(r.active).toBeLessThan((grid.width / 8) * (grid.height / 8));
    expect(Math.abs(r.after - r.before) / r.before).toBeLessThan(1e-5);
  });
});

// The rest place things at fixed cells of the square grid.
test.describe('square grid', () => {
  test.beforeEach(({ page }) => setup(page, square));

  const busy = `{
    terrain: (x, y) => (ny - y) * 0.004,
    sand: (x, y) => (Math.hypot(x - 128, y - 150) < 30 ? 0.2 : 0),
    water: (x, y) => (y < 60 && x > 60 && x < 200 ? 0.2 : 0),
  }`;

  const compare = (scene: string) => `
    const runs = [];
    for (const skip of [false, true]) {
      params.skipIdleTiles = skip;
      const sim = makeSim(${scene});
      await run(sim, 300);
      runs.push({ stats: await sim.stats(), hw: await sim.readField('hw'), hs: await sim.readField('hs') });
    }
    let water = 0;
    for (let i = 0; i < runs[0].hw.length; i++) water = Math.max(water, Math.abs(runs[0].hw[i] - runs[1].hw[i]));
    const moved = (f) => Math.hypot(centre(runs[0][f]).x - centre(runs[1][f]).x, centre(runs[0][f]).y - centre(runs[1][f]).y);
    return {
      water, totals: [runs[0].stats.water, runs[1].stats.water, runs[0].stats.sand, runs[1].stats.sand],
      waterCentre: moved('hw'), sandCentre: runs[0].stats.sand ? moved('hs') : 0,
    };
  `;
  type Comparison = { water: number; totals: number[]; waterCentre: number; sandCentre: number };

  test('skipping idle tiles changes nothing when only water moves', async ({ page }) => {
    const r = await inPage<Comparison>(page, compare(`{
      terrain: (x, y) => (ny - y) * 0.004 + 0.2 * Math.exp(-((x - 128) ** 2 + (y - 128) ** 2) / 400),
      water: (x, y) => (y < 60 && x > 60 && x < 200 ? 0.2 : 0),
    }`));
    expect(r.water).toBeLessThan(1e-6);
  });

  test('skipping idle tiles keeps the same totals and overall outcome with sand', async ({ page }) => {
    // Resting sand differs a little: without skipping, Algorithm 1 keeps updating its deformation
    // with the velocity from before friction stops it; skipping freezes it. Local details then
    // diverge once water arrives, but nothing appears or vanishes and the outcome is the same.
    const r = await inPage<Comparison>(page, compare(busy));
    expect(r.totals[1]).toBeCloseTo(r.totals[0], 4);
    expect(r.totals[3]).toBeCloseTo(r.totals[2], 4);
    expect(r.waterCentre).toBeLessThan(0.5);
    expect(r.sandCentre).toBeLessThan(0.5);
  });

  test('pouring into a sandbox at rest wakes it up', async ({ page }) => {
    const r = await inPage<{ quiet: number; peak: number }>(page, `
      params.skipIdleTiles = true;
      const sim = makeSim({});
      await run(sim, 120);
      const quiet = await sim.activeTiles();
      sim.addWater(128, 128, 4, 0.5);
      await run(sim, 120);
      return { quiet, peak: fieldMax(await sim.readField('hw')) };
    `);
    expect(r.quiet).toBe(0);
    // Poured as a 4-cell disc it starts about 3.2 m deep; it must have spread out.
    expect(r.peak).toBeLessThan(0.5);
  });

  test('waking the sandbox after a parameter change lets resting sand move again', async ({ page }) => {
    const r = await inPage<{ quiet: number; peakBefore: number; peakAfter: number }>(page, `
      params.skipIdleTiles = true;
      params.friction = 0.8;
      const cone = (x, y) => Math.max(0, 0.4 - 0.3 * params.cellSize * Math.hypot(x + 0.5 - nx / 2, y + 0.5 - ny / 2));
      const sim = makeSim({ sand: cone });
      await run(sim, 120);
      const quiet = await sim.activeTiles();
      const peakBefore = fieldMax(await sim.readField('hs'));
      params.friction = 0.05;
      params.cohesion0 = 0;
      sim.wake();
      await run(sim, 300);
      return { quiet, peakBefore, peakAfter: fieldMax(await sim.readField('hs')) };
    `);
    expect(r.quiet).toBe(0);
    expect(r.peakAfter).toBeLessThan(r.peakBefore - 0.05);
  });

  test('a sleeping tile keeps every value exactly', async ({ page }) => {
    const r = await inPage<{ sleeping: number; moving: number; deformed: number; changed: string[] }>(page, `
      // Ripples in a basin of shallow water, and a dry sand cone resting on a shelf beside it.
      // Both move slower than idleSpeed and fall asleep with their speeds and deformation stored.
      params.idleSpeed = 0.05;
      const basin = (x) => x < 100;
      const sim = makeSim({
        terrain: (x) => (basin(x) ? 0 : 0.1),
        water: (x, y) => (basin(x) ? 0.05 + 0.002 * Math.exp(-((x - 60) ** 2 + (y - 60) ** 2) / 200) : 0),
        sand: (x, y) => Math.max(0, 0.3 - 0.3 * params.cellSize * Math.hypot(x + 0.5 - 180, y + 0.5 - 150)),
      });
      await run(sim, 200);
      const names = ['hw', 'hs', 'hwMixed', 'uw', 'vw', 'uwMixed', 'vwMixed', 'us', 'vs', 'theta', 'Pxx', 'Pxy', 'Pyy'];
      const before = {};
      for (const f of names) before[f] = await sim.readField(f);
      const awake = new Uint8Array(1024);
      for (let k = 0; k < 10; k++) {
        sim.step();
        new Uint32Array((await sim['readBuffer'](sim.fields.active)).buffer).forEach((on, t) => { if (on) awake[t] = 1; });
      }
      const asleep = (i) => !awake[Math.floor(Math.floor(i / nx) / 8) * (nx / 8) + Math.floor((i % nx) / 8)];
      let moving = 0, deformed = 0;
      before.vw.forEach((v, i) => { if (asleep(i) && Math.abs(v) > 1e-4) moving++; });
      before.Pxx.forEach((p, i) => { if (asleep(i) && before.hs[i] > 0.01 && p !== 1) deformed++; });
      const changed = [];
      for (const f of names) {
        const after = await sim.readField(f);
        if (after.some((v, i) => asleep(i) && v !== before[f][i])) changed.push(f);
      }
      return { sleeping: awake.length - awake.reduce((a, b) => a + b, 0), moving, deformed, changed };
    `);
    expect(r.sleeping).toBeGreaterThan(500);
    expect(r.moving).toBeGreaterThan(1000);
    expect(r.deformed).toBeGreaterThan(100);
    expect(r.changed).toEqual([]);
  });
});
