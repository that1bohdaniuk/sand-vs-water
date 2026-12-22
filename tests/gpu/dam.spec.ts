import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, strips } from './helpers';

type Run = { crossed: number | null; steps: number; hasNaN: boolean; water: number[]; sand: number[] };

// The whole file runs at both qualities.
for (const grid of strips) test.describe(gridName(grid), () => {
test.beforeEach(({ page }) => setup(page, grid));

test('an inlet adds exactly its flow rate', async ({ page }) => {
  const r = await inPage<{ added: number; expected: number }>(page, `
    const sim = makeSim({ inlet: { x0: 0, y0: 0, x1: nx - 1, y1: 4 * scale - 1, rate: 0.2 } });
    await run(sim, 120);
    return { added: (await sim.stats()).water, expected: 0.2 * 120 * params.stepMs / 1000 };
  `);
  expect(r.added).toBeCloseTo(r.expected, 4);
});

test('the dam fails sooner the weaker its sand-water exchange and friction (Figure 8)', async ({ page }) => {
  test.setTimeout(600_000);
  const runs = await inPage<Record<string, Run>>(page, `
    const { dam, damLine, rigidDam } = await import('/src/scenes/dam.ts');
    const out = {};
    for (const preset of ['low', 'medium', 'high', 'rigid']) {
      const scene = preset === 'rigid' ? rigidDam() : dam(preset);
      const sim = makeSim(scene);
      const start = await sim.stats();
      let crossed = null, steps = 0;
      while (steps < 6000 && crossed === null) {
        await run(sim, 30);
        steps += 30;
        const [hw, hm] = [await sim.readField('hw'), await sim.readField('hwMixed')];
        for (let i = damLine() * nx; i < hw.length; i++) if (hw[i] + hm[i] > 1e-3) { crossed = steps; break; }
      }
      await run(sim, 300);
      steps += 300;
      const end = await sim.stats();
      const inflow = scene.inlet.rate * steps * params.stepMs / 1000;
      out[preset] = { crossed, steps, hasNaN: end.hasNaN, water: [start.water + inflow, end.water], sand: [start.sand, end.sand] };
      if (preset === 'rigid') out[preset].sand = [1, 1];
    }
    return out;
  `);
  console.log('dam', JSON.stringify(runs));
  const { low, medium, high, rigid } = runs;
  for (const r of [low, medium, high]) {
    expect(r.hasNaN).toBe(false);
    expect(Math.abs(r.water[1] - r.water[0]) / r.water[0]).toBeLessThan(1e-3);
    expect(Math.abs(r.sand[1] - r.sand[0]) / r.sand[0]).toBeLessThan(1e-3);
  }
  expect(high.crossed).not.toBeNull();
  expect(low.crossed!).toBeLessThan(medium.crossed!);
  expect(medium.crossed!).toBeLessThan(high.crossed!);
  // Figure 8: even the strongest dam breaks by seepage erosion, before the reservoir would
  // overflow a watertight dam of the same shape.
  expect(rigid.crossed).not.toBeNull();
  expect(high.crossed!).toBeLessThan(rigid.crossed!);
});
});
