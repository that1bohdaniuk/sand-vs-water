import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, type Grid } from './helpers';

// A small sandbox, 4.8 x 8 m, so the tests that run the physics stay quick.
const small: Grid = { width: 96, height: 160 };
const smallHigh: Grid = { width: 192, height: 320, quality: 'high' };

test.beforeEach(({ page }) => setup(page, small));

// Shared by the tests below (all run in the page). Positions are in metres: x across the strip,
// y along it. `act` applies an action `n` times without stepping the physics, so only the brush acts.
const lib = `
  const L = 0.001;
  const { gameplay: g, maxSpeed } = await import('/src/sim/params.ts');
  const dx = params.cellSize;
  const dt = params.stepMs / 1000;
  const unit = (a, b) => { const d = Math.hypot(b.x - a.x, b.y - a.y); return d > 1e-12 ? { x: (b.x - a.x) / d, y: (b.y - a.y) / d } : { x: 0, y: 0 }; };
  const action = (kind, strength, from, to = from, extra = {}) => ({ kind, strength, from, to, dir: unit(from, to), ...extra });
  const act = (sim, hand, team, a, n = 1) => {
    for (let k = 0; k < n; k++) { sim.apply(hand, team, a); sim.flushBrushes(); }
  };
  /** Applies a stroke through the points, one step per segment. */
  const stroke = (sim, hand, team, kind, strength, points, extra = {}) => {
    for (let k = 1; k < points.length; k++) act(sim, hand, team, action(kind, strength, points[k - 1], points[k], extra));
  };
  const totals = async (sim) => {
    const s = await sim.stats();
    const loads = await sim.loads;
    let sand = s.sand, water = s.water;
    for (const l of loads) { sand += l.sand; water += l.sandWater + l.water; }
    return { sand, water, loads };
  };
  const cell = (x, y) => Math.floor(y / dx) * nx + Math.floor(x / dx);
  // Height-weighted centre of a field (or of a change in it), metres.
  const centreOf = (f) => {
    let x = 0, y = 0, sum = 0;
    f.forEach((v, i) => { x += v * ((i % nx) + 0.5) * dx; y += v * (Math.floor(i / nx) + 0.5) * dx; sum += v; });
    return { x: x / sum, y: y / sum, sum: sum * dx * dx };
  };
  const minus = (a, b) => a.map((v, i) => v - b[i]);
  // The brush's sizes in cells of the grid.
  const cells = (metres) => Math.round(metres / dx);
`;

// Conservation, at both qualities.
for (const grid of [small, smallHigh]) test.describe(gridName(grid), () => {
test.beforeEach(({ page }) => setup(page, grid));

test('every action conserves sand and water, except the tap, which makes water at 25 L/s times strength', async ({ page }) => {
  const r = await inPage<{ steps: Record<string, { sand: number; water: number }>; tapMade: number; tapExpected: number }>(page, `
    ${lib}
    // Sand on the left half, a puddle on the right.
    const sim = makeSim({
      sand: (x, y) => (x < nx / 2 ? 0.15 + 0.001 * y / scale : 0),
      mixed: (x, y) => (x < nx / 2 ? 0.05 : 0),
      water: (x, y) => (x >= nx / 2 + 4 * scale ? 0.04 : 0),
    });
    const start = await totals(sim);
    const steps = {};
    const check = async (label) => {
      const t = await totals(sim);
      steps[label] = { sand: t.sand - start.sand, water: t.water - start.water };
    };
    const sand = { x: 1.2, y: 3 }, puddle = { x: 3.6, y: 3 };
    act(sim, 0, 'sand', action('grab', 1, sand), 90); await check('sand grab until full');
    act(sim, 0, 'sand', action('grab', 0.5, sand), 10); await check('sand grab when full');
    act(sim, 0, 'sand', action('pour', 1, { x: 1, y: 5 }), 20); await check('sand pour');
    stroke(sim, 0, 'sand', 'draw', 1, [0, 1, 2, 3, 4, 5].map((k) => ({ x: 0.6 + 0.2 * k, y: 6 }))); await check('sand draw');
    stroke(sim, 0, 'sand', 'carve', 1, [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ x: 1, y: 1 + 0.05 * k }))); await check('sand carve, ball filling');
    sim.setLoad(1, { sand: g.sandCarry * L, sandWater: 0, water: 0 });
    // That ball came from outside the sandbox: count it from here on.
    start.sand += g.sandCarry * L;
    const withFull = await totals(sim);
    stroke(sim, 1, 'sand', 'carve', 1, [0, 1, 2, 3, 4].map((k) => ({ x: 0.5 + 0.05 * k, y: 2 })));
    const afterFull = await totals(sim);
    steps['sand carve, ball full'] = { sand: afterFull.sand - withFull.sand, water: afterFull.water - withFull.water };
    act(sim, 0, 'sand', action('pat', 1, sand, sand, { targetHeight: 0.15 }), 30); await check('sand pat');
    act(sim, 0, 'sand', action('shove', 1, sand, { x: 1.22, y: 3 }), 10); await check('sand shove');
    act(sim, 0, 'sand', action('throw', 1, sand, sand, { dir: { x: 0, y: 1 } })); await check('sand throw');
    act(sim, 0, 'sand', action('grab', 1, puddle), 30); await check('sand hand grabs water off the sand');
    act(sim, 0, 'sand', action('pour', 1, sand), 30); await check('sand hand pours water on sand');
    act(sim, 2, 'water', action('grab', 1, puddle), 60); await check('water grab');
    act(sim, 2, 'water', action('carve', 1, puddle, { x: 3.62, y: 3 }), 10); await check('water carve');
    act(sim, 2, 'water', action('draw', 1, { x: 3.5, y: 5 }, { x: 3.6, y: 5 }), 10); await check('water draw');
    act(sim, 2, 'water', action('pour', 1, { x: 3.5, y: 6 }), 10); await check('water pour');
    act(sim, 2, 'water', action('shove', 1, puddle, { x: 3.62, y: 3 }), 10); await check('water shove');
    act(sim, 2, 'water', action('pat', 1, sand), 10); await check('water pat');
    act(sim, 2, 'water', action('throw', 1, puddle, puddle, { dir: { x: -1, y: 0 } })); await check('water throw');
    // The tap: water appears in the hand, at the rate, and nowhere else.
    const before = await totals(sim);
    act(sim, 3, 'water', action('grab', 0.5, { x: 2, y: -0.5 }), 30);
    const after = await totals(sim);
    return { steps, tapMade: after.water - before.water, tapExpected: 30 * g.waterRate * L * 0.5 * dt };
  `);
  for (const [label, d] of Object.entries(r.steps)) {
    expect.soft(Math.abs(d.sand), `${label}: sand`).toBeLessThan(1e-6);
    expect.soft(Math.abs(d.water), `${label}: water`).toBeLessThan(1e-6);
  }
  expect(r.tapMade).toBeCloseTo(r.tapExpected, 7);
  expect(r.tapExpected).toBeGreaterThan(0.005);
});

test('a hand holds at most its ball: 30 L of sand, 50 L of water for the water team, 5 L for the sand team', async ({ page }) => {
  const r = await inPage<{ sand: number; water: number; sandTeamWater: number }>(page, `
    ${lib}
    // Deep enough that the brush's own patch holds more than a full ball (the physics does not run here).
    const sim = makeSim({ sand: (x) => (x < nx / 2 ? 0.3 : 0), water: (x) => (x >= nx / 2 ? 0.3 : 0) });
    act(sim, 0, 'sand', action('grab', 1, { x: 1.2, y: 3 }), 150);
    act(sim, 1, 'water', action('grab', 1, { x: 3.6, y: 3 }), 200);
    act(sim, 2, 'sand', action('grab', 1, { x: 3.6, y: 5 }), 100);
    const loads = await sim.loads;
    return { sand: loads[0].sand / L, water: loads[1].water / L, sandTeamWater: loads[2].water / L };
  `);
  expect(r.sand).toBeCloseTo(30, 4);
  expect(r.water).toBeCloseTo(50, 4);
  expect(r.sandTeamWater).toBeCloseTo(5, 4);
});
});

test('every brush covers the same area in metres at both qualities', async ({ page }) => {
  const areas: Record<string, number>[] = [];
  for (const grid of [small, smallHigh]) {
    await setup(page, grid);
    areas.push(await inPage<Record<string, number>>(page, `
      ${lib}
      const out = {};
      // Square metres where a field changed.
      const changed = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 1e-9 ? 1 : 0), 0) * dx * dx;
      const at = { x: 2.4, y: 4 }, end = { x: 2.4, y: 4.6 };
      const full = { sand: g.sandCarry * L, sandWater: 0, water: 0 };
      for (const kind of ['grab', 'carve', 'pour', 'draw', 'pat']) {
        const sim = makeSim({ sand: (x, y) => 0.2 + 0.0005 * y / scale });
        if (kind !== 'grab') sim.setLoad(0, full);
        const before = await sim.readField('hs');
        act(sim, 0, 'sand', action(kind, 1, at, kind === 'carve' || kind === 'draw' ? end : at, { targetHeight: 0.1 }));
        out[kind] = changed(await sim.readField('hs'), before);
      }
      const sim = makeSim({});
      const none = await sim.readField('hw');
      sim.addWater(2.4 / dx, 4 / dx, cells(params.pourRadius), 0.02);
      out['debug pour'] = changed(await sim.readField('hw'), none);
      return out;
    `));
  }
  const [standard, high] = areas;
  console.log('brush areas m²', JSON.stringify(areas));
  for (const kind of Object.keys(standard)) {
    expect.soft(standard[kind], kind).toBeGreaterThan(0.1);
    // Whole cells are counted, so a coarse edge is off by a few per cent.
    expect.soft(high[kind] / standard[kind], kind).toBeGreaterThan(0.9);
    expect.soft(high[kind] / standard[kind], kind).toBeLessThan(1.12);
  }
});

test('brushes have a soft edge: at 90% of the radius a grab digs less than a quarter of the centre depth', async ({ page }) => {
  const r = await inPage<{ centre: number; edge: number; outside: number }>(page, `
    ${lib}
    const sim = makeSim({ sand: () => 0.2 });
    const at = { x: 48.5 * dx, y: 80.5 * dx };
    const before = await sim.readField('hs');
    act(sim, 0, 'sand', action('grab', 1, at), 40);
    const hs = await sim.readField('hs');
    const depth = (cells) => before[80 * nx + 48 + cells] - hs[80 * nx + 48 + cells];
    return { centre: depth(0), edge: depth(Math.round(0.9 * cells(g.brushRadius))), outside: depth(cells(g.brushRadius) + 1) };
  `);
  expect(r.centre).toBeGreaterThan(0.005);
  expect(r.edge).toBeLessThan(0.25 * r.centre);
  expect(r.edge).toBeGreaterThanOrEqual(0);
  expect(r.outside).toBe(0);
});

test('carve along 2 m in 4 steps leaves a continuous channel; spoil fills the ball, then lands on 3-cell banks', async ({ page }) => {
  const r = await inPage<{ shallowest: number; ball: number; dug: number; bankLeft: number; bankRight: number; beyond: number; dugFull: number }>(page, `
    ${lib}
    // Along the centres of one column of cells, so cells across the stroke sit a whole number of cells off it.
    const x0 = 48.5 * dx;
    const points = [0, 1, 2, 3, 4].map((k) => ({ x: x0, y: 2 + 0.5 * k }));
    // An empty ball: all the spoil goes into it.
    const a = makeSim({ sand: () => 0.2 });
    const before = await a.readField('hs');
    stroke(a, 0, 'sand', 'carve', 1, points);
    const after = await a.readField('hs');
    let shallowest = Infinity;
    for (let y = 2; y <= 4; y += dx / 2) shallowest = Math.min(shallowest, before[cell(x0, y)] - after[cell(x0, y)]);
    const dug = (before.reduce((s, v) => s + v, 0) - after.reduce((s, v) => s + v, 0)) * dx * dx;
    const ball = (await a.loads)[0].sand;

    // A full ball: the spoil lands on the banks, beside the channel, evenly on both sides.
    const b = makeSim({ sand: () => 0.2 });
    b.setLoad(0, { sand: g.sandCarry * L, sandWater: 0, water: 0 });
    stroke(b, 0, 'sand', 'carve', 1, points);
    const full = await b.readField('hs');
    const side = (from, to) => { let s = 0; for (let y = 2.2; y <= 3.8; y += dx) for (let c = from; c <= to; c++) { const i = cell(x0 + c * dx, y); s += full[i] - before[i]; } return s * dx * dx; };
    const R = cells(g.brushRadius), W = cells(g.bankWidth);
    const dugFull = (before.reduce((s, v) => s + v, 0) - full.reduce((s, v) => s + v, 0)) * dx * dx;
    return {
      shallowest, ball, dug,
      bankLeft: side(-(R + W), -(R + 1)), bankRight: side(R + 1, R + W),
      beyond: Math.abs(side(R + W + 1, R + W + 3)) + Math.abs(side(-(R + W + 3), -(R + W + 1))),
      dugFull,
    };
  `);
  expect(r.shallowest).toBeGreaterThan(0);
  expect(r.ball).toBeCloseTo(r.dug, 8);
  expect(r.dug).toBeGreaterThan(0);
  expect(r.bankLeft).toBeGreaterThan(0);
  expect(r.bankRight).toBeCloseTo(r.bankLeft, 6);
  expect(r.beyond).toBeLessThan(1e-9);
  expect(Math.abs(r.dugFull)).toBeLessThan(1e-6);
});

test('draw along a 2 m curve builds an 8-cell ridge whose crest follows the curve, with no gaps', async ({ page }) => {
  const r = await inPage<{ lowestCrest: number; crestOff: number; widthOk: boolean; outside: number }>(page, `
    ${lib}
    const sim = makeSim({});
    sim.setLoad(0, { sand: g.sandCarry * L, sandWater: 0, water: 0 });
    // A gentle arc, 2 m long, drawn over 2 s at 40%: 24 L, inside the ball.
    const curve = (t) => ({ x: 2.4 + 0.6 * Math.sin(t * 1.6), y: 2 + 2 * t * 0.95 });
    const points = Array.from({ length: 121 }, (_, k) => curve(k / 120));
    stroke(sim, 0, 'sand', 'draw', 0.4, points);
    const hs = await sim.readField('hs');
    let lowestCrest = Infinity, crestOff = 0, widthOk = true, outside = 0;
    const R = cells(g.ridgeWidth / 2);
    for (let k = 4; k <= 116; k += 2) {
      const p = points[k], q = points[k + 1];
      const along = unit(p, q), across = { x: -along.y, y: along.x };
      const at = (o) => hs[cell(p.x + across.x * o * dx, p.y + across.y * o * dx)];
      lowestCrest = Math.min(lowestCrest, at(0));
      // The crest is on the curve: nothing across the ridge is higher than a cell off it.
      let best = 0, bestAt = 0;
      for (let o = -R; o <= R; o++) if (at(o) > best) { best = at(o); bestAt = o; }
      crestOff = Math.max(crestOff, Math.abs(bestAt));
      if (!(at(-R + 1.5) > 0 && at(R - 1.5) > 0)) widthOk = false;
      outside = Math.max(outside, at(R + 1.5), at(-R - 1.5));
    }
    return { lowestCrest, crestOff, widthOk, outside };
  `);
  expect(r.lowestCrest).toBeGreaterThan(0.005);
  expect(r.crestOff).toBeLessThanOrEqual(1);
  expect(r.widthOk).toBe(true);
  expect(r.outside).toBe(0);
});

test('pat on a slope flattens toward the target height, keeps the sand, and packs it', async ({ page }) => {
  const r = await inPage<{ spreadBefore: number; spreadAfter: number; offBefore: number; offAfter: number; sandChange: number; packed: number }>(page, `
    ${lib}
    // Sand rising 1 cm per 10 cm along y.
    const sim = makeSim({ sand: (x, y) => 0.1 + 0.005 * (y - 80) + (y < 60 ? 0.1 : 0) });
    const at = { x: 48.5 * dx, y: 80.5 * dx };
    const target = 0.1;
    const core = [];
    for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) core.push((80 + y) * nx + 48 + x);
    const measure = (hs) => {
      const v = core.map((i) => hs[i]);
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      return { spread: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length), off: v.reduce((a, b) => a + Math.abs(b - target), 0) / v.length };
    };
    const before = await sim.readField('hs');
    const t0 = await totals(sim);
    act(sim, 0, 'sand', action('pat', 1, at, at, { targetHeight: target }), 60);
    const after = await sim.readField('hs');
    const t1 = await totals(sim);
    const pack = await sim.readField('pack');
    return {
      spreadBefore: measure(before).spread, spreadAfter: measure(after).spread,
      offBefore: measure(before).off, offAfter: measure(after).off,
      sandChange: t1.sand - t0.sand, packed: pack[80 * nx + 48],
    };
  `);
  expect(r.spreadAfter).toBeLessThan(0.5 * r.spreadBefore);
  expect(r.offAfter).toBeLessThan(r.offBefore);
  expect(Math.abs(r.sandChange)).toBeLessThan(1e-6);
  expect(r.packed).toBeGreaterThan(0);
});

test('shove moves sand and push moves water along the stroke, never faster than the speed limit', async ({ page }) => {
  const r = await inPage<{ sandMoved: number; waterMoved: number; fastest: number; limit: number }>(page, `
    ${lib}
    const pile = (x, y) => Math.max(0, 0.15 - 0.01 * Math.hypot(x - 48, y - 80));
    const centreX = (f) => centreOf(f).x;
    // A loose pile shoved towards +x by a fast stroke.
    const a = makeSim({ sand: pile, params: { cohesion0: 0 } });
    const sx0 = centreX(await a.readField('hs'));
    for (let k = 0; k < 12; k++) {
      const from = { x: 2.2 + 0.05 * k, y: 4 }, to = { x: 2.25 + 0.05 * k, y: 4 };
      a.apply(0, 'sand', action('shove', 1, from, to)); a.step();
    }
    const v = await a.readField('us');
    const fastest = v.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
    await run(a, 30);
    const sx1 = centreX(await a.readField('hs'));
    // A puddle pushed the same way by the water hand.
    const b = makeSim({ water: (x, y) => (Math.hypot(x - 48, y - 80) < 12 ? 0.03 : 0) });
    const wx0 = centreX(await b.readField('hw'));
    for (let k = 0; k < 12; k++) {
      const from = { x: 2.2 + 0.05 * k, y: 4 }, to = { x: 2.25 + 0.05 * k, y: 4 };
      b.apply(2, 'water', action('shove', 1, from, to)); b.step();
    }
    const fastestW = (await b.readField('uw')).reduce((m, s) => Math.max(m, Math.abs(s)), 0);
    await run(b, 30);
    const wx1 = centreX(await b.readField('hw'));
    return { sandMoved: sx1 - sx0, waterMoved: wx1 - wx0, fastest: Math.max(fastest, fastestW), limit: maxSpeed() };
  `);
  expect(r.sandMoved).toBeGreaterThan(0.005);
  expect(r.waterMoved).toBeGreaterThan(0.01);
  expect(r.fastest).toBeLessThanOrEqual(r.limit + 1e-5);
});

test('a thrown ball flies first, then lands up to 3 m along the flick, at the edge if that is closer; thrown water arrives moving', async ({ page }) => {
  const r = await inPage<{ flying: { air: number; hand: number; ground: number; flights: number }; land: { x: number; y: number; sum: number }; edge: { x: number; y: number; sum: number }; water: { x: number; y: number; sum: number }; waterSpeed: number; length: number; empty: number[] }>(page, `
    ${lib}
    const a = makeSim({});
    a.setLoad(0, { sand: 0.02, sandWater: 0.002, water: 0 });
    act(a, 0, 'sand', action('throw', 1, { x: 2, y: 2 }, { x: 2, y: 2 }, { dir: { x: 0, y: 1 } }));
    // The ball is in the air first: out of the hand, not yet on the ground.
    const flying = { air: (await a.loads)[4].sand, hand: (await a.loads)[0].sand, ground: (await a.stats()).sand, flights: a.flights.length };
    a.landFlights();
    const land = centreOf(await a.readField('hs'));
    // From near the far end, the throw stops at the edge of the grid.
    a.setLoad(1, { sand: 0.02, sandWater: 0, water: 0 });
    const before = await a.readField('hs');
    act(a, 1, 'sand', action('throw', 1, { x: 3, y: 7 }, { x: 3, y: 7 }, { dir: { x: 0, y: 1 } }));
    a.landFlights();
    const edge = centreOf(minus(await a.readField('hs'), before));
    // Water thrown sideways arrives moving that way.
    const b = makeSim({});
    b.setLoad(2, { sand: 0, sandWater: 0, water: 0.02 });
    act(b, 2, 'water', action('throw', 0.5, { x: 1, y: 4 }, { x: 1, y: 4 }, { dir: { x: 1, y: 0 } }));
    b.landFlights();
    const water = centreOf(await b.readField('hw'));
    const uw = await b.readField('uw');
    const loads = await b.loads;
    const aLoads = await a.loads;
    return { flying, land, edge, water, waterSpeed: uw[cell(water.x, water.y)], length: ny * dx, empty: [aLoads[0].sand, aLoads[0].sandWater, aLoads[1].sand, loads[2].water] };
  `);
  expect(r.flying.air).toBeCloseTo(0.02, 6);
  expect([r.flying.hand, r.flying.ground, r.flying.flights]).toEqual([0, 0, 1]);
  expect(r.land.y).toBeCloseTo(5, 1);
  expect(r.land.x).toBeCloseTo(2, 1);
  expect(r.land.sum).toBeCloseTo(0.02, 6);
  expect(r.edge.y).toBeLessThan(r.length);
  expect(r.edge.y).toBeGreaterThan(r.length - 0.4);
  expect(r.edge.sum).toBeCloseTo(0.02, 6);
  expect(r.water.x).toBeCloseTo(2.5, 1);
  expect(r.waterSpeed).toBeGreaterThan(1);
  expect(r.empty).toEqual([0, 0, 0, 0]);
});

test('a thrown ball lands after throwFlight seconds of steps, or at once when the hand throws again', async ({ page }) => {
  const r = await inPage<{ steps: number; airborne: number[]; again: number[] }>(page, `
    ${lib}
    const sim = makeSim({});
    const steps = Math.round(g.throwFlight / dt);
    sim.setLoad(0, { sand: 0.01, sandWater: 0, water: 0 });
    sim.apply(0, 'sand', action('throw', 1, { x: 2, y: 2 }, { x: 2, y: 2 }, { dir: { x: 0, y: 1 } }));
    const airborne = [];
    for (let k = 0; k <= steps; k++) { airborne.push(sim.flights.length); sim.step(); }
    airborne.push(sim.flights.length);
    // Two throws in a row: the first lands when the second leaves.
    sim.setLoad(1, { sand: 0.01, sandWater: 0, water: 0 });
    act(sim, 1, 'sand', action('throw', 1, { x: 1, y: 2 }, { x: 1, y: 2 }, { dir: { x: 0, y: 1 } }));
    sim.setLoad(1, { sand: 0.01, sandWater: 0, water: 0 });
    act(sim, 1, 'sand', action('throw', 1, { x: 3, y: 2 }, { x: 3, y: 2 }, { dir: { x: 0, y: 1 } }));
    const loads = await sim.loads;
    return { steps, airborne, again: [sim.flights.length, loads[5].sand] };
  `);
  // The throw leaves at the start of the first step and lands at the start of the one throwFlight later.
  expect(r.airborne.slice(1, -1).every((n) => n === 1)).toBe(true);
  expect(r.airborne[r.airborne.length - 1]).toBe(0);
  expect(r.again[0]).toBe(1);
  expect(r.again[1]).toBeCloseTo(0.01, 6);
});

test('the water hand never changes the sand, its deformation or its packing', async ({ page }) => {
  const r = await inPage<boolean[]>(page, `
    ${lib}
    const sim = makeSim({ sand: (x, y) => 0.1 + 0.002 * y, mixed: () => 0.03, water: (x) => (x > 60 ? 0.05 : 0.01) });
    // Pack and deform the sand a little first, so the fields are not trivially uniform.
    act(sim, 0, 'sand', action('pat', 1, { x: 1, y: 3 }, { x: 1, y: 3 }, { targetHeight: 0.1 }), 10);
    await run(sim, 5);
    const names = ['hs', 'theta', 'Pxx', 'Pxy', 'Pyy', 'pack'];
    const before = await Promise.all(names.map((n) => sim.readField(n)));
    const at = { x: 2, y: 3 };
    sim.setLoad(2, { sand: 0, sandWater: 0, water: 0.01 });
    for (const kind of ['grab', 'carve', 'pour', 'draw', 'pat', 'shove', 'throw']) {
      act(sim, 2, 'water', action(kind, 1, at, { x: 2.05, y: 3 }, { targetHeight: 0 }), 5);
    }
    act(sim, 2, 'water', action('grab', 1, { x: 3.5, y: 3 }), 20);
    act(sim, 2, 'water', action('throw', 1, { x: 2, y: 3 }, { x: 2, y: 3 }, { dir: { x: -1, y: 0 } }));
    const after = await Promise.all(names.map((n) => sim.readField(n)));
    return names.map((_, k) => before[k].every((v, i) => v === after[k][i]));
  `);
  expect(r).toEqual([true, true, true, true, true, true]);
});

test('carving through a wall lets water through; drawing sand across a channel stops the flow below it', async ({ page }) => {
  test.setTimeout(900_000);
  const r = await inPage<{ throughCarved: number; throughWall: number; belowOpen: number; belowBlocked: number }>(page, `
    ${lib}
    // A valley 0.85 m wide running down the strip, with a stream fed at the top.
    const valley = (x, y) => 0.5 - 0.003 * y + (Math.abs(x - 48) > 8 ? 0.3 : 0);
    const stream = (sand) => makeSim({ terrain: valley, sand, inlet: { x0: 42, y0: 0, x1: 54, y1: 3, rate: 0.003 }, params: { infiltration: 0 } });
    const below = async (sim, row) => { const hw = await sim.readField('hw'); let s = 0; for (let i = row * nx; i < hw.length; i++) s += hw[i]; return s * dx * dx; };

    // A sloped sand wall across the valley holds a pond behind it, 8 cm deep at the wall's foot and
    // 5 cm below its crest. In one copy a hand carves a breach through the wall, three strokes side
    // by side along the valley, back and forth, emptying its ball after each pass so no spoil lands
    // back in the valley. (A slot narrower than the wall is tall caves in: that is the physics.)
    const wall = (x, y) => Math.max(0, 0.15 - 0.5 * Math.max(0, Math.abs(y + 0.5 - 60) - 3) * dx);
    const pondTop = valley(48, 52) + 0.08;
    const pond = (x, y) => (y < 52 ? Math.max(0, pondTop - valley(x, y) - wall(x, y)) : 0);
    const walled = () => makeSim({ terrain: valley, sand: wall, water: pond, params: { infiltration: 0 } });
    const closed = walled();
    const carved = walled();
    for (const x of [44.5, 48.5, 52.5]) {
      for (let pass = 0; pass < 12; pass++) {
        carved.setLoad(0, { sand: 0, sandWater: 0, water: 0 });
        const ys = Array.from({ length: 61 }, (_, k) => 2.25 + 0.025 * (pass % 2 ? 60 - k : k));
        stroke(carved, 0, 'sand', 'carve', 1, ys.map((y) => ({ x: x * dx, y })));
      }
    }
    await run(closed, 300);
    await run(carved, 300);
    const throughWall = await below(closed, 72);
    const throughCarved = await below(carved, 72);

    // The stream running freely; in one copy a ridge is drawn across it.
    const open = stream();
    const blocked = stream();
    await run(open, 300);
    await run(blocked, 300);
    blocked.setLoad(0, { sand: g.sandCarry * L, sandWater: 0, water: 0 });
    for (let k = 0; k < 5; k++) {
      const xs = Array.from({ length: 21 }, (_, j) => 1.9 + 0.05 * (k % 2 ? 20 - j : j));
      stroke(blocked, 0, 'sand', 'draw', 1, xs.map((x) => ({ x, y: 3 })));
    }
    const o0 = await below(open, 70), b0 = await below(blocked, 70);
    await run(open, 300);
    await run(blocked, 300);
    return { throughCarved, throughWall, belowOpen: (await below(open, 70)) - o0, belowBlocked: (await below(blocked, 70)) - b0 };
  `);
  expect(r.throughCarved).toBeGreaterThan(0.002);
  expect(r.throughWall).toBeLessThan(0.1 * r.throughCarved);
  expect(r.belowOpen).toBeGreaterThan(0.005);
  expect(r.belowBlocked).toBeLessThan(0.5 * r.belowOpen);
});

test('the same second of holding gives the same result at 30 and 60 frames per second', async ({ page }) => {
  const r = await inPage<{ same: boolean; carried: number[] }>(page, `
    ${lib}
    const { advance } = await import('/src/game/play.ts');
    const { Hand } = await import('/src/game/hand.ts');
    const out = [];
    for (const fps of [60, 30]) {
      const sim = makeSim({ sand: () => 0.1 });
      const hand = new Hand('sand', { x: 2.4, y: 4 });
      const player = { hand, target: { x: 2.4, y: 4.4 }, held: true };
      for (let f = 0; f < fps; f++) advance(sim, [player], 60 / fps);
      out.push({ hs: await sim.readField('hs'), carried: (await sim.loads)[0].sand });
    }
    return { same: out[0].hs.every((h, i) => h === out[1].hs[i]), carried: out.map((o) => o.carried) };
  `);
  expect(r.same).toBe(true);
  expect(r.carried[0]).toBe(r.carried[1]);
  expect(r.carried[0]).toBeGreaterThan(0.005);
});
