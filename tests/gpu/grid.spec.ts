import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, square, strips } from './helpers';

for (const grid of strips) test.describe(gridName(grid), () => {
test('the sandbox is a strip of 8x8 tiles, 5.2 x 30 m', async ({ page }) => {
  await setup(page, grid);
  const r = await inPage<{ width: number; height: number; metres: number[]; cells: number; tiles: number }>(page, `
    const sim = makeSim({});
    return { width: params.gridWidth, height: params.gridHeight, metres: [nx * params.cellSize, ny * params.cellSize], cells: (await sim.readField('hw')).length, tiles: await sim.activeTiles() };
  `);
  const { width, height } = grid;
  expect(r).toEqual({ width, height, metres: [expect.closeTo(5.2, 6), expect.closeTo(30, 6)], cells: width * height, tiles: (width * height) / 64 });
});

test('a scene sees x run across the strip and y along it', async ({ page }) => {
  await setup(page, grid);
  const r = await inPage<{ east: number; south: number; expected: number }>(page, `
    // A ramp along y: height says how far down the strip a cell is.
    const sim = makeSim({ terrain: (x, y) => y + x / 1000 });
    const H = await sim.readField('H');
    return { east: H[nx - 1], south: H[(ny - 1) * nx], expected: (nx - 1) / 1000 };
  `);
  expect(r.east).toBeCloseTo(r.expected, 6);
  expect(r.south).toBeCloseTo(grid.height - 1, 6);
});

test('water poured near each of the four edges stays in the strip', async ({ page }) => {
  await setup(page, grid);
  const r = await inPage<{ poured: number; start: number; end: number; hasNaN: boolean; reached: number[] }>(page, `
    const sim = makeSim({});
    // On each edge, half of the disc lies outside the grid; all of the volume must still arrive.
    const spots = [[0, ny / 2], [nx - 1, ny / 2], [nx / 2, 0], [nx / 2, ny - 1]];
    for (const [x, y] of spots) sim.addWater(x, y, 8 * scale, 0.1);
    const start = (await sim.stats()).water;
    await run(sim, 600);
    const end = await sim.stats();
    // Water must have been pushed into each wall: the outermost cells are wet.
    const hw = await sim.readField('hw');
    const reached = spots.map(([x, y]) => hw[Math.min(ny - 1, y) * nx + Math.min(nx - 1, x)]);
    return { poured: 0.4, start, end: end.water, hasNaN: end.hasNaN, reached };
  `);
  expect(r.hasNaN).toBe(false);
  expect(Math.abs(r.start - r.poured) / r.poured).toBeLessThan(1e-3);
  expect(Math.abs(r.end - r.poured) / r.poured).toBeLessThan(1e-3);
  for (const depth of r.reached) expect(depth).toBeGreaterThan(0);
});

test('sand poured into the four corners stays in the strip', async ({ page }) => {
  await setup(page, grid);
  const r = await inPage<{ start: number; end: number; hasNaN: boolean }>(page, `
    params.friction = 0.1;
    const sim = makeSim({});
    for (const [x, y] of [[0, 0], [nx - 1, 0], [0, ny - 1], [nx - 1, ny - 1]]) sim.addSand(x, y, 10 * scale, 0.1);
    const start = (await sim.stats()).sand;
    await run(sim, 600);
    const end = await sim.stats();
    return { start, end: end.sand, hasNaN: end.hasNaN };
  `);
  expect(r.hasNaN).toBe(false);
  expect(Math.abs(r.start - 0.4) / 0.4).toBeLessThan(1e-3);
  expect(Math.abs(r.end - r.start) / r.start).toBeLessThan(1e-3);
});
});

test('a 256 x 256 run gives the stats it gave before the grid became rectangular', async ({ page }) => {
  test.setTimeout(240_000);
  await setup(page, square);
  const r = await inPage<Record<string, { water: number; sand: number; maxSpeed: number; hasNaN: boolean }>>(page, `
    const { dam } = await import('/src/scenes/dam.ts');
    // The slope scene as it was on the square grid, so this run doesn't depend on the scene's layout.
    const bump = (x, y, cx, cy) => 0.35 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 18 ** 2);
    const slope = (x, y) => 1.5 * Math.max(0, 0.75 - y / 256) / 0.75 + 0.25 * ((x - 128) / 128) ** 2 + bump(x, y, 95, 105) + bump(x, y, 165, 150);
    const a = makeSim(dam('medium'));
    await run(a, 600);
    const b = makeSim({ terrain: slope, sand: () => 0.1, water: (x, y) => (y < 85 ? 0.15 : 0) });
    for (let k = 0; k < 300; k++) {
      if (k < 60) { b.addWater(3, 250, 6, 0.01); b.addSand(252, 4, 6, 0.01); }
      b.step();
    }
    return { dam: await a.stats(), busy: await b.stats() };
  `);
  // Recorded at commit 188f7a5, the last square-grid version, on an Apple M3. Other GPUs round the last
  // bits differently, so the sums may differ by a millionth.
  const recorded = {
    dam: { water: 15.439383328802286, sand: 4.48213197599789, maxSpeed: 2.2500007152557373, hasNaN: false },
    busy: { water: 8.760000471110564, sand: 16.984000650686216, maxSpeed: 2.25, hasNaN: false },
  };
  for (const [scene, want] of Object.entries(recorded)) {
    expect(r[scene].hasNaN).toBe(want.hasNaN);
    for (const key of ['water', 'sand', 'maxSpeed'] as const) expect.soft(Math.abs(r[scene][key] / want[key] - 1), `${scene} ${key}`).toBeLessThan(1e-6);
  }
});
