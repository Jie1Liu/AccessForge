from __future__ import annotations

# ruff: noqa: B008 -- FastAPI dependency markers are intentionally evaluated at definition time.
import asyncio
import json
import re
from collections.abc import AsyncIterator
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, Header, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_api_auth
from app.api.dependencies import (
    get_manager,
    get_services,
    get_session,
    get_settings_from_app,
)
from app.config import Settings
from app.errors import ProblemError, conflict, forbidden, not_found
from app.models import Event, Mission, utc_now
from app.orchestrator import (
    ACTIVE_WORKFLOW_STATUSES,
    MissionTaskManager,
    clear_preview_state,
    patch_digest,
)
from app.schemas import (
    ApprovalAction,
    CreatePullRequestAction,
    EventResponse,
    MissionCreate,
    MissionResponse,
    RegenerateAction,
    mission_response,
)
from app.security import validate_external_url, validate_repository_url
from app.services.adapters import ServiceBundle
from app.state_machine import MissionStatus
from app.store import (
    append_event,
    load_mission,
    load_mission_for_update,
    mission_query,
    transition_mission,
)

router = APIRouter(prefix="/missions", tags=["missions"], dependencies=[Depends(require_api_auth)])


async def required_mission(session: AsyncSession, mission_id: str) -> Mission:
    mission = await load_mission(session, mission_id)
    if mission is None:
        raise not_found("Mission", mission_id)
    return mission


async def required_mission_for_update(session: AsyncSession, mission_id: str) -> Mission:
    mission = await load_mission_for_update(session, mission_id)
    if mission is None:
        raise not_found("Mission", mission_id)
    return mission


LOCAL_EXECUTOR_BUSY_STATUSES = {
    *ACTIVE_WORKFLOW_STATUSES,
    MissionStatus.AWAITING_APPROVAL,
    MissionStatus.CREATING_PR,
}


async def lock_local_executor_and_mission(session: AsyncSession, mission_id: str) -> Mission:
    """Serialize ownership of the one trusted local clone across API instances."""
    missions = list(await session.scalars(select(Mission).order_by(Mission.id).with_for_update()))
    mission = next((item for item in missions if item.id == mission_id), None)
    if mission is None:
        raise not_found("Mission", mission_id)
    busy = next(
        (
            item
            for item in missions
            if item.id != mission_id and MissionStatus(item.status) in LOCAL_EXECUTOR_BUSY_STATUSES
        ),
        None,
    )
    if busy is not None and MissionStatus(mission.status) == MissionStatus.DRAFT:
        raise conflict(
            "repository_executor_busy",
            "The trusted single-tenant local repository executor is busy with another mission.",
        )
    return mission


def preview_deployment_for_rollback(mission: Mission) -> str | None:
    state = (
        mission.preview_url,
        mission.preview_deployment_id,
        mission.preview_attempt,
        mission.preview_patch_digest,
    )
    if all(value is None for value in state):
        return None
    attempt = int((mission.patch or {}).get("attempt", 0))
    if (
        not mission.preview_url
        or not mission.preview_deployment_id
        or mission.preview_attempt != attempt
        or mission.preview_patch_digest != patch_digest(mission.patch)
    ):
        raise RuntimeError("persisted preview deployment state is incomplete or mismatched")
    return mission.preview_deployment_id


@router.get("", response_model=list[MissionResponse])
async def list_missions(
    mission_status: MissionStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    session: AsyncSession = Depends(get_session),
) -> list[MissionResponse]:
    query = mission_query().order_by(Mission.created_at.desc()).limit(limit).offset(offset)
    if mission_status:
        query = query.where(Mission.status == mission_status.value)
    missions = list(await session.scalars(query))
    return [mission_response(item) for item in missions]


@router.post("", response_model=MissionResponse, status_code=status.HTTP_201_CREATED)
async def create_mission(
    payload: MissionCreate,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", max_length=200),
    settings: Settings = Depends(get_settings_from_app),
    session: AsyncSession = Depends(get_session),
) -> MissionResponse:
    if idempotency_key:
        existing = await session.scalar(
            mission_query().where(Mission.idempotency_key == idempotency_key)
        )
        if existing:
            return mission_response(existing)
    website_url = str(payload.website_url)
    repository_url = str(payload.repository_url)
    await validate_external_url(website_url, settings, field="website_url")
    await validate_repository_url(repository_url, settings)
    host = urlparse(website_url).hostname or "website"
    mission = Mission(
        title=f"Repair {host}: {payload.journey[:80]}",
        website_url=website_url,
        repository_url=repository_url,
        journey=payload.journey,
        persona=payload.persona,
        constraints=payload.constraints,
        allow_pull_request=payload.allow_pull_request,
        status=MissionStatus.DRAFT.value,
        progress=0,
        current_stage="draft",
        metrics=(
            {
                "tool_calls": 0,
                "total_tokens": 0,
                "elapsed_ms": 0,
                "issues_found": 0,
                "issues_fixed": 0,
                "estimated_cost_usd": 0.0,
            }
            if settings.demo_mode
            else {"tool_calls": 0, "issues_found": 0, "issues_fixed": 0}
        ),
        idempotency_key=idempotency_key,
    )
    session.add(mission)
    await session.flush()
    await append_event(
        session,
        mission,
        event_type="mission.created",
        stage="draft",
        message="Mission created; no external action has been taken.",
        payload={"allow_pull_request": payload.allow_pull_request},
    )
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        if idempotency_key:
            existing = await session.scalar(
                mission_query().where(Mission.idempotency_key == idempotency_key)
            )
            if existing:
                return mission_response(existing)
        raise
    created = await required_mission(session, mission.id)
    return mission_response(created)


@router.get("/{mission_id}", response_model=MissionResponse)
async def get_mission(
    mission_id: str, session: AsyncSession = Depends(get_session)
) -> MissionResponse:
    return mission_response(await required_mission(session, mission_id))


@router.post("/{mission_id}/start", response_model=MissionResponse)
async def start_mission(
    mission_id: str,
    manager: MissionTaskManager = Depends(get_manager),
    session: AsyncSession = Depends(get_session),
) -> MissionResponse:
    async with manager.lock(mission_id):
        local_real_executor = (
            not manager.settings.demo_mode and manager.settings.repository_executor == "local"
        )

        async def begin() -> None:
            mission = (
                await lock_local_executor_and_mission(session, mission_id)
                if local_real_executor
                else await required_mission_for_update(session, mission_id)
            )
            current = MissionStatus(mission.status)
            if current == MissionStatus.DRAFT:
                mission.autonomous_started_at = utc_now()
                await transition_mission(
                    session,
                    mission,
                    MissionStatus.PLANNING,
                    progress=4,
                    current_stage="plan",
                    event_type="mission.started",
                    message=(
                        "Mission started; isolated analysis and reversible demo/preview actions "
                        "are authorized."
                    ),
                )
                await session.commit()
            elif (
                current not in ACTIVE_WORKFLOW_STATUSES
                and current != MissionStatus.AWAITING_APPROVAL
            ):
                raise conflict("invalid_state", f"A {current.value} mission cannot be started.")

        if local_real_executor:
            async with manager.repository_lock():
                await begin()
        else:
            await begin()
    if manager.settings.execution_mode == "request":
        await manager.run_to_terminal(mission_id)
    else:
        manager.schedule(mission_id)
    return mission_response(await required_mission(session, mission_id))


@router.post("/{mission_id}/approve", response_model=MissionResponse)
async def approve_mission(
    mission_id: str,
    action: ApprovalAction | None = None,
    manager: MissionTaskManager = Depends(get_manager),
    session: AsyncSession = Depends(get_session),
) -> MissionResponse:
    action = action or ApprovalAction()
    async with manager.lock(mission_id):
        mission = await required_mission_for_update(session, mission_id)
        if mission.approval and mission.approval.status == "approved":
            return mission_response(mission)
        if MissionStatus(mission.status) != MissionStatus.AWAITING_APPROVAL:
            raise conflict(
                "invalid_state", "Only a verified mission awaiting approval can be approved."
            )
        if not mission.verification or mission.verification.get("passed") is not True:
            raise conflict("verification_required", "The verification contract has not passed.")
        if mission.approval is None:
            raise conflict("approval_missing", "The mission has no pending approval record.")
        mission.approval.status = "approved"
        mission.approval.resolved_at = utc_now()
        mission.approval.note = action.note
        mission.approval.actor = action.actor
        await append_event(
            session,
            mission,
            event_type="approval.approved",
            stage="approval",
            message="A human reviewer approved the verified patch.",
            payload={"actor": action.actor, "pull_request_allowed": mission.allow_pull_request},
        )
        if not mission.allow_pull_request:
            await transition_mission(
                session,
                mission,
                MissionStatus.COMPLETED,
                progress=100,
                current_stage="completed",
                message="Mission completed after human approval; no pull request was permitted.",
            )
        else:
            mission.progress = 96
            mission.current_stage = "approval"
        await session.commit()
    return mission_response(await required_mission(session, mission_id))


@router.post("/{mission_id}/reject", response_model=MissionResponse)
async def reject_mission(
    mission_id: str,
    action: ApprovalAction | None = None,
    manager: MissionTaskManager = Depends(get_manager),
    services: ServiceBundle = Depends(get_services),
    session: AsyncSession = Depends(get_session),
) -> MissionResponse:
    action = action or ApprovalAction()
    async with manager.lock(mission_id):
        mission = await required_mission_for_update(session, mission_id)
        if mission.approval and mission.approval.status == "rejected":
            return mission_response(mission)
        if MissionStatus(mission.status) != MissionStatus.AWAITING_APPROVAL:
            raise conflict("invalid_state", "Only a mission awaiting approval can be rejected.")
        if mission.approval is None:
            raise conflict("approval_missing", "The mission has no pending approval record.")
        mission.approval.status = "rejected"
        mission.approval.resolved_at = utc_now()
        mission.approval.note = action.note
        mission.approval.actor = action.actor
        cleanup_errors: list[str] = []
        if any(
            value is not None
            for value in (
                mission.preview_url,
                mission.preview_deployment_id,
                mission.preview_attempt,
                mission.preview_patch_digest,
            )
        ):
            try:
                deployment_id = preview_deployment_for_rollback(mission)
                if deployment_id is None:
                    raise RuntimeError("preview deployment identity is missing")
                await services.preview.rollback(deployment_id, approved=True)
            except Exception as exc:
                cleanup_errors.append(f"preview: {str(exc)[:300]}")
                await append_event(
                    session,
                    mission,
                    event_type="preview.rollback_failed",
                    stage="approval",
                    message="Preview cleanup failed after rejection; manual cleanup is required.",
                    payload={"error": str(exc)[:500]},
                )
            else:
                clear_preview_state(mission)
                await append_event(
                    session,
                    mission,
                    event_type="preview.rolled_back",
                    stage="approval",
                    message="Verified preview was removed after human rejection.",
                )
        try:
            async with manager.repository_lock():
                await services.repository.assert_origin(mission.repository_url)
                await services.repository.rollback(approved=True)
        except Exception as exc:
            cleanup_errors.append(f"repository: {str(exc)[:300]}")
            await append_event(
                session,
                mission,
                event_type="repository.rollback_failed",
                stage="approval",
                message="Managed clone cleanup failed; manual cleanup is required.",
                payload={"error": str(exc)[:500]},
            )
        else:
            await append_event(
                session,
                mission,
                event_type="repository.rolled_back",
                stage="approval",
                message="Rejected patch was removed from the managed clone.",
            )
        patch = dict(mission.patch or {})
        patch["status"] = "rejected"
        mission.patch = patch
        await transition_mission(
            session,
            mission,
            MissionStatus.CANCELLED,
            progress=mission.progress,
            current_stage="cancelled",
            event_type="approval.rejected",
            message="Human reviewer rejected the patch and cleanup was attempted.",
            payload={
                "actor": action.actor,
                "note": action.note or "",
                "manual_cleanup_required": bool(cleanup_errors),
                "cleanup_errors": cleanup_errors,
            },
        )
        await session.commit()
    return mission_response(await required_mission(session, mission_id))


@router.post("/{mission_id}/regenerate", response_model=MissionResponse)
async def regenerate_mission(
    mission_id: str,
    action: RegenerateAction | None = None,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", max_length=200),
    manager: MissionTaskManager = Depends(get_manager),
    services: ServiceBundle = Depends(get_services),
    session: AsyncSession = Depends(get_session),
) -> MissionResponse:
    action = action or RegenerateAction()
    async with manager.lock(mission_id):
        local_real_executor = (
            not manager.settings.demo_mode and manager.settings.repository_executor == "local"
        )
        if local_real_executor:
            async with manager.repository_lock():
                mission = await lock_local_executor_and_mission(session, mission_id)
        else:
            mission = await required_mission_for_update(session, mission_id)
        if idempotency_key and mission.last_regeneration_key == idempotency_key:
            return mission_response(mission)
        current = MissionStatus(mission.status)
        if current in {MissionStatus.AWAITING_APPROVAL, MissionStatus.FAILED} and any(
            value is not None
            for value in (
                mission.preview_url,
                mission.preview_deployment_id,
                mission.preview_attempt,
                mission.preview_patch_digest,
            )
        ):
            try:
                deployment_id = preview_deployment_for_rollback(mission)
                if deployment_id is None:
                    raise RuntimeError("preview deployment identity is missing")
                await services.preview.rollback(deployment_id, approved=True)
            except Exception as exc:
                await append_event(
                    session,
                    mission,
                    event_type="preview.rollback_failed",
                    stage="approval",
                    message=(
                        "Regeneration stopped because the previous preview could not be removed."
                    ),
                    payload={"error": str(exc)[:500]},
                )
                if current == MissionStatus.AWAITING_APPROVAL:
                    await transition_mission(
                        session,
                        mission,
                        MissionStatus.FAILED,
                        progress=mission.progress,
                        current_stage="failed",
                        event_type="mission.rollback_failed_safe",
                        message="Mission failed safe before regeneration.",
                        payload={"retriable": True},
                    )
                await session.commit()
                raise ProblemError(
                    status=502,
                    code="preview_rollback_failed",
                    title="Preview cleanup failed",
                    detail="The previous preview could not be removed; regeneration was stopped.",
                ) from exc
            clear_preview_state(mission)
            await append_event(
                session,
                mission,
                event_type="preview.rolled_back",
                stage="approval",
                message="Previous verified preview was removed before regeneration.",
            )
        if current == MissionStatus.AWAITING_APPROVAL:
            mission.autonomous_started_at = utc_now()
            await transition_mission(
                session,
                mission,
                MissionStatus.PATCHING,
                progress=55,
                current_stage="patch",
                event_type="patch.regeneration_requested",
                message="Human reviewer requested a new patch candidate.",
                payload={"instructions": action.instructions or ""},
            )
        elif current == MissionStatus.FAILED:
            mission.autonomous_started_at = utc_now()
            await transition_mission(
                session,
                mission,
                MissionStatus.PLANNING,
                progress=max(4, mission.progress),
                current_stage="plan",
                event_type="mission.retry_requested",
                message="A safe retry was requested for the failed mission.",
                payload={"instructions": action.instructions or ""},
            )
        elif current in ACTIVE_WORKFLOW_STATUSES:
            return mission_response(mission)
        else:
            raise conflict("invalid_state", f"A {current.value} mission cannot be regenerated.")
        mission.last_regeneration_key = idempotency_key
        metrics = dict(mission.metrics or {})
        metrics["regeneration_count"] = int(metrics.get("regeneration_count", 0)) + 1
        mission.metrics = metrics
        await session.commit()
    if manager.settings.execution_mode == "request":
        await manager.run_to_terminal(mission_id)
    else:
        manager.schedule(mission_id)
    return mission_response(await required_mission(session, mission_id))


@router.post("/{mission_id}/create-pr", response_model=MissionResponse)
async def create_pull_request(
    mission_id: str,
    action: CreatePullRequestAction | None = None,
    manager: MissionTaskManager = Depends(get_manager),
    services: ServiceBundle = Depends(get_services),
    session: AsyncSession = Depends(get_session),
) -> MissionResponse:
    action = action or CreatePullRequestAction()
    async with manager.lock(mission_id):
        mission = await required_mission_for_update(session, mission_id)
        if mission.pull_request_url and MissionStatus(mission.status) == MissionStatus.COMPLETED:
            return mission_response(mission)
        if not mission.allow_pull_request:
            raise forbidden(
                "pull_request_not_allowed",
                "This mission was created without pull-request permission.",
            )
        if not mission.verification or mission.verification.get("passed") is not True:
            raise conflict("verification_required", "A pull request requires passed verification.")
        if not mission.approval or mission.approval.status != "approved":
            raise forbidden("approval_required", "Human approval is required before creating a PR.")
        current = MissionStatus(mission.status)
        raw_commit_sha = (mission.patch or {}).get("commit_sha")
        commit_sha = (
            raw_commit_sha
            if isinstance(raw_commit_sha, str)
            and re.fullmatch(r"[0-9a-fA-F]{7,64}", raw_commit_sha)
            else None
        )
        if current == MissionStatus.FAILED and not commit_sha:
            raise conflict(
                "invalid_state",
                "Only a failed PR publication with a recorded commit can be retried here.",
            )
        if current not in {MissionStatus.AWAITING_APPROVAL, MissionStatus.FAILED}:
            raise conflict("invalid_state", "The mission is not ready to create a pull request.")
        await transition_mission(
            session,
            mission,
            MissionStatus.CREATING_PR,
            progress=98,
            current_stage="pull_request",
            event_type="pull_request.requested",
            message="Creating a draft pull request after persisted human approval.",
        )
        await session.commit()
        branch = str(
            (mission.patch or {}).get(
                "branch",
                f"accessforge/{mission.id[:8]}-attempt-{(mission.patch or {}).get('attempt', 2)}",
            )
        )
        try:
            await services.repository.assert_origin(mission.repository_url)
            if not commit_sha:
                async with manager.repository_lock():
                    commit_sha = await services.repository.finalize(
                        branch,
                        "fix(accessibility): verified AccessForge repair",
                        approved=True,
                    )
                published = await required_mission_for_update(session, mission_id)
                published_patch = dict(published.patch or {})
                published_patch["commit_sha"] = commit_sha
                published.patch = published_patch
                await append_event(
                    session,
                    published,
                    event_type="repository.branch_published",
                    stage="pull_request",
                    message="Verified branch was committed and pushed without force.",
                    payload={"branch": branch, "commit_sha": commit_sha, "force": False},
                )
                await session.commit()
            url = await services.github.create_pull_request(
                mission.repository_url,
                branch=branch,
                title=action.title or f"fix(accessibility): {mission.title}",
                body=(
                    "## AccessForge verified repair\n\n"
                    f"Mission: `{mission.id}`\n\n"
                    "All four verification layers passed. This PR is intentionally draft and "
                    "AccessForge will never merge it automatically."
                ),
                base_branch=action.base_branch,
                approved=True,
            )
        except Exception as exc:
            failed = await required_mission_for_update(session, mission_id)
            await transition_mission(
                session,
                failed,
                MissionStatus.AWAITING_APPROVAL,
                progress=96,
                current_stage="approval",
                event_type="pull_request.failed",
                message=(
                    "Draft pull-request creation failed safely and can be retried; no merge "
                    "was attempted."
                ),
                payload={"error": str(exc)[:500], "retriable": True},
            )
            await session.commit()
            raise ProblemError(
                status=502,
                code="pull_request_failed",
                title="Pull request creation failed",
                detail=str(exc),
            ) from exc
        completed = await required_mission_for_update(session, mission_id)
        patch = dict(completed.patch or {})
        patch["commit_sha"] = str(commit_sha)
        completed.patch = patch
        completed.pull_request_url = url
        await transition_mission(
            session,
            completed,
            MissionStatus.COMPLETED,
            progress=100,
            current_stage="completed",
            event_type="pull_request.created",
            message="Draft pull request created. Automatic merge is not supported.",
            payload={"url": url, "draft": True, "merge": False, "commit_sha": commit_sha},
        )
        await session.commit()
    return mission_response(await required_mission(session, mission_id))


@router.get("/{mission_id}/events", response_model=list[EventResponse])
async def list_events(
    mission_id: str,
    after: int = Query(default=0, ge=0),
    limit: int = Query(default=200, ge=1, le=500),
    session: AsyncSession = Depends(get_session),
) -> list[EventResponse]:
    if not await session.scalar(select(Mission.id).where(Mission.id == mission_id)):
        raise not_found("Mission", mission_id)
    events = list(
        await session.scalars(
            select(Event)
            .where(Event.mission_id == mission_id, Event.sequence > after)
            .order_by(Event.sequence)
            .limit(limit)
        )
    )
    return [EventResponse.model_validate(item) for item in events]


@router.get("/{mission_id}/events/stream", response_class=StreamingResponse)
async def stream_events(
    mission_id: str,
    request: Request,
    after: int = Query(default=0, ge=0),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
) -> StreamingResponse:
    factory = request.app.state.session_factory
    async with factory() as session:
        if not await session.scalar(select(Mission.id).where(Mission.id == mission_id)):
            raise not_found("Mission", mission_id)
    cursor = max(after, int(last_event_id) if last_event_id and last_event_id.isdigit() else 0)

    async def generate() -> AsyncIterator[str]:
        nonlocal cursor
        heartbeat = 0
        try:
            yield "retry: 1500\n\n"
            while True:
                if await request.is_disconnected():
                    return
                async with factory() as event_session:
                    events = list(
                        await event_session.scalars(
                            select(Event)
                            .where(Event.mission_id == mission_id, Event.sequence > cursor)
                            .order_by(Event.sequence)
                            .limit(100)
                        )
                    )
                if events:
                    for event in events:
                        cursor = event.sequence
                        data = EventResponse.model_validate(event).model_dump_json()
                        yield f"id: {event.sequence}\nevent: {event.type}\ndata: {data}\n\n"
                    heartbeat = 0
                else:
                    heartbeat += 1
                    if heartbeat >= 10:
                        yield f": heartbeat {json.dumps({'cursor': cursor})}\n\n"
                        heartbeat = 0
                await asyncio.sleep(1.5)
        except asyncio.CancelledError:
            return

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
