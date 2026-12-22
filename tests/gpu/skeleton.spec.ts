import { test, expect } from '@playwright/test';

/** Chrome says this on every Windows PC; it is about Chrome, not the game. */
const chromeNotice = /powerPreference option is currently ignored/;

test('initGPU succeeds on real WebGPU', async ({ page }) => {
  await page.goto('/');
  const ok = await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    return (await initGPU()) instanceof GPUDevice;
  });
  expect(ok).toBe(true);
});

test('the sandbox starts, draws frames and reports fps without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !chromeNotice.test(m.text())) errors.push(m.text()); });
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText(/fps\s+[1-9]\d*/, { timeout: 30_000 });
  await expect(page.locator('#error')).toBeHidden();
  expect(errors).toEqual([]);
});

test('without navigator.gpu the page explains what is needed', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined });
  });
  await page.goto('/');
  await expect(page.locator('#error')).toContainText('This game needs WebGPU');
});

test('with no usable GPU adapter the page explains what is needed', async ({ page }) => {
  await page.addInitScript(() => {
    GPU.prototype.requestAdapter = async () => null;
  });
  await page.goto('/');
  await expect(page.locator('#error')).toContainText('This game needs WebGPU');
});

test('a GPU that refuses to start shows a readable message', async ({ page }) => {
  await page.addInitScript(() => {
    GPUAdapter.prototype.requestDevice = async () => { throw new Error('device refused'); };
  });
  await page.goto('/');
  await expect(page.locator('#error')).toBeVisible();
  await expect(page.locator('#error')).toContainText('device refused');
});

test('a lost GPU device shows a readable message', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    (await initGPU()).destroy();
  });
  await expect(page.locator('#error')).toContainText('GPU connection was lost');
});

test('a long hitch never asks for more than 4 catch-up steps', async ({ page }) => {
  await page.goto('/');
  const steps = await page.evaluate(async () => {
    const { stepsFor } = await import('/src/loop.ts');
    return [stepsFor(0), stepsFor(10), stepsFor(17), stepsFor(34), stepsFor(5000)];
  });
  expect(steps).toEqual([0, 0, 1, 2, 4]);
});

test('an empty sandbox has no water, no sand and no NaN after stepping', async ({ page }) => {
  await page.goto('/');
  const stats = await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const { Simulator } = await import('/src/sim/simulator.ts');
    const sim = new Simulator(await initGPU());
    sim.load({ name: 'empty' });
    sim.step();
    return sim.stats();
  });
  expect(stats).toEqual({ water: 0, sand: 0, maxSpeed: 0, hasNaN: false });
});
