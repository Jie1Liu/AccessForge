from __future__ import annotations

import pytest
import pytest_asyncio
from app.config import Settings
from app.main import create_app
from asgi_lifespan import LifespanManager
from httpx import ASGITransport, AsyncClient


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(
        environment="test",
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'test.db'}",
        auto_create_schema=True,
        demo_mode=True,
        demo_stage_delay=0.001,
        artifact_backend="local",
        artifact_local_dir=str(tmp_path / "artifacts"),
        artifact_bearer_token="test-artifact-token",
        cors_origins=["http://localhost:3000"],
        allow_private_networks=False,
    )


@pytest_asyncio.fixture
async def app(settings: Settings):
    application = create_app(settings)
    async with LifespanManager(application):
        yield application


@pytest_asyncio.fixture
async def client(app):
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as http_client:
        yield http_client


@pytest.fixture
def mission_payload() -> dict[str, object]:
    return {
        "website_url": "https://shop.example.com/checkout",
        "repository_url": "https://github.com/accessforge/benchmark",
        "journey": "Complete checkout using only the keyboard",
        "persona": "keyboard-only user",
        "constraints": ["Do not change the visual design", "Never merge automatically"],
        "allow_pull_request": True,
    }
