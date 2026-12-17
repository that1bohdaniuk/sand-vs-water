import { test, expect, type Page } from '@playwright/test';

// The helpers below live in the browser page, next to the real GPU.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const { Simulator } = await import('/src/sim/simulator.ts');
    const { params } = await import('/src/sim/params.ts');
    const device = await initGPU();
    const n = params.grid;
    Object.assign(window, {
      n,
      params,
      makeSim(scene: object) {
        const sim = new Simulator(device);
        sim.load({ name: 'test', ...scene });
        return sim;
      },
      async run(sim: { step(): void }, steps: number) {
        for (let i = 0; i < steps; i++) {
          sim.step();
          if (i % 100 === 99) await device.queue.onSubmittedWorkDone();
        }
      },
      /** Average position of the water, in cells. */
      centre(h: Float32Array) {
        let x = 0, y = 0, total = 0;
        h.forEach((d, i) => { x += d * (i % n); y += d * Math.floor(i / n); total += d; });
        return { x: x / total, y: y / total };
      },
    });
  });
});

const inPage = <T>(page: Page, body: string) => page.evaluate(`(async () => { ${body} })()`) as Promise<T>;

test('addWater adds exactly the requested volume, also when it overlaps a corner', async ({ page }) => {
  const volumes = await inPage<number[]>(page, `
    const sim = makeSim({});
    sim.addWater(100, 100, 6, 0.5);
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
    return { before, after: (await sim.stats()).water, moved: end.x - start.x };
  `);
  expect(r.moved).toBeGreaterThan(30);
  expect(Math.abs(r.after - r.before) / r.before).toBeLessThan(1e-3);
});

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
    return h.reduce((sum, d, i) => sum + (i % n >= 130 ? d : 0), 0);
  `);
  expect(beyond).toBe(0);
});

test('water released at the top of a slope moves downhill', async ({ page }) => {
  const r = await inPage<{ start: number; end: number }>(page, `
    const sim = makeSim({ terrain: (x, y) => (n - y) * 0.005 });
    sim.addWater(128, 30, 10, 0.3);
    const start = centre(await sim.readField('hw')).y;
    await run(sim, 180);
    return { start, end: centre(await sim.readField('hw')).y };
  `);
  expect(r.end - r.start).toBeGreaterThan(30);
});

test('a round blob spreads the same way in every direction', async ({ page }) => {
  const worst = await inPage<number>(page, `
    const sim = makeSim({ water: (x, y) => (Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) < 20 ? 0.4 : 0) });
    await run(sim, 300);
    const h = await sim.readField('hw');
    let worst = 0;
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
    const sim = makeSim({ terrain: (x, y) => (n - y) * 0.005 });
    await run(sim, 200);
    return sim.stats();
  `);
  expect(stats).toEqual({ water: 0, sand: 0, maxSpeed: 0, hasNaN: false });
});

test('a 100x pour into one cell stays finite and keeps its volume', async ({ page }) => {
  const r = await inPage<{ poured: number; water: number; maxSpeed: number; hasNaN: boolean; limit: number; lowest: number }>(page, `
    const sim = makeSim({});
    const poured = 100 * params.pourPerStep;
    sim.addWater(128, 128, 0, poured);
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
