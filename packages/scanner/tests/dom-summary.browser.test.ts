import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { collectDomSummary } from '../src/dom-summary.js';

describe('bounded DOM summary', () => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('emits stable journey selectors without exposing current or default form values', async () => {
    await page.setContent(`
      <!doctype html>
      <html lang="en"><head><title>Safe checkout</title></head><body>
        <h1>Checkout</h1>
        <input type="hidden" name="csrf_token" value="hidden-private-token">
        <label for="email">Email address</label>
        <input id="email" name="email" placeholder="you@example.invalid">
        <button data-testid="save" title="Save order">Ignored visible text</button>
        <label for="country">Country</label>
        <select name="country" id="country"><option>United States</option></select>
        <a href="/terms"><span>Terms</span></a>
      </body></html>
    `);
    await page.locator('#email').fill('current-private-value');
    await page.locator('#email').evaluate((element: HTMLInputElement) => {
      element.defaultValue = 'default-private-value';
    });

    const summary = await collectDomSummary(page, 1234);
    const serialized = JSON.stringify(summary);
    const email = summary.interactiveElements.find((item) => item.selector === '#email');
    const save = summary.interactiveElements.find(
      (item) => item.selector === '[data-testid="save"]',
    );

    expect(email).toMatchObject({
      tag: 'input',
      type: 'text',
      role: 'textbox',
      accessibleName: 'Email address',
      placeholder: 'you@example.invalid',
    });
    expect(save).toMatchObject({
      tag: 'button',
      type: 'submit',
      role: 'button',
      accessibleName: 'Save order',
    });
    expect(summary.interactiveElements).toHaveLength(4);
    expect(serialized).not.toContain('hidden-private-token');
    expect(serialized).not.toContain('current-private-value');
    expect(serialized).not.toContain('default-private-value');
    expect(serialized).not.toContain('value');
  });

  it('caps planner input at 100 visible elements and marks the summary truncated', async () => {
    await page.setContent(
      `<main>${Array.from({ length: 105 }, (_, index) =>
        `<button id="action-${index}">Action ${index}</button>`).join('')}</main>`,
    );

    const summary = await collectDomSummary(page, 999);

    expect(summary.interactiveCount).toBe(105);
    expect(summary.interactiveElements).toHaveLength(100);
    expect(summary.truncated).toBe(true);
  });
});
