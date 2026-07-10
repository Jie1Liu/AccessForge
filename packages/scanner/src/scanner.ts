import { AxeBuilder } from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Page, type Request } from 'playwright';
import { assertPathInsideRoot, prepareArtifactRoot } from './artifacts.js';
import { collectDomSummary } from './dom-summary.js';
import { executeJourneyPlan } from './journey.js';
import { redactNodeHtml } from './redaction.js';
import { NetworkGuard, ScannerSecurityError } from './security.js';
import type {
  FocusStep,
  ScanOptions,
  ScanReport,
  ScannerLimits,
} from './types.js';

const DEFAULT_LIMITS: ScannerLimits = {
  navigationTimeoutMs: 30_000,
  totalTimeoutMs: 75_000,
  maxRedirects: 5,
  maxResponseBytes: 5 * 1024 * 1024,
  maxDomBytes: 2 * 1024 * 1024,
  maxScreenshotBytes: 10 * 1024 * 1024,
  maxPageHeight: 12_000,
  focusSteps: 20,
};

class ScannerLimitError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ScannerLimitError';
    this.code = code;
  }
}

function boundedInteger(
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
  name: string,
): number {
  const selected = value ?? fallback;
  if (!Number.isSafeInteger(selected) || selected < minimum || selected > maximum) {
    throw new ScannerLimitError(
      'INVALID_LIMIT',
      `${name} must be an integer between ${minimum} and ${maximum}.`,
    );
  }
  return selected;
}

export function resolveScannerLimits(options: ScanOptions): ScannerLimits {
  return {
    navigationTimeoutMs: boundedInteger(
      options.navigationTimeoutMs,
      DEFAULT_LIMITS.navigationTimeoutMs,
      1_000,
      120_000,
      'navigationTimeoutMs',
    ),
    totalTimeoutMs: boundedInteger(
      options.totalTimeoutMs,
      DEFAULT_LIMITS.totalTimeoutMs,
      5_000,
      300_000,
      'totalTimeoutMs',
    ),
    maxRedirects: boundedInteger(
      options.maxRedirects,
      DEFAULT_LIMITS.maxRedirects,
      0,
      10,
      'maxRedirects',
    ),
    maxResponseBytes: boundedInteger(
      options.maxResponseBytes,
      DEFAULT_LIMITS.maxResponseBytes,
      64 * 1024,
      25 * 1024 * 1024,
      'maxResponseBytes',
    ),
    maxDomBytes: boundedInteger(
      options.maxDomBytes,
      DEFAULT_LIMITS.maxDomBytes,
      64 * 1024,
      10 * 1024 * 1024,
      'maxDomBytes',
    ),
    maxScreenshotBytes: boundedInteger(
      options.maxScreenshotBytes,
      DEFAULT_LIMITS.maxScreenshotBytes,
      64 * 1024,
      25 * 1024 * 1024,
      'maxScreenshotBytes',
    ),
    maxPageHeight: boundedInteger(
      options.maxPageHeight,
      DEFAULT_LIMITS.maxPageHeight,
      720,
      50_000,
      'maxPageHeight',
    ),
    focusSteps: boundedInteger(
      options.focusSteps,
      DEFAULT_LIMITS.focusSteps,
      1,
      100,
      'focusSteps',
    ),
  };
}

function redirectCount(request: Request): number {
  let count = 0;
  let previous = request.redirectedFrom();
  while (previous) {
    count += 1;
    previous = previous.redirectedFrom();
  }
  return count;
}

async function collectFocusTrace(page: Page, steps: number): Promise<FocusStep[]> {
  const trace: FocusStep[] = [];
  for (let index = 0; index < steps; index += 1) {
    await page.keyboard.press('Tab');
    const observation = await page.evaluate(() => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement) || element === document.body) {
        return {
          tag: null,
          id: null,
          role: null,
          accessibleName: null,
          selector: null,
          tabIndex: null,
          focusVisible: false,
        };
      }

      const selectorParts: string[] = [];
      let current: Element | null = element;
      while (current && selectorParts.length < 5) {
        let part = current.tagName.toLowerCase();
        if (current.id) {
          part += `#${CSS.escape(current.id)}`;
          selectorParts.unshift(part);
          break;
        }
        const parent: Element | null = current.parentElement;
        if (parent) {
          const siblings: Element[] = [];
          for (let siblingIndex = 0; siblingIndex < parent.children.length; siblingIndex += 1) {
            const sibling = parent.children.item(siblingIndex);
            if (sibling && sibling.tagName === current.tagName) siblings.push(sibling);
          }
          if (siblings.length > 1) {
            part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
          }
        }
        selectorParts.unshift(part);
        current = parent;
      }

      let nameText = element.getAttribute('aria-label') ?? '';
      const labelledBy = element.getAttribute('aria-labelledby');
      if (!nameText && labelledBy) {
        for (const id of labelledBy.split(/\s+/)) {
          const labelSource = document.getElementById(id);
          if (labelSource) nameText += ` ${labelSource.textContent ?? ''}`;
        }
      }
      if (
        !nameText &&
        (element instanceof HTMLInputElement ||
          element instanceof HTMLSelectElement ||
          element instanceof HTMLTextAreaElement) &&
        element.labels
      ) {
        for (let labelIndex = 0; labelIndex < element.labels.length; labelIndex += 1) {
          nameText += ` ${element.labels.item(labelIndex)?.textContent ?? ''}`;
        }
      }
      if (!nameText && element instanceof HTMLImageElement) {
        nameText = element.alt;
      }
      if (
        !nameText &&
        element instanceof HTMLInputElement &&
        ['button', 'submit', 'reset'].includes(element.type)
      ) {
        nameText = element.value;
      }
      if (!nameText) nameText = element.innerText;
      if (!nameText) nameText = element.getAttribute('title') ?? '';
      const text = nameText.replace(/\s+/g, ' ').trim().slice(0, 160);

      return {
        tag: element.tagName.toLowerCase(),
        id: element.id || null,
        role: element.getAttribute('role'),
        accessibleName: text || null,
        selector: selectorParts.join(' > '),
        tabIndex: element.tabIndex,
        focusVisible: element.matches(':focus-visible'),
      };
    });
    trace.push({ index, key: 'Tab', ...observation });
  }
  return trace;
}

function withDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new ScannerLimitError('TOTAL_TIMEOUT', `Scan exceeded ${timeoutMs}ms.`));
    }, timeoutMs);
    timer.unref();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function runScan(
  rawUrl: string,
  options: ScanOptions,
  limits: ScannerLimits,
  signal: AbortSignal,
): Promise<ScanReport> {
  const startedAt = new Date();
  const scanId = randomUUID();
  const allowPrivateNetwork = options.allowPrivateNetwork ?? false;
  const guard = new NetworkGuard({ allowPrivateNetwork });
  const target = await guard.assertSafe(rawUrl);
  signal.throwIfAborted();
  const artifactRoot = await prepareArtifactRoot(options.artifactRoot ?? './artifacts/scanner');
  const scanRoot = assertPathInsideRoot(artifactRoot, scanId);
  await mkdir(scanRoot, { recursive: false, mode: 0o750 });
  const screenshotPath = assertPathInsideRoot(scanRoot, 'page.png');
  const warnings: string[] = [];

  signal.throwIfAborted();
  const browser = await chromium.launch({ headless: true });
  const closeBrowserOnAbort = () => void browser.close();
  signal.addEventListener('abort', closeBrowserOnAbort, { once: true });
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({
      acceptDownloads: false,
      bypassCSP: false,
      ignoreHTTPSErrors: false,
      javaScriptEnabled: true,
      serviceWorkers: 'block',
      viewport: { width: 1440, height: 1000 },
    });
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(limits.navigationTimeoutMs);
    page.setDefaultTimeout(Math.min(limits.navigationTimeoutMs, 15_000));
    page.on('dialog', (dialog) => void dialog.dismiss());
    page.on('popup', (popup) => void popup.close());

    let routeError: Error | undefined;
    await page.route('**/*', async (route) => {
      const request = route.request();
      try {
        await guard.assertSafe(request.url());
        if (
          request.isNavigationRequest() &&
          request.frame() === page.mainFrame() &&
          redirectCount(request) > limits.maxRedirects
        ) {
          throw new ScannerLimitError(
            'TOO_MANY_REDIRECTS',
            `Navigation exceeded ${limits.maxRedirects} redirects.`,
          );
        }
        await route.continue();
      } catch (error) {
        routeError = error instanceof Error ? error : new Error('Request blocked by network policy.');
        await route.abort('blockedbyclient');
      }
    });

    const response = await page.goto(target.href, { waitUntil: 'domcontentloaded' });
    if (routeError) throw routeError;
    if (!response) {
      throw new ScannerLimitError('NO_RESPONSE', 'Navigation completed without an HTTP response.');
    }

    const contentLength = Number(response.headers()['content-length'] ?? 0);
    if (Number.isFinite(contentLength) && contentLength > limits.maxResponseBytes) {
      throw new ScannerLimitError(
        'RESPONSE_TOO_LARGE',
        `Response Content-Length exceeded ${limits.maxResponseBytes} bytes.`,
      );
    }
    const contentType = response.headers()['content-type'] ?? null;
    if (contentType && !contentType.toLowerCase().includes('text/html')) {
      warnings.push(`Expected HTML but received ${contentType}.`);
    }

    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {
      warnings.push('Page did not become network-idle within 5 seconds; evidence uses the current DOM.');
    });
    if (routeError) throw routeError;

    const journey = await executeJourneyPlan(page, options.journeyPlan);
    const html = await page.content();
    const htmlBytes = Buffer.byteLength(html, 'utf8');
    if (htmlBytes > limits.maxDomBytes) {
      throw new ScannerLimitError(
        'DOM_TOO_LARGE',
        `Serialized DOM exceeded ${limits.maxDomBytes} bytes.`,
      );
    }

    const dom = await collectDomSummary(page, htmlBytes);
    const axeResult = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const focusTrace = await collectFocusTrace(page, limits.focusSteps);

    const pageHeight = await page.evaluate(() =>
      Math.max(
        document.documentElement.scrollHeight,
        document.body?.scrollHeight ?? 0,
        document.documentElement.clientHeight,
      ),
    );
    const fullPageScreenshot = pageHeight <= limits.maxPageHeight;
    if (!fullPageScreenshot) {
      warnings.push(
        `Page height ${pageHeight}px exceeded ${limits.maxPageHeight}px; screenshot was limited to the viewport to bound bitmap allocation.`,
      );
    }
    const screenshot = await page.screenshot({
      path: screenshotPath,
      fullPage: fullPageScreenshot,
      animations: 'disabled',
      caret: 'hide',
      type: 'png',
    });
    if (screenshot.byteLength > limits.maxScreenshotBytes) {
      await rm(screenshotPath, { force: true });
      throw new ScannerLimitError(
        'SCREENSHOT_TOO_LARGE',
        `Screenshot exceeded ${limits.maxScreenshotBytes} bytes.`,
      );
    }

    const uniqueFocusableElements = new Set(
      focusTrace.map((step) => step.selector).filter((selector): selector is string => Boolean(selector)),
    ).size;
    const finishedAt = new Date();

    return {
      schemaVersion: '1.0',
      scanId,
      requestedUrl: target.href,
      finalUrl: page.url(),
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      policy: {
        ...limits,
        allowPrivateNetwork,
        networkProtection: allowPrivateNetwork
          ? 'Private-network access explicitly enabled for local testing.'
          : 'HTTP(S) only; credentials, loopback, link-local, reserved and private IPs are blocked and DNS is rechecked per request.',
      },
      page: {
        status: response.status(),
        contentType,
        dom,
      },
      axe: {
        violationCount: axeResult.violations.length,
        incompleteCount: axeResult.incomplete.length,
        violations: axeResult.violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact ?? null,
          description: violation.description,
          help: violation.help,
          helpUrl: violation.helpUrl,
          tags: violation.tags,
          nodes: violation.nodes.slice(0, 100).map((node) => ({
            impact: node.impact ?? null,
            html: redactNodeHtml(node.html).slice(0, 1_000),
            target: node.target.slice(0, 20).map((target) => String(target)),
            failureSummary: node.failureSummary?.slice(0, 2_000) ?? null,
          })),
        })),
      },
      keyboard: {
        requestedSteps: limits.focusSteps,
        uniqueFocusableElements,
        trace: focusTrace,
      },
      journey,
      artifacts: {
        root: scanRoot,
        screenshot: screenshotPath,
      },
      warnings,
    };
  } finally {
    signal.removeEventListener('abort', closeBrowserOnAbort);
    await browser.close();
  }
}

export async function scanUrl(rawUrl: string, options: ScanOptions = {}): Promise<ScanReport> {
  const limits = resolveScannerLimits(options);
  const deadline = new AbortController();
  return withDeadline(
    runScan(rawUrl, options, limits, deadline.signal),
    limits.totalTimeoutMs,
    () => deadline.abort(),
  );
}

export function errorCode(error: unknown): string {
  if (error instanceof ScannerSecurityError || error instanceof ScannerLimitError) {
    return error.code;
  }
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return 'SCAN_FAILED';
}
