import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';
import * as ipaddr from 'ipaddr.js';

export type HostResolver = (hostname: string) => Promise<string[]>;

const FORBIDDEN_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'instance-data',
]);

export class ScannerSecurityError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ScannerSecurityError';
    this.code = code;
  }
}

export function validateTargetUrl(rawUrl: string): URL {
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    throw new ScannerSecurityError('INVALID_URL', 'Target must be a valid absolute URL.');
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new ScannerSecurityError(
      'UNSUPPORTED_PROTOCOL',
      'Only http:// and https:// targets are allowed.',
    );
  }
  if (target.username || target.password) {
    throw new ScannerSecurityError(
      'URL_CREDENTIALS_FORBIDDEN',
      'Credentials embedded in a target URL are not allowed.',
    );
  }
  if (!target.hostname) {
    throw new ScannerSecurityError('INVALID_HOST', 'Target URL must include a hostname.');
  }

  target.hash = '';
  return target;
}

function withoutIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

export function isPublicIpAddress(input: string): boolean {
  const candidate = withoutIpv6Brackets(input.split('%', 1)[0] ?? input);
  if (!ipaddr.isValid(candidate)) {
    return false;
  }

  let address = ipaddr.parse(candidate);
  if (address.kind() === 'ipv6') {
    const ipv6 = address as ipaddr.IPv6;
    if (ipv6.isIPv4MappedAddress()) {
      address = ipv6.toIPv4Address();
    }
  }

  return address.range() === 'unicast';
}

export const systemResolver: HostResolver = async (hostname) => {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
};

function isForbiddenHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  return (
    FORBIDDEN_HOSTNAMES.has(normalized) ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local')
  );
}

export class NetworkGuard {
  private readonly allowPrivateNetwork: boolean;
  private readonly resolver: HostResolver;

  constructor(options?: { allowPrivateNetwork?: boolean; resolver?: HostResolver }) {
    this.allowPrivateNetwork = options?.allowPrivateNetwork ?? false;
    this.resolver = options?.resolver ?? systemResolver;
  }

  async assertSafe(rawUrl: string | URL): Promise<URL> {
    const target = validateTargetUrl(rawUrl.toString());
    if (this.allowPrivateNetwork) {
      return target;
    }

    const hostname = withoutIpv6Brackets(target.hostname).toLowerCase();
    if (isForbiddenHostname(hostname)) {
      throw new ScannerSecurityError(
        'PRIVATE_NETWORK_BLOCKED',
        `Host ${hostname} is not permitted by the public-network policy.`,
      );
    }

    let addresses: string[];
    if (isIP(hostname) !== 0) {
      addresses = [hostname];
    } else {
      try {
        addresses = await this.resolver(hostname);
      } catch {
        throw new ScannerSecurityError(
          'DNS_RESOLUTION_FAILED',
          `Unable to resolve target host ${hostname}.`,
        );
      }
    }

    if (addresses.length === 0) {
      throw new ScannerSecurityError(
        'DNS_RESOLUTION_FAILED',
        `Target host ${hostname} did not resolve to an address.`,
      );
    }

    const uniqueAddresses = new Set(addresses);
    for (const address of uniqueAddresses) {
      if (!isPublicIpAddress(address)) {
        throw new ScannerSecurityError(
          'PRIVATE_NETWORK_BLOCKED',
          `Host ${hostname} resolved to a non-public address.`,
        );
      }
    }

    return target;
  }
}
