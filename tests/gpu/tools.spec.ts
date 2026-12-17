import { test, expect } from '@playwright/test';
import { inPage, setup } from './helpers';

test.beforeEach(({ page }) => setup(page));

// Shared by the tests below (all run in the page). Positions are in metres: x across the strip,
// y along it. `use` applies a tool `n` times without stepping the physics, so only the tool acts.
const lib = `
  const L = 0.001;
  const { gameplay: g } = await import('/src/sim/params.ts');
  // Capacities and rates in m³ and m³/s.
  const sandCap = g.sandCarry * L, waterCap = g.waterCarry * L, fillRate = g.fillRate * L;
  const dx = params.cellSize;
  const use = (sim, n, hand, tool, at, dir, held = true) => {
    for (let k = 0; k < n; k++) { sim.applyTool(hand, tool, at, dir, held); sim.flushTools(); }
  };
  const release = (sim, hand, tool) => use(sim, 1, hand, tool, { x: 0, y: 0 }, { x: 0, y: 0 }, false);
  const totals = async (sim) => {
    const s = await sim.stats();
    const loads = await sim.loads;
    let sand = s.sand, water = s.water;
    for (const l of loads) { sand += l.sand; water += l.sandWater + l.water; }
    return { sand, water, loads };
  };
  // Sum of a field over the cells whose centres lie within r cells of (x, y) metres.
  const within = (f, x, y, r) => {
    let sum = 0;
    f.forEach((v, i) => { if (Math.hypot((i % nx) + 0.5 - x / dx, Math.floor(i / nx) + 0.5 - y / dx) <= r) sum += v; });
    return sum * dx * dx;
  };
`;

test('carry: sand in the grid plus sand carried stays constant across dig and dump', async ({ page }) => {
  const r = await inPage<{ before: { sand: number; water: number }; full: number; afterDump: number; landed: number; after: { sand: number; water: number }; cap: number }>(page, `
    ${lib}
    // Deep enough that the disc under the hand holds more than a handful.
    const patch = (x, y) => (x >= 20 && x < 84 && y >= 100 && y < 200 ? 0.3 : 0);
    const sim = makeSim({ sand: patch, mixed: (x, y) => 0.1 * patch(x, y) });
    const before = await totals(sim);
    // Hold for 1.5 s: digging a handful a second, the hand is full after 1 s and must stop there.
    use(sim, 90, 0, 'carry', { x: 2.6, y: 7.5 }, { x: 0, y: 0 });
    const full = (await sim.loads)[0].sand;
    release(sim, 0, 'carry');
    // Pressing again with sand in hand drops it, here on bare ground.
    use(sim, 90, 0, 'carry', { x: 2.6, y: 15 }, { x: 0, y: 0 });
    const afterDump = (await sim.loads)[0].sand;
    const landed = within(await sim.readField('hs'), 2.6, 15, 7);
    return { before, full, afterDump, landed, after: await totals(sim), cap: sandCap };
  `);
  // Loads are 32-bit floats on the GPU: equal to about 1 µL.
  expect(r.full).toBeCloseTo(r.cap, 6);
  expect(r.afterDump).toBe(0);
  expect(r.landed).toBeCloseTo(r.cap, 6);
  expect(Math.abs(r.after.sand - r.before.sand) / r.before.sand).toBeLessThan(1e-6);
  expect(Math.abs(r.after.water - r.before.water) / r.before.water).toBeLessThan(1e-6);
});

test('carry: digging bare ground carries nothing, and a hand never holds more than its capacity', async ({ page }) => {
  const r = await inPage<{ bare: number; most: number; cap: number }>(page, `
    ${lib}
    const sim = makeSim({ sand: (x, y) => (y >= 300 ? 0.3 : 0) });
    use(sim, 60, 0, 'carry', { x: 2.6, y: 5 }, { x: 0, y: 0 });
    const bare = (await sim.loads)[0].sand;
    let most = 0;
    for (let k = 0; k < 6; k++) {
      use(sim, 30, 1, 'carry', { x: 2.6, y: 20 }, { x: 0, y: 0 });
      most = Math.max(most, (await sim.loads)[1].sand);
    }
    return { bare, most, cap: sandCap };
  `);
  expect(r.bare).toBe(0);
  // Up to 32-bit rounding of the load (a few µL); never a measurable amount more.
  expect(r.most).toBeLessThanOrEqual(r.cap + 1e-8);
  expect(r.most).toBeGreaterThan(0.97 * r.cap);
});

test('carry: a handful makes a pit and a pile you can see', async ({ page }) => {
  const r = await inPage<{ pit: number; pile: number }>(page, `
    ${lib}
    const sim = makeSim({ sand: () => 0.25 });
    use(sim, 90, 0, 'carry', { x: 2.6, y: 10 }, { x: 0, y: 0 });
    release(sim, 0, 'carry');
    use(sim, 90, 0, 'carry', { x: 2.6, y: 15 }, { x: 0, y: 0 });
    const hs = await sim.readField('hs');
    return { pit: 0.25 - fieldMin(hs), pile: fieldMax(hs) - 0.25 };
  `);
  expect(r.pit).toBeGreaterThan(0.05);
  expect(r.pile).toBeGreaterThan(0.05);
});

test('shove: the sand moves along the stroke and none appears or vanishes', async ({ page }) => {
  const r = await inPage<{ moved: { x: number; y: number }; sand: number[]; hasNaN: boolean }>(page, `
    ${lib}
    const mound = (x, y) => Math.max(0, 0.12 - 0.006 * Math.hypot(x + 0.5 - 52, y + 0.5 - 200));
    const sim = makeSim({ sand: mound });
    const start = centre(await sim.readField('hs'));
    const before = (await sim.stats()).sand;
    // The hand sweeps through the mound at 1.5 m/s towards +x.
    for (let k = 0; k < 40; k++) {
      sim.applyTool(0, 'shove', { x: 1.6 + 1.5 * k / 60, y: 10 }, { x: 1.5, y: 0 }, true);
      sim.step();
    }
    await run(sim, 60);
    const end = centre(await sim.readField('hs'));
    const s = await sim.stats();
    return { moved: { x: end.x - start.x, y: end.y - start.y }, sand: [before, s.sand], hasNaN: s.hasNaN };
  `);
  expect(r.hasNaN).toBe(false);
  expect(r.moved.x).toBeGreaterThan(2);
  expect(Math.abs(r.moved.y)).toBeLessThan(0.5);
  expect(Math.abs(r.sand[1] - r.sand[0]) / r.sand[0]).toBeLessThan(1e-4);
});

test('shove on a thin film of sand produces no NaN', async ({ page }) => {
  const r = await inPage<{ hasNaN: boolean; maxSpeed: number; limit: number }>(page, `
    ${lib}
    const sim = makeSim({ sand: () => 0.002 });
    for (let k = 0; k < 10; k++) {
      sim.applyTool(0, 'shove', { x: 2.6, y: 10 }, { x: 4.5, y: 3 }, true);
      sim.step();
    }
    const s = await sim.stats();
    return { hasNaN: s.hasNaN, maxSpeed: s.maxSpeed, limit: 0.25 * dx / (params.stepMs / 1000 / params.waterSubsteps) };
  `);
  expect(r.hasNaN).toBe(false);
  expect(r.maxSpeed).toBeLessThanOrEqual(r.limit + 1e-6);
});

test('trench: drags a channel along the stroke and piles the sand on both sides', async ({ page }) => {
  const r = await inPage<{ sand: number[]; line: number; left: number; right: number; outside: number }>(page, `
    ${lib}
    const sim = makeSim({ sand: () => 0.2 });
    const before = (await sim.stats()).sand;
    // Along the strip at 1 m/s from y = 5 m to y = 7 m.
    for (let k = 0; k < 120; k++) use(sim, 1, 0, 'trench', { x: 2.6, y: 5 + k / 60 }, { x: 0, y: 1 });
    const hs = await sim.readField('hs');
    const mean = (x0, x1) => { let s = 0, n = 0; for (let y = 110; y < 130; y++) for (let x = x0; x <= x1; x++) { s += hs[y * nx + x]; n++; } return s / n; };
    return { sand: [before, (await sim.stats()).sand], line: mean(51, 52), left: mean(46, 48), right: mean(55, 57), outside: mean(10, 20) };
  `);
  expect(Math.abs(r.sand[1] - r.sand[0]) / r.sand[0]).toBeLessThan(1e-6);
  expect(r.line).toBeLessThan(0.2 - 0.03);
  expect(r.left).toBeGreaterThan(0.2 + 0.01);
  expect(r.right).toBeGreaterThan(0.2 + 0.01);
  expect(r.outside).toBe(Math.fround(0.2));
});

test('pack: a packed wall loses less sand to the same overflowing water than an unpacked one', async ({ page }) => {
  test.setTimeout(360_000);
  const r = await inPage<{ packed: number; plain: number; bonus: number }>(page, `
    ${lib}
    const { gameplay } = await import('/src/sim/params.ts');
    // A wall across the strip on a slope, with water arriving above it fast enough to overtop it.
    const wallY = 150;
    const wall = (x, y) => Math.max(0, 0.15 - 0.5 * Math.max(0, Math.abs(y + 0.5 - wallY) - 3) * dx);
    const scene = {
      terrain: (x, y) => (ny - y) * 0.0005,
      sand: wall,
      mixed: (x, y) => wall(x, y) / 3,
      water: (x, y) => (y < wallY - 10 ? 0.12 : 0),
      inlet: { x0: 0, y0: 0, x1: nx - 1, y1: 3, rate: 0.05 },
    };
    const lost = async (pack) => {
      const sim = makeSim(scene);
      let bonus = 0;
      if (pack) {
        const radius = gameplay.toolRadius;
        gameplay.toolRadius = 16;
        for (let x = 0.2; x < nx * dx; x += 0.5) for (let y = wallY * dx - 0.6; y <= wallY * dx + 0.6; y += 0.4) use(sim, 40, 0, 'pack', { x, y }, { x: 0, y: 0 });
        gameplay.toolRadius = radius;
        bonus = fieldMin((await sim.readField('pack')).filter((_, i) => wall(i % nx, Math.floor(i / nx)) > 0.01));
      }
      const before = within(await sim.readField('hs'), 2.6, wallY * dx, 1e9);
      await run(sim, 600);
      const hs = await sim.readField('hs');
      // Sand still in the wall's own rows.
      let kept = 0;
      hs.forEach((h, i) => { if (Math.abs(Math.floor(i / nx) - wallY) <= 12) kept += h; });
      return { lost: before - kept * dx * dx, bonus };
    };
    const packed = await lost(true);
    const plain = await lost(false);
    return { packed: packed.lost, plain: plain.lost, bonus: packed.bonus };
  `);
  console.log('pack wall', JSON.stringify(r));
  expect(r.bonus).toBe(3000);
  expect(r.plain).toBeGreaterThan(0.002);
  expect(r.packed).toBeLessThan(0.7 * r.plain);
});

test('pack: a packed patch that washes away leaves no bonus on the bare ground', async ({ page }) => {
  test.setTimeout(240_000);
  const r = await inPage<{ packedBefore: number; sandLeft: number; bonusOnBare: number }>(page, `
    ${lib}
    // Slippery ground, so the flood can carry the thin patch off.
    params.friction = 0.1;
    const patch = (x, y) => (Math.hypot(x + 0.5 - 52, y + 0.5 - 100) < 8 ? 0.01 : 0);
    const sim = makeSim({ terrain: (x, y) => (ny - y) * 0.004, sand: patch, water: (x, y) => (y < 90 ? 0.3 : 0) });
    use(sim, 40, 0, 'pack', { x: 2.6, y: 5 }, { x: 0, y: 0 });
    const packedBefore = fieldMax(await sim.readField('pack'));
    await run(sim, 600);
    const [hs, pack] = [await sim.readField('hs'), await sim.readField('pack')];
    let bonusOnBare = 0, sandLeft = 0;
    hs.forEach((h, i) => {
      if (h <= params.dryDepth) bonusOnBare = Math.max(bonusOnBare, pack[i]);
      if (patch(i % nx, Math.floor(i / nx))) sandLeft += h;
    });
    return { packedBefore, sandLeft, bonusOnBare };
  `);
  expect(r.packedBefore).toBe(3000);
  expect(r.sandLeft).toBeLessThan(0.1 * 0.01 * 200);
  expect(r.bonusOnBare).toBe(0);
});

test('wet: a scoop from a puddle soaks into the sand under the hand, and no water is lost', async ({ page }) => {
  const r = await inPage<{ scooped: number; soaked: number; left: number; water: number[] }>(page, `
    ${lib}
    const sim = makeSim({
      water: (x, y) => (y < 100 ? 0.05 : 0),
      sand: (x, y) => (y >= 200 ? 0.1 : 0),
    });
    const before = await totals(sim);
    use(sim, 30, 0, 'wet', { x: 2.6, y: 2.5 }, { x: 0, y: 0 });
    const scooped = (await sim.loads)[0].water;
    release(sim, 0, 'wet');
    const hmBefore = within(await sim.readField('hwMixed'), 2.6, 15, 7);
    use(sim, 30, 0, 'wet', { x: 2.6, y: 15 }, { x: 0, y: 0 });
    const soaked = within(await sim.readField('hwMixed'), 2.6, 15, 7) - hmBefore;
    const after = await totals(sim);
    return { scooped, soaked, left: (await sim.loads)[0].water, water: [before.water, after.water] };
  `);
  expect(r.scooped).toBeCloseTo(0.0005, 9);
  expect(r.soaked).toBeCloseTo(0.0005, 8);
  expect(r.left).toBe(0);
  expect(Math.abs(r.water[1] - r.water[0]) / r.water[0]).toBeLessThan(1e-6);
});

test('fill: only in the tap zone, at the fill rate, up to the capacity', async ({ page }) => {
  const r = await inPage<{ oneSecond: number; threeSeconds: number; onSand: number; rate: number; cap: number }>(page, `
    ${lib}
    const sim = makeSim({});
    use(sim, 60, 0, 'fill', { x: 2.6, y: -0.5 }, { x: 0, y: 0 });
    const oneSecond = (await sim.loads)[0].water;
    use(sim, 120, 0, 'fill', { x: 2.6, y: -0.5 }, { x: 0, y: 0 });
    const threeSeconds = (await sim.loads)[0].water;
    use(sim, 120, 1, 'fill', { x: 2.6, y: 0.5 }, { x: 0, y: 0 });
    return { oneSecond, threeSeconds, onSand: (await sim.loads)[1].water, rate: fillRate, cap: waterCap };
  `);
  // One second fills at the rate, three fill the hand (capacity = 2 s of filling).
  expect(r.cap / r.rate).toBe(2);
  expect(r.oneSecond).toBeCloseTo(r.rate, 7);
  expect(r.threeSeconds).toBeCloseTo(r.cap, 7);
  expect(r.onSand).toBe(0);
});

test('scoop: a 1 L puddle gives at most 1 L, nothing is lost, and water tools never touch the sand', async ({ page }) => {
  const r = await inPage<{ carried: number; water: number[]; sandSame: boolean; deformSame: boolean }>(page, `
    ${lib}
    // 1 L in a 4 x 4 cell puddle, next to sand the hand reaches too.
    const depth = 0.001 / (16 * dx * dx);
    const sim = makeSim({
      water: (x, y) => (x >= 50 && x < 54 && y >= 98 && y < 102 ? depth : 0),
      sand: (x, y) => (x >= 56 && x < 60 && y >= 98 && y < 102 ? 0.1 : 0),
      mixed: (x, y) => (x >= 56 && x < 60 && y >= 98 && y < 102 ? 0.02 : 0),
    });
    const before = await totals(sim);
    const hs0 = await sim.readField('hs');
    const deform0 = await Promise.all(['theta', 'Pxx', 'Pxy', 'Pyy', 'pack'].map((f) => sim.readField(f)));
    use(sim, 120, 0, 'scoop', { x: 2.6, y: 5 }, { x: 0, y: 0 });
    const carried = (await sim.loads)[0].water;
    const after = await totals(sim);
    // Every water tool over the sand.
    use(sim, 60, 0, 'fill', { x: 2.6, y: -0.5 }, { x: 0, y: 0 });
    use(sim, 30, 0, 'push', { x: 2.8, y: 5 }, { x: 2, y: 1 });
    use(sim, 5, 0, 'splash', { x: 2.8, y: 5 }, { x: 0, y: 0 });
    use(sim, 30, 0, 'scoop', { x: 2.8, y: 5 }, { x: 0, y: 0 });
    const hs1 = await sim.readField('hs');
    const deform1 = await Promise.all(['theta', 'Pxx', 'Pxy', 'Pyy', 'pack'].map((f) => sim.readField(f)));
    return {
      carried, water: [before.water, after.water],
      sandSame: hs1.every((h, i) => h === hs0[i]),
      deformSame: deform1.every((f, k) => f.every((v, i) => v === deform0[k][i])),
    };
  `);
  expect(r.carried).toBeLessThanOrEqual(0.001 + 1e-9);
  expect(r.carried).toBeGreaterThan(0.001 - 1e-6);
  expect(Math.abs(r.water[1] - r.water[0]) / r.water[0]).toBeLessThan(1e-6);
  expect(r.sandSame).toBe(true);
  expect(r.deformSame).toBe(true);
});

test('push: water under the hand speeds up along the stroke, never past the speed limit', async ({ page }) => {
  const r = await inPage<{ mean: number[]; fastest: number; limit: number }>(page, `
    ${lib}
    const sim = makeSim({ water: () => 0.1 });
    const meanU = async () => {
      const [u, v] = [await sim.readField('uw'), await sim.readField('vw')];
      let su = 0, sv = 0, n = 0;
      u.forEach((_, i) => { if (Math.hypot((i % nx) + 0.5 - 52, Math.floor(i / nx) + 0.5 - 200) <= 5) { su += u[i]; sv += v[i]; n++; } });
      return [su / n, sv / n];
    };
    use(sim, 1, 0, 'push', { x: 2.6, y: 10 }, { x: 1.5, y: 0 });
    const mean = await meanU();
    use(sim, 10, 0, 'push', { x: 2.6, y: 10 }, { x: 50, y: -50 });
    return { mean, fastest: (await sim.stats()).maxSpeed, limit: 0.25 * dx / (params.stepMs / 1000 / params.waterSubsteps) };
  `);
  expect(r.mean[0]).toBeGreaterThan(1);
  expect(Math.abs(r.mean[1])).toBeLessThan(1e-6);
  expect(r.fastest).toBeLessThanOrEqual(r.limit + 1e-6);
});

test('splash: the carried water lands within the tool radius and the hand is empty', async ({ page }) => {
  const r = await inPage<{ landed: number; onTop: number; elsewhere: number; left: number; cap: number }>(page, `
    ${lib}
    const { gameplay } = await import('/src/sim/params.ts');
    const sim = makeSim({ sand: (x, y) => (y >= 150 && y < 250 ? 0.1 : 0) });
    use(sim, 120, 0, 'fill', { x: 2.6, y: -0.5 }, { x: 0, y: 0 });
    use(sim, 1, 0, 'splash', { x: 2.6, y: 10 }, { x: 0, y: 0 });
    const [hw, hm] = [await sim.readField('hw'), await sim.readField('hwMixed')];
    const total = hw.map((w, i) => w + hm[i]);
    const landed = within(total, 2.6, 10, gameplay.toolRadius + 0.01);
    // It lands as water you can see: on top of the sand, none of it inside.
    const onTop = within(hw, 2.6, 10, gameplay.toolRadius + 0.01);
    return { landed, onTop, elsewhere: total.reduce((a, b) => a + b, 0) * dx * dx - landed, left: (await sim.loads)[0].water, cap: waterCap };
  `);
  expect(r.landed).toBeCloseTo(r.cap, 6);
  expect(r.onTop).toBeCloseTo(r.cap, 6);
  expect(r.elsewhere).toBe(0);
  expect(r.left).toBe(0);
});

test('splash then scoop: the water team gets its splashed water back', async ({ page }) => {
  const r = await inPage<{ scooped: number; cap: number }>(page, `
    ${lib}
    const sim = makeSim({ sand: () => 0.25, mixed: () => 0.25 / 3 });
    use(sim, 120, 0, 'fill', { x: 2.6, y: -0.5 }, { x: 0, y: 0 });
    use(sim, 1, 0, 'splash', { x: 2.6, y: 10 }, { x: 0, y: 0 });
    use(sim, 150, 0, 'scoop', { x: 2.6, y: 10 }, { x: 0, y: 0 });
    return { scooped: (await sim.loads)[0].water, cap: waterCap };
  `);
  expect(r.scooped).toBeCloseTo(r.cap, 6);
});

test('a tool held for 1 s does the same at 30 and 60 frames per second', async ({ page }) => {
  const r = await inPage<{ same: boolean; carried: number[] }>(page, `
    ${lib}
    const { advance } = await import('/src/game/play.ts');
    const { Hand } = await import('/src/game/hand.ts');
    const out = [];
    for (const fps of [60, 30]) {
      const sim = makeSim({ sand: () => 0.1 });
      const hand = new Hand('sand', { x: 2.6, y: 5 });
      hand.tool = 'carry';
      const player = { hand, target: { x: 2.6, y: 6 }, held: true };
      for (let f = 0; f < fps; f++) advance(sim, [player], 60 / fps);
      out.push({ hs: await sim.readField('hs'), carried: (await sim.loads)[0].sand });
    }
    return { same: out[0].hs.every((h, i) => h === out[1].hs[i]), carried: out.map((o) => o.carried) };
  `);
  expect(r.same).toBe(true);
  expect(r.carried[0]).toBe(r.carried[1]);
  expect(r.carried[0]).toBeGreaterThan(0.002);
});

test('every tool reports what it did, or why it could not', async ({ page }) => {
  const r = await inPage<Record<string, string>>(page, `
    ${lib}
    const sim = makeSim({
      sand: (x, y) => (y >= 100 && y < 200 ? 0.2 : 0),
      water: (x, y) => (y >= 300 && y < 400 ? 0.05 : 0),
    });
    const out = {};
    const check = async (label, hand, tool, at, dir, n = 1, held = true) => {
      use(sim, n, hand, tool, at, dir, held);
      out[label] = (await sim.reports)[hand].code;
    };
    const still = { x: 0, y: 0 }, moving = { x: 0, y: 1.5 };
    const sand = { x: 2.6, y: 7.5 }, bare = { x: 2.6, y: 12.5 }, water = { x: 2.6, y: 17.5 }, tap = { x: 2.6, y: -0.5 };
    // Bare ground that Carry never drops sand on.
    const empty = { x: 2.6, y: 25 };
    await check('not held', 0, 'carry', sand, still, 1, false);
    await check('carry on bare ground', 0, 'carry', bare, still);
    release(sim, 0, 'carry');
    await check('carry on sand', 0, 'carry', sand, still);
    await check('carry when full', 0, 'carry', sand, still, 90);
    release(sim, 0, 'carry');
    await check('carry drop', 0, 'carry', bare, still);
    await check('carry in the tap zone', 1, 'carry', tap, still);
    await check('shove standing still', 0, 'shove', sand, still);
    await check('shove on bare ground', 0, 'shove', empty, moving);
    await check('shove on sand', 0, 'shove', sand, moving);
    await check('trench standing still', 0, 'trench', sand, still);
    await check('trench on bare ground', 0, 'trench', empty, moving);
    await check('trench on sand', 0, 'trench', sand, moving);
    await check('pack on bare ground', 0, 'pack', empty, still);
    await check('pack on sand', 0, 'pack', sand, still);
    await check('pack when fully packed', 0, 'pack', sand, still, 60);
    await check('fill on the sand', 2, 'fill', sand, still);
    await check('fill at the tap', 2, 'fill', tap, still);
    await check('fill when full', 2, 'fill', tap, still, 150);
    await check('splash with an empty hand', 3, 'splash', bare, still);
    await check('splash', 2, 'splash', bare, still);
    await check('scoop on dry sand', 3, 'scoop', sand, still);
    await check('scoop on water', 3, 'scoop', water, still);
    await check('push on dry sand', 3, 'push', sand, moving);
    await check('push on water', 3, 'push', water, moving);
    await check('wet on dry sand', 1, 'wet', sand, still);
    release(sim, 1, 'wet');
    await check('wet on water', 1, 'wet', water, still, 30);
    release(sim, 1, 'wet');
    await check('wet on sand with water', 1, 'wet', sand, still, 30);
    // A success is remembered for the readout even after the hand moves on: Splash lasts one step.
    const last = (await sim.reports)[2];
    out['last success of hand 2'] = last.okCode + ' ' + last.okTool + ' ' + (last.okCount > 0);
    return out;
  `);
  expect(r).toEqual({
    'not held': 'idle',
    'carry on bare ground': 'nothingToTake',
    'carry on sand': 'took',
    'carry when full': 'handFull',
    'carry drop': 'gave',
    'carry in the tap zone': 'offSand',
    'shove standing still': 'notMoving',
    'shove on bare ground': 'nothingThere',
    'shove on sand': 'worked',
    'trench standing still': 'notMoving',
    'trench on bare ground': 'nothingThere',
    'trench on sand': 'worked',
    'pack on bare ground': 'nothingThere',
    'pack on sand': 'worked',
    'pack when fully packed': 'alreadyDone',
    'fill on the sand': 'notAtTap',
    'fill at the tap': 'took',
    'fill when full': 'handFull',
    'splash with an empty hand': 'nothingToGive',
    'splash': 'gave',
    'scoop on dry sand': 'nothingToTake',
    'scoop on water': 'took',
    'push on dry sand': 'nothingThere',
    'push on water': 'worked',
    'wet on dry sand': 'nothingToTake',
    'wet on water': 'handFull',
    'wet on sand with water': 'nothingToGive',
    'last success of hand 2': 'gave splash true',
  });
});
