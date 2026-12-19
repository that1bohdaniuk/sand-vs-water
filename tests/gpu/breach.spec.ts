import { test, expect } from '@playwright/test';
import { inPage, setup, type Grid } from './helpers';

const small: Grid = { width: 96, height: 160, cellSize: 0.05 };

test.beforeEach(({ page }) => setup(page, small));

// A pond across the strip (y < 60 cells) against a wall 8 cells wide (x 40-47, y 60-70), which
// lies in tile (5, 7): its face is the only place where sand meets pure water.
const scene = (phi: number) => `
  const wall = (x, y) => x >= 40 && x < 48 && y >= 60 && y < 70;
  const sim = makeSim({
    sand: (x, y) => (wall(x, y) ? 0.3 : 0),
    mixed: (x, y) => (wall(x, y) ? 0.3 * ${phi} / (1 - ${phi}) : 0),
    water: (x, y) => (y < 60 ? 0.1 : 0),
  });
`;

test('a wall soaked past φ3 next to pure water raises one alert for its tile, and not again within 2 s', async ({ page }) => {
  const r = await inPage<{ first: { x: number; y: number }[]; again: { x: number; y: number }[]; tile: number }>(page, `
    ${scene(0.45)}
    const first = await sim.breachAlerts();
    for (let k = 0; k < 5; k++) sim.step();
    const again = [...await sim.breachAlerts(), ...await sim.breachAlerts()];
    return { first, again, tile: 8 * params.cellSize };
  `);
  expect(r.first.length).toBe(1);
  expect(r.first[0].x).toBeCloseTo(5.5 * r.tile, 6);
  expect(r.first[0].y).toBeCloseTo(7.5 * r.tile, 6);
  // The soaked wall slumps sideways into the tiles beside it, which may alert in their turn; its own tile does not.
  expect(r.again.some((a) => Math.abs(a.x - r.first[0].x) < 1e-6 && Math.abs(a.y - r.first[0].y) < 1e-6)).toBe(false);
});

test('a dry wall next to the same pond raises none', async ({ page }) => {
  const alerts = await inPage<unknown[]>(page, `
    ${scene(0.1)}
    return await sim.breachAlerts();
  `);
  expect(alerts).toEqual([]);
});
