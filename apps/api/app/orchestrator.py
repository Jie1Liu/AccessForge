from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import re
from collections import defaultdict
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC
from typing import Any

from sqlalchemy import select

from app.config import Settings
from app.database import SessionFactory
from app.journey import JourneyPlan
from app.models import Approval, Evidence, Issue, Mission, utc_now
from app.services.adapters import ServiceBundle
from app.services.protocols import ArtifactStore, BrowserScan
from app.state_machine import TERMINAL_STATUSES, MissionStatus
from app.store import append_event, load_mission_for_update, transition_mission

logger = logging.getLogger(__name__)

ACTIVE_WORKFLOW_STATUSES = {
    MissionStatus.PLANNING,
    MissionStatus.EXPLORING,
    MissionStatus.DETECTING,
    MissionStatus.DIAGNOSING,
    MissionStatus.PATCHING,
    MissionStatus.DEPLOYING,
    MissionStatus.VERIFYING,
}


BAD_PATCH = """diff --git a/src/styles/focus.css b/src/styles/focus.css
--- a/src/styles/focus.css
+++ b/src/styles/focus.css
@@ -8,3 +8,3 @@
-button:focus { outline: 1px solid #aaa; }
+button:focus { outline: none; }
"""

GOOD_PATCH = """diff --git a/src/styles/focus.css b/src/styles/focus.css
--- a/src/styles/focus.css
+++ b/src/styles/focus.css
@@ -8,3 +8,5 @@
-button:focus { outline: 1px solid #aaa; }
+button:focus-visible {
+  outline: 3px solid #2563eb;
+  outline-offset: 3px;
+}
diff --git a/src/components/PaymentDialog.tsx b/src/components/PaymentDialog.tsx
--- a/src/components/PaymentDialog.tsx
+++ b/src/components/PaymentDialog.tsx
@@ -93,1 +93,1 @@
-<button className="confirm-icon" onClick={submitPayment}>
+<button className="confirm-icon" aria-label="Confirm payment" onClick={submitPayment}>
"""


def parse_json_object(value: str, capability: str) -> dict[str, Any]:
    start = value.find("{")
    end = value.rfind("}")
    if start < 0 or end <= start:
        raise ValueError(f"{capability} returned no JSON object")
    parsed = json.loads(value[start : end + 1])
    if not isinstance(parsed, dict):
        raise ValueError(f"{capability} response must be a JSON object")
    return parsed


def mission_age_seconds(mission: Mission) -> float:
    started_at = mission.autonomous_started_at or mission.created_at
    if started_at.tzinfo is None:
        started_at = started_at.replace(tzinfo=UTC)
    return max(0.0, (utc_now() - started_at).total_seconds())


def mission_inactivity_seconds(mission: Mission) -> float:
    updated_at = mission.updated_at
    if updated_at.tzinfo is None:
        updated_at = updated_at.replace(tzinfo=UTC)
    return max(0.0, (utc_now() - updated_at).total_seconds())


def patch_digest(patch: dict[str, Any] | None) -> str:
    return hashlib.sha256(str((patch or {}).get("diff", "")).encode()).hexdigest()


def clear_preview_state(mission: Mission) -> None:
    mission.preview_url = None
    mission.preview_deployment_id = None
    mission.preview_attempt = None
    mission.preview_patch_digest = None


class MissionTaskManager:
    def __init__(
        self,
        session_factory: SessionFactory,
        services: ServiceBundle,
        artifacts: ArtifactStore,
        settings: Settings,
    ) -> None:
        self.session_factory = session_factory
        self.services = services
        self.artifacts = artifacts
        self.settings = settings
        self.tasks: dict[str, asyncio.Task[None]] = {}
        self._locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self._repository_lock = asyncio.Lock()

    @asynccontextmanager
    async def lock(self, mission_id: str) -> AsyncIterator[None]:
        async with self._locks[mission_id]:
            yield

    @asynccontextmanager
    async def repository_lock(self) -> AsyncIterator[None]:
        async with self._repository_lock:
            yield

    def schedule(self, mission_id: str) -> None:
        existing = self.tasks.get(mission_id)
        if existing and not existing.done():
            return
        task = asyncio.create_task(self._run(mission_id), name=f"mission:{mission_id}")
        self.tasks[mission_id] = task

        def done(completed: asyncio.Task[None]) -> None:
            self._task_done(mission_id, completed)

        task.add_done_callback(done)

    async def run_to_terminal(self, mission_id: str) -> None:
        """Run inside and for the lifetime of the current HTTP/FC invocation."""
        self.schedule(mission_id)
        task = self.tasks.get(mission_id)
        if task is not None:
            await task

    def _task_done(self, mission_id: str, task: asyncio.Task[None]) -> None:
        self.tasks.pop(mission_id, None)
        if not task.cancelled() and (error := task.exception()):
            logger.error(
                "mission_task_failed", extra={"mission_id": mission_id, "error": str(error)}
            )

    async def shutdown(self) -> None:
        tasks = list(self.tasks.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def recover(self) -> None:
        requeue: list[str] = []
        async with self.session_factory() as session:
            missions = list(
                await session.scalars(
                    select(Mission)
                    .where(
                        Mission.status.in_(
                            [item.value for item in ACTIVE_WORKFLOW_STATUSES] + ["creating_pr"]
                        )
                    )
                    .with_for_update(skip_locked=True)
                )
            )
            for mission in missions:
                status = MissionStatus(mission.status)
                expired = (
                    mission_age_seconds(mission) >= self.settings.mission_max_seconds
                    and mission_inactivity_seconds(mission)
                    >= self.settings.mission_recovery_stale_seconds
                )
                if expired and status in ACTIVE_WORKFLOW_STATUSES:
                    await self._rollback_preview(
                        session,
                        mission,
                        int((mission.patch or {}).get("attempt", 0)),
                    )
                    await transition_mission(
                        session,
                        mission,
                        MissionStatus.FAILED,
                        progress=mission.progress,
                        current_stage="failed",
                        event_type="mission.budget_exhausted",
                        message="Stale autonomous mission exceeded its persisted time budget.",
                        payload={
                            "limit_seconds": self.settings.mission_max_seconds,
                            "retriable": True,
                            "recovery": True,
                        },
                    )
                elif expired and status == MissionStatus.CREATING_PR:
                    await self._rollback_preview(
                        session,
                        mission,
                        int((mission.patch or {}).get("attempt", 0)),
                    )
                    await transition_mission(
                        session,
                        mission,
                        MissionStatus.FAILED,
                        progress=mission.progress,
                        current_stage="failed",
                        event_type="mission.recovery_failed_safe",
                        message=(
                            "Stale PR publication requires an explicit retry to avoid repeating "
                            "an external write."
                        ),
                        payload={"retriable": True, "recovery": True},
                    )
                elif (
                    self.settings.demo_mode
                    and self.settings.execution_mode == "in_process"
                    and status in ACTIVE_WORKFLOW_STATUSES
                ):
                    await append_event(
                        session,
                        mission,
                        event_type="mission.recovered",
                        stage=mission.current_stage,
                        message="Recovered an interrupted demo mission and safely re-queued it.",
                        payload={"strategy": "resume_idempotent_demo_stage"},
                    )
                    requeue.append(mission.id)
            await session.commit()
        for mission_id in requeue:
            self.schedule(mission_id)

    async def _run(self, mission_id: str) -> None:
        try:
            remaining = await self._remaining_seconds(mission_id)
            async with asyncio.timeout(max(0.001, remaining)):
                while True:
                    await asyncio.sleep(self.settings.demo_stage_delay)
                    async with self.lock(mission_id):
                        status = await self._run_one_stage(mission_id)
                    if status not in ACTIVE_WORKFLOW_STATUSES:
                        return
        except asyncio.CancelledError:
            raise
        except TimeoutError:
            logger.warning("mission_budget_exhausted", extra={"mission_id": mission_id})
            async with self.lock(mission_id):
                await self._fail_budget(mission_id)
        except Exception as exc:
            logger.exception("orchestrator_stage_failed", extra={"mission_id": mission_id})
            async with self.lock(mission_id):
                await self._fail_mission(mission_id, exc)

    async def _remaining_seconds(self, mission_id: str) -> float:
        async with self.session_factory() as session:
            mission = await load_mission_for_update(session, mission_id)
            if mission is None:
                return 0.0
            return max(
                0.0,
                self.settings.mission_max_seconds - mission_age_seconds(mission),
            )

    async def _run_one_stage(self, mission_id: str) -> MissionStatus:
        async with self.session_factory() as session:
            mission = await load_mission_for_update(session, mission_id)
            if mission is None:
                return MissionStatus.CANCELLED
            status = MissionStatus(mission.status)
            if status in TERMINAL_STATUSES or status == MissionStatus.AWAITING_APPROVAL:
                return status
            if mission_age_seconds(mission) >= self.settings.mission_max_seconds:
                await transition_mission(
                    session,
                    mission,
                    MissionStatus.FAILED,
                    progress=mission.progress,
                    current_stage="failed",
                    event_type="mission.budget_exhausted",
                    message="Mission exceeded its autonomous wall-clock time budget.",
                    payload={
                        "limit_seconds": self.settings.mission_max_seconds,
                        "retriable": True,
                    },
                )
                await session.commit()
                return MissionStatus.FAILED
            handlers = {
                MissionStatus.PLANNING: self._planning,
                MissionStatus.EXPLORING: self._exploring,
                MissionStatus.DETECTING: self._detecting,
                MissionStatus.DIAGNOSING: self._diagnosing,
                MissionStatus.PATCHING: self._patching,
                MissionStatus.DEPLOYING: self._deploying,
                MissionStatus.VERIFYING: self._verifying,
            }
            handler = handlers.get(status)
            if handler is None:
                return status
            if status in {MissionStatus.PATCHING, MissionStatus.VERIFYING}:
                async with self.repository_lock():
                    await handler(session, mission)
            else:
                await handler(session, mission)
            await session.commit()
            return MissionStatus(mission.status)

    async def _planning(self, session: Any, mission: Mission) -> None:
        if self.settings.demo_mode:
            plan: dict[str, object] = {
                "target": mission.journey,
                "persona": mission.persona,
                "success_condition": "The original journey completes using only permitted inputs.",
                "constraints": mission.constraints,
                "models": {"planner": self.settings.qwen_planner_model},
            }
        else:
            raw_plan = await self.services.qwen.complete(
                [
                    {
                        "role": "system",
                        "content": (
                            "You are AccessForge Mission Planner. Return one JSON object with "
                            "target, start_condition, success_condition, failure_conditions, "
                            "allowed_actions, constraints, and stop_conditions."
                        ),
                    },
                    {
                        "role": "user",
                        "content": json.dumps(
                            {
                                "website_url": mission.website_url,
                                "journey": mission.journey,
                                "persona": mission.persona,
                                "constraints": mission.constraints,
                            }
                        ),
                    },
                ]
            )
            parsed_plan = parse_json_object(raw_plan, "Qwen planner")
            plan = {str(key): value for key, value in parsed_plan.items()}
            plan["models"] = {"planner": self.settings.qwen_planner_model}
        metrics = dict(mission.metrics or {})
        metrics["tool_calls"] = int(metrics.get("tool_calls", 0)) + 1
        if self.settings.demo_mode:
            metrics.update({"total_tokens": 1284, "estimated_cost_usd": 0.014})
        mission.metrics = metrics
        await append_event(
            session,
            mission,
            event_type="plan.created",
            stage="plan",
            message="Mission planner converted the goal into an executable verification contract.",
            payload=plan,
        )
        await transition_mission(
            session,
            mission,
            MissionStatus.EXPLORING,
            progress=12,
            current_stage="explore",
            message="Exploring the target journey as the selected accessibility persona.",
        )

    async def _scan(
        self, mission: Mission, execution_plan: dict[str, Any] | None = None
    ) -> BrowserScan:
        return await self.services.browser.scan(
            mission.website_url,
            mission.journey,
            mission.persona,
            execution_plan,
        )

    async def _create_journey_plan(self, mission: Mission, discovery: BrowserScan) -> JourneyPlan:
        if self.settings.demo_mode:
            return JourneyPlan.model_validate(
                {
                    "version": "1.0",
                    "steps": [
                        {
                            "id": "open-address",
                            "action": "click",
                            "selector": "#open-shipping-address",
                        },
                        {
                            "id": "close-address",
                            "action": "press",
                            "key": "Escape",
                        },
                        {
                            "id": "card-number",
                            "action": "fill",
                            "selector": "#card-number",
                            "value": "4242424242424242",
                        },
                        {
                            "id": "confirm-payment",
                            "action": "click",
                            "selector": "button.confirm-icon",
                        },
                        {
                            "id": "confirmation",
                            "action": "assert_url",
                            "url": "/confirmation",
                            "match": "contains",
                        },
                    ],
                }
            )
        findings = [
            {
                "rule_id": item.rule_id,
                "selector": item.selector,
                "title": item.title,
                "impact": item.impact,
            }
            for item in discovery.findings
        ]
        raw_plan = await self.services.qwen.complete(
            [
                {
                    "role": "system",
                    "content": (
                        "Create a safe browser journey replay plan. Return only JSON matching "
                        "{version:'1.0',steps:[...]}. Use at most 30 steps. Allowed actions are "
                        "click, fill, press, select, check, assert_visible, assert_text, "
                        "assert_url. "
                        "Never emit JavaScript, evaluate, navigation, file upload, or arbitrary "
                        "keys. Use only synthetic non-secret form values. Include at least one "
                        "assert_* step that proves the user's success condition. Step keys are "
                        "id, action, timeoutMs and the action-specific selector/value/key/text/url/"
                        "match fields."
                    ),
                },
                {
                    "role": "user",
                    "content": json.dumps(
                        {
                            "journey": mission.journey,
                            "persona": mission.persona,
                            "constraints": mission.constraints,
                            "page_title": discovery.page_title,
                            "dom_and_accessibility": discovery.accessibility_tree,
                            "axe_findings": findings,
                        }
                    ),
                },
            ]
        )
        parsed = parse_json_object(raw_plan, "Qwen journey planner")
        return JourneyPlan.model_validate(
            {"version": parsed.get("version", "1.0"), "steps": parsed.get("steps")}
        )

    async def _exploring(self, session: Any, mission: Mission) -> None:
        discovery = await self._scan(mission)
        plan = await self._create_journey_plan(mission, discovery)
        mission.execution_plan = plan.scanner_payload()
        await append_event(
            session,
            mission,
            event_type="journey.plan_created",
            stage="explore",
            message="Created a validated, bounded and replayable browser action plan.",
            payload={
                "version": plan.version,
                "step_count": len(plan.steps),
                "model": self.settings.qwen_planner_model,
            },
        )
        scan = await self._scan(mission, mission.execution_plan)
        key = f"missions/{mission.id}/before/interaction-trace.json"
        trace_url = await self.artifacts.put_bytes(
            key,
            json.dumps(scan.interaction_trace, indent=2).encode(),
            "application/json",
        )
        screenshot_url: str | None = None
        if scan.screenshot:
            screenshot_url = await self.artifacts.put_bytes(
                f"missions/{mission.id}/before/screenshot.png",
                scan.screenshot,
                "image/png",
            )
        exists = await session.scalar(
            select(Evidence.id).where(
                Evidence.mission_id == mission.id, Evidence.title == "Original keyboard journey"
            )
        )
        if not exists:
            session.add(
                Evidence(
                    mission_id=mission.id,
                    kind="interaction_trace",
                    title="Original keyboard journey",
                    before_url=trace_url,
                    content={
                        "page_title": scan.page_title,
                        "steps": scan.interaction_trace,
                        "result": "completed" if scan.task_completed else "blocked",
                        "has_successful_assertion": scan.has_successful_assertion,
                        "failed_step": scan.failed_step,
                    },
                )
            )
        if screenshot_url:
            visual_exists = await session.scalar(
                select(Evidence.id).where(
                    Evidence.mission_id == mission.id,
                    Evidence.kind == "visual_baseline",
                )
            )
            if not visual_exists:
                session.add(
                    Evidence(
                        mission_id=mission.id,
                        kind="visual_baseline",
                        title="Original bounded-viewport screenshot",
                        before_url=screenshot_url,
                        content={"viewport": {"width": 1440, "height": 900}},
                    )
                )
        metrics = dict(mission.metrics or {})
        metrics["tool_calls"] = int(metrics.get("tool_calls", 0)) + (
            14 if self.settings.demo_mode else 3
        )
        metrics["journey_steps"] = len(scan.interaction_trace)
        metrics["baseline_task_failed"] = not scan.task_completed
        mission.metrics = metrics
        await append_event(
            session,
            mission,
            event_type=(
                "browser.journey_completed"
                if scan.task_completed and scan.has_successful_assertion
                else "browser.journey_blocked"
            ),
            stage="explore",
            message=(
                "Bounded journey replay completed with a successful assertion."
                if scan.task_completed and scan.has_successful_assertion
                else "Bounded journey replay reproduced a task-blocking failure."
            ),
            payload={
                "artifact_url": trace_url,
                "result": (
                    "completed"
                    if scan.task_completed and scan.has_successful_assertion
                    else "blocked"
                ),
                "failed_step": scan.failed_step or {},
            },
        )
        if scan.task_completed:
            await transition_mission(
                session,
                mission,
                MissionStatus.FAILED,
                progress=mission.progress,
                current_stage="failed",
                event_type="mission.baseline_not_reproducible",
                message=(
                    "The original journey completed before repair, so AccessForge cannot prove "
                    "a task-level before/after improvement."
                ),
                payload={"retriable": False, "baseline_task_failed": False},
            )
            return
        await transition_mission(
            session,
            mission,
            MissionStatus.DETECTING,
            progress=27,
            current_stage="detect",
            message="Fusing behavioral, DOM, accessibility-tree and visual evidence.",
        )

    async def _detecting(self, session: Any, mission: Mission) -> None:
        if not mission.execution_plan:
            raise RuntimeError("detection requires a persisted validated journey plan")
        scan = await self._scan(mission, mission.execution_plan)
        for finding in scan.findings:
            issue = await session.scalar(
                select(Issue).where(
                    Issue.mission_id == mission.id, Issue.fingerprint == finding.fingerprint
                )
            )
            if issue is None:
                issue = Issue(
                    mission_id=mission.id,
                    rule_id=finding.rule_id,
                    fingerprint=finding.fingerprint,
                    title=finding.title,
                    description=finding.description,
                    severity=finding.severity,
                    selector=finding.selector,
                    user_impact=finding.impact,
                    wcag=finding.wcag,
                )
                session.add(issue)
                await session.flush()
            evidence_exists = await session.scalar(
                select(Evidence.id).where(
                    Evidence.mission_id == mission.id,
                    Evidence.issue_id == issue.id,
                    Evidence.kind == "evidence_pack",
                )
            )
            if not evidence_exists:
                session.add(
                    Evidence(
                        mission_id=mission.id,
                        issue_id=issue.id,
                        kind="evidence_pack",
                        title=f"Evidence pack: {finding.title}",
                        content={
                            "behavioral_evidence": finding.description,
                            "dom_evidence": {"selector": finding.selector},
                            "accessibility_tree": scan.accessibility_tree,
                            "user_impact": finding.impact,
                            "wcag": finding.wcag,
                        },
                    )
                )
        metrics = dict(mission.metrics or {})
        metrics.update({"issues_found": len(scan.findings), "evidence_sources": 5})
        mission.metrics = metrics
        await append_event(
            session,
            mission,
            event_type="issues.detected",
            stage="detect",
            message=f"Detected {len(scan.findings)} reproducible accessibility barriers.",
            payload={"count": len(scan.findings), "personas": [mission.persona]},
        )
        await transition_mission(
            session,
            mission,
            MissionStatus.DIAGNOSING,
            progress=40,
            current_stage="diagnose",
            message="Tracing observed barriers to responsible source components.",
        )

    async def _diagnosing(self, session: Any, mission: Mission) -> None:
        await self.services.repository.assert_origin(mission.repository_url)
        await append_event(
            session,
            mission,
            event_type="repository.origin_verified",
            stage="diagnose",
            message="Managed clone origin matches the mission repository.",
            payload={"repository_url": mission.repository_url},
        )
        for issue in mission.issues:
            source = await self.services.repository.locate_source(issue.selector or "")
            issue.source_file = source.get("file")
            issue.source_lines = source.get("lines")
            exists = await session.scalar(
                select(Evidence.id).where(
                    Evidence.issue_id == issue.id, Evidence.kind == "source_mapping"
                )
            )
            if not exists:
                session.add(
                    Evidence(
                        mission_id=mission.id,
                        issue_id=issue.id,
                        kind="source_mapping",
                        title=f"Source mapping: {issue.title}",
                        content={
                            "selector": issue.selector,
                            "file": issue.source_file,
                            "lines": issue.source_lines,
                            "confidence": source.get("confidence"),
                        },
                    )
                )
        unmapped = [
            issue.selector or issue.fingerprint for issue in mission.issues if not issue.source_file
        ]
        if unmapped:
            raise RuntimeError(
                "source mapping failed for bounded selector tokens: " + ", ".join(unmapped[:8])
            )
        await append_event(
            session,
            mission,
            event_type="source.mapped",
            stage="diagnose",
            message="Mapped all barriers to a minimal set of source components.",
            payload={
                "files": sorted({item.source_file for item in mission.issues if item.source_file})
            },
        )
        await transition_mission(
            session,
            mission,
            MissionStatus.PATCHING,
            progress=53,
            current_stage="patch",
            message="Generating a minimal repair patch in an isolated workspace.",
        )

    async def _patching(self, session: Any, mission: Mission) -> None:
        metrics = dict(mission.metrics or {})
        attempt = int(metrics.get("patch_attempts", 0)) + 1
        metrics["patch_attempts"] = attempt
        metrics["tool_calls"] = int(metrics.get("tool_calls", 0)) + 4
        if self.settings.demo_mode:
            metrics["total_tokens"] = int(metrics.get("total_tokens", 0)) + (
                1860 if attempt == 1 else 2240
            )
        mission.metrics = metrics
        if self.settings.demo_mode:
            bad = attempt == 1
            branch = f"accessforge/{mission.id[:8]}-attempt-{attempt}"
            mission.patch = {
                "attempt": attempt,
                "status": "proposed",
                "summary": (
                    "Suppress the weak focus outline"
                    if bad
                    else "Restore robust keyboard semantics and focus"
                ),
                "branch": branch,
                "files_changed": (
                    ["src/styles/focus.css"]
                    if bad
                    else ["src/styles/focus.css", "src/components/PaymentDialog.tsx"]
                ),
                "additions": 1 if bad else 6,
                "deletions": 1 if bad else 2,
                "diff": BAD_PATCH if bad else GOOD_PATCH,
                "risk": "high" if bad else "low",
                "checks": await self.services.repository.run_checks(),
            }
        else:
            branch = f"accessforge/{mission.id[:8]}"
            await self.services.repository.assert_origin(mission.repository_url)
            if attempt == 1:
                await self.services.repository.create_branch(branch, approved=True)
            else:
                await self.services.repository.rollback(approved=True)
            issue_context = [
                {
                    "title": issue.title,
                    "selector": issue.selector,
                    "source_file": issue.source_file,
                    "source_lines": issue.source_lines,
                    "impact": issue.user_impact,
                }
                for issue in mission.issues
            ]
            source_paths = sorted(
                {issue.source_file for issue in mission.issues if issue.source_file}
            )
            source_snippets = await self.services.repository.read_sources(source_paths)
            if not source_snippets:
                raise RuntimeError("no bounded mapped source content is available for patching")
            raw_patch = await self.services.qwen.complete(
                [
                    {
                        "role": "system",
                        "content": (
                            "You are AccessForge Patch Generator. Return only one JSON object "
                            "with summary, unified_diff, risk and rationale. The unified diff "
                            "must be minimal, repository-relative and must not alter dependencies, "
                            "secrets, CI, or deployment configuration."
                        ),
                    },
                    {
                        "role": "user",
                        "content": json.dumps(
                            {
                                "issues": issue_context,
                                "source_files": source_snippets,
                                "constraints": mission.constraints,
                                "previous_verification": mission.verification,
                            }
                        ),
                    },
                ]
            )
            generated = parse_json_object(raw_patch, "Qwen patch generator")
            diff = generated.get("unified_diff")
            if not isinstance(diff, str) or not diff.startswith("diff --git "):
                raise ValueError("Qwen patch response contains no valid unified_diff")
            if len(diff.encode()) > 200_000:
                raise ValueError("Qwen patch exceeds the 200 KB safety limit")
            files_changed = sorted(set(re.findall(r"^\+\+\+ b/(.+)$", diff, flags=re.MULTILINE)))
            patch_stat = await self.services.repository.apply_patch(diff, approved=True)
            checks = await self.services.repository.run_checks()
            mission.patch = {
                "attempt": attempt,
                "status": "proposed",
                "summary": str(generated.get("summary", "Accessibility repair")),
                "branch": branch,
                "files_changed": files_changed,
                "diff": diff,
                "risk": str(generated.get("risk", "review_required")),
                "rationale": str(generated.get("rationale", "")),
                "stat": patch_stat,
                "checks": checks,
            }
            await append_event(
                session,
                mission,
                event_type="repository.checks_passed",
                stage="patch",
                message="Patch applied in a managed isolated clone and configured checks passed.",
                payload={"branch": branch, "checks": checks},
            )
        await append_event(
            session,
            mission,
            event_type="patch.generated",
            stage="patch",
            message=f"Generated patch attempt {attempt} for isolated validation.",
            payload={"attempt": attempt, "model": self.settings.qwen_planner_model},
        )
        await transition_mission(
            session,
            mission,
            MissionStatus.DEPLOYING,
            progress=63,
            current_stage="deploy",
            message="Deploying the candidate patch to an isolated preview.",
        )

    async def _deploying(self, session: Any, mission: Mission) -> None:
        attempt = int((mission.patch or {}).get("attempt", 1))
        branch = str((mission.patch or {}).get("branch", f"accessforge/{mission.id[:8]}"))
        digest = patch_digest(mission.patch)
        created_deployment = False
        preview_fields = (
            mission.preview_url,
            mission.preview_deployment_id,
            mission.preview_attempt,
            mission.preview_patch_digest,
        )
        if any(value is not None for value in preview_fields):
            if (
                all(value is not None for value in preview_fields)
                and mission.preview_attempt == attempt
                and mission.preview_patch_digest == digest
            ):
                deployment_url = str(mission.preview_url)
            else:
                raise RuntimeError(
                    "persisted preview state is incomplete or belongs to a different patch"
                )
        else:
            deployment = await self.services.preview.deploy(
                branch,
                repository_url=mission.repository_url,
                patch=str((mission.patch or {}).get("diff", "")),
                attempt=attempt,
                approved=True,
            )
            mission.preview_deployment_id = deployment.deployment_id
            mission.preview_url = deployment.preview_url
            mission.preview_attempt = attempt
            mission.preview_patch_digest = digest
            deployment_url = deployment.preview_url
            created_deployment = True
        # Starting a mission explicitly authorizes reversible isolated-branch and preview writes.
        # Publishing the branch and opening a PR remain locked behind later human approval.
        if created_deployment:
            # Persist the provider identity before leaving DEPLOYING. If this FC invocation stops,
            # recovery can roll back the exact deployment rather than guessing from its URL.
            try:
                await append_event(
                    session,
                    mission,
                    event_type="preview.ready",
                    stage="deploy",
                    message="Isolated preview is ready; replaying the original user journey.",
                    payload={"url": deployment_url, "attempt": attempt},
                )
                await session.commit()
            except Exception:
                await session.rollback()
                try:
                    await self.services.preview.rollback(deployment.deployment_id, approved=True)
                finally:
                    clear_preview_state(mission)
                raise
            locked = await load_mission_for_update(session, mission.id)
            if locked is None:
                raise RuntimeError("mission disappeared after preview deployment")
            mission = locked
            if MissionStatus(mission.status) != MissionStatus.DEPLOYING:
                return
            if (
                mission.preview_deployment_id != deployment.deployment_id
                or mission.preview_attempt != attempt
                or mission.preview_patch_digest != digest
            ):
                raise RuntimeError("persisted preview deployment changed before verification")
        await transition_mission(
            session,
            mission,
            MissionStatus.VERIFYING,
            progress=72,
            current_stage="verify",
            message="Running the four-layer verification contract.",
        )

    async def _rollback_preview(self, session: Any, mission: Mission, attempt: int) -> bool:
        preview_fields = (
            mission.preview_url,
            mission.preview_deployment_id,
            mission.preview_attempt,
            mission.preview_patch_digest,
        )
        if all(value is None for value in preview_fields):
            return True
        expected_digest = patch_digest(mission.patch)
        if (
            not mission.preview_deployment_id
            or not mission.preview_url
            or mission.preview_attempt != attempt
            or mission.preview_patch_digest != expected_digest
        ):
            await append_event(
                session,
                mission,
                event_type="preview.rollback_failed",
                stage=mission.current_stage,
                message="Preview rollback stopped because persisted deployment state is unsafe.",
                payload={"attempt": attempt, "state_incomplete_or_mismatched": True},
            )
            return False
        try:
            await self.services.preview.rollback(mission.preview_deployment_id, approved=True)
        except Exception as exc:
            await append_event(
                session,
                mission,
                event_type="preview.rollback_failed",
                stage=mission.current_stage,
                message=(
                    "Preview rollback failed; mission stopped to avoid compounding side effects."
                ),
                payload={"attempt": attempt, "error": str(exc)[:500]},
            )
            return False
        await append_event(
            session,
            mission,
            event_type="preview.rolled_back",
            stage=mission.current_stage,
            message="Preview deployment was rolled back.",
            payload={"attempt": attempt},
        )
        clear_preview_state(mission)
        return True

    async def _verifying(self, session: Any, mission: Mission) -> None:
        patch = dict(mission.patch or {})
        attempt = int(patch.get("attempt", 1))
        if (
            self.settings.demo_mode
            and (mission.metrics or {}).get("baseline_task_failed") is not True
        ):
            raise RuntimeError("verification requires a persisted failing baseline task replay")
        if self.settings.demo_mode and attempt == 1:
            mission.verification = {
                "passed": False,
                "decision": "rejected",
                "reason": "The patch removes the visible keyboard focus indicator.",
                "layers": {
                    "code": {"passed": True, "checks": ["lint", "typecheck", "unit"]},
                    "accessibility": {"passed": False, "focus_visible": False},
                    "task": {"passed": False, "journey_completed": False},
                    "visual": {"passed": True, "pixel_delta": 0.002},
                },
            }
            patch["status"] = "rejected_and_rolled_back"
            mission.patch = patch
            metrics = dict(mission.metrics or {})
            metrics["rollback_count"] = int(metrics.get("rollback_count", 0)) + 1
            mission.metrics = metrics
            await append_event(
                session,
                mission,
                event_type="patch.rejected",
                stage="verify",
                message="Validator rejected attempt 1: visible keyboard focus was removed.",
                payload={"attempt": 1, "failed_layer": "accessibility", "rollback": True},
            )
            await append_event(
                session,
                mission,
                event_type="patch.rolled_back",
                stage="verify",
                message="Rejected patch was rolled back; requesting a safer alternative.",
                payload={"attempt": 1, "workspace_clean": True},
            )
            if not await self._rollback_preview(session, mission, attempt):
                await transition_mission(
                    session,
                    mission,
                    MissionStatus.FAILED,
                    progress=mission.progress,
                    current_stage="failed",
                    message=(
                        "Mission stopped because the rejected preview could not be rolled back."
                    ),
                    event_type="mission.rollback_failed_safe",
                    payload={"retriable": True},
                )
                return
            await transition_mission(
                session,
                mission,
                MissionStatus.PATCHING,
                progress=59,
                current_stage="patch",
                message="Re-planning from validator feedback after a safe rollback.",
                event_type="mission.replanning",
            )
            return

        if self.settings.demo_mode:
            mission.verification = {
                "passed": True,
                "decision": "accepted_for_human_review",
                "layers": {
                    "code": {
                        "passed": True,
                        "checks": {
                            "lint": "pass",
                            "typecheck": "pass",
                            "unit_tests": "48 passed",
                        },
                    },
                    "accessibility": {
                        "passed": True,
                        "violations_before": 3,
                        "violations_after": 0,
                    },
                    "task": {
                        "passed": True,
                        "before_failed": True,
                        "after_completed": True,
                        "journey_completed": True,
                        "keyboard_steps": 17,
                    },
                    "visual": {"passed": True, "pixel_delta": 0.004, "threshold": 0.02},
                },
            }
        else:
            if not mission.preview_url:
                raise RuntimeError("verification requires an isolated preview URL")
            if (
                not mission.preview_deployment_id
                or mission.preview_attempt != attempt
                or mission.preview_patch_digest != patch_digest(mission.patch)
            ):
                raise RuntimeError("verification preview is not bound to the current patch attempt")
            if not mission.execution_plan:
                raise RuntimeError("task verification requires the persisted journey plan")
            replay = await self.services.browser.scan(
                mission.preview_url,
                mission.journey,
                mission.persona,
                mission.execution_plan,
            )
            if not replay.screenshot:
                raise RuntimeError("real visual verification requires a bounded preview screenshot")
            before_key = f"missions/{mission.id}/before/screenshot.png"
            before_screenshot = await self.artifacts.get_bytes(before_key, max_bytes=5_000_000)
            after_key = f"missions/{mission.id}/after/attempt-{attempt}-screenshot.png"
            after_screenshot_url = await self.artifacts.put_bytes(
                after_key, replay.screenshot, "image/png"
            )
            comparison_exists = await session.scalar(
                select(Evidence.id).where(
                    Evidence.mission_id == mission.id,
                    Evidence.kind == "visual_comparison",
                    Evidence.title == f"Visual comparison attempt {attempt}",
                )
            )
            if not comparison_exists:
                session.add(
                    Evidence(
                        mission_id=mission.id,
                        kind="visual_comparison",
                        title=f"Visual comparison attempt {attempt}",
                        before_url=f"/api/v1/artifacts/{before_key}",
                        after_url=after_screenshot_url,
                        content={"bounded_viewport": {"width": 1440, "height": 900}},
                    )
                )
            original_fingerprints = {issue.fingerprint for issue in mission.issues}
            remaining = sorted(
                original_fingerprints & {finding.fingerprint for finding in replay.findings}
            )
            content: list[dict[str, Any]] = [
                {
                    "type": "text",
                    "text": "BEFORE screenshot from the original journey:",
                },
                {
                    "type": "image_url",
                    "image_url": {
                        "url": "data:image/png;base64,"
                        + base64.b64encode(before_screenshot).decode()
                    },
                },
                {
                    "type": "text",
                    "text": "AFTER screenshot and repaired journey evidence:\n"
                    + json.dumps(
                        {
                            "goal": mission.journey,
                            "persona": mission.persona,
                            "constraints": mission.constraints,
                            "remaining_findings": remaining,
                            "interaction_trace": replay.interaction_trace,
                            "accessibility_tree": replay.accessibility_tree,
                            "task_completed_by_scanner": replay.task_completed,
                            "has_successful_assertion": replay.has_successful_assertion,
                        }
                    ),
                },
                {
                    "type": "image_url",
                    "image_url": {
                        "url": "data:image/png;base64,"
                        + base64.b64encode(replay.screenshot).decode()
                    },
                },
            ]
            raw_validation = await self.services.qwen.complete(
                [
                    {
                        "role": "system",
                        "content": (
                            "Validate the repaired accessibility journey. Return one JSON object "
                            "with exactly visual_regression_passed (boolean) and rationale "
                            "(string). Compare BEFORE and AFTER. You do not decide task completion."
                        ),
                    },
                    {"role": "user", "content": content},
                ],
                vision=True,
            )
            visual_result = parse_json_object(raw_validation, "Qwen visual validator")
            visual_passed = visual_result.get("visual_regression_passed") is True
            baseline_failed = (mission.metrics or {}).get("baseline_task_failed") is True
            task_passed = (
                baseline_failed and replay.task_completed and replay.has_successful_assertion
            )
            accessibility_passed = not remaining
            passed = visual_passed and task_passed and accessibility_passed
            mission.verification = {
                "passed": passed,
                "decision": "accepted_for_human_review" if passed else "rejected",
                "layers": {
                    "code": {"passed": True, "checks": patch.get("checks", {})},
                    "accessibility": {
                        "passed": accessibility_passed,
                        "violations_before": len(original_fingerprints),
                        "remaining_fingerprints": remaining,
                    },
                    "task": {
                        "passed": task_passed,
                        "before_failed": baseline_failed,
                        "after_completed": (
                            replay.task_completed and replay.has_successful_assertion
                        ),
                        "journey_completed": task_passed,
                        "keyboard_trace": replay.interaction_trace,
                    },
                    "visual": {
                        "passed": visual_passed,
                        "rationale": str(visual_result.get("rationale", "")),
                    },
                },
            }
            if not passed:
                patch["status"] = "rejected"
                mission.patch = patch
                await append_event(
                    session,
                    mission,
                    event_type="patch.rejected",
                    stage="verify",
                    message="Real preview failed one or more verification layers.",
                    payload={"attempt": attempt, "remaining_fingerprints": remaining},
                )
                if not await self._rollback_preview(session, mission, attempt):
                    await transition_mission(
                        session,
                        mission,
                        MissionStatus.FAILED,
                        progress=mission.progress,
                        current_stage="failed",
                        message="Mission stopped because preview rollback failed.",
                        event_type="mission.rollback_failed_safe",
                        payload={"retriable": True},
                    )
                    return
                if attempt >= 3:
                    await self.services.repository.rollback(approved=True)
                    await transition_mission(
                        session,
                        mission,
                        MissionStatus.FAILED,
                        progress=78,
                        current_stage="failed",
                        message="Repair stopped after three failed verified attempts.",
                        event_type="mission.repair_budget_exhausted",
                        payload={"retriable": True},
                    )
                else:
                    await transition_mission(
                        session,
                        mission,
                        MissionStatus.PATCHING,
                        progress=59,
                        current_stage="patch",
                        message="Re-planning from real preview verification evidence.",
                        event_type="mission.replanning",
                    )
                return
        patch["status"] = "verified"
        mission.patch = patch
        for issue in mission.issues:
            issue.status = "fixed"
        after_key = f"missions/{mission.id}/after/verification.json"
        after_url = await self.artifacts.put_bytes(
            after_key,
            json.dumps(mission.verification, indent=2).encode(),
            "application/json",
        )
        existing = await session.scalar(
            select(Evidence.id).where(
                Evidence.mission_id == mission.id, Evidence.kind == "verification_report"
            )
        )
        if not existing:
            session.add(
                Evidence(
                    mission_id=mission.id,
                    kind="verification_report",
                    title="Four-layer verification report",
                    after_url=after_url,
                    content=mission.verification,
                )
            )
        if mission.approval is None:
            session.add(Approval(mission_id=mission.id, status="pending"))
        else:
            mission.approval.status = "pending"
            mission.approval.requested_at = utc_now()
            mission.approval.resolved_at = None
            mission.approval.note = None
        metrics = dict(mission.metrics or {})
        created_at = mission.autonomous_started_at or mission.created_at
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=UTC)
        metrics.update(
            {
                "issues_fixed": len(mission.issues),
                "checks_passed": 4,
                "elapsed_ms": max(0, int((utc_now() - created_at).total_seconds() * 1000)),
                "task_completion_rate": 1.0,
            }
        )
        if int(metrics.get("patch_attempts", 1)) > 1:
            metrics["recovery_success_rate"] = 1.0
        mission.metrics = metrics
        await append_event(
            session,
            mission,
            event_type="verification.passed",
            stage="verify",
            message="All four verification layers passed on the repaired preview.",
            payload={"attempt": attempt, "artifact_url": after_url, "checks_passed": 4},
        )
        await transition_mission(
            session,
            mission,
            MissionStatus.AWAITING_APPROVAL,
            progress=92,
            current_stage="approval",
            message="Verified repair is waiting for human approval.",
        )

    async def _fail_mission(self, mission_id: str, error: Exception) -> None:
        async with self.session_factory() as session:
            mission = await load_mission_for_update(session, mission_id)
            if mission is None or MissionStatus(mission.status) in TERMINAL_STATUSES:
                return
            await self._rollback_preview(
                session,
                mission,
                int((mission.patch or {}).get("attempt", 0)),
            )
            await transition_mission(
                session,
                mission,
                MissionStatus.FAILED,
                progress=mission.progress,
                current_stage="failed",
                event_type="mission.failed",
                message="Mission stopped safely after an orchestration error.",
                payload={
                    "error": type(error).__name__,
                    "detail": str(error)[:500],
                    "retriable": True,
                },
            )
            await session.commit()

    async def _fail_budget(self, mission_id: str) -> None:
        async with self.session_factory() as session:
            mission = await load_mission_for_update(session, mission_id)
            if mission is None or MissionStatus(mission.status) not in ACTIVE_WORKFLOW_STATUSES:
                return
            await self._rollback_preview(
                session,
                mission,
                int((mission.patch or {}).get("attempt", 0)),
            )
            await transition_mission(
                session,
                mission,
                MissionStatus.FAILED,
                progress=mission.progress,
                current_stage="failed",
                event_type="mission.budget_exhausted",
                message="Mission exceeded its autonomous wall-clock time budget.",
                payload={
                    "limit_seconds": self.settings.mission_max_seconds,
                    "retriable": True,
                },
            )
            await session.commit()
