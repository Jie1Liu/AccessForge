from __future__ import annotations

# ruff: noqa: B008 -- FastAPI dependency markers are intentionally evaluated at definition time.
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app import __version__
from app.api.dependencies import get_session, get_settings_from_app
from app.config import Settings
from app.errors import ProblemError
from app.schemas import HealthResponse

router = APIRouter(tags=["system"])


@router.get("/health", response_model=HealthResponse)
async def health(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings_from_app),
) -> HealthResponse:
    try:
        await session.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return HealthResponse(
            status="degraded",
            service=settings.app_name,
            version=__version__,
            database="unavailable",
            environment=settings.environment,
        )
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=__version__,
        database="ok",
        environment=settings.environment,
    )


@router.get("/ready", response_model=HealthResponse)
async def readiness(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings_from_app),
) -> HealthResponse:
    try:
        await session.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        raise ProblemError(
            status=503,
            code="not_ready",
            title="Service is not ready",
            detail="The database readiness check failed.",
        ) from exc
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=__version__,
        database="ok",
        environment=settings.environment,
    )
