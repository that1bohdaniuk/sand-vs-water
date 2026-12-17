import { test, expect } from '@playwright/test';

test('a click on screen finds the ground cell it was aimed at', async ({ page }) => {
  await page.goto('/');
  const errors = await page.evaluate(async () => {
    const { project, pick } = await import('/src/render/camera.ts');
    const { slopeHeight } = await import('/src/scenes/slope.ts');
    return [[40, 30], [128, 128], [200, 230]].map(([x, y]) => {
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
  const canvas = page.locator('#view');
  const before = await canvas.screenshot();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.waitForTimeout(1000);
  await page.mouse.up();
  expect((await canvas.screenshot()).equals(before)).toBe(false);
});
