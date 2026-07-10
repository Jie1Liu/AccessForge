import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import {
  executeJourneyPlan,
  readJourneyPlan,
  validateJourneyPlan,
  type JourneyPlan,
} from '../src/journey.js';

const exactBackendPlan = {
  version: '1.0',
  steps: [
    { id: 'open', action: 'click', selector: '#open', timeoutMs: 500 },
    { id: 'email', action: 'fill', selector: '#email', value: 'private@example.com' },
    { id: 'next', action: 'press', selector: '#email', key: 'Tab' },
    { id: 'country', action: 'select', selector: '#country', value: 'US' },
    { id: 'terms', action: 'check', selector: '#terms' },
    { id: 'visible', action: 'assert_visible', selector: '#summary' },
    {
      id: 'text',
      action: 'assert_text',
      selector: '#summary',
      text: 'Order ready',
      match: 'equals',
    },
    { id: 'url', action: 'assert_url', url: '/checkout', match: 'contains' },
  ],
};

function mockPage(options?: { failFill?: boolean; text?: string; url?: string }): Page {
  const locator = {
    click: async () => undefined,
    fill: async () => {
      if (options?.failFill) throw new Error(`could not enter private@example.com`);
    },
    press: async () => undefined,
    selectOption: async () => undefined,
    check: async () => undefined,
    waitFor: async () => undefined,
    textContent: async () => options?.text ?? 'Order ready',
  };
  return {
    locator: () => locator,
    keyboard: { press: async () => undefined },
    waitForURL: async (predicate: (url: URL) => boolean) => {
      if (!predicate(new URL(options?.url ?? 'https://example.com/checkout'))) {
        throw new Error('URL assertion did not match.');
      }
    },
  } as unknown as Page;
}

describe('journey plan wire contract', () => {
  it('accepts every exact backend action and camelCase field', () => {
    const plan = validateJourneyPlan(exactBackendPlan);
    expect(plan.version).toBe('1.0');
    expect(plan.steps.map((step) => step.action)).toEqual([
      'click',
      'fill',
      'press',
      'select',
      'check',
      'assert_visible',
      'assert_text',
      'assert_url',
    ]);
  });

  it.each([
    { ...exactBackendPlan, extra: true },
    {
      version: '1.0',
      steps: [{ id: 'bad', action: 'click', selector: '#x', unexpected: true }, { id: 'a', action: 'assert_visible', selector: '#x' }],
    },
    { version: '1.0', steps: [{ id: 'bad', action: 'script', code: 'alert(1)' }] },
  ])('rejects unknown fields or actions', (value) => {
    expect(() => validateJourneyPlan(value)).toThrowError(/unknown field|not supported/);
  });

  it.each(['Control+A', 'Meta+A', 'F12', 'a'])('rejects unsafe key %s', (key) => {
    expect(() =>
      validateJourneyPlan({
        version: '1.0',
        steps: [
          { id: 'press', action: 'press', key },
          { id: 'assert', action: 'assert_visible', selector: '#done' },
        ],
      }),
    ).toThrowError(/key is not allowed/);
  });

  it('requires an assertion and limits the plan to thirty steps', () => {
    expect(() =>
      validateJourneyPlan({
        version: '1.0',
        steps: [{ id: 'only-click', action: 'click', selector: '#go' }],
      }),
    ).toThrowError(/at least one assert_/);

    const tooMany = Array.from({ length: 31 }, (_, index) => ({
      id: `assert-${index}`,
      action: 'assert_visible',
      selector: '#done',
    }));
    expect(() => validateJourneyPlan({ version: '1.0', steps: tooMany })).toThrowError(/1-30/);
  });

  it.each([
    'body',
    'html',
    ':root',
    ':scope',
    '*',
    'html > body',
    'html *',
    'html > body > *',
    ':root > *',
    ':scope *',
    'body *',
  ])(
    'rejects trivial planner selector %s',
    (selector) => {
      expect(() =>
        validateJourneyPlan({
          version: '1.0',
          steps: [
            { id: 'open', action: 'click', selector: '#checkout' },
            { id: 'assert', action: 'assert_visible', selector },
          ],
        }),
      ).toThrowError(/specific task element/);
    },
  );

  it('requires a user action and a final outcome assertion', () => {
    expect(() =>
      validateJourneyPlan({
        version: '1.0',
        steps: [{ id: 'assert', action: 'assert_visible', selector: '#done' }],
      }),
    ).toThrowError(/non-assert user action/);

    expect(() =>
      validateJourneyPlan({
        version: '1.0',
        steps: [
          { id: 'assert', action: 'assert_visible', selector: '#done' },
          { id: 'click', action: 'click', selector: '#continue' },
        ],
      }),
    ).toThrowError(/final journey step must be an assertion/);
  });

  it.each([' ', 'ok', '...', '✓', 'a--', 'ab-'])('rejects uninformative asserted text %j', (text) => {
    expect(() =>
      validateJourneyPlan({
        version: '1.0',
        steps: [
          { id: 'click', action: 'click', selector: '#continue' },
          { id: 'assert', action: 'assert_text', selector: '#status', text },
        ],
      }),
    ).toThrowError(/informative characters|whitespace/);
  });

  it.each([
    '/',
    '///',
    '?',
    '#',
    'https://example.com',
    'https://example.com/',
    'https://example.com/?',
    'https://example.com/#',
  ])(
    'rejects root-only asserted URL %s',
    (url) => {
      expect(() =>
        validateJourneyPlan({
          version: '1.0',
          steps: [
            { id: 'click', action: 'click', selector: '#continue' },
            { id: 'assert', action: 'assert_url', url },
          ],
        }),
      ).toThrowError(/task-specific path/);
    },
  );

  it('enforces the backend-compatible per-step time limit', () => {
    expect(() =>
      validateJourneyPlan({
        version: '1.0',
        steps: [{ id: 'assert', action: 'assert_visible', selector: '#x', timeoutMs: 10_001 }],
      }),
    ).toThrowError(/between 100 and 10000/);
  });
});

describe('journey plan file bounds', () => {
  it('reads a regular plan and rejects a file larger than 64 KiB', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'accessforge-journey-'));
    try {
      await writeFile(join(directory, 'plan.json'), JSON.stringify(exactBackendPlan));
      await expect(readJourneyPlan('plan.json', directory)).resolves.toMatchObject({
        version: '1.0',
      });

      await writeFile(join(directory, 'large.json'), Buffer.alloc(64 * 1024 + 1, 0x20));
      await expect(readJourneyPlan('large.json', directory)).rejects.toMatchObject({
        code: 'JOURNEY_PLAN_TOO_LARGE',
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('journey execution evidence', () => {
  it('completes only after successful assertions and never echoes a fill value', async () => {
    const plan = validateJourneyPlan(exactBackendPlan);
    const result = await executeJourneyPlan(mockPage(), plan);
    expect(result.taskCompleted).toBe(true);
    expect(result.hasSuccessfulAssertion).toBe(true);
    expect(result.failedStep).toBeNull();
    expect(JSON.stringify(result)).not.toContain('private@example.com');
  });

  it('returns a failed task as evidence while redacting a failed fill value', async () => {
    const plan: JourneyPlan = validateJourneyPlan({
      version: '1.0',
      steps: [
        { id: 'secret', action: 'fill', selector: '#secret', value: 'do-not-echo' },
        { id: 'assert', action: 'assert_visible', selector: '#done' },
      ],
    });
    const result = await executeJourneyPlan(mockPage({ failFill: true }), plan);
    expect(result.taskCompleted).toBe(false);
    expect(result.failedStep).toMatchObject({ id: 'secret', action: 'fill' });
    expect(result.trace[0]).toMatchObject({ status: 'failed' });
    expect(JSON.stringify(result)).not.toContain('do-not-echo');
    expect(JSON.stringify(result)).not.toContain('private@example.com');
  });

  it('strips terminal control sequences from non-fill failure evidence', async () => {
    const page = mockPage({ text: '\u001b[2mwrong\u001b[0m' });
    const plan = validateJourneyPlan({
      version: '1.0',
      steps: [
        { id: 'open', action: 'click', selector: '#open' },
        {
          id: 'assert',
          action: 'assert_text',
          selector: '#status',
          text: 'expected',
          match: 'equals',
        },
      ],
    });
    const result = await executeJourneyPlan(page, plan);
    expect(result.failedStep?.error).not.toMatch(/\u001b|[\u0000-\u001f\u007f]/);
  });

  it('does not report completion when an unvalidated caller appends an action after success', async () => {
    const unsafePlan = {
      version: '1.0',
      steps: [
        { id: 'assert', action: 'assert_visible', selector: '#done' },
        { id: 'continue', action: 'click', selector: '#continue' },
      ],
    } as JourneyPlan;

    const result = await executeJourneyPlan(mockPage(), unsafePlan);

    expect(result.hasSuccessfulAssertion).toBe(true);
    expect(result.taskCompleted).toBe(false);
  });
});
