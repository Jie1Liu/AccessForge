import { describe, expect, it } from 'vitest';
import { modeFromInputs } from './mode';

describe('benchmark mode resolution', () => {
  it('lets the URL query override persisted state', () => {
    expect(modeFromInputs('after', 'before')).toBe('after');
  });

  it('uses persisted state when the query is absent or invalid', () => {
    expect(modeFromInputs(null, 'regressed')).toBe('regressed');
    expect(modeFromInputs('unknown', 'after')).toBe('after');
  });

  it('defaults to the intentionally broken fixture', () => {
    expect(modeFromInputs(null, null)).toBe('before');
  });
});
