import { test, expect } from '@playwright/test';
import { conservationGrids, gridName, inPage, setup, square } from './helpers';

// Conservation holds on the square grid the physics was tuned on and on the game's strip, at both qualities.
for (const grid of conservationGrids) test.describe(`closed walls, ${gridName(grid)}`, () => {
  test.beforeEach(({ page }) => setup(page, grid));

  test('addWater adds exactly the requested volume, also when it overlaps a corner', async ({ page }) => {
    const volumes = await inPage<number[]>(page, `
      const sim = makeSim({});
      sim.addWater(nx / 2, 100, 6, 0.5);
      const middle = (await sim.stats()).water;
      sim.addWater(0, 0, 6, 0.25);
      return [middle, (await sim.stats()).water];
    `);
    expect(volumes[0]).toBeCloseTo(0.5, 4);
    expect(volumes[1]).toBeCloseTo(0.75, 4);
  });

  test('a closed box keeps its water over 1000 steps of splashing into the walls', async ({ page }) => {
    const r = await inPage<{ before: number; after: number; moved: number }>(page, `
      const sim = makeSim({ water: (x, y) => (x < 60 && y < 90 ? 0.4 : 0) });
      const before = (await sim.stats()).water;
      const start = centre(await sim.readField('hw'));
      await run(sim, 1000);
      const end = centre(await sim.readField('hw'));
      return { before, after: (await sim.stats()).water, moved: Math.hypot(end.x - start.x, end.y - start.y) };
    `);
    expect(r.moved).toBeGreaterThan(30);
    expect(Math.abs(r.after - r.before) / r.before).toBeLessThan(1e-3);
  });

  test('a 100x pour into one cell stays finite and keeps its volume', async ({ page }) => {
    const r = await inPage<{ poured: number; water: number; maxSpeed: number; hasNaN: boolean; limit: number; lowest: number }>(page, `
      const sim = makeSim({});
      const poured = 100 * params.pourPerStep;
      sim.addWater(nx / 2, ny / 2, 0, poured);
      await run(sim, 600);
      const h = await sim.readField('hw');
      const limit = 0.25 * params.cellSize / (params.stepMs / 1000 / params.waterSubsteps);
      return { poured, limit, lowest: h.reduce((a, b) => Math.min(a, b), 0), ...(await sim.stats()) };
    `);
    expect(r.hasNaN).toBe(false);
    expect(r.lowest).toBeGreaterThanOrEqual(0);
    expect(r.maxSpeed).toBeLessThanOrEqual(r.limit + 1e-6);
    expect(Math.abs(r.water - r.poured) / r.poured).toBeLessThan(1e-3);
  });
});

// The rest place things at fixed cells of the square grid.
test.describe('square grid', () => {
  test.beforeEach(({ page }) => setup(page, square));

  test('flat water on flat ground stays still', async ({ page }) => {
    const stats = await inPage<{ maxSpeed: number }>(page, `
      const sim = makeSim({ water: () => 0.2 });
      await run(sim, 1000);
      return sim.stats();
    `);
    expect(stats.maxSpeed).toBeLessThan(1e-4);
  });

  test('a lake on uneven ground, with dry shores, stays still', async ({ page }) => {
    const stats = await inPage<{ maxSpeed: number }>(page, `
      const ground = (x, y) => 0.6 * (((x - 128) / 128) ** 2 + ((y - 128) / 128) ** 2);
      const sim = makeSim({ terrain: ground, water: (x, y) => Math.max(0, 0.3 - ground(x, y)) });
      await run(sim, 500);
      return sim.stats();
    `);
    expect(stats.maxSpeed).toBeLessThan(1e-3);
  });

  test('a ridge holds back the water behind it', async ({ page }) => {
    const beyond = await inPage<number>(page, `
      const sim = makeSim({
        terrain: (x) => (x >= 126 && x < 130 ? 1 : 0),
        water: (x) => (x < 126 ? 0.3 : 0),
      });
      await run(sim, 500);
      const h = await sim.readField('hw');
      return h.reduce((sum, d, i) => sum + (i % nx >= 130 ? d : 0), 0);
    `);
    expect(beyond).toBe(0);
  });

  test('water released at the top of a slope moves downhill', async ({ page }) => {
    const r = await inPage<{ start: number; end: number }>(page, `
      const sim = makeSim({ terrain: (x, y) => (ny - y) * 0.005 });
      sim.addWater(128, 30, 10, 0.3);
      const start = centre(await sim.readField('hw')).y;
      await run(sim, 180);
      return { start, end: centre(await sim.readField('hw')).y };
    `);
    expect(r.end - r.start).toBeGreaterThan(30);
  });

  test('a round blob spreads the same way in every direction', async ({ page }) => {
    const worst = await inPage<number>(page, `
      const sim = makeSim({ water: (x, y) => (Math.hypot(x + 0.5 - nx / 2, y + 0.5 - ny / 2) < 20 ? 0.4 : 0) });
      await run(sim, 300);
      const h = await sim.readField('hw');
      let worst = 0;
      const n = nx;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const d = h[y * n + x];
        worst = Math.max(worst, Math.abs(d - h[y * n + (n - 1 - x)]), Math.abs(d - h[(n - 1 - y) * n + x]), Math.abs(d - h[x * n + y]));
      }
      return worst;
    `);
    expect(worst).toBeLessThan(1e-4);
  });

  test('a fully dry grid produces no NaN', async ({ page }) => {
    const stats = await inPage<object>(page, `
      const sim = makeSim({ terrain: (x, y) => (ny - y) * 0.005 });
      await run(sim, 200);
      return sim.stats();
    `);
    expect(stats).toEqual({ water: 0, sand: 0, maxSpeed: 0, hasNaN: false });
  });


  test('deep water stays still instead of ringing at the speed limit', async ({ page }) => {
    // Explicit gravity waves are only stable while sqrt(g h) dt / dx stays below 1/sqrt(2).
    const speeds = await inPage<number[]>(page, `
      const out = [];
      for (const depth of [1, 2.5, 3.5]) {
        const sim = makeSim({ water: (x, y) => depth + 0.001 * Math.exp(-((x - 128) ** 2 + (y - 128) ** 2) / 50) });
        await run(sim, 600);
        out.push((await sim.stats()).maxSpeed);
      }
      return out;
    `);
    for (const speed of speeds) expect(speed).toBeLessThan(1e-2);
  });
});
