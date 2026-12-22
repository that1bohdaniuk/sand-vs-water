import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, strips } from './helpers';

test.beforeEach(({ page }) => setup(page));

const table = [0, 0.1, 0.2, 0.22, 0.25, 0.3, 0.33, 0.45];

test('cohesion follows the piecewise line of Figure 3', async ({ page }) => {
  const r = await inPage<{ values: number[]; c0: number; c1: number; c2: number }>(page, `
    const { cohesion } = await import('/src/sim/cohesion.ts');
    return { values: ${JSON.stringify(table)}.map((phi) => cohesion(phi, params)), c0: params.cohesion0, c1: params.cohesion1, c2: params.cohesion2 };
  `);
  const [at0, at01, at02, at022, at025, at03, at033, at045] = r.values;
  expect(at0).toBeCloseTo(r.c0, 3);
  expect(at01).toBeCloseTo((r.c0 + r.c1) / 2, 3);
  expect(at02).toBeCloseTo(r.c1, 3);
  expect(at022).toBeCloseTo(r.c1 + 0.4 * (r.c2 - r.c1), 3);
  expect(at025).toBeCloseTo(r.c2, 3);
  expect(at03).toBeCloseTo((r.c2 * 0.03) / 0.08, 3);
  expect(at033).toBeCloseTo(0, 3);
  expect(at045).toBe(0);
});

test('the GPU computes the same cohesion as the CPU', async ({ page }) => {
  const r = await inPage<{ gpu: number[][]; cpu: number[] }>(page, `
    const { cohesion } = await import('/src/sim/cohesion.ts');
    const phis = ${JSON.stringify(table)};
    const gpu = await probe('fn probe(v: vec4f) -> vec4f { return vec4f(cohesion(v.x)); }', phis.map((p) => [p, 0, 0, 0]));
    return { gpu, cpu: phis.map((phi) => cohesion(phi, params)) };
  `);
  r.cpu.forEach((c, i) => expect(r.gpu[i][0]).toBeCloseTo(c, 0));
});

test('undeformed and evenly stretched sand decompose into finite values', async ({ page }) => {
  // atan2(0, 0) is undefined in WGSL and NaN on some GPUs. Equal principal stretches hit it.
  const out = await inPage<number[][]>(page, `return probe(\`fn probe(v: vec4f) -> vec4f {
    let s = principal(v);
    return vec4f(s.angle, fromPrincipal(s.values, s.angle).xz, polar(deformationGradient(v)).x);
  }\`, [[0, 1, 0, 1], [0.3, 0.9, 0, 0.9], [0, 0, 0, 0]]);`);
  expect(out[0]).toEqual([0, 1, 1, 0]);
  expect(out[1][1]).toBeCloseTo(0.9, 5);
  expect(out[1][3]).toBeCloseTo(0.3, 5);
  for (const row of out) for (const v of row) expect(Number.isFinite(v)).toBe(true);
});

// Log-strains (e1, e2) and a cohesion. Returns the projected strains and the yield function after.
const project = `fn probe(v: vec4f) -> vec4f {
  let e = projectStrain(v.xy, v.z);
  return vec4f(e, yieldValue(e, v.z), yieldValue(v.xy, v.z));
}`;

test('projection leaves an already admissible strain unchanged', async ({ page }) => {
  const inputs = [[0, 0, 0, 0], [-0.01, -0.01, 0, 0], [-0.02, -0.015, 0, 0], [0.001, 0.0005, 5000, 0], [-0.03, 0.002, 2000, 0]];
  const out = await inPage<number[][]>(page, `return probe(${JSON.stringify(project)}, ${JSON.stringify(inputs)});`);
  out.forEach(([e1, e2, after, before], i) => {
    expect(before).toBeLessThanOrEqual(0);
    expect(e1).toBe(Math.fround(inputs[i][0]));
    expect(e2).toBe(Math.fround(inputs[i][1]));
  });
});

test('projection puts an inadmissible strain on the yield surface', async ({ page }) => {
  const inputs = [[0.05, -0.05, 0, 0], [0.02, -0.06, 1000, 0], [0.03, 0.02, 0, 0], [0.05, 0.04, 2000, 0], [-0.01, 0.03, 500, 0]];
  const out = await inPage<number[][]>(page, `return probe(${JSON.stringify(project)}, ${JSON.stringify(inputs)});`);
  for (const [, , after, before] of out) {
    expect(before).toBeGreaterThan(0);
    expect(Math.abs(after)).toBeLessThan(1);
  }
});

test('wet sand at the best saturation stands taller than dry or soaked sand', async ({ page }) => {
  test.setTimeout(300_000);
  // "Height" is the mean height over the cylinder's original footprint: the centre of every pile
  // stays near its starting height, so the peak alone can't tell a standing pile from a slumped one.
  const heights = await inPage<Record<string, number>>(page, `
    const out = {};
    for (const phi of [0, 0.25, 0.45]) {
      const sim = makeSim(piles(phi));
      await run(sim, 1500);
      let sum = 0, cells = 0;
      (await sim.readField('hs')).forEach((h, i) => {
        if (Math.hypot((i % nx) + 0.5 - nx / 2, Math.floor(i / nx) + 0.5 - ny / 2) < 14) { sum += h; cells++; }
      });
      out[phi] = sum / cells;
    }
    return out;
  `);
  console.log('pile heights', heights);
  expect(heights['0.25']).toBeGreaterThan(heights['0'] + 0.02);
  expect(heights['0.25']).toBeGreaterThan(heights['0.45'] + 0.02);
});

// The sand step must stay stable at both qualities.
for (const grid of strips) test.describe(gridName(grid), () => {
test.beforeEach(({ page }) => setup(page, grid));

test('thin sand films around a wet pile never run away at the speed limit', async ({ page }) => {
  test.setTimeout(360_000);
  const fastest = await inPage<number[]>(page, `
    const sim = makeSim(piles(0.25));
    const fastest = [];
    for (let k = 0; k < 8; k++) {
      await run(sim, 300);
      const [us, vs] = [await sim.readField('us'), await sim.readField('vs')];
      let top = 0;
      for (let i = 0; i < us.length; i++) top = Math.max(top, Math.abs(us[i]), Math.abs(vs[i]));
      fastest[k] = top;
    }
    return fastest;
  `);
  for (const speed of fastest) expect(speed).toBeLessThan(0.5);
});

test('5000 steps of a wet pile produce no NaN', async ({ page }) => {
  test.setTimeout(360_000);
  const stats = await inPage<{ hasNaN: boolean }>(page, `
    const sim = makeSim(piles(0.25));
    await run(sim, 5000);
    return sim.stats();
  `);
  expect(stats.hasNaN).toBe(false);
});
});
