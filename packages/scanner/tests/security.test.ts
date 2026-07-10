import { describe, expect, it } from 'vitest';
import { assertPathInsideRoot, resolveCliArtifactRoot } from '../src/artifacts.js';
import {
  isPublicIpAddress,
  NetworkGuard,
  ScannerSecurityError,
  validateTargetUrl,
} from '../src/security.js';

describe('validateTargetUrl', () => {
  it.each(['https://example.com', 'http://example.com/path?x=1'])(
    'accepts %s',
    (value) => {
      expect(validateTargetUrl(value).protocol).toMatch(/^https?:$/);
    },
  );

  it.each([
    'file:///etc/passwd',
    'data:text/html,<h1>bad</h1>',
    'javascript:alert(1)',
    'ftp://example.com/file',
  ])('rejects unsupported target %s', (value) => {
    expect(() => validateTargetUrl(value)).toThrowError(ScannerSecurityError);
  });

  it('rejects embedded credentials', () => {
    expect(() => validateTargetUrl('https://user:secret@example.com')).toThrowError(
      /Credentials embedded/,
    );
  });
});

describe('public IP classification', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fe80::1',
    'fc00::1',
    '::ffff:127.0.0.1',
  ])('blocks %s', (address) => {
    expect(isPublicIpAddress(address)).toBe(false);
  });

  it.each(['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])(
    'allows public address %s',
    (address) => {
      expect(isPublicIpAddress(address)).toBe(true);
    },
  );
});

describe('NetworkGuard', () => {
  it('blocks localhost before DNS resolution', async () => {
    const guard = new NetworkGuard({
      resolver: async () => ['93.184.216.34'],
    });
    await expect(guard.assertSafe('http://localhost:4173')).rejects.toMatchObject({
      code: 'PRIVATE_NETWORK_BLOCKED',
    });
  });

  it('blocks a hostname if any DNS answer is private', async () => {
    const guard = new NetworkGuard({
      resolver: async () => ['93.184.216.34', '10.0.0.8'],
    });
    await expect(guard.assertSafe('https://example.test')).rejects.toMatchObject({
      code: 'PRIVATE_NETWORK_BLOCKED',
    });
  });

  it('allows private hosts only with the explicit development escape hatch', async () => {
    const guard = new NetworkGuard({ allowPrivateNetwork: true });
    await expect(guard.assertSafe('http://127.0.0.1:4173')).resolves.toBeInstanceOf(URL);
  });
});

describe('artifact path confinement', () => {
  it('resolves CLI-relative roots from the original pnpm invocation directory', () => {
    expect(resolveCliArtifactRoot('./artifacts/scanner', '/workspace/accessforge')).toBe(
      '/workspace/accessforge/artifacts/scanner',
    );
  });

  it('keeps relative output inside the root', () => {
    expect(assertPathInsideRoot('/tmp/accessforge-artifacts', 'scan/report.json')).toBe(
      '/tmp/accessforge-artifacts/scan/report.json',
    );
  });

  it.each(['../secret', '/tmp/outside.json'])('rejects escaped path %s', (candidate) => {
    expect(() => assertPathInsideRoot('/tmp/accessforge-artifacts', candidate)).toThrowError(
      /inside the configured artifact root/,
    );
  });
});
