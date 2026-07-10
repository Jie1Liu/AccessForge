import { describe, expect, it } from 'vitest';
import { resolveScannerLimits } from '../src/scanner.js';

describe('scanner limits', () => {
  it('uses a bounded default full-page height', () => {
    expect(resolveScannerLimits({}).maxPageHeight).toBe(12_000);
  });

  it.each([719, 50_001, 1.5])('rejects invalid maximum page height %s', (maxPageHeight) => {
    expect(() => resolveScannerLimits({ maxPageHeight })).toThrowError(/maxPageHeight/);
  });

  it('accepts a configured page height within the supported range', () => {
    expect(resolveScannerLimits({ maxPageHeight: 8_000 }).maxPageHeight).toBe(8_000);
  });
});
