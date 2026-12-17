import { test, expect, type Page } from '@playwright/test';

/** Picks a difficulty on the start screen, which starts a round. */
const startRound = (page: Page, difficulty = 'Normal') => page.getByRole('button', { name: difficulty, exact: true }).click();

test('a click on screen finds the ground cell it was aimed at', async ({ page }) => {
  await page.goto('/');
  const errors = await page.evaluate(async () => {
    const { follow, project, pick } = await import('/src/render/camera.ts');
    const { slopeHeight } = await import('/src/scenes/slope.ts');
    const { params } = await import('/src/sim/params.ts');
    return [[20, 30], [52, 300], [90, 560]].map(([x, y]) => {
      // The camera follows the hand, so it looks at the point from a little behind it.
      follow(2.6, y * params.cellSize - 1, slopeHeight(52, y));
      const [sx, sy] = project(x, y, slopeHeight(x, y));
      const hit = pick(sx, sy, slopeHeight)!;
      return Math.hypot(hit[0] - x, hit[1] - y);
    });
  });
  for (const e of errors) expect(e).toBeLessThan(1);
});

test('holding the mouse on the sandbox pours water you can see', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText('fps');
  await startRound(page);
  await page.getByLabel('Pour water', { exact: true }).check();
  const canvas = page.locator('#view');
  const before = await canvas.screenshot();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.waitForTimeout(1000);
  await page.mouse.up();
  expect((await canvas.screenshot()).equals(before)).toBe(false);
});

test('the parameter panel changes physics constants live', async ({ page }) => {
  await page.goto('/');
  await page.locator('#panel input[name="friction"]').fill('0.3');
  const friction = await page.evaluate(async () => (await import('/src/sim/params.ts')).params.friction);
  expect(friction).toBe(0.3);
});

test('the sand brush pours sand you can see', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText('fps');
  await startRound(page);
  await page.getByLabel('Pour sand', { exact: true }).check();
  const canvas = page.locator('#view');
  const before = await canvas.screenshot();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.waitForTimeout(1000);
  await page.mouse.up();
  expect((await canvas.screenshot()).equals(before)).toBe(false);
});

test('Reset keeps slider changes, switching scenes restores defaults', async ({ page }) => {
  await page.goto('/');
  const friction = () => page.evaluate(async () => (await import('/src/sim/params.ts')).params.friction);
  await page.locator('#panel input[name="friction"]').fill('0.3');
  await page.getByRole('button', { name: 'Reset sandbox' }).click();
  expect(await friction()).toBe(0.3);
  await page.locator('#panel select[name="scene"]').selectOption('Figure 4 piles');
  expect(await friction()).toBe(0.6);
});

test('number keys and the wheel switch tools, Tab takes over the next hand, and the readout shows what the hand carries', async ({ page }) => {
  await page.goto('/');
  await startRound(page);
  const overlay = page.locator('#overlay');
  await expect(overlay).toContainText('Carry · sand hand');
  await expect(overlay).toContainText('holds  sand 0.0 L  water 0.0 L');
  await page.keyboard.press('3');
  await expect(overlay).toContainText('Trench · sand hand');
  const box = (await page.locator('#view').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 100);
  await expect(overlay).toContainText('Pack · sand hand');
  // Hands 1 and 2 are sand, 3 and 4 water.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(overlay).toContainText('Fill · water hand');
  // The water hand has four tools: 5 does nothing.
  await page.keyboard.press('5');
  await expect(overlay).toContainText('Fill · water hand');
  // Back to the first sand hand: digging the sandbox with Carry fills it.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('1');
  await page.mouse.down();
  await expect(overlay).toContainText(/holds {2}sand [1-9]\d*\.\d L/, { timeout: 5000 });
  await page.mouse.up();
});

test('a message under the view says when a tool works and when it is used wrong', async ({ page }) => {
  const logged: string[] = [];
  page.on('console', (m) => { if (m.text().startsWith('[tool]')) logged.push(m.text()); });
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText('fps');
  await startRound(page);
  const message = page.locator('#tool-message');
  const box = (await page.locator('#view').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Carry on the sandbox's sand: it digs.
  await page.mouse.down();
  await expect(message).toContainText('Carry: digging');
  await expect(message).toHaveClass('ok');
  await page.mouse.up();
  // A water hand during the build: told to wait.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.mouse.down();
  await expect(message).toHaveText('The water team waits until the flood');
  await expect(message).toHaveClass('wrong');
  await page.mouse.up();
  // In free play (a debug scene) a water hand's Fill away from the tap is told where to go.
  await page.locator('#panel select[name="scene"]').selectOption('Dam: high');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(message).toHaveText('Fill works only at the blue tap past the top end');
  await page.mouse.up();
  expect(logged.some((l) => l.includes('ok: Carry: digging'))).toBe(true);
  expect(logged).toContain('[tool] wrong: Fill works only at the blue tap past the top end');
});

test('a round starts from the start screen and the HUD shows its phase, time and score', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Start a round' })).toBeVisible();
  await startRound(page, 'Hard');
  await expect(page.getByRole('dialog', { name: 'Start a round' })).toBeHidden();
  const hud = page.locator('#hud');
  await expect(hud).toContainText(/BUILD 0:5\d · the sand team builds, the water team waits/);
  await expect(hud).toContainText('Round 1 (hard) · side A plays sand, side B water · score A 0 : 0 B');
  await expect(hud).toContainText('You: sand hand 1 of 2 · Carry');
  await page.keyboard.press('Tab');
  await expect(hud).toContainText('You: sand hand 2 of 2');
  await page.keyboard.press('Tab');
  await expect(hud).toContainText('You: water hand 1 of 2 · Fill');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Start a round' })).toBeVisible();
});

test('Tab and the number keys still play after a click in the debug panel', async ({ page }) => {
  await page.goto('/');
  await startRound(page);
  await page.getByLabel('Pour water', { exact: true }).check();
  await page.getByLabel('Tools', { exact: true }).check();
  await page.keyboard.press('Tab');
  await expect(page.locator('#hud')).toContainText('You: sand hand 2 of 2');
  await page.keyboard.press('3');
  await expect(page.locator('#hud')).toContainText('Trench');
});
