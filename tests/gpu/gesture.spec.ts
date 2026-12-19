import { test, expect } from '@playwright/test';
import { inPage, setup } from './helpers';

test.beforeEach(({ page }) => setup(page));

test('the height under the fingertip, for pat, is ground plus sand in that one cell, clamped to the grid', async ({ page }) => {
  const r = await inPage<{ inside: number; ground: number; edge: number }>(page, `
    const dx = params.cellSize;
    const sim = makeSim({
      terrain: (x, y) => 0.01 * y,
      sand: (x, y) => (x === 10 && y === 20 ? 0.25 : 0),
    });
    return {
      inside: await sim.surfaceHeightAt({ x: 10.5 * dx, y: 20.5 * dx }),
      ground: await sim.surfaceHeightAt({ x: 11.5 * dx, y: 20.5 * dx }),
      edge: await sim.surfaceHeightAt({ x: -3, y: 20.5 * dx }),
    };
  `);
  expect(r.inside).toBeCloseTo(0.2 + 0.25, 5);
  expect(r.ground).toBeCloseTo(0.2, 5);
  expect(r.edge).toBeCloseTo(0.2, 5);
});
