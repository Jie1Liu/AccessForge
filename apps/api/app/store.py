from __future__ import annotations

from typing import cast

from sqlalchemy import Select, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Event, Mission
from app.state_machine import MissionStatus, ensure_transition


def mission_query() -> Select[tuple[Mission]]:
    return select(Mission).options(
        selectinload(Mission.issues),
        selectinload(Mission.events),
        selectinload(Mission.evidences),
        selectinload(Mission.approval),
    )


async def load_mission(session: AsyncSession, mission_id: str) -> Mission | None:
    return cast(
        Mission | None,
        await session.scalar(
            mission_query()
            .where(Mission.id == mission_id)
            .execution_options(populate_existing=True)
        ),
    )


async def load_mission_for_update(session: AsyncSession, mission_id: str) -> Mission | None:
    """Load and lock one mission for a serialized state mutation.

    PostgreSQL holds the row lock until transaction end. SQLite ignores FOR UPDATE and is
    intentionally supported only for single-process development/testing.
    """
    return cast(
        Mission | None,
        await session.scalar(
            mission_query()
            .where(Mission.id == mission_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ),
    )


async def append_event(
    session: AsyncSession,
    mission: Mission,
    *,
    event_type: str,
    message: str,
    payload: dict[str, object] | None = None,
    stage: str | None = None,
) -> Event:
    sequence = await session.scalar(
        update(Mission)
        .where(Mission.id == mission.id)
        .values(event_sequence=Mission.event_sequence + 1)
        .returning(Mission.event_sequence)
    )
    if sequence is None:
        raise RuntimeError("mission disappeared while appending an event")
    event = Event(
        mission_id=mission.id,
        sequence=int(sequence),
        type=event_type,
        stage=stage or mission.current_stage,
        message=message,
        payload=payload or {},
    )
    session.add(event)
    return event


async def transition_mission(
    session: AsyncSession,
    mission: Mission,
    target: MissionStatus,
    *,
    progress: int,
    current_stage: str,
    message: str,
    event_type: str = "mission.transitioned",
    payload: dict[str, object] | None = None,
) -> None:
    ensure_transition(mission.status, target)
    previous = mission.status
    mission.status = target.value
    mission.progress = max(0, min(progress, 100))
    mission.current_stage = current_stage
    details: dict[str, object] = {"from": previous, "to": target.value}
    details.update(payload or {})
    await append_event(
        session,
        mission,
        event_type=event_type,
        stage=current_stage,
        message=message,
        payload=details,
    )
