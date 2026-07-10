from __future__ import annotations

from enum import StrEnum


class MissionStatus(StrEnum):
    DRAFT = "draft"
    PLANNING = "planning"
    EXPLORING = "exploring"
    DETECTING = "detecting"
    DIAGNOSING = "diagnosing"
    PATCHING = "patching"
    DEPLOYING = "deploying"
    VERIFYING = "verifying"
    AWAITING_APPROVAL = "awaiting_approval"
    CREATING_PR = "creating_pr"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


TERMINAL_STATUSES = {
    MissionStatus.COMPLETED,
    MissionStatus.FAILED,
    MissionStatus.CANCELLED,
}

ALLOWED_TRANSITIONS: dict[MissionStatus, frozenset[MissionStatus]] = {
    MissionStatus.DRAFT: frozenset({MissionStatus.PLANNING, MissionStatus.CANCELLED}),
    MissionStatus.PLANNING: frozenset(
        {MissionStatus.EXPLORING, MissionStatus.FAILED, MissionStatus.CANCELLED}
    ),
    MissionStatus.EXPLORING: frozenset(
        {MissionStatus.DETECTING, MissionStatus.FAILED, MissionStatus.CANCELLED}
    ),
    MissionStatus.DETECTING: frozenset(
        {MissionStatus.DIAGNOSING, MissionStatus.FAILED, MissionStatus.CANCELLED}
    ),
    MissionStatus.DIAGNOSING: frozenset(
        {MissionStatus.PATCHING, MissionStatus.FAILED, MissionStatus.CANCELLED}
    ),
    MissionStatus.PATCHING: frozenset(
        {MissionStatus.DEPLOYING, MissionStatus.FAILED, MissionStatus.CANCELLED}
    ),
    MissionStatus.DEPLOYING: frozenset(
        {MissionStatus.VERIFYING, MissionStatus.FAILED, MissionStatus.CANCELLED}
    ),
    MissionStatus.VERIFYING: frozenset(
        {
            MissionStatus.PATCHING,
            MissionStatus.AWAITING_APPROVAL,
            MissionStatus.FAILED,
            MissionStatus.CANCELLED,
        }
    ),
    MissionStatus.AWAITING_APPROVAL: frozenset(
        {
            MissionStatus.PATCHING,
            MissionStatus.CREATING_PR,
            MissionStatus.COMPLETED,
            MissionStatus.FAILED,
            MissionStatus.CANCELLED,
        }
    ),
    MissionStatus.CREATING_PR: frozenset(
        {
            MissionStatus.AWAITING_APPROVAL,
            MissionStatus.COMPLETED,
            MissionStatus.FAILED,
            MissionStatus.CANCELLED,
        }
    ),
    MissionStatus.FAILED: frozenset(
        {MissionStatus.PLANNING, MissionStatus.CREATING_PR, MissionStatus.CANCELLED}
    ),
    MissionStatus.COMPLETED: frozenset(),
    MissionStatus.CANCELLED: frozenset(),
}


class InvalidTransitionError(ValueError):
    def __init__(self, source: MissionStatus | str, target: MissionStatus | str) -> None:
        self.source = MissionStatus(source)
        self.target = MissionStatus(target)
        super().__init__(f"illegal mission transition: {self.source.value} -> {self.target.value}")


def ensure_transition(source: MissionStatus | str, target: MissionStatus | str) -> None:
    source_status = MissionStatus(source)
    target_status = MissionStatus(target)
    if target_status not in ALLOWED_TRANSITIONS[source_status]:
        raise InvalidTransitionError(source_status, target_status)
