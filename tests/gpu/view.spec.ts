import { test, expect } from '@playwright/test';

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

test('number keys and the wheel switch tools, T swaps team, and the readout shows what the hand carries', async ({ page }) => {
  await page.goto('/');
  const overlay = page.locator('#overlay');
  await expect(overlay).toContainText('Carry · sand hand');
  await expect(overlay).toContainText('holds  sand 0.0 L  water 0.0 L');
  await page.keyboard.press('3');
  await expect(overlay).toContainText('Trench · sand hand');
  const box = (await page.locator('#view').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 100);
  await expect(overlay).toContainText('Pack · sand hand');
  await page.keyboard.press('t');
  await expect(overlay).toContainText('Fill · water hand');
  // The water hand has four tools: 5 does nothing.
  await page.keyboard.press('5');
  await expect(overlay).toContainText('Fill · water hand');
  // Digging the sandbox with Carry fills the hand.
  await page.keyboard.press('t');
  await page.keyboard.press('1');
  await page.mouse.down();
  await expect(overlay).toContainText(/holds {2}sand [1-3]\.\d L/, { timeout: 5000 });
  await page.mouse.up();
});

test('a message under the view says when a tool works and when it is used wrong', async ({ page }) => {
  const logged: string[] = [];
  page.on('console', (m) => { if (m.text().startsWith('[tool]')) logged.push(m.text()); });
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText('fps');
  const message = page.locator('#tool-message');
  const box = (await page.locator('#view').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Carry on the sandbox's sand: it digs.
  await page.mouse.down();
  await expect(message).toContainText('Carry: digging');
  await expect(message).toHaveClass('ok');
  await page.mouse.up();
  // The water hand's Fill away from the tap: told where to go.
  await page.keyboard.press('t');
  await page.mouse.down();
  await expect(message).toHaveText('Fill works only at the blue tap past the top end');
  await expect(message).toHaveClass('wrong');
  await page.mouse.up();
  expect(logged.some((l) => l.includes('ok: Carry: digging'))).toBe(true);
  expect(logged).toContain('[tool] wrong: Fill works only at the blue tap past the top end');
});
