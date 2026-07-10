#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const SYSTEMS = ['baseline', 'accessforge'];
const VERIFICATION_LAYERS = ['code', 'accessibility', 'task', 'visual'];
const VERIFICATION_VALUES = ['pass', 'fail', 'not-run'];
const REQUIRED_CATEGORIES = [
  'keyboard-focus',
  'modal',
  'missing-label',
  'unclear-name',
  'color-only-error',
  'heading-order',
  'dynamic-status',
  'visual-regression',
];
const RECORD_KEYS = new Set([
  'runId',
  'system',
  'caseId',
  'trial',
  'commit',
  'model',
  'promptVersion',
  'budgets',
  'environment',
  'startedAt',
  'endedAt',
  'detected',
  'rootCauseCorrect',
  'repairAttempted',
  'verification',
  'candidateAccepted',
  'introducedRegression',
  'initialCandidateRejected',
  'recovered',
  'humanDecision',
  'measuredCostUsd',
  'failureReason',
]);
const DATASET_KEYS = new Set([
  '$schema',
  'schemaVersion',
  'benchmarkId',
  'datasetKind',
  'description',
  'sampleDisclaimer',
  'protocols',
  'records',
]);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBooleanOrNull(value) {
  return typeof value === 'boolean' || value === null;
}

function assertKnownKeys(value, allowedKeys, label) {
  for (const key of Object.keys(value)) {
    assert(allowedKeys.has(key), `${label}: unknown property ${key}.`);
  }
}

function ratio(numerator, denominator, { confidenceInterval = true } = {}) {
  let confidenceInterval95 = null;
  if (confidenceInterval && denominator > 0) {
    const z = 1.959963984540054;
    const observed = numerator / denominator;
    const zSquared = z ** 2;
    const scale = 1 + zSquared / denominator;
    const center = (observed + zSquared / (2 * denominator)) / scale;
    const margin =
      (z * Math.sqrt((observed * (1 - observed)) / denominator + zSquared / (4 * denominator ** 2))) /
      scale;
    confidenceInterval95 = {
      method: 'wilson',
      lower: Math.max(0, center - margin),
      upper: Math.min(1, center + margin),
    };
  }
  return {
    numerator,
    denominator,
    rate: denominator === 0 ? null : numerator / denominator,
    confidenceInterval95,
  };
}

function allVerificationLayersPass(record) {
  return VERIFICATION_LAYERS.every((layer) => record.verification[layer] === 'pass');
}

export function validateManifest(manifest) {
  assert(isObject(manifest), 'Manifest must be a JSON object.');
  assert(manifest.schemaVersion === '1.0', 'Manifest schemaVersion must be 1.0.');
  assert(typeof manifest.benchmarkId === 'string' && manifest.benchmarkId.length > 0, 'Manifest benchmarkId is required.');
  assert(manifest.fixtureKind === 'deterministic', 'Manifest fixtureKind must be deterministic.');
  assert(typeof manifest.claimBoundary === 'string' && manifest.claimBoundary.length > 0, 'Manifest claimBoundary is required.');
  assert(Array.isArray(manifest.cases) && manifest.cases.length >= 8, 'Manifest must contain at least eight cases.');

  const ids = new Set();
  const slugs = new Set();
  const categories = new Set();
  for (const benchmarkCase of manifest.cases) {
    assert(isObject(benchmarkCase), 'Each manifest case must be an object.');
    assert(/^AF-[A-Z]+-[0-9]{3}$/.test(benchmarkCase.id), `Invalid case id: ${benchmarkCase.id}.`);
    assert(!ids.has(benchmarkCase.id), `Duplicate case id: ${benchmarkCase.id}.`);
    ids.add(benchmarkCase.id);
    assert(typeof benchmarkCase.slug === 'string' && benchmarkCase.slug.length > 0, `${benchmarkCase.id} must have a slug.`);
    assert(!slugs.has(benchmarkCase.slug), `Duplicate case slug: ${benchmarkCase.slug}.`);
    slugs.add(benchmarkCase.slug);
    assert(typeof benchmarkCase.category === 'string', `${benchmarkCase.id} must have a category.`);
    categories.add(benchmarkCase.category);
    assert(typeof benchmarkCase.userTask === 'string' && benchmarkCase.userTask.length > 0, `${benchmarkCase.id} must declare a user task.`);
    assert(typeof benchmarkCase.failureCondition === 'string' && benchmarkCase.failureCondition.length > 0, `${benchmarkCase.id} must declare a failure condition.`);
    assert(Array.isArray(benchmarkCase.acceptanceCriteria) && benchmarkCase.acceptanceCriteria.length > 0, `${benchmarkCase.id} must declare acceptance criteria.`);
    assert(Array.isArray(benchmarkCase.oracles) && benchmarkCase.oracles.length > 0, `${benchmarkCase.id} must declare an automated oracle.`);
    assert(Array.isArray(benchmarkCase.standards) && benchmarkCase.standards.length > 0, `${benchmarkCase.id} must map to a standard.`);
    assert(benchmarkCase.selector?.includes(benchmarkCase.id), `${benchmarkCase.id} selector must include its contract id.`);
  }

  for (const category of REQUIRED_CATEGORIES) {
    assert(categories.has(category), `Manifest is missing required category: ${category}.`);
  }

  return manifest;
}

function validateProtocol(protocol, system) {
  assert(isObject(protocol), `Protocol ${system} must be an object.`);
  assertKnownKeys(protocol, new Set(['name', 'description']), `Protocol ${system}`);
  assert(typeof protocol.name === 'string' && protocol.name.length > 0, `Protocol ${system} needs a name.`);
  assert(typeof protocol.description === 'string' && protocol.description.length > 0, `Protocol ${system} needs a description.`);
}

function validateMeasuredMetadata(record) {
  assert(/^[0-9a-f]{7,64}$/i.test(record.commit ?? ''), `${record.runId}: measured runs require an exact Git commit SHA.`);
  assert(isObject(record.model), `${record.runId}: measured runs require model metadata.`);
  assertKnownKeys(record.model, new Set(['provider', 'id', 'temperature', 'maxTokens']), `${record.runId}: model`);
  assert(typeof record.model.provider === 'string' && record.model.provider.length > 0, `${record.runId}: model.provider is required.`);
  assert(typeof record.model.id === 'string' && record.model.id.length > 0, `${record.runId}: model.id is required.`);
  assert(typeof record.model.temperature === 'number' && record.model.temperature >= 0, `${record.runId}: model.temperature must be recorded.`);
  assert(Number.isInteger(record.model.maxTokens) && record.model.maxTokens > 0, `${record.runId}: model.maxTokens must be a positive integer.`);
  assert(typeof record.promptVersion === 'string' && record.promptVersion.length > 0, `${record.runId}: promptVersion is required.`);
  assert(isObject(record.budgets), `${record.runId}: budgets are required.`);
  assertKnownKeys(record.budgets, new Set(['wallSeconds', 'maxModelTokens']), `${record.runId}: budgets`);
  assert(Number.isInteger(record.budgets.wallSeconds) && record.budgets.wallSeconds > 0, `${record.runId}: budgets.wallSeconds must be positive.`);
  assert(Number.isInteger(record.budgets.maxModelTokens) && record.budgets.maxModelTokens > 0, `${record.runId}: budgets.maxModelTokens must be positive.`);
  assert(record.model.maxTokens <= record.budgets.maxModelTokens, `${record.runId}: model.maxTokens exceeds the declared token budget.`);
  assert(isObject(record.environment), `${record.runId}: environment metadata is required.`);
  assertKnownKeys(record.environment, new Set(['browser', 'viewport', 'runner']), `${record.runId}: environment`);
  assert(typeof record.environment.browser === 'string' && record.environment.browser.length > 0, `${record.runId}: environment.browser is required.`);
  assert(/^[0-9]+x[0-9]+$/.test(record.environment.viewport ?? ''), `${record.runId}: environment.viewport must look like 1280x720.`);
  assert(typeof record.environment.runner === 'string' && record.environment.runner.length > 0, `${record.runId}: environment.runner is required.`);
  const startedAt = Date.parse(record.startedAt);
  const endedAt = Date.parse(record.endedAt);
  assert(Number.isFinite(startedAt), `${record.runId}: startedAt must be RFC3339.`);
  assert(Number.isFinite(endedAt) && endedAt >= startedAt, `${record.runId}: endedAt must be at or after startedAt.`);
}

function validateRecord(record, datasetKind, caseIds, runIds) {
  assert(isObject(record), 'Each result record must be an object.');
  assertKnownKeys(record, RECORD_KEYS, record.runId ?? 'record');
  assert(typeof record.runId === 'string' && record.runId.length > 0, 'Every record needs a runId.');
  assert(!runIds.has(record.runId), `Duplicate runId: ${record.runId}.`);
  runIds.add(record.runId);
  assert(SYSTEMS.includes(record.system), `${record.runId}: system must be baseline or accessforge.`);
  assert(caseIds.has(record.caseId), `${record.runId}: unknown caseId ${record.caseId}.`);
  assert(Number.isInteger(record.trial) && record.trial > 0, `${record.runId}: trial must be a positive integer.`);
  assert(typeof record.detected === 'boolean', `${record.runId}: detected must be boolean.`);
  assert(isBooleanOrNull(record.rootCauseCorrect), `${record.runId}: rootCauseCorrect must be boolean or null.`);
  assert(record.detected ? typeof record.rootCauseCorrect === 'boolean' : record.rootCauseCorrect === null, `${record.runId}: rootCauseCorrect must be boolean only when the issue was detected.`);
  assert(typeof record.repairAttempted === 'boolean', `${record.runId}: repairAttempted must be boolean.`);
  assert(isObject(record.verification), `${record.runId}: verification is required.`);
  assertKnownKeys(record.verification, new Set(VERIFICATION_LAYERS), `${record.runId}: verification`);
  for (const layer of VERIFICATION_LAYERS) {
    assert(VERIFICATION_VALUES.includes(record.verification[layer]), `${record.runId}: invalid ${layer} verification value.`);
  }
  assert(typeof record.candidateAccepted === 'boolean', `${record.runId}: candidateAccepted must be boolean.`);
  assert(isBooleanOrNull(record.introducedRegression), `${record.runId}: introducedRegression must be boolean or null.`);
  assert(typeof record.initialCandidateRejected === 'boolean', `${record.runId}: initialCandidateRejected must be boolean.`);
  assert(isBooleanOrNull(record.recovered), `${record.runId}: recovered must be boolean or null.`);
  assert(['accept', 'reject', 'not-reviewed'].includes(record.humanDecision), `${record.runId}: invalid humanDecision.`);
  assert(record.measuredCostUsd === null || (typeof record.measuredCostUsd === 'number' && record.measuredCostUsd >= 0), `${record.runId}: measuredCostUsd must be non-negative or null.`);
  assert(record.failureReason === null || typeof record.failureReason === 'string', `${record.runId}: failureReason must be string or null.`);

  if (!record.repairAttempted) {
    assert(VERIFICATION_LAYERS.every((layer) => record.verification[layer] === 'not-run'), `${record.runId}: verification must be not-run when no repair was attempted.`);
    assert(record.candidateAccepted === false, `${record.runId}: an unattempted repair cannot be accepted.`);
    assert(record.introducedRegression === null, `${record.runId}: regression must be unknown when no repair was attempted.`);
  }
  if (record.initialCandidateRejected) {
    assert(typeof record.recovered === 'boolean', `${record.runId}: rejected initial candidates need a recovery result.`);
  } else {
    assert(record.recovered === null, `${record.runId}: recovered must be null without an initial rejection.`);
  }
  if (record.recovered) {
    assert(record.candidateAccepted, `${record.runId}: recovered runs must end with an accepted candidate.`);
  }
  if (record.humanDecision === 'accept') {
    assert(record.candidateAccepted, `${record.runId}: human acceptance requires an accepted candidate.`);
  }
  if (record.candidateAccepted) {
    assert(typeof record.introducedRegression === 'boolean', `${record.runId}: accepted candidates need a measured regression outcome.`);
  }

  if (datasetKind === 'measured-run') {
    validateMeasuredMetadata(record);
  } else {
    assert(record.model === undefined || record.model === null, `${record.runId}: deterministic samples must not imply a measured model.`);
    assert(record.measuredCostUsd === null, `${record.runId}: deterministic samples cannot contain measured cost.`);
  }
}

export function validateDataset(dataset, manifest) {
  validateManifest(manifest);
  assert(isObject(dataset), 'Dataset must be a JSON object.');
  assertKnownKeys(dataset, DATASET_KEYS, 'Dataset');
  assert(dataset.schemaVersion === '1.0', 'Dataset schemaVersion must be 1.0.');
  assert(dataset.benchmarkId === manifest.benchmarkId, 'Dataset benchmarkId does not match the manifest.');
  assert(['deterministic-sample', 'measured-run'].includes(dataset.datasetKind), 'datasetKind must be deterministic-sample or measured-run.');
  assert(typeof dataset.description === 'string' && dataset.description.length > 0, 'Dataset description is required.');
  assert(isObject(dataset.protocols), 'Dataset protocols are required.');
  assertKnownKeys(dataset.protocols, new Set(SYSTEMS), 'Dataset protocols');
  for (const system of SYSTEMS) validateProtocol(dataset.protocols[system], system);
  assert(Array.isArray(dataset.records) && dataset.records.length > 0, 'Dataset records must not be empty.');

  if (dataset.datasetKind === 'deterministic-sample') {
    const disclaimer = dataset.sampleDisclaimer ?? '';
    assert(disclaimer.includes('SYNTHETIC DETERMINISTIC SAMPLE'), 'Deterministic samples require an explicit synthetic-sample disclaimer.');
    assert(disclaimer.toLowerCase().includes('not') && disclaimer.toLowerCase().includes('model'), 'Sample disclaimer must state that records are not model scores.');
  }

  const caseIds = new Set(manifest.cases.map((benchmarkCase) => benchmarkCase.id));
  const runIds = new Set();
  for (const record of dataset.records) validateRecord(record, dataset.datasetKind, caseIds, runIds);

  const recordKeys = new Set();
  for (const record of dataset.records) {
    const key = `${record.system}:${record.caseId}:${record.trial}`;
    assert(!recordKeys.has(key), `Duplicate system/case/trial record: ${key}.`);
    recordKeys.add(key);
  }
  return dataset;
}

function percentile(sortedValues, percentileValue) {
  if (sortedValues.length === 0) return null;
  const index = Math.ceil(percentileValue * sortedValues.length) - 1;
  return sortedValues[Math.max(0, index)];
}

function median(sortedValues) {
  if (sortedValues.length === 0) return null;
  const middle = Math.floor(sortedValues.length / 2);
  if (sortedValues.length % 2 === 1) return sortedValues[middle];
  return (sortedValues[middle - 1] + sortedValues[middle]) / 2;
}

function aggregateSystem(records, totalCases) {
  const detectedRecords = records.filter((record) => record.detected);
  const repairAttempts = records.filter((record) => record.repairAttempted);
  const successfulRepairs = repairAttempts.filter(allVerificationLayersPass);
  const acceptedCandidates = records.filter((record) => record.candidateAccepted);
  const reviewedCandidates = records.filter((record) => record.humanDecision !== 'not-reviewed');
  const initiallyRejected = records.filter((record) => record.initialCandidateRejected);
  const uniqueCases = new Set(records.map((record) => record.caseId));
  const costsComplete = records.every((record) => typeof record.measuredCostUsd === 'number');
  const totalCostUsd = costsComplete
    ? records.reduce((sum, record) => sum + record.measuredCostUsd, 0)
    : null;
  const latencies = records
    .filter((record) => record.startedAt && record.endedAt)
    .map((record) => Date.parse(record.endedAt) - Date.parse(record.startedAt))
    .sort((left, right) => left - right);

  return {
    runs: records.length,
    caseCoverage: ratio(uniqueCases.size, totalCases, { confidenceInterval: false }),
    issueDetectionRecall: ratio(detectedRecords.length, records.length),
    rootCauseAccuracy: ratio(
      detectedRecords.filter((record) => record.rootCauseCorrect).length,
      detectedRecords.length,
    ),
    patchSuccessRate: ratio(successfulRepairs.length, repairAttempts.length),
    taskCompletionRate: ratio(
      records.filter((record) => record.verification.task === 'pass').length,
      records.length,
    ),
    regressionRate: ratio(
      acceptedCandidates.filter((record) => record.introducedRegression).length,
      acceptedCandidates.length,
    ),
    humanAcceptanceRate: ratio(
      reviewedCandidates.filter((record) => record.humanDecision === 'accept').length,
      reviewedCandidates.length,
    ),
    recoverySuccessRate: ratio(
      initiallyRejected.filter((record) => record.recovered).length,
      initiallyRejected.length,
    ),
    averageRepairCost: {
      totalMeasuredCostUsd: totalCostUsd,
      successfulRepairs: successfulRepairs.length,
      averagePerSuccessfulRepairUsd:
        totalCostUsd === null || successfulRepairs.length === 0
          ? null
          : totalCostUsd / successfulRepairs.length,
      costCoverage: ratio(
        records.filter((record) => typeof record.measuredCostUsd === 'number').length,
        records.length,
        { confidenceInterval: false },
      ),
    },
    latencyMs: {
      samples: latencies.length,
      median: median(latencies),
      p95: percentile(latencies, 0.95),
    },
  };
}

function fairnessFingerprint(record) {
  return JSON.stringify({
    commit: record.commit,
    modelProvider: record.model?.provider,
    modelId: record.model?.id,
    temperature: record.model?.temperature,
    modelMaxTokens: record.model?.maxTokens,
    wallSeconds: record.budgets?.wallSeconds,
    budgetMaxModelTokens: record.budgets?.maxModelTokens,
    browser: record.environment?.browser,
    viewport: record.environment?.viewport,
  });
}

function comparisonReadiness(dataset, aggregates, manifest) {
  const reasons = [];
  if (dataset.datasetKind !== 'measured-run') {
    reasons.push('Deterministic samples are never publishable comparisons.');
  }
  for (const system of SYSTEMS) {
    if (aggregates[system].caseCoverage.numerator !== manifest.cases.length) {
      reasons.push(`${system} covers ${aggregates[system].caseCoverage.numerator}/${manifest.cases.length} cases.`);
    }
  }
  if (dataset.datasetKind === 'measured-run') {
    const fingerprints = Object.fromEntries(
      SYSTEMS.map((system) => [
        system,
        new Set(dataset.records.filter((record) => record.system === system).map(fairnessFingerprint)),
      ]),
    );
    for (const system of SYSTEMS) {
      if (fingerprints[system].size !== 1) {
        reasons.push(
          `${system} records do not share one comparison-control configuration; paired runs must use the same commit, model, budgets, browser, and viewport.`,
        );
      }
    }
    if (
      fingerprints.baseline.size === 1 &&
      fingerprints.accessforge.size === 1 &&
      [...fingerprints.baseline][0] !== [...fingerprints.accessforge][0]
    ) {
      reasons.push('Baseline and AccessForge do not use the same commit, model, budgets, browser, and viewport.');
    }

    for (const benchmarkCase of manifest.cases) {
      const trials = SYSTEMS.map(
        (system) => dataset.records
          .filter((record) => record.system === system && record.caseId === benchmarkCase.id)
          .map((record) => record.trial)
          .sort((left, right) => left - right),
      );
      if (JSON.stringify(trials[0]) !== JSON.stringify(trials[1])) {
        reasons.push(`${benchmarkCase.id} has unpaired trial numbers (${trials[0].join(',') || 'none'} vs ${trials[1].join(',') || 'none'}).`);
      }
    }

    const stochastic = dataset.records.some((record) => record.model.temperature > 0);
    if (stochastic) {
      for (const benchmarkCase of manifest.cases) {
        for (const system of SYSTEMS) {
          const count = dataset.records.filter((record) => record.system === system && record.caseId === benchmarkCase.id).length;
          if (count > 0 && count < 3) reasons.push(`${system}/${benchmarkCase.id} has ${count} stochastic trial(s); at least 3 are required.`);
        }
      }
    }
  }

  return { ready: reasons.length === 0, reasons };
}

export function aggregateDataset(dataset, manifest) {
  validateDataset(dataset, manifest);
  const aggregates = Object.fromEntries(
    SYSTEMS.map((system) => [
      system,
      aggregateSystem(dataset.records.filter((record) => record.system === system), manifest.cases.length),
    ]),
  );
  const comparison = comparisonReadiness(dataset, aggregates, manifest);
  const warnings = [...comparison.reasons];
  for (const system of SYSTEMS) {
    if (aggregates[system].averageRepairCost.costCoverage.rate !== 1) {
      warnings.push(`${system} has incomplete cost capture; average repair cost is not calculated.`);
    }
    if (aggregates[system].latencyMs.samples !== aggregates[system].runs) {
      warnings.push(`${system} has incomplete timing capture; latency percentiles are not calculated from every run.`);
    }
  }

  return {
    schemaVersion: '1.0',
    benchmarkId: dataset.benchmarkId,
    datasetKind: dataset.datasetKind,
    publishableComparison: dataset.datasetKind === 'measured-run' && comparison.ready,
    claimBoundary: manifest.claimBoundary,
    comparison,
    systems: aggregates,
    warnings,
  };
}

function formatRatio(metric) {
  if (metric.denominator === 0) return '— (0/0)';
  const interval = metric.confidenceInterval95;
  const confidence = interval
    ? `; 95% Wilson ${(interval.lower * 100).toFixed(1)}–${(interval.upper * 100).toFixed(1)}%`
    : '';
  return `${metric.numerator}/${metric.denominator} (${(metric.rate * 100).toFixed(1)}%${confidence})`;
}

function formatCost(metric) {
  if (metric.averagePerSuccessfulRepairUsd === null) {
    return `— (cost coverage ${formatRatio(metric.costCoverage)})`;
  }
  return `$${metric.averagePerSuccessfulRepairUsd.toFixed(4)} (${metric.successfulRepairs} successful repairs)`;
}

function formatLatency(metric) {
  if (metric.samples === 0) return '—';
  return `median ${metric.median} ms; p95 ${metric.p95} ms (${metric.samples} runs)`;
}

export function renderMarkdown(summary) {
  const metricRows = [
    ['Case coverage', 'caseCoverage', formatRatio],
    ['Issue detection recall', 'issueDetectionRecall', formatRatio],
    ['Root-cause accuracy', 'rootCauseAccuracy', formatRatio],
    ['Patch success rate', 'patchSuccessRate', formatRatio],
    ['Task completion rate', 'taskCompletionRate', formatRatio],
    ['Regression rate', 'regressionRate', formatRatio],
    ['Human acceptance rate', 'humanAcceptanceRate', formatRatio],
    ['Recovery success rate', 'recoverySuccessRate', formatRatio],
    ['Average repair cost', 'averageRepairCost', formatCost],
    ['End-to-end latency', 'latencyMs', formatLatency],
  ];
  const banner = summary.datasetKind === 'deterministic-sample'
    ? '> **SYNTHETIC DETERMINISTIC SAMPLE — NOT MODEL RESULTS, NOT PUBLISHABLE.**'
    : summary.publishableComparison
      ? '> Measured comparison passed coverage and fairness-control checks.'
      : '> **INCOMPLETE MEASURED DATA — NOT READY FOR A COMPARATIVE CLAIM.**';
  const lines = [
    '# AccessForge benchmark summary',
    '',
    banner,
    '',
    summary.claimBoundary,
    '',
    '| Metric | One-shot baseline | AccessForge workflow |',
    '| --- | ---: | ---: |',
    ...metricRows.map(([label, key, formatter]) =>
      `| ${label} | ${formatter(summary.systems.baseline[key])} | ${formatter(summary.systems.accessforge[key])} |`,
    ),
  ];
  if (summary.warnings.length > 0) {
    lines.push('', '## Validation notes', '');
    for (const warning of summary.warnings) lines.push(`- ${warning}`);
  }
  lines.push('');
  return lines.join('\n');
}

function parseArgs(argv, moduleDirectory) {
  const options = {
    input: path.join(moduleDirectory, 'fixtures', 'deterministic-sample.json'),
    manifest: path.join(moduleDirectory, '..', 'manifest.json'),
    format: 'markdown',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--input' || argument === '--manifest' || argument === '--format') {
      const value = argv[index + 1];
      assert(value && !value.startsWith('--'), `${argument} requires a value.`);
      options[argument.slice(2)] = value;
      index += 1;
    } else if (argument === '--help') {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  assert(['markdown', 'json'].includes(options.format), '--format must be markdown or json.');
  return options;
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

export async function main(argv = process.argv.slice(2)) {
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const options = parseArgs(argv, moduleDirectory);
  if (options.help) {
    process.stdout.write('Usage: node summarize.mjs [--input results.json] [--manifest manifest.json] [--format markdown|json]\n');
    return;
  }
  const [dataset, manifest] = await Promise.all([
    readJson(path.resolve(options.input)),
    readJson(path.resolve(options.manifest)),
  ]);
  const summary = aggregateDataset(dataset, manifest);
  process.stdout.write(options.format === 'json' ? `${JSON.stringify(summary, null, 2)}\n` : renderMarkdown(summary));
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    process.stderr.write(`Benchmark evaluation failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
