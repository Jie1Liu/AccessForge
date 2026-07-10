# Three-minute demo script

Use a pre-warmed local environment and deterministic demo adapter. Record the exact commit in the video description; do not edit timestamps or cloud proof to imply resources that were not used.

## 0:00–0:15 — the barrier

Show `benchmark/checkout/?mode=before`. Press Tab repeatedly: focus skips **Edit delivery address**. Open Shipping options and show that focus does not enter or stay in the modal.

Narration: “Scanners create reports. Developers still have to reproduce the barrier, find the code, repair it, deploy it and test the user journey again.”

## 0:15–0:32 — mission

In New Repair Mission enter:

> Make this checkout flow usable with a keyboard. Do not change the visual design. Create a pull request, but do not merge it.

Briefly point to keyboard persona, journey success condition and external-write permission. Start the mission.

## 0:32–1:02 — observation and evidence

Show the Live Mission graph advance through Explore, Detect and Diagnose. Open one evidence item and highlight interaction trace, DOM/accessible-name finding, screenshot and source location.

Narration: “The model proposes, but deterministic policies bound tools and persist every transition.”

## 1:02–1:32 — unsafe repair rejected

Show the first candidate with `outline: none`. The validator rejects it because it removes visible keyboard focus. Show rollback and the transition from Verify back to Patch.

Narration: “A code diff is not success. The candidate must improve the original user task without introducing a regression.”

## 1:32–2:08 — repaired and replayed

Show the safer `:focus-visible` diff and `?mode=after`. Tab to Edit address. Open the modal: focus enters; Shift+Tab and Tab wrap; Escape closes and restores focus. Click Place order and show the live status.

Display the four-layer result: code, accessibility, task and visual. Briefly switch to `?mode=regressed` and show the visual geometry contract rejecting the overlap.

## 2:08–2:38 — human control

Open Evidence Center/Review. Show before/after, verification reasons and the minimal diff. Click Approve only now, then show that the available operation is **Create draft PR**. State clearly that the system has no merge operation.

If the demo does not have a real GitHub credential, stop at the approval boundary and say so; do not stage a fake PR URL.

## 2:38–2:58 — engineering proof

Show the architecture diagram and repository tree: FastAPI state machine, Playwright/axe scanner, deterministic benchmark, Docker, the Qwen adapter, and the demo-only FC3 Terraform mapping to ACR/RDS/private OSS/SLS. State that the deterministic demo does not call Qwen, GitHub or a preview service. Show model or Alibaba Cloud invocation evidence only when it was collected from a separate real run, and use the redacted cloud evidence template rather than implying that configuration is deployment proof.

Closing line: “AccessForge does not just report accessibility problems. It repairs them, tests them and proves the original journey works—before a human decides whether to publish.”
