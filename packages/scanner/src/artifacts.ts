import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';

export class ArtifactPathError extends Error {
  readonly code = 'INVALID_ARTIFACT_PATH';

  constructor(message: string) {
    super(message);
    this.name = 'ArtifactPathError';
  }
}

export function assertPathInsideRoot(root: string, candidate: string): string {
  const absoluteRoot = resolve(root);
  const absoluteCandidate = isAbsolute(candidate) ? resolve(candidate) : resolve(root, candidate);
  const relativePath = relative(absoluteRoot, absoluteCandidate);

  if (
    relativePath === '..' ||
    relativePath.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
    isAbsolute(relativePath)
  ) {
    throw new ArtifactPathError('Artifact output must remain inside the configured artifact root.');
  }
  return absoluteCandidate;
}

export async function prepareArtifactRoot(root: string): Promise<string> {
  const absoluteRoot = resolve(root);
  await mkdir(absoluteRoot, { recursive: true, mode: 0o750 });
  return realpath(absoluteRoot);
}

export function resolveCliArtifactRoot(
  root: string,
  invocationDirectory = process.env.INIT_CWD ?? process.cwd(),
): string {
  return resolve(invocationDirectory, root);
}
