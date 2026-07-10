from __future__ import annotations

from collections.abc import AsyncIterator
from typing import cast

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.database import SessionFactory
from app.orchestrator import MissionTaskManager
from app.services.adapters import ServiceBundle
from app.services.protocols import ArtifactStore


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    factory: SessionFactory = request.app.state.session_factory
    async with factory() as session:
        yield session


def get_settings_from_app(request: Request) -> Settings:
    return cast(Settings, request.app.state.settings)


def get_manager(request: Request) -> MissionTaskManager:
    return cast(MissionTaskManager, request.app.state.mission_manager)


def get_services(request: Request) -> ServiceBundle:
    return cast(ServiceBundle, request.app.state.services)


def get_artifact_store(request: Request) -> ArtifactStore:
    return cast(ArtifactStore, request.app.state.artifacts)
