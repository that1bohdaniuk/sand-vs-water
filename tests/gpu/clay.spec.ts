import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, strips, type Grid } from './helpers';

// A small sandbox, 4.8 x 8 m, so the tests that run the physics stay quick.
const small: Grid = { width: 96, height: 160 };
const smallHigh: Grid = { width: 192, height: 320, quality: 'high' };

// Shared by the tests below, all in metres.
const lib = `
  const L = 0.001;
  const { gameplay: g } = await import('/src/sim/params.ts');
  const dx = params.cellSize;
  const at = (c) => (c + 0.5) * dx;
  const act = (sim, hand, team, a, n = 1) => { for (let k = 0; k < n; k++) { sim.apply(hand, team, a); sim.flushBrushes(); } };
  const action = (kind, from, to = from, extra = {}) => {
    const d = Math.hypot(to.x - from.x, to.y - from.y);
    return { kind, strength: 1, from, to, dir: d > 0 ? { x: (to.x - from.x) / d, y: (to.y - from.y) / d } : { x: 0, y: 0 }, ...extra };
  };
`;

for (const grid of [small, smallHigh]) test.describe(gridName(grid), () => {
test.beforeEach(({ page }) => setup(page, grid));

test('clay is kept through every action and the physics, and never exceeds the sand it is part of', async ({ page }) => {
  const r = await inPage<Record<string, { change: number; low: number; over: number; held: number }>>(page, `
    ${lib}
    const sand = (x, y) => 0.2 + 0.05 * Math.sin(at(x) * 3);
    // Pure clay in the middle, thinning out to nothing.
    const sim = makeSim({ sand, mixed: () => 0.06, clay: (x, y) => sand(x, y) * Math.max(0, Math.min(1, 1.5 - Math.hypot(at(x) - 2.4, at(y) - 4))) });
    const out = {};
    const total = async () => {
      const [clay, hs, loads] = [await sim.readField('clay'), await sim.readField('hs'), await sim.loads];
      let low = 0, over = 0;
      clay.forEach((c, i) => { low = Math.min(low, c); over = Math.max(over, c - hs[i]); });
      return { sum: volume(clay) + loads.reduce((s, l) => s + l.clay, 0), held: loads[0].clay, low, over };
    };
    const start = await total();
    const check = async (name) => { const t = await total(); out[name] = { change: t.sum - start.sum, low: t.low, over: t.over, held: t.held }; };
    const p = { x: 2.4, y: 4 };
    act(sim, 0, 'sand', action('grab', p), 60); await check('grab');
    await run(sim, 30); await check('grab, then 0.5 s');
    act(sim, 0, 'sand', action('draw', { x: 1, y: 5 }, { x: 1.1, y: 5 }), 10); await check('draw');
    act(sim, 0, 'sand', action('carve', p, { x: 2.45, y: 4 }), 10); await check('carve');
    act(sim, 0, 'sand', action('pat', p, p, { targetHeight: 0.15 }), 30); await check('pat');
    for (let k = 0; k < 20; k++) { sim.apply(0, 'sand', action('shove', { x: 2 + 0.02 * k, y: 4 }, { x: 2.02 + 0.02 * k, y: 4 })); sim.step(); }
    await check('shove');
    act(sim, 0, 'sand', action('throw', p, p, { dir: { x: 0, y: 1 } })); await check('throw, in the air');
    sim.landFlights(); await check('throw, landed');
    await run(sim, 120); await check('2 s later');
    return out;
  `);
  console.log('clay kept', JSON.stringify(r));
  for (const [name, s] of Object.entries(r)) {
    expect.soft(Math.abs(s.change), `${name}: m³ gained or lost`).toBeLessThan(1e-6);
    expect.soft(s.low, `${name}: least clay`).toBe(0);
    expect.soft(s.over, `${name}: clay beyond the sand`).toBeLessThanOrEqual(0);
  }
  expect(r.grab.held).toBeGreaterThan(0.002);
});

test('a hand grabs and pours pure clay at a third of the speed of sand', async ({ page }) => {
  const r = await inPage<{ grab: number[]; pour: number[]; allClay: number }>(page, `
    ${lib}
    const grab = [], pour = [];
    let allClay = 0;
    for (const share of [0, 1]) {
      const sim = makeSim({ sand: () => 0.25, clay: () => 0.25 * share });
      act(sim, 0, 'sand', action('grab', { x: 2.4, y: 4 }), 20);
      const [held] = await sim.loads;
      grab.push(held.sand);
      if (share) allClay = held.clay / held.sand;
      act(sim, 0, 'sand', action('pour', { x: 1, y: 6 }), 5);
      pour.push(held.sand - (await sim.loads)[0].sand);
    }
    return { grab, pour, allClay };
  `);
  expect(r.grab[1] / r.grab[0]).toBeCloseTo(1 / 3, 3);
  expect(r.pour[1] / r.pour[0]).toBeCloseTo(1 / 3, 3);
  expect(r.allClay).toBeCloseTo(1, 4);
});

test('in 60 s a clay wall leaks less than a fifth of what a sand wall does, half and half in between', async ({ page }) => {
  test.setTimeout(600_000);
  const r = await inPage<{ leaked: number[]; crest: number[]; head: number[] }>(page, `
    ${lib}
    // The same thick, low, damp wall across the strip each time, once holding a shallow pond and once
    // not. The bare ground below it also catches the water that drains out of the wall itself, so the
    // leak is how much more arrives there with the pond than without.
    const wall = (y) => Math.max(0, Math.min(0.2, 0.2 - 0.5 * (Math.abs(at(y) - 3) - 0.1)));
    const leaked = [], crest = [], head = [];
    const past = async (share, pond) => {
      const sim = makeSim({
        sand: (x, y) => wall(y), clay: (x, y) => share * wall(y), mixed: (x, y) => wall(y) / 3,
        water: (x, y) => (at(y) < 3 ? Math.max(0, pond - wall(y)) : 0),
        params: { soakInstantly: false },
      });
      await run(sim, 3600);
      const [hw, hm, hs] = [await sim.readField('hw'), await sim.readField('hwMixed'), await sim.readField('hs')];
      if (pond > 0) {
        crest.push(hs[Math.floor(3 / dx) * nx + (nx >> 1)]);
        head.push(hw[Math.floor(1 / dx) * nx + (nx >> 1)]);
      }
      let sum = 0;
      for (let i = 0; i < hw.length; i++) if (at(Math.floor(i / nx)) > 3.55) sum += hw[i] + hm[i];
      return 1000 * sum * dx * dx;
    };
    for (const share of [0, 0.5, 1]) leaked.push(await past(share, 0.08) - await past(share, 0));
    return { leaked, crest, head };
  `);
  console.log('wall leaks, L', JSON.stringify(r));
  const [sand, half, clay] = r.leaked;
  expect(sand).toBeGreaterThan(1);
  expect(clay).toBeLessThan(0.2 * sand);
  expect(half).toBeLessThan(sand);
  expect(half).toBeGreaterThan(clay);
});

test('soaked past φ3, a clay wall stands where a sand wall collapses', async ({ page }) => {
  const r = await inPage<{ sand: number; clay: number }>(page, `
    ${lib}
    const crest = async (share) => {
      const wall = (y) => (Math.abs(at(y) - 4) < 0.25 ? 0.3 : 0);
      // φ = 0.6 / 1.6 = 0.375, above φ3 = 0.33.
      const sim = makeSim({ sand: (x, y) => wall(y), clay: (x, y) => share * wall(y), mixed: (x, y) => 0.6 * wall(y) });
      await run(sim, 300);
      const hs = await sim.readField('hs');
      let top = 0;
      for (let y = 0; y < ny; y++) top = Math.max(top, hs[y * nx + (nx >> 1)]);
      return top;
    };
    return { sand: await crest(0), clay: await crest(1) };
  `);
  console.log('soaked walls', JSON.stringify(r));
  expect(r.sand).toBeLessThan(0.2);
  expect(r.clay).toBeGreaterThan(0.27);
});

test('5000 steps of clay under running water stay finite', async ({ page }) => {
  test.setTimeout(240_000);
  const r = await inPage<{ hasNaN: boolean; clay: number; start: number; moving: number }>(page, `
    ${lib}
    const patch = (x, y) => Math.abs(at(x) - 2.4) < 0.6 && Math.abs(at(y) - 3) < 0.6;
    const sim = makeSim({
      terrain: (x, y) => 0.03 * (8 - at(y)), sand: (x, y) => 0.15 + (Math.abs(at(y) - 3) < 0.3 ? 0.1 : 0), mixed: () => 0.05,
      clay: (x, y) => (patch(x, y) ? 0.15 : 0), inlet: { x0: 0, y0: 0, x1: nx - 1, y1: 4 * scale - 1, rate: 0.03 }, drain: true,
      params: { soakInstantly: false },
    });
    const start = volume(await sim.readField('clay'));
    await run(sim, 5000);
    const s = await sim.stats();
    return { hasNaN: s.hasNaN, clay: volume(await sim.readField('clay')), start, moving: s.maxSpeed };
  `);
  expect(r.hasNaN).toBe(false);
  expect(r.moving).toBeGreaterThan(0.1);
  expect(Math.abs(r.clay - r.start)).toBeLessThan(1e-6);
});
});

// The sandbox after 15 s of flood and two sand gestures, measured at commit 2f42d1f, before clay existed.
const RECORDED: Record<string, Record<string, number>> = {
  standard: { sand: 10.220626366181591, water: 0.7897275279743294, mixed: 1.7659170602448906, waterAt: 3.6639017510097127 },
  high: { sand: 10.220464848493574, water: 0.7946505694652924, mixed: 1.7691478608003306, waterAt: 3.669316867403284 },
};

const fingerprint = `
  const { sandbox } = await import('/src/scenes/sandbox.ts');
  // Without the sluice, which came later and moves the basin.
  const scene = sandbox('normal', { sluice: false });
  const sim = makeSim({ ...scene, clay: undefined });
  sim.setInletRate(0.2);
  for (let k = 0; k < 900; k++) {
    if (k < 60) sim.apply(0, 'sand', { kind: 'grab', strength: 1, from: { x: 2.6, y: 6 }, to: { x: 2.6, y: 6 }, dir: { x: 0, y: 0 } });
    else if (k < 120) sim.apply(0, 'sand', { kind: 'pat', strength: 1, from: { x: 1, y: 5 }, to: { x: 1, y: 5 }, dir: { x: 0, y: 0 }, targetHeight: 0.5 });
    sim.step();
  }
  const [hs, hw, hm] = [await sim.readField('hs'), await sim.readField('hw'), await sim.readField('hwMixed')];
  const squares = (f) => f.reduce((s, v) => s + v * v, 0) * params.cellSize ** 2;
  return { sand: squares(hs), water: squares(hw), mixed: squares(hm), waterAt: centre(hw).y * params.cellSize };
`;

for (const grid of strips) test(`with no clay on the map the sandbox runs as it did before clay existed, ${gridName(grid)}`, async ({ page }) => {
  await setup(page, grid);
  const r = await inPage<Record<string, number>>(page, fingerprint);
  console.log('no clay', JSON.stringify(r));
  const recorded = RECORDED[grid.quality ?? 'standard'];
  for (const [key, value] of Object.entries(recorded)) expect.soft(Math.abs(r[key] / value - 1), key).toBeLessThan(1e-5);
});

for (const quality of ['standard', 'high'] as const) test(`the two clay patches show redder than the sand beside them, on the minimap too, ${quality}`, async ({ page }) => {
  await page.addInitScript((q) => localStorage.setItem('quality', q), quality);
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText('fps');
  // how much redder than green the minimap is at a place in metres.
  const redness = (places: [number, number][]) => page.evaluate((places) => new Promise<number[]>((done) => requestAnimationFrame(() => {
    const map = document.getElementById('minimap') as HTMLCanvasElement;
    const copy = Object.assign(document.createElement('canvas'), { width: map.width, height: map.height }).getContext('2d')!;
    copy.drawImage(map, 0, 0);
    const zone = (map.height / map.width) * 5.2 - 30;
    done(places.map(([x, y]) => {
      const [r, g] = copy.getImageData((x / 5.2) * map.width, ((y + zone) / (30 + zone)) * map.height, 1, 1).data;
      return r / g;
    }));
  })), places);
  const [right, besideRight, left, besideLeft] = await redness([[4.7, 10], [3.9, 10], [0.5, 20], [1.3, 20]]);
  expect(right).toBeGreaterThan(1.4 * besideRight);
  expect(left).toBeGreaterThan(1.4 * besideLeft);
});
