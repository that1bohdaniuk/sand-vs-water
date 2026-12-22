import { test, expect } from '@playwright/test';
import { gridName, inPage, setup, strips } from './helpers';

const lib = `
  const { gameplay: g } = await import('/src/sim/params.ts');
  const { sandbox } = await import('/src/scenes/sandbox.ts');
  const { sourceRate } = await import('/src/game/targets.ts');
  const dx = params.cellSize;
  const at = (c) => (c + 0.5) * dx;
  // Litres of water, also in the sand, above the gate (true) or below it.
  const litres = async (sim, inChamber) => {
    let sum = 0;
    for (const f of ['hw', 'hwMixed']) (await sim.readField(f)).forEach((d, i) => { if ((at(Math.floor(i / nx)) < g.chamberLength) === inChamber) sum += d; });
    return 1000 * sum * dx * dx;
  };
`;

for (const grid of strips) test.describe(gridName(grid), () => {
test.beforeEach(({ page }) => setup(page, grid));

test('the side spring adds 10 L/s to the chamber once it runs, and nothing before', async ({ page }) => {
  const r = await inPage<{ still: number; added: number; below: number }>(page, `
    ${lib}
    const sim = makeSim(sandbox('normal'));
    const [start, below] = [await litres(sim, true), await litres(sim, false)];
    await run(sim, 60);
    const still = await litres(sim, true) - start;
    sim.setSpringRate(0.01);
    await run(sim, 600);
    return { still, added: await litres(sim, true) - start, below: await litres(sim, false) - below };
  `);
  expect(Math.abs(r.still)).toBeLessThan(0.05);
  expect(r.added).toBeCloseTo(100, 0);
  expect(Math.abs(r.below)).toBeLessThan(0.05);
});

test('closed, the gate lets nothing past until the chamber overflows it', async ({ page }) => {
  const r = await inPage<{ before: number; full: number; after: number }>(page, `
    ${lib}
    // A spring ten times as strong: full in 18 s, with waves a little sooner over the top.
    const sim = makeSim(sandbox('normal', { targets: false }));
    const start = await litres(sim, false);
    sim.setSpringRate(0.1);
    await run(sim, 840);
    const before = await litres(sim, false) - start;
    const full = (await sim.readField('hw'))[Math.round(0.5 / dx) * nx + (nx >> 1)];
    await run(sim, 600);
    return { before, full, after: await litres(sim, false) - start };
  `);
  console.log('chamber', JSON.stringify(r));
  expect(Math.abs(r.before)).toBeLessThan(0.1);
  expect(r.full).toBeGreaterThan(0.24);
  expect(r.full).toBeLessThan(0.35);
  expect(r.after).toBeGreaterThan(100);
});

test('opened after 120 s of flood, more passes in the first 5 s than after 30 s', async ({ page }) => {
  test.setTimeout(600_000);
  const r = await inPage<Record<string, number>>(page, `
    ${lib}
    const passed = async (seconds) => {
      const sim = makeSim(sandbox('normal'));
      sim.setSpringRate(g.springRate / 1000);
      const pour = async (from, to) => { for (let t = from; t < to; t++) { sim.setInletRate(sourceRate(t) / 1000); await run(sim, 60); } };
      await pour(0, seconds);
      const before = await litres(sim, true);
      sim.openGate();
      await pour(seconds, seconds + 5);
      return before + 5 * g.springRate - await litres(sim, true);
    };
    return { early: await passed(30), late: await passed(120) };
  `);
  console.log('through the open gate in 5 s, L', JSON.stringify(r));
  expect(r.late).toBeGreaterThan(r.early + 100);
  expect(r.late).toBeGreaterThan(200);
});

test('no hand puts sand into the chamber, and a ball thrown at it lands below the gate', async ({ page }) => {
  const r = await inPage<{ changed: Record<string, number>; landed: number }>(page, `
    ${lib}
    const act = (sim, team, a, n = 5) => { for (let k = 0; k < n; k++) { sim.apply(0, team, a); sim.flushBrushes(); } };
    const changed = {};
    const chamberSand = async (sim) => { let sum = 0; (await sim.readField('hs')).forEach((h, i) => { if (at(Math.floor(i / nx)) < g.chamberLength) sum += h; }); return sum * dx * dx; };
    for (const kind of ['grab', 'carve', 'pour', 'draw', 'pat', 'shove']) for (const y of [0.5, 0.95, 1.1]) {
      const sim = makeSim(sandbox('normal'));
      const before = await chamberSand(sim);
      sim.setLoad(0, { sand: 0.02, sandWater: 0, water: 0 });
      act(sim, 'sand', { kind, strength: 1, from: { x: 2, y }, to: { x: 2, y: y - 0.05 }, dir: { x: 0, y: -1 }, targetHeight: 0.1 });
      changed[kind + ' at ' + y] = await chamberSand(sim) - before;
    }
    const sim = makeSim(sandbox('normal'));
    const before = await chamberSand(sim);
    const total = (await sim.stats()).sand;
    sim.setLoad(0, { sand: 0.02, sandWater: 0, water: 0 });
    act(sim, 'sand', { kind: 'throw', strength: 1, from: { x: 2, y: 3.2 }, to: { x: 2, y: 3.2 }, dir: { x: 0, y: -1 } }, 1);
    sim.landFlights();
    changed.throw = await chamberSand(sim) - before;
    return { changed, landed: (await sim.stats()).sand - total };
  `);
  for (const [name, change] of Object.entries(r.changed)) expect.soft(change, name).toBe(0);
  expect(Math.abs(r.landed - 0.02)).toBeLessThan(2e-4);
});

test('the sample says how deep the chamber is', async ({ page }) => {
  const r = await inPage<{ empty: number; filled: number }>(page, `
    ${lib}
    const scene = sandbox('normal');
    const empty = (await makeSim(scene).targetSample()).chamberDepth;
    const filled = (await makeSim({ ...scene, water: (x, y) => (at(y) < 1 ? 0.2 : 0) }).targetSample()).chamberDepth;
    return { empty, filled };
  `);
  expect(r.empty).toBe(0);
  expect(r.filled).toBeCloseTo(0.2, 4);
});

test('no shovel can be planted in the chamber', async ({ page }) => {
  const r = await inPage<boolean[]>(page, `
    ${lib}
    const { Shovels } = await import('/src/game/shovel.ts');
    const scene = sandbox('normal');
    const shovels = new Shovels(makeSim(scene), scene.targets, scene.sluice.y);
    return [shovels.plant(0, { x: 2, y: 0.5 }, 0, 0.5), shovels.plant(0, { x: 2, y: 1.2 }, Math.PI / 2, 0.5), shovels.plant(0, { x: 2, y: 1.5 }, 0, 0.5)];
  `);
  expect(r).toEqual([false, false, true]);
});
});

test('in the game: a water hand opens the gate by holding Shift + right there for a second', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText('fps');
  await page.getByRole('button', { name: 'Normal', exact: true }).click();
  // The flood at once.
  await page.evaluate(async () => { (await import('/src/sim/params.ts')).gameplay.buildTime = 0.1; });
  await page.getByRole('button', { name: 'Reset sandbox' }).click();
  const hud = page.locator('#hud');
  await expect(hud).toContainText('FLOOD');
  await expect(hud).toContainText(/Sluice \d+% full/);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(hud).toContainText('water hand');
  const [sx, sy] = await page.evaluate(async () => {
    const { project } = await import('/src/render/camera.ts');
    const { params } = await import('/src/sim/params.ts');
    return project(1.5 / params.cellSize, 1.05 / params.cellSize, 0.55);
  });
  const box = (await page.locator('#view').boundingBox())!;
  await page.mouse.move(box.x + ((sx + 1) / 2) * box.width, box.y + ((1 - sy) / 2) * box.height);
  await page.waitForTimeout(700);
  await page.keyboard.down('Shift');
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(500);
  await expect(hud).not.toContainText('Sluice OPEN');
  await expect(hud).toContainText('Sluice OPEN');
  await page.mouse.up({ button: 'right' });
  await page.keyboard.up('Shift');
  await expect(page.locator('#error')).toBeHidden();
});
