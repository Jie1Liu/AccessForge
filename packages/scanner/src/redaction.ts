const HTML_ATTRIBUTE = /\s+([^\s=/>]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g;

function isSensitiveAttribute(name: string): boolean {
  const normalized = name.toLowerCase();
  if (normalized === 'value' || normalized === 'srcdoc' || normalized === 'nonce') return true;
  return /(^|[-_:])(token|password|passwd|secret|authorization|credential|api[-_]?key)([-_:]|$)/i.test(
    normalized,
  );
}

/**
 * axe returns a compact HTML snippet for each node. Preserve its structure for
 * debugging while ensuring common secret-bearing attributes never leave the
 * scanner process. This deliberately runs before any output is serialized.
 */
export function redactNodeHtml(html: string): string {
  return html.replace(HTML_ATTRIBUTE, (attribute, name: string) =>
    isSensitiveAttribute(name) ? ` ${name}="[REDACTED]"` : attribute,
  );
}
