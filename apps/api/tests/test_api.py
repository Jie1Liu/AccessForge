from __future__ import annotations

import asyncio
import hashlib
import json
from datetime import timedelta

import pytest
from app.models import Issue, Mission, utc_now
from app.services.protocols import ArtifactDownload, BrowserScan, PreviewDeployment
from pydantic import SecretStr
from sqlalchemy import func, select


async def wait_for_status(
    client, mission_id: str, expected: str, max_wait_seconds: float = 3.0
) -> dict:
    deadline = asyncio.get_running_loop().time() + max_wait_seconds
    last: dict = {}
    while asyncio.get_running_loop().time() < deadline:
        response = await client.get(f"/api/v1/missions/{mission_id}")
        assert response.status_code == 200
        last = response.json()
        if last["status"] == expected:
            return last
        await asyncio.sleep(0.01)
    raise AssertionError(f"mission did not reach {expected}; last response: {last}")


@pytest.mark.asyncio
async def test_health_and_readiness(client) -> None:
    health = await client.get("/health")
    ready = await client.get("/ready")
    versioned = await client.get("/api/v1/health")
    assert health.status_code == ready.status_code == versioned.status_code == 200
    assert health.json()["database"] == "ok"
    assert ready.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_mission_api_honors_configured_bearer_token(client, app) -> None:
    app.state.settings.api_bearer_token = SecretStr("mission-api-token")
    try:
        unauthorized = await client.get("/api/v1/missions")
        assert unauthorized.status_code == 401
        assert unauthorized.json()["code"] == "authentication_required"
        authorized = await client.get(
            "/api/v1/missions",
            headers={"Authorization": "Bearer mission-api-token"},
        )
        assert authorized.status_code == 200
    finally:
        app.state.settings.api_bearer_token = None


@pytest.mark.asyncio
async def test_request_execution_mode_finishes_before_start_returns(
    client, app, mission_payload
) -> None:
    app.state.settings.execution_mode = "request"
    try:
        mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
        response = await client.post(f"/api/v1/missions/{mission_id}/start")
        assert response.status_code == 200
        assert response.json()["status"] == "awaiting_approval"
        assert response.json()["verification"]["passed"] is True
    finally:
        app.state.settings.execution_mode = "in_process"


@pytest.mark.asyncio
async def test_demo_mission_rejects_first_patch_then_waits_for_approval(
    client, mission_payload
) -> None:
    created_response = await client.post(
        "/api/v1/missions",
        json=mission_payload,
        headers={"Idempotency-Key": "mission-demo-1"},
    )
    assert created_response.status_code == 201
    created = created_response.json()
    mission_id = created["id"]
    required_fields = {
        "id",
        "title",
        "status",
        "progress",
        "created_at",
        "updated_at",
        "website_url",
        "repository_url",
        "journey",
        "persona",
        "constraints",
        "allow_pull_request",
        "current_stage",
        "issues",
        "events",
        "evidence_packs",
        "patch",
        "verification",
        "approval",
        "preview_url",
        "pull_request_url",
        "metrics",
    }
    assert required_fields <= created.keys()
    assert created["status"] == "draft"

    duplicate = await client.post(
        "/api/v1/missions",
        json=mission_payload,
        headers={"Idempotency-Key": "mission-demo-1"},
    )
    assert duplicate.status_code == 201
    assert duplicate.json()["id"] == mission_id

    started = await client.post(f"/api/v1/missions/{mission_id}/start")
    assert started.status_code == 200
    await client.post(f"/api/v1/missions/{mission_id}/start")

    mission = await wait_for_status(client, mission_id, "awaiting_approval")
    assert mission["progress"] == 92
    assert mission["current_stage"] == "approval"
    assert len(mission["issues"]) == 3
    assert all(item["status"] == "fixed" for item in mission["issues"])
    assert mission["patch"]["attempt"] == 2
    assert ":focus-visible" in mission["patch"]["diff"]
    assert mission["verification"]["passed"] is True
    assert mission["verification"]["layers"]["task"]["before_failed"] is True
    assert mission["verification"]["layers"]["task"]["after_completed"] is True
    assert mission["approval"]["status"] == "pending"
    assert mission["preview_url"].startswith("https://preview.accessforge.dev/")
    assert mission["metrics"]["rollback_count"] == 1
    assert mission["metrics"]["issues_found"] == 3
    assert mission["metrics"]["issues_fixed"] == 3
    serialized = json.dumps(mission)
    assert "X-Amz-" not in serialized
    assert "x-oss-signature" not in serialized.lower()

    event_types = [item["type"] for item in mission["events"]]
    assert "patch.rejected" in event_types
    assert "patch.rolled_back" in event_types
    assert "verification.passed" in event_types
    assert all(
        item["stage"] not in {"exploring", "detecting"}
        for item in mission["events"]
        if item["type"] == "mission.transitioned"
    )

    events = await client.get(f"/api/v1/missions/{mission_id}/events?after=0")
    assert events.status_code == 200
    sequences = [item["sequence"] for item in events.json()]
    assert sequences == sorted(sequences)
    assert len(sequences) == len(set(sequences))

    artifact_url = next(
        item["before_url"] for item in mission["evidence_packs"] if item["before_url"]
    )
    unauthorized = await client.get(artifact_url)
    assert unauthorized.status_code == 401
    assert unauthorized.json()["code"] == "artifact_authentication_required"
    artifact = await client.get(
        artifact_url, headers={"Authorization": "Bearer test-artifact-token"}
    )
    assert artifact.status_code == 200
    assert artifact.headers["x-content-type-options"] == "nosniff"
    assert artifact.headers["content-disposition"].startswith("attachment")


@pytest.mark.asyncio
async def test_s3_artifact_is_proxied_same_origin_with_bounds_and_auth(client, app) -> None:
    class MockS3Store:
        mode = "success"

        def local_path(self, key: str):
            del key
            return None

        async def put_bytes(self, key: str, content: bytes, content_type: str) -> str:
            raise AssertionError((key, content, content_type))

        async def signed_url(self, key: str, *, expires_seconds: int = 900) -> str:
            raise AssertionError((key, expires_seconds, "signed URL must not reach the browser"))

        async def get_bytes(self, key: str, *, max_bytes: int = 5_000_000) -> bytes:
            assert key == "missions/example/screenshot.png"
            assert max_bytes == 10 * 1024 * 1024
            if self.mode == "missing":
                raise FileNotFoundError(key)
            if self.mode == "large":
                raise ValueError("artifact exceeds read limit")
            return b"mock-png"

        async def stream_bytes(
            self,
            key: str,
            *,
            max_bytes: int = 5_000_000,
            chunk_size: int = 64 * 1024,
        ) -> ArtifactDownload:
            assert key == "missions/example/screenshot.png"
            assert max_bytes == 10 * 1024 * 1024
            assert chunk_size == 64 * 1024
            if self.mode == "missing":
                raise FileNotFoundError(key)
            if self.mode == "large":
                raise ValueError("artifact exceeds read limit")

            async def chunks():
                yield b"mock-"
                yield b"png"

            return ArtifactDownload(content_length=8, chunks=chunks())

    original = app.state.artifacts
    store = MockS3Store()
    app.state.artifacts = store
    path = "/api/v1/artifacts/missions/example/screenshot.png"
    try:
        unauthorized = await client.get(path)
        assert unauthorized.status_code == 401
        response = await client.get(path, headers={"Authorization": "Bearer test-artifact-token"})
        assert response.status_code == 200
        assert response.content == b"mock-png"
        assert response.headers["content-type"] == "image/png"
        assert "location" not in response.headers
        assert response.headers["content-disposition"].startswith("attachment")

        store.mode = "large"
        too_large = await client.get(path, headers={"Authorization": "Bearer test-artifact-token"})
        assert too_large.status_code == 413
        store.mode = "missing"
        missing = await client.get(path, headers={"Authorization": "Bearer test-artifact-token"})
        assert missing.status_code == 404
    finally:
        app.state.artifacts = original


@pytest.mark.asyncio
async def test_human_approval_and_draft_pr_are_separate_idempotent_actions(
    client, mission_payload
) -> None:
    created = (await client.post("/api/v1/missions", json=mission_payload)).json()
    mission_id = created["id"]
    await client.post(f"/api/v1/missions/{mission_id}/start")
    await wait_for_status(client, mission_id, "awaiting_approval")

    before_approval = await client.post(f"/api/v1/missions/{mission_id}/create-pr", json={})
    assert before_approval.status_code == 403
    assert before_approval.headers["content-type"].startswith("application/problem+json")
    assert before_approval.json()["code"] == "approval_required"

    approved = await client.post(
        f"/api/v1/missions/{mission_id}/approve",
        json={"note": "Evidence reviewed", "actor": "maintainer@example.com"},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "awaiting_approval"
    assert approved.json()["approval"]["status"] == "approved"

    repeated = await client.post(f"/api/v1/missions/{mission_id}/approve", json={})
    assert repeated.status_code == 200

    pull_request = await client.post(
        f"/api/v1/missions/{mission_id}/create-pr",
        json={"title": "fix: verified keyboard checkout"},
    )
    assert pull_request.status_code == 200
    body = pull_request.json()
    assert body["status"] == "completed"
    assert body["pull_request_url"] == "https://github.com/accessforge/benchmark/pull/42"
    pr_event = next(item for item in body["events"] if item["type"] == "pull_request.created")
    assert pr_event["payload"]["draft"] is True
    assert pr_event["payload"]["merge"] is False

    duplicate = await client.post(f"/api/v1/missions/{mission_id}/create-pr", json={})
    assert duplicate.status_code == 200
    assert duplicate.json()["pull_request_url"] == body["pull_request_url"]


@pytest.mark.asyncio
async def test_pull_request_failure_preserves_published_commit_for_retry(
    client, app, mission_payload
) -> None:
    class FlakyGitHub:
        def __init__(self) -> None:
            self.calls = 0

        async def create_pull_request(self, repository_url: str, **kwargs: object) -> str:
            del repository_url, kwargs
            self.calls += 1
            if self.calls == 1:
                raise RuntimeError("temporary GitHub outage")
            return "https://github.com/accessforge/benchmark/pull/99"

    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    await client.post(f"/api/v1/missions/{mission_id}/start")
    await wait_for_status(client, mission_id, "awaiting_approval")
    await client.post(f"/api/v1/missions/{mission_id}/approve", json={})
    original = app.state.services.github
    flaky = FlakyGitHub()
    app.state.services.github = flaky
    try:
        failed = await client.post(f"/api/v1/missions/{mission_id}/create-pr", json={})
        assert failed.status_code == 502
        recoverable = (await client.get(f"/api/v1/missions/{mission_id}")).json()
        assert recoverable["status"] == "awaiting_approval"
        assert recoverable["approval"]["status"] == "approved"
        assert recoverable["patch"]["commit_sha"]

        retried = await client.post(f"/api/v1/missions/{mission_id}/create-pr", json={})
        assert retried.status_code == 200
        assert retried.json()["pull_request_url"].endswith("/pull/99")
        published = [
            event
            for event in retried.json()["events"]
            if event["type"] == "repository.branch_published"
        ]
        assert len(published) == 1
        assert flaky.calls == 2
    finally:
        app.state.services.github = original


@pytest.mark.asyncio
async def test_reject_cleans_preview_and_records_cleanup(client, app, mission_payload) -> None:
    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    await client.post(f"/api/v1/missions/{mission_id}/start")
    public = await wait_for_status(client, mission_id, "awaiting_approval")
    assert "preview_deployment_id" not in public
    async with app.state.session_factory() as session:
        persisted = await session.get(Mission, mission_id)
        assert persisted is not None
        deployment_id = persisted.preview_deployment_id
        assert deployment_id and not deployment_id.startswith("http")
        assert persisted.preview_attempt == persisted.patch["attempt"]
        assert (
            persisted.preview_patch_digest
            == hashlib.sha256(persisted.patch["diff"].encode()).hexdigest()
        )

    class RecordingPreview:
        def __init__(self) -> None:
            self.rolled_back: list[str] = []

        async def deploy(self, *args: object, **kwargs: object) -> PreviewDeployment:
            del args, kwargs
            raise AssertionError("deploy is not expected")

        async def rollback(self, provider_deployment_id: str, *, approved: bool) -> None:
            assert approved is True
            self.rolled_back.append(provider_deployment_id)

    original = app.state.services.preview
    recording = RecordingPreview()
    app.state.services.preview = recording
    try:
        rejected = await client.post(
            f"/api/v1/missions/{mission_id}/reject", json={"note": "Needs another approach"}
        )
    finally:
        app.state.services.preview = original
    assert rejected.status_code == 200
    body = rejected.json()
    assert body["status"] == "cancelled"
    assert body["preview_url"] is None
    assert any(event["type"] == "preview.rolled_back" for event in body["events"])
    assert any(event["type"] == "repository.rolled_back" for event in body["events"])
    assert recording.rolled_back == [deployment_id]
    async with app.state.session_factory() as session:
        persisted = await session.get(Mission, mission_id)
        assert persisted is not None
        assert persisted.preview_deployment_id is None
        assert persisted.preview_attempt is None
        assert persisted.preview_patch_digest is None


@pytest.mark.asyncio
async def test_regenerate_fails_safe_when_preview_cleanup_fails(
    client, app, mission_payload
) -> None:
    class FailingPreview:
        async def deploy(self, *args: object, **kwargs: object) -> PreviewDeployment:
            del args, kwargs
            raise AssertionError("deploy is not expected")

        async def rollback(self, deployment_id: str, *, approved: bool) -> None:
            del deployment_id, approved
            raise RuntimeError("preview provider unavailable")

    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    await client.post(f"/api/v1/missions/{mission_id}/start")
    await wait_for_status(client, mission_id, "awaiting_approval")
    original = app.state.services.preview
    app.state.services.preview = FailingPreview()
    try:
        response = await client.post(f"/api/v1/missions/{mission_id}/regenerate", json={})
        assert response.status_code == 502
        mission = (await client.get(f"/api/v1/missions/{mission_id}")).json()
        assert mission["status"] == "failed"
        assert any(event["type"] == "preview.rollback_failed" for event in mission["events"])
    finally:
        app.state.services.preview = original


@pytest.mark.asyncio
async def test_private_target_and_non_github_repository_are_rejected(
    client, mission_payload
) -> None:
    private_payload = dict(mission_payload)
    private_payload["website_url"] = "http://127.0.0.1:3000"
    response = await client.post("/api/v1/missions", json=private_payload)
    assert response.status_code == 422
    assert response.json()["code"] == "private_network_url"

    unsupported = dict(mission_payload)
    unsupported["repository_url"] = "https://gitlab.com/example/project"
    response = await client.post("/api/v1/missions", json=unsupported)
    assert response.status_code == 422
    assert response.json()["code"] == "unsupported_repository"


@pytest.mark.asyncio
async def test_same_rule_can_store_multiple_dom_nodes(client, app, mission_payload) -> None:
    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    async with app.state.session_factory() as session:
        session.add_all(
            [
                Issue(
                    mission_id=mission_id,
                    rule_id="label",
                    fingerprint="label:#email",
                    title="Missing label",
                    description="Email lacks label",
                    severity="serious",
                    selector="#email",
                    user_impact="Field cannot be identified",
                    wcag=["1.3.1"],
                ),
                Issue(
                    mission_id=mission_id,
                    rule_id="label",
                    fingerprint="label:#phone",
                    title="Missing label",
                    description="Phone lacks label",
                    severity="serious",
                    selector="#phone",
                    user_impact="Field cannot be identified",
                    wcag=["1.3.1"],
                ),
            ]
        )
        await session.commit()
        count = await session.scalar(
            select(func.count(Issue.id)).where(
                Issue.mission_id == mission_id, Issue.rule_id == "label"
            )
        )
    assert count == 2


@pytest.mark.asyncio
async def test_create_pr_requires_permission(client, mission_payload) -> None:
    payload = dict(mission_payload)
    payload["allow_pull_request"] = False
    mission_id = (await client.post("/api/v1/missions", json=payload)).json()["id"]
    response = await client.post(f"/api/v1/missions/{mission_id}/create-pr", json={})
    assert response.status_code == 403
    assert response.json()["code"] == "pull_request_not_allowed"


@pytest.mark.asyncio
async def test_concurrent_start_emits_one_durable_start_event(client, mission_payload) -> None:
    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    responses = await asyncio.gather(
        *(client.post(f"/api/v1/missions/{mission_id}/start") for _ in range(8))
    )
    assert all(response.status_code == 200 for response in responses)
    events = (await client.get(f"/api/v1/missions/{mission_id}/events")).json()
    assert sum(item["type"] == "mission.started" for item in events) == 1


@pytest.mark.asyncio
async def test_expired_mission_fails_with_budget_audit(client, app, mission_payload) -> None:
    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    app.state.settings.mission_max_seconds = 30
    previous_delay = app.state.settings.demo_stage_delay
    app.state.settings.demo_stage_delay = 0.2
    try:
        started = await client.post(f"/api/v1/missions/{mission_id}/start")
        assert started.status_code == 200
        async with app.state.session_factory() as session:
            mission = await session.get(Mission, mission_id)
            assert mission is not None
            mission.autonomous_started_at = utc_now() - timedelta(seconds=31)
            await session.commit()
        failed = await wait_for_status(client, mission_id, "failed")
        assert any(item["type"] == "mission.budget_exhausted" for item in failed["events"])
    finally:
        app.state.settings.mission_max_seconds = 900
        app.state.settings.demo_stage_delay = previous_delay


@pytest.mark.asyncio
async def test_regenerate_after_human_wait_gets_a_fresh_budget(
    client, app, mission_payload
) -> None:
    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    await client.post(f"/api/v1/missions/{mission_id}/start")
    await wait_for_status(client, mission_id, "awaiting_approval")
    async with app.state.session_factory() as session:
        mission = await session.get(Mission, mission_id)
        assert mission is not None
        mission.autonomous_started_at = utc_now() - timedelta(hours=2)
        await session.commit()

    regenerated = await client.post(
        f"/api/v1/missions/{mission_id}/regenerate",
        json={"instructions": "Try a different focus color"},
    )
    assert regenerated.status_code == 200
    refreshed = await wait_for_status(client, mission_id, "awaiting_approval")
    assert refreshed["status"] != "failed"


@pytest.mark.asyncio
async def test_recovery_does_not_fail_a_fresh_active_fc_invocation(
    client, app, mission_payload
) -> None:
    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    original_execution_mode = app.state.settings.execution_mode
    original_max = app.state.settings.mission_max_seconds
    original_stale = app.state.settings.mission_recovery_stale_seconds
    app.state.settings.execution_mode = "request"
    app.state.settings.mission_max_seconds = 30
    app.state.settings.mission_recovery_stale_seconds = 30
    try:
        async with app.state.session_factory() as session:
            mission = await session.get(Mission, mission_id)
            assert mission is not None
            mission.status = "planning"
            mission.current_stage = "plan"
            mission.autonomous_started_at = utc_now() - timedelta(seconds=31)
            mission.updated_at = utc_now()
            await session.commit()

        await app.state.mission_manager.recover()
        fresh = (await client.get(f"/api/v1/missions/{mission_id}")).json()
        assert fresh["status"] == "planning"

        async with app.state.session_factory() as session:
            mission = await session.get(Mission, mission_id)
            assert mission is not None
            mission.updated_at = utc_now() - timedelta(seconds=31)
            await session.commit()
        await app.state.mission_manager.recover()
        stale = (await client.get(f"/api/v1/missions/{mission_id}")).json()
        assert stale["status"] == "failed"
        assert any(event["type"] == "mission.budget_exhausted" for event in stale["events"])
    finally:
        app.state.settings.execution_mode = original_execution_mode
        app.state.settings.mission_max_seconds = original_max
        app.state.settings.mission_recovery_stale_seconds = original_stale


@pytest.mark.asyncio
async def test_successful_baseline_stops_before_patch_generation(
    client, app, mission_payload
) -> None:
    class AlreadyWorkingScanner:
        async def capability_check(self) -> None:
            return None

        async def scan(self, *args: object, **kwargs: object) -> BrowserScan:
            del args, kwargs
            return BrowserScan(
                page_title="Already accessible",
                findings=[],
                interaction_trace=[{"action": "assert_url", "result": "passed"}],
                accessibility_tree={},
                screenshot=b"baseline",
                task_completed=True,
                has_successful_assertion=True,
            )

    mission_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    async with app.state.session_factory() as session:
        mission = await session.get(Mission, mission_id)
        assert mission is not None
        mission.status = "exploring"
        mission.current_stage = "explore"
        mission.autonomous_started_at = utc_now()
        await session.commit()
    original = app.state.services.browser
    app.state.services.browser = AlreadyWorkingScanner()
    try:
        result = await app.state.mission_manager._run_one_stage(mission_id)
    finally:
        app.state.services.browser = original
    assert result.value == "failed"
    mission = (await client.get(f"/api/v1/missions/{mission_id}")).json()
    assert mission["patch"] is None
    assert any(event["type"] == "mission.baseline_not_reproducible" for event in mission["events"])


@pytest.mark.asyncio
async def test_trusted_local_executor_rejects_a_second_active_mission(
    client, app, mission_payload
) -> None:
    first_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    second_id = (await client.post("/api/v1/missions", json=mission_payload)).json()["id"]
    original_demo_mode = app.state.settings.demo_mode
    original_delay = app.state.settings.demo_stage_delay
    app.state.settings.demo_mode = False
    app.state.settings.demo_stage_delay = 10
    try:
        first = await client.post(f"/api/v1/missions/{first_id}/start")
        assert first.status_code == 200
        second = await client.post(f"/api/v1/missions/{second_id}/start")
        assert second.status_code == 409
        assert second.json()["code"] == "repository_executor_busy"
        draft = (await client.get(f"/api/v1/missions/{second_id}")).json()
        assert draft["status"] == "draft"
    finally:
        task = app.state.mission_manager.tasks.get(first_id)
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        app.state.settings.demo_mode = original_demo_mode
        app.state.settings.demo_stage_delay = original_delay
