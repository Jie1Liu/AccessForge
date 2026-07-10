import { describe, expect, it } from 'vitest';
import { redactNodeHtml } from '../src/redaction.js';

describe('redactNodeHtml', () => {
  it('masks form values and secret-bearing attributes while preserving useful markup', () => {
    const input = [
      '<input id="email" type="email" value="private@example.com"',
      "data-secret='top-secret' access-token=abc123 nonce=xyz srcdoc=\"<p>secret</p>\">",
    ].join(' ');

    const redacted = redactNodeHtml(input);

    expect(redacted).toContain('id="email"');
    expect(redacted).toContain('type="email"');
    expect(redacted).toContain('value="[REDACTED]"');
    expect(redacted).toContain('data-secret="[REDACTED]"');
    expect(redacted).toContain('access-token="[REDACTED]"');
    expect(redacted).toContain('nonce="[REDACTED]"');
    expect(redacted).toContain('srcdoc="[REDACTED]"');
    expect(redacted).not.toContain('private@example.com');
    expect(redacted).not.toContain('top-secret');
    expect(redacted).not.toContain('abc123');
  });

  it('does not confuse input type=password with a password attribute', () => {
    expect(redactNodeHtml('<input type="password" password="secret">')).toBe(
      '<input type="password" password="[REDACTED]">',
    );
  });
});
