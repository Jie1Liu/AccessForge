import type {
  CreateMissionInput,
  Mission,
  MissionActionResult,
  MissionStatus,
  MissionSummary,
} from "@/lib/types";

const stages: Mission["stages"] = [
  {
    key: "explore",
    name: "Explore",
    description: "Replay the checkout journey with keyboard-only input.",
    status: "completed",
    model: "qwen3.7-plus",
    toolCalls: ["browser_open", "browser_press_key", "browser_get_a11y_tree"],
    latencyMs: 18_420,
    tokens: { input: 4_862, output: 1_204 },
    result: "Checkout reproduced across 14 interaction steps.",
  },
  {
    key: "detect",
    name: "Detect",
    description: "Fuse DOM, visual, axe, and behavioral signals.",
    status: "completed",
    model: "qwen3.7-plus",
    toolCalls: ["axe_scan", "browser_take_screenshot", "vision_compare"],
    latencyMs: 14_870,
    tokens: { input: 7_910, output: 1_486 },
    result: "3 barriers found; 1 blocks the target journey.",
  },
  {
    key: "diagnose",
    name: "Diagnose",
    description: "Trace the blocking behavior to its responsible source.",
    status: "completed",
    model: "qwen3.7-max",
    toolCalls: ["repo_search", "repo_read_file", "source_map_lookup"],
    latencyMs: 21_610,
    tokens: { input: 9_144, output: 2_318 },
    result: "Mapped focus loss to AddressModal.tsx:71–108.",
  },
  {
    key: "patch",
    name: "Patch",
    description: "Generate the smallest safe repair on an isolated branch.",
    status: "completed",
    model: "qwen3.7-max",
    toolCalls: ["repo_create_branch", "repo_apply_patch", "test_run_typescript"],
    latencyMs: 35_960,
    tokens: { input: 12_604, output: 3_118 },
    result: "Attempt 1 rejected; safer focus restoration patch accepted.",
  },
  {
    key: "deploy",
    name: "Deploy",
    description: "Create a disposable preview for verification.",
    status: "completed",
    model: "qwen3.7-plus",
    toolCalls: ["deployment_create_preview", "deployment_get_status"],
    latencyMs: 43_120,
    tokens: { input: 1_040, output: 286 },
    result: "Preview healthy at af-7f3c9.preview.example.dev.",
  },
  {
    key: "verify",
    name: "Verify",
    description: "Replay the original journey and check for regressions.",
    status: "completed",
    model: "qwen3.7-plus",
    toolCalls: ["browser_replay", "axe_scan", "visual_regression"],
    latencyMs: 29_840,
    tokens: { input: 8_042, output: 1_512 },
    result: "4 verification layers passed; checkout completed.",
  },
  {
    key: "approval",
    name: "Human approval",
    description: "A developer reviews the evidence, diff, and residual risk.",
    status: "running",
    model: "Human gate",
    toolCalls: [],
    latencyMs: 0,
    tokens: { input: 0, output: 0 },
    result: "Waiting for a reviewer decision.",
  },
  {
    key: "create_pr",
    name: "Create PR",
    description: "Publish the verified patch without merging it.",
    status: "pending",
    model: "qwen3.7-max",
    toolCalls: ["github_create_pull_request"],
    result: "Requires human approval.",
  },
];

export const demoMission: Mission = {
  dataMode: "demo",
  id: "af_demo_7f3c9",
  name: "Keyboard-safe checkout",
  websiteUrl: "https://commerce-demo.accessforge.dev/checkout",
  repository: "https://github.com/accessforge-labs/commerce-demo",
  journey:
    "Complete checkout using only Tab, Shift+Tab, Enter, and Escape, then reach the order confirmation page.",
  persona: "keyboard-only",
  constraints: [
    "Do not change the visual design",
    "Create a pull request but never merge automatically",
    "Modify only the checkout surface",
  ],
  pullRequestPermission: true,
  status: "awaiting_approval",
  progress: 86,
  issueCount: 3,
  currentStage: "Human approval",
  createdAt: "2026-07-09T16:42:00.000Z",
  updatedAt: "2026-07-09T16:45:19.000Z",
  branch: "accessforge/fix-checkout-focus-7f3c9",
  previewUrl: "https://af-7f3c9.preview.example.dev/checkout",
  stages,
  evidence: {
    issue: {
      id: "AF-204",
      title: "Focus is lost when the shipping address modal closes",
      severity: "serious",
      wcag: ["2.4.3 Focus Order", "2.4.7 Focus Visible"],
      description:
        "Closing the address modal moves focus to the document body instead of returning it to the button that opened the dialog.",
      userImpact:
        "A keyboard-only shopper must restart navigation from the top of the page and may be unable to continue checkout.",
      selector: "[data-testid=shipping-address-dialog]",
      sourceLocation: "src/components/checkout/AddressModal.tsx:71–108",
    },
    trace: [
      {
        id: "trace-1",
        timestamp: "00:00.000",
        action: "Open page",
        target: "/checkout",
        result: "success",
        detail: "Checkout loaded with the contact step active.",
      },
      {
        id: "trace-2",
        timestamp: "00:04.218",
        action: "Press Tab × 7",
        target: "Change shipping address",
        result: "success",
        detail: "Focus reached the address editor trigger in expected order.",
      },
      {
        id: "trace-3",
        timestamp: "00:05.402",
        action: "Press Enter",
        target: "Change shipping address",
        result: "success",
        detail: "Dialog opened and focus moved to the first field.",
      },
      {
        id: "trace-4",
        timestamp: "00:09.771",
        action: "Press Escape",
        target: "Shipping address dialog",
        result: "failure",
        detail: "Dialog closed, but focus moved to document.body.",
      },
      {
        id: "trace-5",
        timestamp: "00:11.014",
        action: "Press Tab",
        target: "Document body",
        result: "failure",
        detail: "Focus restarted at the global navigation instead of checkout.",
      },
      {
        id: "trace-6",
        timestamp: "00:26.830",
        action: "Replay after patch",
        target: "Checkout journey",
        result: "success",
        detail: "Focus returned to the trigger and order confirmation was reached.",
      },
    ],
    accessibilityTree: {
      before: [
        "main ‘Checkout’",
        "  heading level=1 ‘Checkout’",
        "  button ‘Change’ expanded=false",
        "  dialog ‘Shipping address’ hidden",
        "  document focused=true  ← focus lost here",
      ],
      after: [
        "main ‘Checkout’",
        "  heading level=1 ‘Checkout’",
        "  button ‘Change shipping address’ expanded=false focused=true",
        "  dialog ‘Shipping address’ hidden",
        "  status ‘Address editor closed’",
      ],
    },
    observations: {
      before: [
        "No focus indicator remains in the checkout region after the modal closes.",
        "The next Tab press restarts navigation at the site header.",
        "12 additional keystrokes are required to return to the interrupted task.",
      ],
      after: [
        "Focus returns to the exact trigger that opened the modal.",
        "A 3 px high-contrast focus ring is visible without layout shift.",
        "The shopper continues to payment with one Tab press.",
      ],
    },
    reasoning: {
      observedBehavior: "Closing the dialog moves focus to the document body.",
      rootCause: "The closing path unmounts the dialog without returning focus to its trigger.",
      repairRationale: "Restore focus after the dialog unmounts while preserving the existing focus-visible treatment.",
    },
    artifacts: [],
  },
  patch: {
    id: "patch-2",
    file: "src/components/checkout/AddressModal.tsx",
    additions: 12,
    deletions: 3,
    rationale:
      "Preserve the opening control in a ref, expose dialog state to assistive technology, and restore focus only after the modal has fully closed.",
    risk: "low",
    diff: [
      { type: "context", oldNumber: 22, newNumber: 22, content: "export function AddressModal() {" },
      { type: "addition", newNumber: 23, content: "  const triggerRef = useRef<HTMLButtonElement>(null);" },
      { type: "context", oldNumber: 23, newNumber: 24, content: "  const [open, setOpen] = useState(false);" },
      { type: "addition", newNumber: 25, content: "  const closeDialog = () => {" },
      { type: "addition", newNumber: 26, content: "    setOpen(false);" },
      { type: "addition", newNumber: 27, content: "    requestAnimationFrame(() => triggerRef.current?.focus());" },
      { type: "addition", newNumber: 28, content: "  };" },
      { type: "context", oldNumber: 25, newNumber: 30, content: "" },
      { type: "deletion", oldNumber: 26, content: "  <button onClick={() => setOpen(true)}>Change</button>" },
      { type: "addition", newNumber: 31, content: "  <button ref={triggerRef} aria-haspopup=\"dialog\"" },
      { type: "addition", newNumber: 32, content: "    aria-expanded={open} onClick={() => setOpen(true)}>" },
      { type: "addition", newNumber: 33, content: "    Change shipping address" },
      { type: "addition", newNumber: 34, content: "  </button>" },
      { type: "context", oldNumber: 31, newNumber: 39, content: "  <Dialog open={open}" },
      { type: "deletion", oldNumber: 32, content: "    onClose={() => setOpen(false)}" },
      { type: "addition", newNumber: 40, content: "    onClose={closeDialog}" },
      { type: "context", oldNumber: 33, newNumber: 41, content: "    aria-labelledby=\"address-dialog-title\">" },
    ],
  },
  verification: [
    {
      id: "check-ts",
      name: "TypeScript and unit tests",
      layer: "Code",
      status: "passed",
      detail: "0 type errors · 148/148 tests passed",
      durationMs: 8_420,
    },
    {
      id: "check-axe",
      name: "Target accessibility rules",
      layer: "Accessibility",
      status: "passed",
      detail: "Blocking violation removed; no new serious violations",
      durationMs: 3_760,
    },
    {
      id: "check-tree",
      name: "Accessibility tree diff",
      layer: "Accessibility",
      status: "passed",
      detail: "Trigger name, expanded state, and focus ownership verified",
      durationMs: 1_420,
    },
    {
      id: "check-journey",
      name: "Original keyboard journey",
      layer: "Task",
      status: "passed",
      detail: "Order confirmation reached in 22 keyboard steps",
      durationMs: 26_830,
    },
    {
      id: "check-visual",
      name: "Visual regression",
      layer: "Visual",
      status: "passed",
      detail: "0.04% pixel delta; no layout or responsive regressions",
      durationMs: 9_180,
    },
  ],
  activity: [
    {
      id: "activity-1",
      timestamp: "16:42:04",
      title: "Journey replay started",
      detail: "Keyboard Agent opened checkout in an isolated browser.",
      tone: "neutral",
    },
    {
      id: "activity-2",
      timestamp: "16:42:37",
      title: "Blocking barrier confirmed",
      detail: "Focus returned to document.body after the address modal closed.",
      tone: "warning",
    },
    {
      id: "activity-3",
      timestamp: "16:43:28",
      title: "Patch attempt 1 rejected",
      detail: "Validator detected outline: none and rolled back the unsafe repair.",
      tone: "danger",
    },
    {
      id: "activity-4",
      timestamp: "16:44:03",
      title: "Safer patch generated",
      detail: "Focus restoration now preserves the existing high-contrast ring.",
      tone: "success",
    },
    {
      id: "activity-5",
      timestamp: "16:45:19",
      title: "Verification contract passed",
      detail: "Code, accessibility, task, and visual checks all passed.",
      tone: "success",
    },
  ],
  risks: [
    {
      id: "risk-1",
      title: "Animation timing",
      detail: "Focus restoration waits one frame so the dialog can unmount cleanly.",
      level: "low",
      mitigated: true,
    },
    {
      id: "risk-2",
      title: "Browser support",
      detail: "Verified in the supported Chrome desktop profile at 100% and 200% zoom.",
      level: "low",
      mitigated: true,
    },
    {
      id: "risk-3",
      title: "Adjacent dialogs",
      detail: "The patch is scoped to AddressModal; other checkout dialogs are unchanged.",
      level: "medium",
      mitigated: false,
    },
  ],
  telemetry: {
    elapsedMs: 199_440,
    totalToolCalls: 42,
    totalTokens: 73_526,
    estimatedCostUsd: 0.84,
  },
};

export const demoMissions: MissionSummary[] = [
  {
    id: demoMission.id,
    name: demoMission.name,
    websiteUrl: demoMission.websiteUrl,
    repository: demoMission.repository,
    status: demoMission.status,
    progress: demoMission.progress,
    issueCount: demoMission.issueCount,
    currentStage: demoMission.currentStage,
    updatedAt: demoMission.updatedAt,
  },
  {
    id: "af_demo_915ad",
    name: "Screen-reader account recovery",
    websiteUrl: "https://accounts.accessforge.dev/recover",
    repository: "https://github.com/accessforge-labs/accounts-demo",
    status: "completed",
    progress: 100,
    issueCount: 2,
    currentStage: "Pull request created",
    updatedAt: "2026-07-09T14:18:00.000Z",
  },
  {
    id: "af_demo_4a81e",
    name: "Visible focus in product filters",
    websiteUrl: "https://commerce-demo.accessforge.dev/products",
    repository: "https://github.com/accessforge-labs/commerce-demo",
    status: "running",
    progress: 58,
    issueCount: 4,
    currentStage: "Patch",
    updatedAt: "2026-07-09T15:51:00.000Z",
  },
];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function getDemoMission(id = demoMission.id): Mission {
  const mission = clone(demoMission);
  mission.id = id;
  return mission;
}

export function getDemoMissions(): MissionSummary[] {
  return clone(demoMissions);
}

export function createDemoMission(input: CreateMissionInput): MissionSummary {
  const id = `af_demo_${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    name: input.journey.split(/[.!?]/)[0]?.slice(0, 52) || "Accessibility repair mission",
    websiteUrl: input.website_url,
    repository: input.repository_url,
    status: "queued",
    progress: 4,
    issueCount: 0,
    currentStage: "Planning",
    updatedAt: new Date().toISOString(),
  };
}

export function demoActionResult(
  missionId: string,
  status: MissionStatus,
  message: string,
  pullRequestUrl?: string,
): MissionActionResult {
  return { missionId, status, message, pullRequestUrl };
}
