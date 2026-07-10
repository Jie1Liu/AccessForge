from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utc_now() -> datetime:
    return datetime.now(UTC)


def new_id() -> str:
    return str(uuid.uuid4())


class Base(DeclarativeBase):
    pass


class Mission(Base):
    __tablename__ = "missions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    title: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(32), default="draft", index=True)
    progress: Mapped[int] = mapped_column(Integer, default=0)
    event_sequence: Mapped[int] = mapped_column(Integer, default=0)
    current_stage: Mapped[str] = mapped_column(String(100), default="draft")
    website_url: Mapped[str] = mapped_column(Text)
    repository_url: Mapped[str] = mapped_column(Text)
    journey: Mapped[str] = mapped_column(Text)
    persona: Mapped[str] = mapped_column(String(160))
    constraints: Mapped[list[str]] = mapped_column(JSON, default=list)
    allow_pull_request: Mapped[bool] = mapped_column(Boolean, default=False)
    preview_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    preview_deployment_id: Mapped[str | None] = mapped_column(String(300), nullable=True)
    preview_attempt: Mapped[int | None] = mapped_column(Integer, nullable=True)
    preview_patch_digest: Mapped[str | None] = mapped_column(String(64), nullable=True)
    pull_request_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    patch: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    verification: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    execution_plan: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    metrics: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    idempotency_key: Mapped[str | None] = mapped_column(String(200), unique=True, nullable=True)
    last_regeneration_key: Mapped[str | None] = mapped_column(String(200), nullable=True)
    autonomous_started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    issues: Mapped[list[Issue]] = relationship(
        back_populates="mission", cascade="all, delete-orphan", lazy="selectin"
    )
    events: Mapped[list[Event]] = relationship(
        back_populates="mission",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="Event.sequence",
    )
    evidences: Mapped[list[Evidence]] = relationship(
        back_populates="mission", cascade="all, delete-orphan", lazy="selectin"
    )
    approval: Mapped[Approval | None] = relationship(
        back_populates="mission", cascade="all, delete-orphan", lazy="selectin", uselist=False
    )

    __table_args__ = (Index("ix_missions_created_at", "created_at"),)


class Issue(Base):
    __tablename__ = "issues"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    mission_id: Mapped[str] = mapped_column(
        ForeignKey("missions.id", ondelete="CASCADE"), index=True
    )
    rule_id: Mapped[str] = mapped_column(String(100))
    fingerprint: Mapped[str] = mapped_column(String(180))
    title: Mapped[str] = mapped_column(String(240))
    description: Mapped[str] = mapped_column(Text)
    severity: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(32), default="open")
    selector: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_file: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_lines: Mapped[str | None] = mapped_column(String(50), nullable=True)
    user_impact: Mapped[str] = mapped_column(Text)
    wcag: Mapped[list[str]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    mission: Mapped[Mission] = relationship(back_populates="issues")
    evidences: Mapped[list[Evidence]] = relationship(back_populates="issue", lazy="selectin")

    __table_args__ = (
        UniqueConstraint("mission_id", "fingerprint", name="uq_issue_mission_fingerprint"),
    )


class Evidence(Base):
    __tablename__ = "evidence"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    mission_id: Mapped[str] = mapped_column(
        ForeignKey("missions.id", ondelete="CASCADE"), index=True
    )
    issue_id: Mapped[str | None] = mapped_column(
        ForeignKey("issues.id", ondelete="SET NULL"), nullable=True, index=True
    )
    kind: Mapped[str] = mapped_column(String(50))
    title: Mapped[str] = mapped_column(String(240))
    content: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    before_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    after_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    mission: Mapped[Mission] = relationship(back_populates="evidences")
    issue: Mapped[Issue | None] = relationship(back_populates="evidences")


class Event(Base):
    __tablename__ = "events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mission_id: Mapped[str] = mapped_column(
        ForeignKey("missions.id", ondelete="CASCADE"), index=True
    )
    sequence: Mapped[int] = mapped_column(Integer)
    type: Mapped[str] = mapped_column(String(100), index=True)
    stage: Mapped[str] = mapped_column(String(50))
    message: Mapped[str] = mapped_column(Text)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    mission: Mapped[Mission] = relationship(back_populates="events")

    __table_args__ = (UniqueConstraint("mission_id", "sequence", name="uq_event_mission_sequence"),)


class Approval(Base):
    __tablename__ = "approvals"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    mission_id: Mapped[str] = mapped_column(
        ForeignKey("missions.id", ondelete="CASCADE"), unique=True, index=True
    )
    status: Mapped[str] = mapped_column(String(32), default="pending")
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor: Mapped[str | None] = mapped_column(String(200), nullable=True)

    mission: Mapped[Mission] = relationship(back_populates="approval")
