#!/usr/bin/env node
import { Command, InvalidArgumentError } from 'commander';
import { writeFile } from 'node:fs/promises';
import {
  assertPathInsideRoot,
  prepareArtifactRoot,
  resolveCliArtifactRoot,
} from './artifacts.js';
import { errorCode, scanUrl } from './scanner.js';
import { readJourneyPlan } from './journey.js';
import type { ScanFailure } from './types.js';

function integer(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new InvalidArgumentError('Expected a whole number.');
  }
  return parsed;
}

const program = new Command()
  .name('accessforge-scan')
  .description('Collect bounded axe, keyboard-focus, DOM, and screenshot evidence from a URL.')
  .argument('<url>', 'absolute http(s) URL to scan')
  .option('--artifact-root <directory>', 'root directory for generated artifacts', './artifacts/scanner')
  .option('--json <file>', 'also save the report to this path under the artifact root')
  .option('--journey-plan <file>', 'strict JSON journey plan (maximum 64 KiB and 30 steps)')
  .option('--navigation-timeout <ms>', 'navigation timeout', integer, 30_000)
  .option('--total-timeout <ms>', 'hard scan deadline', integer, 75_000)
  .option('--max-redirects <count>', 'maximum main-frame redirects', integer, 5)
  .option('--max-response-bytes <bytes>', 'maximum declared HTML response size', integer, 5 * 1024 * 1024)
  .option('--max-dom-bytes <bytes>', 'maximum serialized DOM size', integer, 2 * 1024 * 1024)
  .option('--max-screenshot-bytes <bytes>', 'maximum PNG artifact size', integer, 10 * 1024 * 1024)
  .option('--max-page-height <pixels>', 'maximum height eligible for a full-page screenshot', integer, 12_000)
  .option('--focus-steps <count>', 'number of Tab presses to record', integer, 20)
  .option(
    '--allow-private-network',
    'allow loopback/private targets (local benchmark only; unsafe for untrusted input)',
    false,
  )
  .option('--pretty', 'pretty-print JSON output', false)
  .showHelpAfterError()
  .configureOutput({
    writeErr: (text) => process.stderr.write(text),
  });

program.action(async (url: string, options: Record<string, unknown>) => {
  const pretty = Boolean(options.pretty);
  try {
    const artifactRoot = resolveCliArtifactRoot(String(options.artifactRoot));
    const journeyPlan = options.journeyPlan
      ? await readJourneyPlan(String(options.journeyPlan))
      : undefined;
    const report = await scanUrl(url, {
      artifactRoot,
      navigationTimeoutMs: Number(options.navigationTimeout),
      totalTimeoutMs: Number(options.totalTimeout),
      maxRedirects: Number(options.maxRedirects),
      maxResponseBytes: Number(options.maxResponseBytes),
      maxDomBytes: Number(options.maxDomBytes),
      maxScreenshotBytes: Number(options.maxScreenshotBytes),
      maxPageHeight: Number(options.maxPageHeight),
      focusSteps: Number(options.focusSteps),
      allowPrivateNetwork: Boolean(options.allowPrivateNetwork),
      ...(journeyPlan ? { journeyPlan } : {}),
    });
    const json = `${JSON.stringify(report, null, pretty ? 2 : undefined)}\n`;

    if (options.json) {
      const root = await prepareArtifactRoot(artifactRoot);
      const outputPath = assertPathInsideRoot(root, String(options.json));
      await writeFile(outputPath, json, { encoding: 'utf8', mode: 0o640 });
    }
    process.stdout.write(json);
  } catch (error) {
    const failure: ScanFailure = {
      ok: false,
      error: {
        code: errorCode(error),
        message: error instanceof Error ? error.message : 'Unknown scanner failure.',
      },
    };
    process.stdout.write(`${JSON.stringify(failure, null, pretty ? 2 : undefined)}\n`);
    process.exitCode = 1;
  }
});

const argv = [...process.argv];
// pnpm can preserve the script argument separator when a root script forwards
// arguments to a filtered workspace. Commander would otherwise treat every
// option after it as a positional argument.
if (argv[2] === '--') argv.splice(2, 1);
await program.parseAsync(argv);
