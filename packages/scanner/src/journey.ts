import { lstat, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Page } from 'playwright';

const MAX_PLAN_BYTES = 64 * 1024;
const MAX_STEPS = 30;
const DEFAULT_STEP_TIMEOUT_MS = 5_000;
const ALLOWED_KEYS = [
  'Tab',
  'Shift+Tab',
  'Enter',
  'Escape',
  'Space',
  'ArrowUp',
  'ArrowDown',
] as const;

export type JourneyAction =
  | 'click'
  | 'fill'
  | 'press'
  | 'select'
  | 'check'
  | 'assert_visible'
  | 'assert_text'
  | 'assert_url';
export type JourneyKey = (typeof ALLOWED_KEYS)[number];
export type JourneyMatch = 'contains' | 'equals';

interface JourneyStepBase {
  id: string;
  action: JourneyAction;
  timeoutMs?: number;
}

export interface SelectorJourneyStep extends JourneyStepBase {
  action: 'click' | 'check' | 'assert_visible';
  selector: string;
}

export interface ValueJourneyStep extends JourneyStepBase {
  action: 'fill' | 'select';
  selector: string;
  value: string;
}

export interface PressJourneyStep extends JourneyStepBase {
  action: 'press';
  key: JourneyKey;
  selector?: string;
}

export interface AssertTextJourneyStep extends JourneyStepBase {
  action: 'assert_text';
  selector: string;
  text: string;
  match?: JourneyMatch;
}

export interface AssertUrlJourneyStep extends JourneyStepBase {
  action: 'assert_url';
  url: string;
  match?: JourneyMatch;
}

export type JourneyStep =
  | SelectorJourneyStep
  | ValueJourneyStep
  | PressJourneyStep
  | AssertTextJourneyStep
  | AssertUrlJourneyStep;

export interface JourneyPlan {
  version: '1.0';
  steps: JourneyStep[];
}

export interface JourneyTraceStep {
  index: number;
  id: string;
  action: JourneyAction;
  status: 'passed' | 'failed';
  durationMs: number;
  selector?: string;
  key?: JourneyKey;
  assertion: boolean;
  error?: string;
}

export interface JourneyResult {
  taskCompleted: boolean;
  hasSuccessfulAssertion: boolean;
  trace: JourneyTraceStep[];
  failedStep: {
    index: number;
    id: string;
    action: JourneyAction;
    error: string;
  } | null;
}

export class JourneyPlanError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'JourneyPlanError';
    this.code = code;
  }
}

function fail(message: string): never {
  throw new JourneyPlanError('INVALID_JOURNEY_PLAN', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertExactKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  context: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${context} contains unknown field ${key}.`);
  }
}

function boundedString(
  value: unknown,
  context: string,
  maximum: number,
  options?: { allowWhitespace?: boolean },
): string {
  if (typeof value !== 'string') fail(`${context} must be a string.`);
  if (value.length === 0 || value.length > maximum) {
    fail(`${context} must contain 1-${maximum} characters.`);
  }
  if (!options?.allowWhitespace && value.trim().length === 0) {
    fail(`${context} cannot be whitespace only.`);
  }
  if (/\0|[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    fail(`${context} contains a forbidden control character.`);
  }
  return value;
}

function selector(value: unknown, context: string): string {
  const parsed = boundedString(value, context, 500);
  const normalized = parsed.trim().toLowerCase().replace(/\s+/g, ' ');
  const trivialSelectors = new Set([
    '*',
    ':root',
    ':scope',
    'html',
    'body',
    'html body',
    'html > body',
    'html *',
    'html > *',
    'html body *',
    'html > body > *',
    ':root *',
    ':root > *',
    ':scope *',
    ':scope > *',
    'body *',
    'body > *',
  ]);
  if (
    normalized
      .split(',')
      .map((part) => part.trim())
      .some((part) => trivialSelectors.has(part))
  ) {
    fail(`${context} must target a specific task element, not a document root or wildcard.`);
  }
  return parsed;
}

function boundedValue(value: unknown, context: string, maximum: number): string {
  if (typeof value !== 'string') fail(`${context} must be a string.`);
  if (value.length > maximum) fail(`${context} must contain at most ${maximum} characters.`);
  return value;
}

function timeout(value: unknown, context: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 100 || (value as number) > 10_000) {
    fail(`${context} must be an integer between 100 and 10000.`);
  }
  return value as number;
}

function match(value: unknown, context: string): JourneyMatch | undefined {
  if (value === undefined) return undefined;
  if (value !== 'contains' && value !== 'equals') {
    fail(`${context} must be contains or equals.`);
  }
  return value;
}

function commonStep(
  raw: Record<string, unknown>,
  index: number,
): { id: string; action: JourneyAction; timeoutMs?: number } {
  const id = boundedString(raw.id, `steps[${index}].id`, 64);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    fail(`steps[${index}].id must use letters, numbers, underscores, or hyphens.`);
  }
  const actions: JourneyAction[] = [
    'click',
    'fill',
    'press',
    'select',
    'check',
    'assert_visible',
    'assert_text',
    'assert_url',
  ];
  if (typeof raw.action !== 'string' || !actions.includes(raw.action as JourneyAction)) {
    fail(`steps[${index}].action is not supported.`);
  }
  const timeoutMs = timeout(raw.timeoutMs, `steps[${index}].timeoutMs`);
  return timeoutMs === undefined
    ? { id, action: raw.action as JourneyAction }
    : { id, action: raw.action as JourneyAction, timeoutMs };
}

function parseStep(rawValue: unknown, index: number): JourneyStep {
  if (!isRecord(rawValue)) fail(`steps[${index}] must be an object.`);
  const common = commonStep(rawValue, index);
  const baseKeys = ['id', 'action', 'timeoutMs'];

  switch (common.action) {
    case 'click':
    case 'check':
    case 'assert_visible':
      assertExactKeys(rawValue, new Set([...baseKeys, 'selector']), `steps[${index}]`);
      return {
        ...common,
        action: common.action,
        selector: selector(rawValue.selector, `steps[${index}].selector`),
      };
    case 'fill':
      assertExactKeys(rawValue, new Set([...baseKeys, 'selector', 'value']), `steps[${index}]`);
      return {
        ...common,
        action: 'fill',
        selector: selector(rawValue.selector, `steps[${index}].selector`),
        value: boundedValue(rawValue.value, `steps[${index}].value`, 1_000),
      };
    case 'select':
      assertExactKeys(rawValue, new Set([...baseKeys, 'selector', 'value']), `steps[${index}]`);
      return {
        ...common,
        action: 'select',
        selector: selector(rawValue.selector, `steps[${index}].selector`),
        value: boundedValue(rawValue.value, `steps[${index}].value`, 1_000),
      };
    case 'press': {
      assertExactKeys(rawValue, new Set([...baseKeys, 'key', 'selector']), `steps[${index}]`);
      if (typeof rawValue.key !== 'string' || !ALLOWED_KEYS.includes(rawValue.key as JourneyKey)) {
        fail(`steps[${index}].key is not allowed.`);
      }
      const selectedSelector = rawValue.selector === undefined
        ? undefined
        : selector(rawValue.selector, `steps[${index}].selector`);
      return selectedSelector === undefined
        ? { ...common, action: 'press', key: rawValue.key as JourneyKey }
        : {
            ...common,
            action: 'press',
            key: rawValue.key as JourneyKey,
            selector: selectedSelector,
          };
    }
    case 'assert_text': {
      assertExactKeys(
        rawValue,
        new Set([...baseKeys, 'selector', 'text', 'match']),
        `steps[${index}]`,
      );
      const selectedMatch = match(rawValue.match, `steps[${index}].match`);
      const assertedText = boundedString(rawValue.text, `steps[${index}].text`, 1_000);
      const informativeCharacterCount = assertedText.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
      if (informativeCharacterCount < 3) {
        fail(`steps[${index}].text must contain at least 3 informative characters.`);
      }
      const parsed = {
        ...common,
        action: 'assert_text' as const,
        selector: selector(rawValue.selector, `steps[${index}].selector`),
        text: assertedText,
      };
      return selectedMatch === undefined ? parsed : { ...parsed, match: selectedMatch };
    }
    case 'assert_url': {
      assertExactKeys(rawValue, new Set([...baseKeys, 'url', 'match']), `steps[${index}]`);
      const selectedMatch = match(rawValue.match, `steps[${index}].match`);
      const assertedUrl = boundedString(rawValue.url, `steps[${index}].url`, 2_000);
      const normalizedUrl = assertedUrl.trim();
      let outcomeComponent = normalizedUrl;
      try {
        const absolute = new URL(normalizedUrl);
        outcomeComponent = [
          absolute.pathname.replace(/^\/+|\/+$/g, ''),
          absolute.search,
          absolute.hash,
        ].join('');
      } catch {
        try {
          const relative = new URL(normalizedUrl, 'https://accessforge.invalid');
          outcomeComponent = [
            relative.pathname.replace(/^\/+|\/+$/g, ''),
            relative.search,
            relative.hash,
          ].join('');
        } catch {
          // Fragments such as `mode=after` are intentionally supported.
        }
      }
      if (!/[\p{L}\p{N}]/u.test(outcomeComponent)) {
        fail(`steps[${index}].url must identify a task-specific path, query, or fragment.`);
      }
      const parsed = {
        ...common,
        action: 'assert_url' as const,
        url: assertedUrl,
      };
      return selectedMatch === undefined ? parsed : { ...parsed, match: selectedMatch };
    }
  }
}

export function validateJourneyPlan(value: unknown): JourneyPlan {
  if (!isRecord(value)) fail('Journey plan must be a JSON object.');
  assertExactKeys(value, new Set(['version', 'steps']), 'Journey plan');
  if (value.version !== '1.0') fail('Journey plan version must be 1.0.');
  if (!Array.isArray(value.steps) || value.steps.length === 0 || value.steps.length > MAX_STEPS) {
    fail(`Journey plan must contain 1-${MAX_STEPS} steps.`);
  }

  const steps = value.steps.map((step, index) => parseStep(step, index));
  const ids = new Set<string>();
  let assertionCount = 0;
  let actionCount = 0;
  for (const step of steps) {
    if (ids.has(step.id)) fail(`Journey plan contains duplicate step id ${step.id}.`);
    ids.add(step.id);
    if (step.action.startsWith('assert_')) assertionCount += 1;
    else actionCount += 1;
  }
  if (assertionCount === 0) {
    fail('Journey plan must contain at least one assert_visible, assert_text, or assert_url step.');
  }
  if (actionCount === 0) {
    fail('Journey plan must contain at least one non-assert user action.');
  }
  if (!steps.at(-1)?.action.startsWith('assert_')) {
    fail('The final journey step must be an assertion of the task outcome.');
  }
  return { version: '1.0', steps };
}

export async function readJourneyPlan(
  filePath: string,
  invocationDirectory = process.env.INIT_CWD ?? process.cwd(),
): Promise<JourneyPlan> {
  const absolutePath = resolve(invocationDirectory, filePath);
  let metadata;
  try {
    metadata = await lstat(absolutePath);
  } catch {
    throw new JourneyPlanError('JOURNEY_PLAN_READ_FAILED', 'Unable to read journey plan file.');
  }
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new JourneyPlanError(
      'JOURNEY_PLAN_READ_FAILED',
      'Journey plan must be a regular, non-symlink file.',
    );
  }
  if (metadata.size === 0 || metadata.size > MAX_PLAN_BYTES) {
    throw new JourneyPlanError(
      'JOURNEY_PLAN_TOO_LARGE',
      `Journey plan must contain 1-${MAX_PLAN_BYTES} bytes.`,
    );
  }
  const bytes = await readFile(absolutePath);
  if (bytes.byteLength > MAX_PLAN_BYTES) {
    throw new JourneyPlanError('JOURNEY_PLAN_TOO_LARGE', 'Journey plan exceeds 65536 bytes.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new JourneyPlanError('INVALID_JOURNEY_PLAN', 'Journey plan must contain valid JSON.');
  }
  return validateJourneyPlan(parsed);
}

function normalizedText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function assertionMatches(actual: string, expected: string, mode: JourneyMatch): boolean {
  return mode === 'equals' ? actual === expected : actual.includes(expected);
}

function safeFailure(step: JourneyStep, error: unknown): string {
  if (step.action === 'fill') return 'Fill action failed; protected value redacted.';
  const message = error instanceof Error ? error.message : 'Journey step failed.';
  return message
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, 500);
}

function traceBase(
  step: JourneyStep,
  index: number,
): Omit<JourneyTraceStep, 'status' | 'durationMs'> {
  const base: Omit<JourneyTraceStep, 'status' | 'durationMs'> = {
    index,
    id: step.id,
    action: step.action,
    assertion: step.action.startsWith('assert_'),
  };
  if ('selector' in step) base.selector = step.selector;
  if (step.action === 'press') base.key = step.key;
  return base;
}

async function executeStep(page: Page, step: JourneyStep): Promise<void> {
  const timeoutMs = step.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  switch (step.action) {
    case 'click':
      await page.locator(step.selector).click({ timeout: timeoutMs });
      return;
    case 'fill':
      await page.locator(step.selector).fill(step.value, { timeout: timeoutMs });
      return;
    case 'press':
      if (step.selector) {
        await page.locator(step.selector).press(step.key, { timeout: timeoutMs });
      } else {
        await page.keyboard.press(step.key);
      }
      return;
    case 'select':
      await page.locator(step.selector).selectOption(step.value, { timeout: timeoutMs });
      return;
    case 'check':
      await page.locator(step.selector).check({ timeout: timeoutMs });
      return;
    case 'assert_visible':
      await page.locator(step.selector).waitFor({ state: 'visible', timeout: timeoutMs });
      return;
    case 'assert_text': {
      const target = page.locator(step.selector);
      await target.waitFor({ state: 'visible', timeout: timeoutMs });
      const actual = normalizedText((await target.textContent({ timeout: timeoutMs })) ?? '');
      const expected = normalizedText(step.text);
      if (!assertionMatches(actual, expected, step.match ?? 'contains')) {
        throw new Error('Text assertion did not match.');
      }
      return;
    }
    case 'assert_url':
      await page.waitForURL(
        (url) => assertionMatches(url.toString(), step.url, step.match ?? 'contains'),
        { timeout: timeoutMs },
      );
  }
}

export async function executeJourneyPlan(page: Page, plan?: JourneyPlan): Promise<JourneyResult> {
  if (!plan) {
    return {
      taskCompleted: false,
      hasSuccessfulAssertion: false,
      trace: [],
      failedStep: null,
    };
  }

  const trace: JourneyTraceStep[] = [];
  let hasSuccessfulAssertion = false;
  for (let index = 0; index < plan.steps.length; index += 1) {
    const step = plan.steps[index];
    if (!step) continue;
    const started = Date.now();
    try {
      await executeStep(page, step);
      if (step.action.startsWith('assert_')) hasSuccessfulAssertion = true;
      trace.push({
        ...traceBase(step, index),
        status: 'passed',
        durationMs: Date.now() - started,
      });
    } catch (error) {
      const message = safeFailure(step, error);
      trace.push({
        ...traceBase(step, index),
        status: 'failed',
        durationMs: Date.now() - started,
        error: message,
      });
      return {
        taskCompleted: false,
        hasSuccessfulAssertion,
        trace,
        failedStep: { index, id: step.id, action: step.action, error: message },
      };
    }
  }

  const finalStep = plan.steps.at(-1);
  const finalTrace = trace.at(-1);
  const finalOutcomeAsserted = Boolean(
    finalStep?.action.startsWith('assert_') && finalTrace?.status === 'passed',
  );
  return {
    taskCompleted: hasSuccessfulAssertion && finalOutcomeAsserted,
    hasSuccessfulAssertion,
    trace,
    failedStep: null,
  };
}
