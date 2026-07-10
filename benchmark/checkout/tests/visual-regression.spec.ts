import { expect, test, type Page } from '@playwright/test';

async function boxes(page: Page) {
  const checkout = await page.getByTestId('checkout-card').boundingBox();
  const summary = await page.getByTestId('order-summary').boundingBox();
  if (!checkout || !summary) throw new Error('Expected benchmark panels to be visible.');
  return { checkout, summary };
}

function horizontalOverlap(
  left: { x: number; width: number },
  right: { x: number; width: number },
) {
  return Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x);
}

test('verified repair keeps the primary layout geometry stable', async ({ page }) => {
  await page.goto('/?mode=before');
  const before = await boxes(page);
  await page.goto('/?mode=after');
  const after = await boxes(page);

  expect(Math.abs(after.checkout.x - before.checkout.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.checkout.width - before.checkout.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.summary.x - before.summary.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.summary.width - before.summary.width)).toBeLessThanOrEqual(1);
  expect(horizontalOverlap(after.checkout, after.summary)).toBeLessThanOrEqual(0);
});

test('the intentionally regressed candidate is rejected by geometry checks', async ({ page }) => {
  await page.goto('/?mode=after');
  const accepted = await boxes(page);
  await page.goto('/?mode=regressed');
  const regressed = await boxes(page);

  expect(Math.abs(regressed.summary.width - accepted.summary.width)).toBeGreaterThan(100);
  expect(regressed.summary.x).toBeLessThan(accepted.summary.x);
  expect(horizontalOverlap(accepted.checkout, accepted.summary)).toBeLessThanOrEqual(0);
  expect(horizontalOverlap(regressed.checkout, regressed.summary)).toBeGreaterThan(0);
});
