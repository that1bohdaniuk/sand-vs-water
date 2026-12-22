import { test, expect } from '@playwright/test';
import { conservationGrids, gridName, inPage, setup, square } from './helpers';

// Conservation holds on the square grid the physics was tuned on and on the game's strip, at both qualities.
for (const grid of conservationGrids) test.describe(`closed walls, ${gridName(grid)}`, () => {
  test.beforeEach(({ page }) => setup(page, grid));

  test('addSand adds exactly the requested volume, also in a corner', async ({ page }) => {
    const sand = await inPage<number>(page, `
      const sim = makeSim({});
      sim.addSand(100, 100, 6, 0.5);
      sim.addSand(nx - 1, 0, 6, 0.25);
      return (await sim.stats()).sand;
    `);
    expect(sand).toBeCloseTo(0.75, 4);
  });

  test('sand keeps its volume over 1000 steps of sliding into the walls', async ({ page }) => {
    const r = await inPage<{ before: number; after: number; moved: number }>(page, `
      params.friction = 0.1;
      const sim = makeSim({ sand: (x, y) => (x < 40 && y < 40 ? 0.5 : 0) });
      const before = (await sim.stats()).sand;
      const start = centre(await sim.readField('hs'));
      await run(sim, 1000);
      const end = centre(await sim.readField('hs'));
      return { before, after: (await sim.stats()).sand, moved: Math.hypot(end.x - start.x, end.y - start.y) };
    `);
    expect(r.moved).toBeGreaterThan(10);
    expect(Math.abs(r.after - r.before) / r.before).toBeLessThan(1e-3);
  });

  test('total water is conserved while it soaks into sand', async ({ page }) => {
    const r = await inPage<{ before: number; after: number; soaked: number }>(page, `
      const sim = makeSim({ sand: (x) => (x >= nx / 2 ? 0.2 : 0), water: (x) => (x < nx / 4 ? 0.3 : 0) });
      const before = (await sim.stats()).water;
      await run(sim, 1000);
      return { before, after: (await sim.stats()).water, soaked: volume(await sim.readField('hwMixed')) };
    `);
    expect(r.soaked).toBeGreaterThan(0.05 * r.before);
    expect(Math.abs(r.after - r.before) / r.before).toBeLessThan(1e-3);
  });
});

// The rest place things at fixed cells of the square grid.
test.describe('square grid', () => {
  test.beforeEach(({ page }) => setup(page, square));

  test('after every step, water inside sand never rises above the sand', async ({ page }) => {
    const r = await inPage<{ worst: number; mostMixed: number }>(page, `
      params.friction = 0.2;
      const sim = makeSim({
        sand: (x, y) => Math.max(0, 0.4 - 0.004 * Math.hypot(x - 128, y - 128)),
        water: (x) => (x < 60 ? 0.4 : 0),
      });
      let worst = -Infinity, mostMixed = 0;
      for (let step = 0; step < 200; step++) {
        sim.step();
        const [hs, hm] = await Promise.all([sim.readField('hs'), sim.readField('hwMixed')]);
        for (let i = 0; i < hs.length; i++) {
          worst = Math.max(worst, hm[i] - hs[i]);
          mostMixed = Math.max(mostMixed, hm[i]);
        }
      }
      return { worst, mostMixed };
    `);
    expect(r.mostMixed).toBeGreaterThan(0.01);
    expect(r.worst).toBeLessThanOrEqual(1e-6);
  });

  const cone = `(x, y) => Math.max(0, 0.4 - 0.3 * params.cellSize * Math.hypot(x + 0.5 - nx / 2, y + 0.5 - ny / 2))`;
  const settle = (friction: number) => `
    params.friction = ${friction};
    const sim = makeSim({ sand: ${cone} });
    const before = await sim.readField('hs');
    await run(sim, 300);
    const after = await sim.readField('hs');
    let change = 0;
    for (let i = 0; i < after.length; i++) change = Math.max(change, Math.abs(after[i] - before[i]));
    return { change, peakBefore: fieldMax(before), peakAfter: fieldMax(after) };
  `;

  test('with high friction a low dry mound stays put', async ({ page }) => {
    const r = await inPage<{ change: number }>(page, settle(0.8));
    expect(r.change).toBeLessThan(1e-5);
  });

  test('with low friction a low dry mound spreads', async ({ page }) => {
    const r = await inPage<{ peakBefore: number; peakAfter: number }>(page, settle(0.1));
    expect(r.peakAfter).toBeLessThan(r.peakBefore - 0.05);
  });

  test('a stronger sand-water exchange lets flowing water push loose sand farther', async ({ page }) => {
    const r = await inPage<{ none: number; strong: number }>(page, `
      params.friction = 0.3;
      async function push(exchange) {
        params.exchange = exchange;
        const sim = makeSim({ sand: (x) => (x >= 80 && x < 100 ? 0.1 : 0), water: (x) => (x < 60 ? 0.5 : 0) });
        const start = centre(await sim.readField('hs')).x;
        await run(sim, 300);
        return centre(await sim.readField('hs')).x - start;
      }
      return { none: await push(0), strong: await push(1e5) };
    `);
    // Without drag, the water's weight still nudges the sand a few cells. Drag must clearly dominate:
    // with drag switched off on the sand side the gap is under 1 cell, with it about 29 cells.
    expect(r.strong).toBeGreaterThan(r.none + 20);
  });

  test('deep pure water standing on sand squeezes the sand out from under it', async ({ page }) => {
    const r = await inPage<{ before: number; after: number }>(page, `
      params.friction = 0;
      params.exchange = 0;
      const centred = (x, y) => Math.hypot(x + 0.5 - nx / 2, y + 0.5 - ny / 2) < 20;
      const sim = makeSim({ sand: () => 0.1, water: (x, y) => (centred(x, y) ? 0.6 : 0) });
      const sandUnder = (hs) => hs.reduce((sum, h, i) => sum + (centred(i % nx, Math.floor(i / nx)) ? h : 0), 0);
      const before = sandUnder(await sim.readField('hs'));
      await run(sim, 30);
      return { before, after: sandUnder(await sim.readField('hs')) };
    `);
    expect(r.after).toBeLessThan(0.9 * r.before);
  });

  test('cells without sand next to wet sand produce no NaN, even at extreme settings', async ({ page }) => {
    const r = await inPage<{ hasNaN: boolean; lowest: number }>(page, `
      params.exchange = 1e7;
      params.diffusion = maxDiffusion();
      params.friction = 0;
      const sim = makeSim({ sand: (x, y) => (((x >> 3) + (y >> 3)) % 2 ? 0.3 : 0), water: () => 0.1 });
      sim.addSand(128, 128, 0, 100 * params.pourPerStep);
      sim.addWater(60, 60, 0, 100 * params.pourPerStep);
      await run(sim, 500);
      const fields = await Promise.all(['hs', 'hw', 'hwMixed'].map((f) => sim.readField(f)));
      return { hasNaN: (await sim.stats()).hasNaN, lowest: Math.min(...fields.map((f) => f.reduce((a, b) => Math.min(a, b), 0))) };
    `);
    expect(r.hasNaN).toBe(false);
    expect(r.lowest).toBeGreaterThanOrEqual(0);
  });
});
