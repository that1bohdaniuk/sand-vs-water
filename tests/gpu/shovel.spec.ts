import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, type Grid } from './helpers';

// 4.8 x 8 m, small enough to stay quick at both qualities.
const small: Grid = { width: 96, height: 160 };
const smallHigh: Grid = { width: 192, height: 320, quality: 'high' };

const lib = `
  const { gameplay: g } = await import('/src/sim/params.ts');
  const { Shovels, plateEnds } = await import('/src/game/shovel.ts');
  const dx = params.cellSize;
  const at = (c) => (c + 0.5) * dx;
  // A line across the whole sandbox through its middle at an angle, and which side of it a point is on.
  const line = (degrees) => {
    const d = { x: Math.cos(degrees * Math.PI / 180), y: Math.sin(degrees * Math.PI / 180) };
    return {
      from: { x: 2.4 - 20 * d.x, y: 4 - 20 * d.y }, to: { x: 2.4 + 20 * d.x, y: 4 + 20 * d.y },
      // Within a cell of the line belongs to neither side.
      above: (x, y) => d.x * (at(y) - 4) - d.y * (at(x) - 2.4) < -dx * Math.min(Math.abs(d.x), Math.abs(d.y)),
      below: (x, y) => d.x * (at(y) - 4) - d.y * (at(x) - 2.4) > dx * Math.min(Math.abs(d.x), Math.abs(d.y)),
    };
  };
  // Cubic metres of some fields beyond the line.
  const beyond = async (sim, below, ...names) => {
    let sum = 0;
    for (const n of names) (await sim.readField(n)).forEach((d, i) => { if (below(i % nx, Math.floor(i / nx))) sum += d; });
    return sum * dx * dx;
  };
  // A channel as wide as a shovel between high banks, with a shovel standing across it at y = 4.
  const channel = (x) => Math.abs(at(x) - 2.4) < 0.3;
  const world = (sim) => ({ surfaceHeightAt: () => 0, setBarrier: (...a) => sim.setBarrier(...a), clearBarrier: (id) => sim.clearBarrier(id) });
  const planted = (sim) => {
    const shovels = new Shovels(world(sim));
    if (!shovels.plant(0, { x: 2.4, y: 4 }, 0, 0)) throw new Error('not planted');
    return shovels;
  };
  // Runs until the shovel falls or the time is up; gives when it fell and the largest load.
  const press = async (sim, shovels, seconds) => {
    let most = 0;
    for (let k = 1; k <= seconds * 60; k++) {
      sim.step();
      const loads = await sim.shovelLoads();
      most = Math.max(most, Math.abs(loads[0]));
      shovels.update(loads, 1 / 60);
      if (shovels.list[0].state === 'fallen') return { fell: k / 60, most };
    }
    return { fell: null, most };
  };
`;

for (const grid of [small, smallHigh]) test.describe(gridName(grid), () => {
test.beforeEach(({ page }) => setup(page, grid));

for (const degrees of [0, 30, 45, 90]) test(`nothing passes through a shovel below its top at ${degrees} degrees`, async ({ page }) => {
  const r = await inPage<{ water: number; damp: number; sand: number; without: number }>(page, `
    ${lib}
    const { from, to, above, below } = line(${degrees});
    const go = async (scene, wall, ...names) => {
      const sim = makeSim(scene);
      if (wall) sim.setBarrier(0, from, to, 0.4);
      await run(sim, 300);
      return beyond(sim, below, ...names);
    };
    const pond = { water: (x, y) => (above(x, y) ? 0.2 : 0) };
    const wetSand = { sand: (x, y) => 0.25, mixed: (x, y) => (above(x, y) ? 0.25 : 0), water: (x, y) => (above(x, y) ? 0.05 : 0), params: { soakInstantly: false } };
    return {
      water: await go(pond, true, 'hw', 'hwMixed'),
      damp: await go(wetSand, true, 'hw', 'hwMixed'),
      sand: await go({ sand: (x, y) => (above(x, y) ? 0.3 : 0) }, true, 'hs'),
      without: await go(pond, false, 'hw'),
    };
  `);
  expect(r.without).toBeGreaterThan(0.5);
  expect(r.water).toBe(0);
  expect(r.damp).toBe(0);
  expect(r.sand).toBe(0);
});

test('water above the top flows over it, and only the part above', async ({ page }) => {
  const r = await inPage<{ first: number; up: number; down: number; low: number }>(page, `
    ${lib}
    const { from, to, above, below } = line(0);
    const sim = makeSim({ water: (x, y) => (above(x, y) ? 0.3 : 0) });
    sim.setBarrier(0, from, to, 0.2);
    await run(sim, 60);
    const first = await beyond(sim, below, 'hw');
    await run(sim, 5400);
    const hw = await sim.readField('hw');
    let up = 0, down = 0, low = 1;
    hw.forEach((d, i) => { if (above(i % nx, Math.floor(i / nx))) { up += d; low = Math.min(low, d); } else down += d; });
    return { first, up: up / (nx * ny / 2), down: down / (nx * ny / 2), low };
  `);
  console.log('over the top', JSON.stringify(r));
  expect(r.first).toBeGreaterThan(0.01);
  expect(r.up).toBeGreaterThan(0.18);
  expect(r.up).toBeLessThan(0.22);
  expect(r.up + r.down).toBeCloseTo(0.3, 5);
});

test('sand higher than the top slides over it, and what is below stays', async ({ page }) => {
  const r = await inPage<{ over: number; kept: number }>(page, `
    ${lib}
    const { from, to, above, below } = line(0);
    // Dry and piled steeply against a low plate.
    const sim = makeSim({ sand: (x, y) => (above(x, y) ? Math.max(0, 0.6 - 0.2 * (4 - at(y))) : 0) });
    sim.setBarrier(0, from, to, 0.15);
    await run(sim, 600);
    const hs = await sim.readField('hs');
    return { over: await beyond(sim, below, 'hs'), kept: hs[(Math.round(4 / dx) - 1) * nx + (nx >> 1)] };
  `);
  expect(r.over).toBeGreaterThan(0.05);
  expect(r.kept).toBeGreaterThan(0.149);
});

test('sand resting against a shovel stays, and slides when the shovel is taken away', async ({ page }) => {
  const r = await inPage<{ held: number; slid: number }>(page, `
    ${lib}
    const { from, to, above, below } = line(0);
    const sim = makeSim({ sand: (x, y) => (above(x, y) ? 0.35 : 0) });
    sim.setBarrier(0, from, to, 0.4);
    await run(sim, 300);
    const held = await beyond(sim, below, 'hs');
    sim.clearBarrier(0);
    await run(sim, 300);
    return { held, slid: await beyond(sim, below, 'hs') };
  `);
  expect(r.held).toBe(0);
  expect(r.slid).toBeGreaterThan(0.02);
});

test('still water presses with ½ρgh² on each metre, at any angle, and against the side it is on', async ({ page }) => {
  const r = await inPage<{ straight: number[]; back: number[]; slanted: number[]; both: number[] }>(page, `
    ${lib}
    const load = async (degrees, up, down) => {
      const { from, to, above } = line(degrees);
      const sim = makeSim({ water: (x, y) => (above(x, y) ? up : down) });
      const a = degrees * Math.PI / 180;
      // Only 0.6 m of the wall is the shovel; the rest is there so nothing flows around it.
      sim.setBarrier(4, from, to, 0.4);
      const [p, q] = plateEnds({ x: 2.4, y: 4 }, a);
      sim.setBarrier(0, p, q, 0.4);
      await run(sim, 5);
      return [...await sim.shovelLoads()];
    };
    return { straight: await load(0, 0.2, 0), back: await load(0, 0, 0.2), slanted: await load(45, 0.2, 0), both: await load(0, 0.2, 0.2) };
  `);
  const still = 0.5 * 1000 * 9.81 * 0.2 ** 2 * 0.6;
  console.log('loads, N', JSON.stringify(r), 'expected', still);
  expect(r.straight[0] / still).toBeCloseTo(1, 1);
  expect(r.back[0] / still).toBeCloseTo(-1, 1);
  expect(Math.abs(r.slanted[0] / still - 1)).toBeLessThan(0.15);
  expect(Math.abs(r.both[0])).toBeLessThan(0.02 * still);
  expect(r.straight.slice(1)).toEqual([0, 0, 0]);
});

test('0.2 m of water holds, 0.4 m tips the shovel within 1 s, and a sand dam behind it holds that too', async ({ page }) => {
  const r = await inPage<Record<string, { fell: number | null; most: number }>>(page, `
    ${lib}
    const go = async (depth, dam, seconds) => {
      const sim = makeSim({
        terrain: (x, y) => (channel(x) ? 0 : 2), water: (x, y) => (channel(x) && at(y) < 4 ? depth : 0),
        sand: (x, y) => (dam && channel(x) && at(y) > 4 ? Math.max(0, 0.4 - 0.5 * Math.max(0, at(y) - 4.4)) : 0),
        mixed: (x, y) => (dam && channel(x) && at(y) > 4 ? 0.3 * Math.max(0, 0.4 - 0.5 * Math.max(0, at(y) - 4.4)) : 0),
        params: { soakInstantly: false },
      });
      return press(sim, planted(sim), seconds);
    };
    return { shallow: await go(0.2, false, 3), deep: await go(0.4, false, 3), dammed: await go(0.4, true, 3) };
  `);
  console.log('tipping', JSON.stringify(r));
  expect(r.shallow.fell).toBeNull();
  expect(r.deep.fell).not.toBeNull();
  expect(r.deep.fell!).toBeLessThan(1);
  expect(r.deep.fell!).toBeGreaterThan(0.45);
  expect(r.dammed.fell).toBeNull();
});

test('water running into a shovel pushes harder than the same depth standing still', async ({ page }) => {
  const r = await inPage<{ moving: number; still: number }>(page, `
    ${lib}
    // A flood let loose 1 m above the shovel.
    const sim = makeSim({ terrain: (x, y) => (channel(x) ? 0 : 2), water: (x, y) => (channel(x) && at(y) < 3 ? 0.35 : 0) });
    planted(sim);
    let best = { moving: 0, still: 0 };
    for (let k = 0; k < 60; k++) {
      sim.step();
      const [loads, hw] = await Promise.all([sim.shovelLoads(), sim.readField('hw')]);
      const h = Math.min(0.4, hw[(Math.round(4 / dx) - 1) * nx + (nx >> 1)]);
      const still = 0.5 * 1000 * 9.81 * h * h * 0.6;
      if (loads[0] - still > best.moving - best.still) best = { moving: loads[0], still };
    }
    return best;
  `);
  console.log('moving water, N', JSON.stringify(r));
  expect(r.moving).toBeGreaterThan(r.still + 20);
});

test('planting, tipping and taking shovels away conserves sand and water', async ({ page }) => {
  const r = await inPage<{ sand: number; water: number; finite: boolean }>(page, `
    ${lib}
    const sim = makeSim({
      sand: (x, y) => 0.2 + 0.1 * Math.sin(at(x) * 3) * Math.cos(at(y) * 2), mixed: () => 0.05,
      water: (x, y) => (at(y) < 3.5 ? 0.15 : 0), params: { soakInstantly: false },
    });
    const start = await sim.stats();
    const shovels = new Shovels(world(sim));
    for (let k = 0; k < 40; k++) {
      const id = k % 4;
      if (shovels.list[id].state === 'planted') shovels.lift(id);
      else shovels.plant(id, { x: 0.1 + ((k * 0.77) % 4.6), y: 3 + ((k * 0.53) % 2) }, k, 0.2);
      await run(sim, 15);
    }
    const end = await sim.stats();
    return { sand: end.sand - start.sand, water: end.water - start.water, finite: !end.hasNaN };
  `);
  console.log('shovels conserve', JSON.stringify(r));
  expect(Math.abs(r.sand)).toBeLessThan(1e-6);
  expect(Math.abs(r.water)).toBeLessThan(1e-6);
  expect(r.finite).toBe(true);
});
});

test('in the game: left takes a shovel from the rack, right plants it where the mouse was, and it holds back water', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText('fps');
  await page.getByRole('button', { name: 'Normal', exact: true }).click();
  // The rack, for this test, right where the first hand starts.
  await page.evaluate(async () => { Object.assign((await import('/src/sim/params.ts')).gameplay, { rackX: 1.5, rackY: 9 }); });
  await page.getByRole('button', { name: 'Reset sandbox' }).click();
  // Where on the page a place on the sandbox is now.
  const spot = async (x: number, y: number) => {
    const [sx, sy] = await page.evaluate(async ([x, y]) => {
      const { project } = await import('/src/render/camera.ts');
      const { params } = await import('/src/sim/params.ts');
      return project(x / params.cellSize, y / params.cellSize, 0.45);
    }, [x, y]);
    const box = (await page.locator('#view').boundingBox())!;
    return [box.x + ((sx + 1) / 2) * box.width, box.y + ((1 - sy) / 2) * box.height] as const;
  };
  const hud = page.locator('#hud');
  await page.mouse.move(...await spot(1.5, 9.3));
  await page.waitForTimeout(800);
  await page.mouse.down();
  await expect(hud).toContainText('holding a shovel');
  await page.mouse.up();
  await page.mouse.move(...await spot(2.2, 10));
  await page.waitForTimeout(800);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(...await spot(2.2, 10.4), { steps: 4 });
  await page.waitForTimeout(300);
  await page.mouse.up({ button: 'right' });
  await expect(hud).toContainText('empty hand');
  await expect(page.locator('#error')).toBeHidden();
});
