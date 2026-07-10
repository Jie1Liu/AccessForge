import type { JourneyPlan, JourneyResult } from './journey.js';

export interface ScannerLimits {
  navigationTimeoutMs: number;
  totalTimeoutMs: number;
  maxRedirects: number;
  maxResponseBytes: number;
  maxDomBytes: number;
  maxScreenshotBytes: number;
  maxPageHeight: number;
  focusSteps: number;
}

export interface ScanOptions extends Partial<ScannerLimits> {
  artifactRoot?: string;
  allowPrivateNetwork?: boolean;
  journeyPlan?: JourneyPlan;
}

export interface FocusStep {
  index: number;
  key: 'Tab';
  tag: string | null;
  id: string | null;
  role: string | null;
  accessibleName: string | null;
  selector: string | null;
  tabIndex: number | null;
  focusVisible: boolean;
}

export interface HeadingSummary {
  level: number;
  text: string;
}

export interface InteractiveElementSummary {
  tag: string;
  type: string | null;
  role: string | null;
  accessibleName: string | null;
  selector: string;
  placeholder?: string;
}

export interface DomSummary {
  title: string;
  language: string | null;
  nodeCount: number;
  interactiveCount: number;
  formControlCount: number;
  unlabeledFormControlCount: number;
  dialogCount: number;
  landmarkCount: number;
  liveRegionCount: number;
  headings: HeadingSummary[];
  interactiveElements: InteractiveElementSummary[];
  textSample: string;
  htmlBytes: number;
  truncated: boolean;
}

export interface ViolationSummary {
  id: string;
  impact: string | null;
  description: string;
  help: string;
  helpUrl: string;
  tags: string[];
  nodes: Array<{
    impact: string | null;
    html: string;
    target: string[];
    failureSummary: string | null;
  }>;
}

export interface ScanReport {
  schemaVersion: '1.0';
  scanId: string;
  requestedUrl: string;
  finalUrl: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  policy: ScannerLimits & {
    allowPrivateNetwork: boolean;
    networkProtection: string;
  };
  page: {
    status: number | null;
    contentType: string | null;
    dom: DomSummary;
  };
  axe: {
    violationCount: number;
    incompleteCount: number;
    violations: ViolationSummary[];
  };
  keyboard: {
    requestedSteps: number;
    uniqueFocusableElements: number;
    trace: FocusStep[];
  };
  journey: JourneyResult;
  artifacts: {
    root: string;
    screenshot: string;
  };
  warnings: string[];
}

export interface ScanFailure {
  ok: false;
  error: {
    code: string;
    message: string;
  };
}
