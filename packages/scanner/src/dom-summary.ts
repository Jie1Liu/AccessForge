import type { Page } from 'playwright';
import type { DomSummary } from './types.js';

/**
 * Runs inside the target page. Keep this function self-contained: Playwright
 * serializes it without module-scope closures.
 */
export function summarizeDocument(measuredHtmlBytes: number): DomSummary {
  const MAX_HEADINGS = 100;
  const MAX_INTERACTIVE_ELEMENTS = 100;
  const boundedText = (value: string | null | undefined, maximum: number): string =>
    (value ?? '').replace(/\s+/g, ' ').trim().slice(0, maximum);
  const attributeSelectorValue = (value: string): string =>
    value
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/[\u0000-\u001f\u007f]/g, '');
  const isUniqueSelector = (candidate: string): boolean => {
    try {
      return document.querySelectorAll(candidate).length === 1;
    } catch {
      return false;
    }
  };
  const stableSelector = (element: Element): string => {
    if (element.id) {
      const candidate = `#${CSS.escape(element.id)}`;
      if (isUniqueSelector(candidate)) return candidate.slice(0, 500);
    }

    for (const attribute of ['data-testid', 'name']) {
      const raw = element.getAttribute(attribute);
      if (!raw || raw.length > 200) continue;
      const escaped = attributeSelectorValue(raw);
      const tagPrefix = attribute === 'name' ? element.tagName.toLowerCase() : '';
      const candidate = `${tagPrefix}[${attribute}="${escaped}"]`;
      if (isUniqueSelector(candidate)) return candidate.slice(0, 500);
    }

    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement && parts.length < 6) {
      let part = current.tagName.toLowerCase();
      const parent: Element | null = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(
          (sibling) => sibling.tagName === current?.tagName,
        );
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
      parts.unshift(part);
      const candidate = parts.join(' > ');
      if (isUniqueSelector(candidate)) return candidate.slice(0, 500);
      current = parent;
    }
    return parts.join(' > ').slice(0, 500);
  };
  const implicitRole = (element: Element, tag: string, type: string | null): string | null => {
    if (tag === 'a' && element.hasAttribute('href')) return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return element.hasAttribute('multiple') ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag !== 'input') return null;
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'range') return 'slider';
    if (['button', 'submit', 'reset', 'image'].includes(type ?? '')) return 'button';
    return 'textbox';
  };
  const accessibleName = (element: Element): string | null => {
    let name = boundedText(element.getAttribute('aria-label'), 160);
    const labelledBy = element.getAttribute('aria-labelledby');
    if (!name && labelledBy) {
      name = boundedText(
        labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' '),
        160,
      );
    }
    const labelledControl = element as Element & { labels?: NodeListOf<HTMLLabelElement> | null };
    if (!name && labelledControl.labels) {
      name = boundedText(
        Array.from(labelledControl.labels)
          .map((label) => label.innerText)
          .join(' '),
        160,
      );
    }
    if (!name) name = boundedText(element.getAttribute('title'), 160);
    if (!name && element instanceof HTMLElement) name = boundedText(element.innerText, 160);
    return name || null;
  };

  const normalizedText = boundedText(document.body?.innerText, 1_000);
  const controls = Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input:not([type="hidden"]), select, textarea',
    ),
  );
  let unlabeledFormControlCount = 0;
  for (const control of controls) {
    const hasNativeLabel = Boolean(control.labels && control.labels.length > 0);
    const hasAriaLabel = Boolean(control.getAttribute('aria-label')?.trim());
    const hasAriaLabelledBy = Boolean(control.getAttribute('aria-labelledby')?.trim());
    if (!hasNativeLabel && !hasAriaLabel && !hasAriaLabelledBy) {
      unlabeledFormControlCount += 1;
    }
  }

  const headingElements = document.querySelectorAll<HTMLHeadingElement>('h1, h2, h3, h4, h5, h6');
  const headings: Array<{ level: number; text: string }> = [];
  for (let index = 0; index < Math.min(headingElements.length, MAX_HEADINGS); index += 1) {
    const heading = headingElements.item(index);
    headings.push({
      level: Number(heading.tagName.slice(1)),
      text: boundedText(heading.innerText, 240),
    });
  }

  const interactiveSelector = [
    'a[href]',
    'button',
    'input:not([type="hidden"])',
    'select',
    'textarea',
    'summary',
    '[tabindex]:not([tabindex="-1"])',
    '[contenteditable]:not([contenteditable="false"])',
    '[role="button"]',
    '[role="link"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]',
    '[role="combobox"]',
    '[role="listbox"]',
    '[role="menuitem"]',
  ].join(', ');
  const interactiveCandidates = Array.from(document.querySelectorAll<HTMLElement>(interactiveSelector));
  const visibleInteractiveCandidates = interactiveCandidates.filter((element) => {
    if (element.hidden || element.getAttribute('aria-hidden') === 'true') return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
  const interactiveElements = visibleInteractiveCandidates
    .slice(0, MAX_INTERACTIVE_ELEMENTS)
    .map((element) => {
      const tag = element.tagName.toLowerCase();
      const typeAttribute = boundedText(element.getAttribute('type'), 40).toLowerCase();
      const type = typeAttribute || (tag === 'input' ? 'text' : tag === 'button' ? 'submit' : null);
      const roleAttribute = boundedText(element.getAttribute('role'), 80).toLowerCase();
      const placeholder = boundedText(element.getAttribute('placeholder'), 160);
      return {
        tag,
        type,
        role: roleAttribute || implicitRole(element, tag, type),
        accessibleName: accessibleName(element),
        selector: stableSelector(element),
        ...(placeholder ? { placeholder } : {}),
      };
    });

  return {
    title: document.title.slice(0, 300),
    language: document.documentElement.lang || null,
    nodeCount: document.querySelectorAll('*').length,
    interactiveCount: interactiveCandidates.length,
    formControlCount: controls.length,
    unlabeledFormControlCount,
    dialogCount: document.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"]').length,
    landmarkCount: document.querySelectorAll(
      'header, nav, main, aside, footer, form, [role="banner"], [role="navigation"], [role="main"], [role="complementary"], [role="contentinfo"], [role="search"]',
    ).length,
    liveRegionCount: document.querySelectorAll(
      '[aria-live], [role="status"], [role="alert"], [role="log"]',
    ).length,
    headings,
    interactiveElements,
    textSample: normalizedText,
    htmlBytes: measuredHtmlBytes,
    truncated:
      headingElements.length > MAX_HEADINGS ||
      visibleInteractiveCandidates.length > MAX_INTERACTIVE_ELEMENTS,
  };
}

export async function collectDomSummary(page: Page, htmlBytes: number): Promise<DomSummary> {
  return page.evaluate(summarizeDocument, htmlBytes);
}
