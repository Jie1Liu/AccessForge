import { readFileSync } from 'node:fs';

import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

interface BenchmarkManifest {
  cases: Array<{ id: string; selector: string }>;
}

const manifest = JSON.parse(
  readFileSync(new URL('../../manifest.json', import.meta.url), 'utf8'),
) as BenchmarkManifest;

async function tabUntilFocused(page: Page, target: Locator, maximumTabs = 24): Promise<boolean> {
  for (let index = 0; index < maximumTabs; index += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return true;
  }
  return false;
}

async function checkoutHeadingLevels(page: Page): Promise<number[]> {
  return page
    .getByTestId('checkout-card')
    .locator('h1, h2, h3, h4, h5, h6')
    .evaluateAll((headings) => headings.map((heading) => Number(heading.tagName.slice(1))));
}

test.describe('before repair', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?mode=before');
  });

  test('manifest wires all eight deterministic contracts to the fixture', async ({ page }) => {
    expect(manifest.cases).toHaveLength(8);
    for (const benchmarkCase of manifest.cases) {
      await expect(page.locator(benchmarkCase.selector), benchmarkCase.id).toHaveCount(1);
    }
  });

  test('AF-KBD-001: pseudo-button is absent from the natural tab order', async ({ page }) => {
    const inaccessible = page.getByTestId('inaccessible-address-control');
    await expect(inaccessible).toHaveAttribute('role', 'button');
    await expect(inaccessible).not.toHaveAttribute('tabindex');
    await expect(await tabUntilFocused(page, inaccessible)).toBe(false);
    await expect(page.getByText('8 Forge Street')).toBeVisible();
  });

  test('AF-MODAL-002: overlay lacks dialog behavior and ignores Escape', async ({ page }) => {
    const trigger = page.getByRole('button', { name: 'Review shipping options' });
    await trigger.click();
    const backdrop = page.getByTestId('modal-backdrop');
    await expect(backdrop).toBeVisible();
    await expect(backdrop.locator('[role="dialog"]')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(backdrop).toBeVisible();
  });

  test('AF-LABEL-003: visible strings are not programmatic labels', async ({ page }) => {
    await expect(page.locator('label[for="email"]')).toHaveCount(0);
    await expect(page.locator('label[for="card"]')).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page.getByLabel('Card number')).toHaveCount(0);
  });

  test('AF-NAME-005: final action name is ambiguous', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /place order|\$42/i })).toHaveCount(0);
  });

  test('AF-COLOR-004: card error is communicated only with color', async ({ page }) => {
    const card = page.locator('#card');
    await expect(card).toHaveAttribute('aria-invalid', 'true');
    await expect(card).not.toHaveAttribute('aria-describedby');
    await expect(card).toHaveAccessibleDescription('');
    await expect(page.locator('[data-contract-id="AF-COLOR-004"]')).toHaveText('');
  });

  test('AF-HEADING-006: checkout heading hierarchy skips level two', async ({ page }) => {
    await expect(checkoutHeadingLevels(page)).resolves.toEqual([1, 3]);
  });

  test('AF-STATUS-007: confirmation mutation is not a live status', async ({ page }) => {
    const action = page.getByRole('button', { name: 'Confirm', exact: true });
    const status = page.locator('#order-status');
    await expect(status).not.toHaveAttribute('role');
    await expect(status).not.toHaveAttribute('aria-live');
    await action.click();
    await expect(status).toHaveText('Order confirmed. Confirmation number AF-2042.');
    await expect(action).toBeFocused();
  });

  test('axe detects the ground-truth missing-label violation', async ({ page }) => {
    const result = await new AxeBuilder({ page }).analyze();
    const labelViolation = result.violations.find((violation) => violation.id === 'label');
    expect(labelViolation?.impact).toBe('critical');
    expect(labelViolation?.nodes).toHaveLength(2);
  });
});

test.describe('verified repair', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?mode=after');
  });

  test('AF-KBD-001: delivery edit is tabbable, focus-visible, and keyboard activated', async ({ page }) => {
    const control = page.getByRole('button', { name: 'Edit delivery address' });
    await expect(await tabUntilFocused(page, control)).toBe(true);
    await expect(control).toBeFocused();
    const focusStyle = await control.evaluate((element) => {
      const style = window.getComputedStyle(element);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(Number.parseFloat(focusStyle.outlineWidth)).toBeGreaterThanOrEqual(2);
    await page.keyboard.press('Enter');
    await expect(page.getByText('21 Inclusive Avenue')).toBeVisible();
  });

  test('AF-MODAL-002: modal names itself, loops focus, closes, and restores focus', async ({ page }) => {
    const trigger = page.getByRole('button', { name: 'Review shipping options' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Shipping options' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByRole('button', { name: 'Close shipping options' })).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Save shipping' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Close shipping options' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('AF-LABEL-003: email and card inputs expose their visible labels', async ({ page }) => {
    await expect(page.getByLabel('Email address')).toHaveAttribute('id', 'email');
    await expect(page.getByLabel('Card number')).toHaveAttribute('id', 'card');
    await expect(page.locator('label[for="email"]')).toHaveText('Email address');
    await expect(page.locator('label[for="card"]')).toHaveText('Card number');
  });

  test('AF-NAME-005: final action names the action and amount', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Place order — $42.00', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
  });

  test('AF-COLOR-004: specific text and a non-color cue describe the card error', async ({ page }) => {
    const card = page.getByLabel('Card number');
    await expect(card).toHaveAttribute('aria-describedby', 'card-error');
    await expect(page.locator('#card-error')).toContainText('Card number must contain 16 digits.');
    await expect(page.locator('#card-error [aria-hidden="true"]')).toHaveText('⚠');
    await expect(card).toHaveAccessibleDescription('Card number must contain 16 digits.');
  });

  test('AF-HEADING-006: checkout hierarchy is sequential', async ({ page }) => {
    await expect(checkoutHeadingLevels(page)).resolves.toEqual([1, 2]);
    await expect(page.getByRole('heading', { level: 2, name: 'Contact details' })).toBeVisible();
  });

  test('AF-STATUS-007: order result is announced without moving focus', async ({ page }) => {
    const action = page.getByRole('button', { name: 'Place order — $42.00' });
    const status = page.getByRole('status');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await action.click();
    await expect(status).toHaveText('Order confirmed. Confirmation number AF-2042.');
    await expect(action).toBeFocused();
  });

  test('repaired fixture has no serious or critical axe violations', async ({ page }) => {
    const result = await new AxeBuilder({ page }).analyze();
    const highImpact = result.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );
    expect(highImpact).toEqual([]);
  });
});
