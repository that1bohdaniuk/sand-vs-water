import { test, expect } from '@playwright/test';

test('the result screen sums the round up and copies one line of JSON per round', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await expect(page.locator('#overlay')).toContainText('fps');
  await page.getByRole('button', { name: 'Normal', exact: true }).click();
  const result = page.locator('#result');
  await expect(result).toBeHidden();
  // A round of two seconds.
  await page.evaluate(async () => { Object.assign((await import('/src/sim/params.ts')).gameplay, { buildTime: 1, floodTime: 1, resultTime: 4 }); });
  await page.getByRole('button', { name: 'Reset sandbox' }).click();
  await expect(result).toBeVisible();
  await expect(result).toContainText('The sand team wins round 1');
  await expect(result).toContainText('Well: saved');
  await result.getByRole('button', { name: 'Copy summary' }).click();
  await expect(result.getByRole('button')).toHaveText('Copied');
  const lines = async () => (await page.evaluate(() => navigator.clipboard.readText())).trim().split('\n').map((l) => JSON.parse(l));
  const first = await lines();
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({ round: 1, winner: 'sand', difficulty: 'normal', quality: 'standard', clayLitres: 0, shovelsTipped: 0, sluiceOpenedAt: null });
  // The next round hides it; its result comes with both rounds to copy.
  await expect(result).toBeHidden();
  await expect(result).toContainText('wins round 2');
  await expect(result).toBeVisible();
  await result.getByRole('button', { name: 'Copy summary' }).click();
  await expect(result.getByRole('button')).toHaveText('Copied');
  expect((await lines()).map((l) => l.round)).toEqual([1, 2]);
});
