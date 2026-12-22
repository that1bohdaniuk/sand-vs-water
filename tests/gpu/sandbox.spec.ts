import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, strips } from './helpers';

const difficulties = { easy: 0.1, normal: 0.3, hard: 0.6 };

// The whole file runs at both qualities.
for (const grid of strips) test.describe(gridName(grid), () => {
test.beforeEach(({ page }) => setup(page, grid));

test('the ground drops 0.10, 0.30 and 0.60 m from the top row to the far row', async ({ page }) => {
  const drops = await inPage<Record<string, number[]>>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const out = {};
    for (const difficulty of ['easy', 'normal', 'hard']) {
      const H = await makeSim(sandbox(difficulty)).readField('H');
      out[difficulty] = [0, nx >> 1, nx - 1].map((x) => H[x] - H[(ny - 1) * nx + x]);
    }
    return out;
  `);
  for (const [difficulty, drop] of Object.entries(difficulties)) {
    for (const d of drops[difficulty]) expect(Math.abs(d - drop)).toBeLessThan(1e-6);
  }
});

test('the sand bed starts 0.25 m deep at saturation 0.25, the stickiest', async ({ page }) => {
  const r = await inPage<{ phi: number[]; depth: number[]; sandCells: number }>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const sim = makeSim(sandbox('normal', { basin: false }));
    const [hs, hm] = [await sim.readField('hs'), await sim.readField('hwMixed')];
    let lo = Infinity, hi = -Infinity, sandCells = 0;
    hs.forEach((s, i) => {
      if (s <= params.dryDepth) return;
      sandCells++;
      const phi = hm[i] / (hm[i] + s);
      lo = Math.min(lo, phi);
      hi = Math.max(hi, phi);
    });
    return { phi: [lo, hi], depth: [fieldMin(hs), fieldMax(hs)], sandCells };
  `);
  expect(r.sandCells).toBe(grid.width * grid.height);
  expect(r.depth[0]).toBeCloseTo(0.25, 6);
  expect(r.depth[1]).toBeCloseTo(0.25, 6);
  expect(Math.abs(r.phi[0] - 0.25)).toBeLessThanOrEqual(0.01);
  expect(Math.abs(r.phi[1] - 0.25)).toBeLessThanOrEqual(0.01);
});

type Still = { sandSpeed: number; waterSpeed: number; seepSpeed: number; aroundClay: number; darcy: number; sandChange: number; goal: number };

test('the untouched sandbox stays still', async ({ page }) => {
  test.setTimeout(240_000);
  const r = await inPage<Record<string, Still>>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    // Fastest speed of a layer, in cells holding more than a trace of it. Where a layer is absent its
    // speed only says what it would do there (split-velocity.wgsl shares speeds between layers).
    const fastest = async (sim, names, depth, counts = () => true) => {
      const h = await sim.readField(depth);
      let top = 0;
      for (const name of names) (await sim.readField(name)).forEach((v, i) => { if (h[i] > params.dryDepth && counts(i)) top = Math.max(top, Math.abs(v)); });
      return top;
    };
    // The plain bed, more than a metre up or down the strip from the clay patches.
    const { gameplay: g } = await import('/src/sim/params.ts');
    const plain = (i) => [g.clayY1, g.clayY2].every((y) => Math.abs((Math.floor(i / nx) + 0.5) * params.cellSize - y) > 1.2);
    const out = {};
    for (const [difficulty, drop] of Object.entries(${JSON.stringify(difficulties)})) {
      const sim = makeSim(sandbox(difficulty, { basin: false }));
      const before = await sim.readField('hs');
      await run(sim, 600);
      const after = await sim.readField('hs');
      let sandChange = 0;
      for (let i = 0; i < after.length; i++) sandChange = Math.max(sandChange, Math.abs(after[i] - before[i]));
      const slope = drop / ((ny - 1) * params.cellSize);
      out[difficulty] = {
        sandSpeed: await fastest(sim, ['us', 'vs'], 'hs'),
        waterSpeed: await fastest(sim, ['uw', 'vw'], 'hw'),
        seepSpeed: await fastest(sim, ['uwMixed', 'vwMixed'], 'hwMixed', plain),
        aroundClay: await fastest(sim, ['uwMixed', 'vwMixed'], 'hwMixed'),
        // Water inside sand flows down the slope until the sand's drag balances gravity:
        // g · slope = c_e / ρw · speed (paper §3.4.2). The model has no capillary forces to hold it.
        darcy: params.gravity * slope * params.waterDensity / params.exchange,
        sandChange,
        goal: await sim.goalLiters,
      };
    }
    return out;
  `);
  console.log('still', JSON.stringify(r));
  for (const difficulty of Object.keys(difficulties)) {
    const s = r[difficulty];
    expect(s.sandSpeed).toBeLessThan(1e-3);
    expect(s.waterSpeed).toBeLessThan(1e-3);
    // Seepage settles onto that speed from a little above it, more so on small cells.
    expect(s.seepSpeed).toBeLessThan(1.15 * s.darcy);
    // Clay is in its way, and past an obstacle's corners seepage runs up to twice as fast.
    expect(s.aroundClay).toBeLessThan(2 * s.darcy);
    expect(s.sandChange).toBeLessThan(1e-3);
    expect(s.goal).toBe(0);
  }
});

test('seepage alone gives the water team nothing in a whole round, even on hard', async ({ page }) => {
  test.setTimeout(400_000);
  const goal = await inPage<number>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const sim = makeSim(sandbox('hard', { basin: false }));
    // Build and flood: 240 s.
    await run(sim, 240 * 60);
    return sim.goalLiters;
  `);
  expect(goal).toBe(0);
});

test('water released at the top of normal reaches the far edge and is counted there', async ({ page }) => {
  test.setTimeout(300_000);
  const r = await inPage<{ steps: number; goal: number; removed: number; poured: number; sand: number[]; hasNaN: boolean }>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const rate = 1;
    const sim = makeSim({ ...sandbox('normal', { basin: false, targets: false }), inlet: { x0: 0, y0: 0, x1: nx - 1, y1: 4 * scale - 1, rate } });
    const start = await sim.stats();
    let steps = 0, goal = 0;
    while (steps < 9000 && goal < 50) {
      await run(sim, 300);
      steps += 300;
      goal = await sim.goalLiters;
    }
    const end = await sim.stats();
    const poured = rate * steps * params.stepMs / 1000;
    return { steps, goal, removed: 1000 * (start.water + poured - end.water), poured: 1000 * poured, sand: [start.sand, end.sand], hasNaN: end.hasNaN };
  `);
  console.log('reached the far edge', JSON.stringify(r));
  expect(r.hasNaN).toBe(false);
  expect(r.goal).toBeGreaterThanOrEqual(50);
  // Tens of cubic metres are in play here, and the grid itself keeps water only to about 3e-5
  // of that (the same run without the drain loses 1.6 L). So compare against all the water poured,
  // as the conservation tests do; the next test checks the counter closely with little water.
  expect(Math.abs(r.goal - r.removed) / r.poured).toBeLessThan(1e-3);
  // Only water leaves: the sand stays.
  expect(Math.abs(r.sand[1] - r.sand[0]) / r.sand[0]).toBeLessThan(1e-3);
});

test('a scene without an open edge keeps water at its far wall and counts nothing', async ({ page }) => {
  const r = await inPage<{ before: number; after: number; goal: number }>(page, `
    const sim = makeSim({ water: (x, y) => (y >= ny - 20 * scale ? 0.1 : 0) });
    const before = (await sim.stats()).water;
    await run(sim, 120);
    return { before, after: (await sim.stats()).water, goal: await sim.goalLiters };
  `);
  expect(r.goal).toBe(0);
  expect(Math.abs(r.after - r.before) / r.before).toBeLessThan(1e-5);
});

test('the goal counter equals the water that left the grid', async ({ page }) => {
  const r = await inPage<{ goal: number; removed: number }>(page, `
    const sim = makeSim({ water: (x, y) => (y >= ny - 10 * scale ? 0.3 : 0), drain: true });
    const before = (await sim.stats()).water;
    await run(sim, 300);
    return { goal: await sim.goalLiters, removed: 1000 * (before - (await sim.stats()).water) };
  `);
  expect(r.goal).toBeGreaterThan(100);
  expect(Math.abs(r.goal - r.removed) / r.removed).toBeLessThan(1e-3);
});

test('loading a scene starts the goal counter at zero', async ({ page }) => {
  const r = await inPage<number[]>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const scene = { ...sandbox('normal', { basin: false }), water: (x, y) => (y >= ny - 10 * scale ? 0.3 : 0) };
    const sim = makeSim(scene);
    await run(sim, 30);
    const counted = await sim.goalLiters;
    sim.load(scene);
    return [counted, await sim.goalLiters];
  `);
  expect(r[0]).toBeGreaterThan(0);
  expect(r[1]).toBe(0);
});

test('on the sandbox, standing water soaks in at the limited rate, faster when deeper', async ({ page }) => {
  const r = await inPage<{ rates: number[]; expected: number[]; water: number[] }>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const rates = [], expected = [], water = [];
    for (const depth of [0.002, 0.05]) {
      // Flat ground, so the film stays put and only soaks in.
      const sim = makeSim({ ...sandbox('normal', { basin: false, targets: false }), terrain: () => 0, water: () => depth, drain: false });
      const before = await sim.readField('hwMixed');
      const start = (await sim.stats()).water;
      await run(sim, 60);
      const after = await sim.readField('hwMixed');
      rates.push((after[nx * 300 + 50] - before[nx * 300 + 50]) / 1);
      // Over one second the film thins a little, so take the rate at its mean depth.
      expected.push(params.infiltration * (1 + depth / params.infiltrationDepth));
      water.push(Math.abs((await sim.stats()).water - start) / start);
    }
    return { rates, expected, water };
  `);
  console.log('soak rates', JSON.stringify(r));
  r.rates.forEach((rate, k) => expect(Math.abs(rate - r.expected[k]) / r.expected[k]).toBeLessThan(0.05));
  expect(r.rates[1]).toBeGreaterThan(3 * r.rates[0]);
  for (const w of r.water) expect(w).toBeLessThan(1e-3);
});

test('a stream a water team can pour runs down normal and scores', async ({ page }) => {
  test.setTimeout(360_000);
  const r = await inPage<{ goal: number; poured: number }>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const sim = makeSim(sandbox('normal', { basin: false, targets: false }));
    // 5 L/s, about what two water players bring from the tap, for the 180 s flood phase.
    for (let s = 0; s < 180 * 60; s++) {
      sim.addWater(nx / 2, 6 * scale, 4 * scale, 0.005 / 60);
      sim.step();
      if (s % 300 === 299) await new Promise((r) => setTimeout(r, 0));
    }
    return { goal: await sim.goalLiters, poured: 900 };
  `);
  console.log('undefended stream', JSON.stringify(r));
  expect(r.goal).toBeGreaterThan(50);
  expect(r.goal).toBeLessThan(r.poured);
});

test('a sand wall holds back surface water that has not soaked it', async ({ page }) => {
  test.setTimeout(240_000);
  const r = await inPage<{ past: number; upstream: number }>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const { gameplay } = await import('/src/sim/params.ts');
    const base = sandbox('normal', { basin: false });
    // A 0.2 m ridge across the strip, and 20 L/s arriving above it for 60 s: far from overtopping.
    const ridge = (y) => Math.max(0, 0.2 - 0.5 * Math.max(0, Math.abs(y + 0.5 - 150 * scale) - 3 * scale) * params.cellSize);
    const sand = (x, y) => gameplay.bedDepth + ridge(y);
    const phi = gameplay.startSaturation;
    const sim = makeSim({ ...base, sand, mixed: (x, y) => sand(x, y) * phi / (1 - phi), inlet: { x0: 0, y0: 0, x1: nx - 1, y1: 4 * scale - 1, rate: 0.02 } });
    await run(sim, 3600);
    const hw = await sim.readField('hw');
    let past = 0, upstream = 0;
    hw.forEach((d, i) => { if (Math.floor(i / nx) > 165 * scale) past = Math.max(past, d); else if (Math.floor(i / nx) < 140 * scale) upstream = Math.max(upstream, d); });
    return { past, upstream };
  `);
  expect(r.upstream).toBeGreaterThan(1e-3);
  expect(r.past).toBeLessThan(1e-4);
});

test('the sandbox starts with a full basin behind a sand rim at the top end', async ({ page }) => {
  const r = await inPage<{ rim: number; behind: number; freeboard: number; below: number; floorSoaked: boolean }>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const { gameplay } = await import('/src/sim/params.ts');
    const sim = makeSim(sandbox('normal'));
    const [H, hs, hw, hm] = await Promise.all(['H', 'hs', 'hw', 'hwMixed'].map((f) => sim.readField(f)));
    const rimRow = Math.round((gameplay.chamberLength + gameplay.basinLength) / params.cellSize);
    const x = nx >> 1;
    let rim = 0, below = 0, crest = 0;
    for (let y = rimRow - 3 * scale; y <= rimRow + 3 * scale; y++) { rim = Math.max(rim, hs[y * nx + x] - gameplay.bedDepth); crest = Math.max(crest, H[y * nx + x] + hs[y * nx + x]); }
    for (let i = (rimRow + 20 * scale) * nx; i < hw.length; i++) below = Math.max(below, hw[i]);
    const i = (rimRow - 20 * scale) * nx + x;
    return { rim, behind: hw[i], freeboard: crest - (H[i] + hs[i] + hw[i]), below, floorSoaked: hm[i] === hs[i] };
  `);
  expect(r.rim).toBeGreaterThan(0.18);
  expect(r.behind).toBeGreaterThan(0.1);
  expect(r.freeboard).toBeGreaterThan(0.03);
  expect(r.freeboard).toBeLessThan(0.08);
  expect(r.below).toBe(0);
  expect(r.floorSoaked).toBe(true);
});

test('the source is off until its rate is set, then pours exactly that into the basin', async ({ page }) => {
  const r = await inPage<{ idle: number; added: number; expected: number }>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const sim = makeSim(sandbox('normal'));
    const before = (await sim.stats()).water;
    await run(sim, 60);
    const idle = (await sim.stats()).water - before;
    sim.setInletRate(0.03);
    await run(sim, 600);
    return { idle, added: (await sim.stats()).water - before, expected: 0.03 * 10 };
  `);
  expect(Math.abs(r.idle)).toBeLessThan(1e-4);
  expect(Math.abs(r.added - r.expected) / r.expected).toBeLessThan(1e-3);
});

test('left alone, the basin holds through the build and spills over in the first wave', async ({ page }) => {
  test.setTimeout(600_000);
  const r = await inPage<{ afterBuild: number; spilledAt: number | null }>(page, `
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const { gameplay } = await import('/src/sim/params.ts');
    const { sourceRate } = await import('/src/game/targets.ts');
    const sim = makeSim(sandbox('normal', { targets: false }));
    const rimRow = Math.round((gameplay.chamberLength + gameplay.basinLength) / params.cellSize);
    // Surface water that got past the rim, litres.
    const past = async () => {
      const hw = await sim.readField('hw');
      let sum = 0;
      for (let i = (rimRow + 12 * scale) * nx; i < hw.length; i++) sum += hw[i];
      return sum * params.cellSize ** 2 * 1000;
    };
    await run(sim, gameplay.buildTime * 60);
    const afterBuild = await past();
    let spilledAt = null;
    // Seconds into the flood.
    for (let t = 5; t <= gameplay.floodTime && spilledAt === null; t += 5) {
      sim.setInletRate(sourceRate(t - 5) / 1000);
      await run(sim, 300);
      if (await past() > 10) spilledAt = t;
    }
    return { afterBuild, spilledAt };
  `);
  console.log('basin', JSON.stringify(r));
  expect(r.afterBuild).toBeLessThan(1);
  expect(r.spilledAt).not.toBeNull();
  expect(r.spilledAt!).toBeLessThan(65);
});
});
