from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import AnyHttpUrl, BaseModel, ConfigDict, Field, field_validator

from app.models import Mission
from app.state_machine import MissionStatus


class MissionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    website_url: AnyHttpUrl
    repository_url: AnyHttpUrl
    journey: str = Field(min_length=3, max_length=4000)
    persona: str = Field(min_length=2, max_length=160)
    constraints: list[str] = Field(default_factory=list, max_length=20)
    allow_pull_request: bool = False

    @field_validator("constraints")
    @classmethod
    def clean_constraints(cls, value: list[str]) -> list[str]:
        cleaned = [item.strip() for item in value if item.strip()]
        if any(len(item) > 500 for item in cleaned):
            raise ValueError("each constraint must be at most 500 characters")
        return cleaned


class IssueResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    rule_id: str
    fingerprint: str
    title: str
    description: str
    severity: str
    status: str
    selector: str | None
    source_file: str | None
    source_lines: str | None
    user_impact: str
    wcag: list[str]
    created_at: datetime


class EventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sequence: int
    type: str
    stage: str
    message: str
    payload: dict[str, Any]
    created_at: datetime


class EvidenceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    issue_id: str | None
    kind: str
    title: str
    content: dict[str, Any]
    before_url: str | None
    after_url: str | None
    created_at: datetime


class ApprovalResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    status: str
    requested_at: datetime
    resolved_at: datetime | None
    note: str | None
    actor: str | None


class MissionResponse(BaseModel):
    id: str
    title: str
    status: MissionStatus
    progress: int
    created_at: datetime
    updated_at: datetime
    autonomous_started_at: datetime | None
    website_url: str
    repository_url: str
    journey: str
    persona: str
    constraints: list[str]
    allow_pull_request: bool
    current_stage: str
    issues: list[IssueResponse]
    events: list[EventResponse]
    evidence_packs: list[EvidenceResponse]
    patch: dict[str, Any] | None
    verification: dict[str, Any] | None
    execution_plan: dict[str, Any] | None
    approval: ApprovalResponse | None
    preview_url: str | None
    pull_request_url: str | None
    metrics: dict[str, Any]


class ApprovalAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=2000)
    actor: str | None = Field(default="human-reviewer", max_length=200)


class RegenerateAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instructions: str | None = Field(default=None, max_length=4000)


class CreatePullRequestAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=3, max_length=200)
    base_branch: str | None = Field(default=None, min_length=1, max_length=120)

    @field_validator("base_branch")
    @classmethod
    def safe_base_branch(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if ".." in value or any(
            character not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._/-"
            for character in value
        ):
            raise ValueError("base_branch contains unsafe characters")
        return value


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    version: str
    database: Literal["ok", "unavailable"]
    environment: str


class ProblemDetail(BaseModel):
    type: str
    title: str
    status: int
    detail: str
    instance: str
    code: str


def mission_response(mission: Mission) -> MissionResponse:
    return MissionResponse(
        id=mission.id,
        title=mission.title,
        status=MissionStatus(mission.status),
        progress=mission.progress,
        created_at=mission.created_at,
        updated_at=mission.updated_at,
        autonomous_started_at=mission.autonomous_started_at,
        website_url=mission.website_url,
        repository_url=mission.repository_url,
        journey=mission.journey,
        persona=mission.persona,
        constraints=list(mission.constraints or []),
        allow_pull_request=mission.allow_pull_request,
        current_stage=mission.current_stage,
        issues=[IssueResponse.model_validate(item) for item in mission.issues],
        events=[EventResponse.model_validate(item) for item in mission.events],
        evidence_packs=[EvidenceResponse.model_validate(item) for item in mission.evidences],
        patch=mission.patch,
        verification=mission.verification,
        execution_plan=mission.execution_plan,
        approval=(ApprovalResponse.model_validate(mission.approval) if mission.approval else None),
        preview_url=mission.preview_url,
        pull_request_url=mission.pull_request_url,
        metrics=dict(mission.metrics or {}),
    )
