import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  aggregateDataset,
  renderMarkdown,
  validateDataset,
  validateManifest,
} from './summarize.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(await readFile(path.join(directory, '..', 'manifest.json'), 'utf8'));
const sample = JSON.parse(await readFile(path.join(directory, 'fixtures', 'deterministic-sample.json'), 'utf8'));

function measuredRecord(system, benchmarkCase, overrides = {}) {
  return {
    runId: `measured-${system}-${benchmarkCase.id}-1`,
    system,
    caseId: benchmarkCase.id,
    trial: 1,
    commit: 'a1b2c3d4e5f678901234567890abcdef12345678',
    model: {
      provider: 'recorded-provider',
      id: 'recorded-model-id',
      temperature: 0,
      maxTokens: 4096,
    },
    promptVersion: system === 'baseline' ? 'baseline-v1' : 'accessforge-v1',
    budgets: { wallSeconds: 900, maxModelTokens: 4096 },
    environment: { browser: 'Chromium 1.2.3', viewport: '1280x720', runner: 'test-runner' },
    startedAt: '2026-07-09T20:00:00.000Z',
    endedAt: '2026-07-09T20:00:05.000Z',
    detected: true,
    rootCauseCorrect: true,
    repairAttempted: true,
    verification: { code: 'pass', accessibility: 'pass', task: 'pass', visual: 'pass' },
    candidateAccepted: true,
    introducedRegression: false,
    initialCandidateRejected: false,
    recovered: null,
    humanDecision: 'accept',
    measuredCostUsd: 0.01,
    failureReason: null,
    ...overrides,
  };
}

function completeMeasuredDataset() {
  return {
    schemaVersion: '1.0',
    benchmarkId: manifest.benchmarkId,
    datasetKind: 'measured-run',
    description: 'Test-only complete measured dataset.',
    protocols: sample.protocols,
    records: manifest.cases.flatMap((benchmarkCase) => [
      measuredRecord('baseline', benchmarkCase),
      measuredRecord('accessforge', benchmarkCase),
    ]),
  };
}

test('manifest defines the eight required categories with executable contracts', () => {
  assert.equal(validateManifest(manifest), manifest);
  assert.equal(manifest.cases.length, 8);
  assert.deepEqual(
    new Set(manifest.cases.map((benchmarkCase) => benchmarkCase.category)),
    new Set([
      'keyboard-focus',
      'modal',
      'missing-label',
      'unclear-name',
      'color-only-error',
      'heading-order',
      'dynamic-status',
      'visual-regression',
    ]),
  );
  for (const benchmarkCase of manifest.cases) {
    assert.ok(benchmarkCase.standards.length > 0);
    assert.ok(benchmarkCase.oracles.some((oracle) => oracle.includes('tests/')));
  }
});

test('sample aggregation is visibly non-publishable and keeps raw denominators', () => {
  const summary = aggregateDataset(sample, manifest);
  assert.equal(summary.datasetKind, 'deterministic-sample');
  assert.equal(summary.publishableComparison, false);
  assert.equal(summary.systems.baseline.issueDetectionRecall.numerator, 1);
  assert.equal(summary.systems.baseline.issueDetectionRecall.denominator, 2);
  assert.equal(summary.systems.baseline.issueDetectionRecall.rate, 0.5);
  assert.equal(summary.systems.baseline.issueDetectionRecall.confidenceInterval95.method, 'wilson');
  assert.equal(summary.systems.accessforge.caseCoverage.numerator, 2);
  assert.equal(summary.systems.accessforge.caseCoverage.denominator, 8);
  assert.equal(summary.systems.accessforge.caseCoverage.rate, 0.25);
  assert.equal(summary.systems.accessforge.caseCoverage.confidenceInterval95, null);
  assert.equal(summary.systems.baseline.taskCompletionRate.numerator, 0);
  assert.equal(summary.systems.baseline.taskCompletionRate.denominator, 2);
  assert.equal(summary.systems.baseline.taskCompletionRate.rate, 0);
  assert.equal(summary.systems.accessforge.patchSuccessRate.numerator, 1);
  assert.match(renderMarkdown(summary), /SYNTHETIC DETERMINISTIC SAMPLE — NOT MODEL RESULTS/);
});

test('a complete paired measured dataset can pass comparison controls', () => {
  const summary = aggregateDataset(completeMeasuredDataset(), manifest);
  assert.equal(summary.comparison.ready, true);
  assert.equal(summary.publishableComparison, true);
  assert.equal(summary.systems.baseline.caseCoverage.rate, 1);
  assert.equal(summary.systems.accessforge.patchSuccessRate.rate, 1);
  assert.equal(summary.systems.accessforge.averageRepairCost.averagePerSuccessfulRepairUsd, 0.01);
  assert.equal(summary.systems.accessforge.latencyMs.p95, 5000);
});

test('comparison controls reject different model configurations', () => {
  const dataset = completeMeasuredDataset();
  dataset.records.find((record) => record.system === 'accessforge').model.id = 'different-model';
  const summary = aggregateDataset(dataset, manifest);
  assert.equal(summary.publishableComparison, false);
  assert.ok(summary.comparison.reasons.some((reason) => reason.includes('same commit, model, budgets')));
});

test('comparison controls require the same numbered trials for each system', () => {
  const dataset = completeMeasuredDataset();
  dataset.records.find((record) => record.system === 'accessforge').trial = 2;
  const summary = aggregateDataset(dataset, manifest);
  assert.equal(summary.publishableComparison, false);
  assert.ok(summary.comparison.reasons.some((reason) => reason.includes('unpaired trial numbers')));
});

test('measured records fail closed when exact model metadata is missing', () => {
  const dataset = completeMeasuredDataset();
  delete dataset.records[0].model;
  assert.throws(
    () => validateDataset(dataset, manifest),
    /measured runs require model metadata/,
  );
});

test('unattempted repairs cannot smuggle verification results into metrics', () => {
  const invalid = structuredClone(sample);
  invalid.records[2].verification.code = 'pass';
  assert.throws(
    () => validateDataset(invalid, manifest),
    /verification must be not-run when no repair was attempted/,
  );
});
