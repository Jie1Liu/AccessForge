from __future__ import annotations

import logging
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import __version__
from app.api.health import router as root_health_router
from app.api.router import api_router
from app.config import Settings, get_settings
from app.database import create_engine_and_session, create_schema
from app.errors import ProblemError
from app.logging import configure_logging
from app.orchestrator import MissionTaskManager
from app.services.adapters import build_services
from app.services.artifacts import build_artifact_store

logger = logging.getLogger(__name__)


def problem_response(request: Request, error: ProblemError) -> JSONResponse:
    return JSONResponse(
        status_code=error.status,
        media_type="application/problem+json",
        content={
            "type": f"https://accessforge.dev/problems/{error.code}",
            "title": error.title,
            "status": error.status,
            "detail": error.detail,
            "instance": request.url.path,
            "code": error.code,
        },
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine, session_factory = create_engine_and_session(settings.database_url)
        if settings.auto_create_schema:
            await create_schema(engine)
        services = build_services(settings)
        await services.browser.capability_check()
        artifacts = build_artifact_store(settings)
        manager = MissionTaskManager(session_factory, services, artifacts, settings)
        app.state.settings = settings
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.services = services
        app.state.artifacts = artifacts
        app.state.mission_manager = manager
        await manager.recover()
        logger.info(
            "application_started",
            extra={
                "environment": settings.environment,
                "demo_mode": settings.demo_mode,
                "database_driver": settings.database_url.split(":", 1)[0],
                "artifact_backend": settings.artifact_backend,
            },
        )
        try:
            yield
        finally:
            await manager.shutdown()
            await engine.dispose()
            logger.info("application_stopped")

    app = FastAPI(
        title=settings.app_name,
        version=__version__,
        description=(
            "Persistent orchestration API for discovering, repairing and proving accessibility "
            "barrier fixes. External publication is gated by human approval."
        ),
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "Last-Event-ID"],
        expose_headers=["X-Request-ID"],
    )

    @app.middleware("http")
    async def request_context(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = request.headers.get("X-Request-ID", "")
        if not request_id or len(request_id) > 100:
            request_id = str(uuid.uuid4())
        request.state.request_id = request_id
        started = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - started) * 1000, 2)
        logger.info(
            "request_completed",
            extra={
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": duration_ms,
            },
        )
        response.headers["X-Request-ID"] = request_id
        return response

    @app.exception_handler(ProblemError)
    async def handle_problem(request: Request, error: ProblemError) -> JSONResponse:
        return problem_response(request, error)

    @app.exception_handler(RequestValidationError)
    async def handle_validation(request: Request, error: RequestValidationError) -> JSONResponse:
        details = "; ".join(
            f"{'.'.join(str(item) for item in issue['loc'])}: {issue['msg']}"
            for issue in error.errors()
        )
        return problem_response(
            request,
            ProblemError(
                status=422,
                code="validation_error",
                title="Request validation failed",
                detail=details,
            ),
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http(request: Request, error: StarletteHTTPException) -> JSONResponse:
        return problem_response(
            request,
            ProblemError(
                status=error.status_code,
                code="http_error",
                title="HTTP request failed",
                detail=str(error.detail),
            ),
        )

    @app.exception_handler(Exception)
    async def handle_unexpected(request: Request, error: Exception) -> JSONResponse:
        logger.exception(
            "unhandled_request_error",
            extra={
                "request_id": getattr(request.state, "request_id", "unknown"),
                "method": request.method,
                "path": request.url.path,
            },
        )
        return problem_response(
            request,
            ProblemError(
                status=500,
                code="internal_error",
                title="Internal server error",
                detail="The request could not be completed. Refer to the request ID in logs.",
            ),
        )

    app.include_router(root_health_router)
    app.include_router(api_router)
    return app


app = create_app()
