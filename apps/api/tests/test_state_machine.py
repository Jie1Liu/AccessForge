from __future__ import annotations

import pytest
from app.config import Settings
from app.state_machine import InvalidTransitionError, MissionStatus, ensure_transition
from pydantic import ValidationError

API_TOKEN = "a" * 32
ARTIFACT_TOKEN = "b" * 32


@pytest.mark.parametrize(
    ("source", "target"),
    [
        (MissionStatus.DRAFT, MissionStatus.PLANNING),
        (MissionStatus.PATCHING, MissionStatus.DEPLOYING),
        (MissionStatus.DEPLOYING, MissionStatus.VERIFYING),
        (MissionStatus.VERIFYING, MissionStatus.PATCHING),
        (MissionStatus.VERIFYING, MissionStatus.AWAITING_APPROVAL),
        (MissionStatus.AWAITING_APPROVAL, MissionStatus.CREATING_PR),
        (MissionStatus.CREATING_PR, MissionStatus.COMPLETED),
        (MissionStatus.CREATING_PR, MissionStatus.AWAITING_APPROVAL),
        (MissionStatus.FAILED, MissionStatus.CREATING_PR),
    ],
)
def test_valid_transitions(source: MissionStatus, target: MissionStatus) -> None:
    ensure_transition(source, target)


@pytest.mark.parametrize(
    ("source", "target"),
    [
        (MissionStatus.DRAFT, MissionStatus.COMPLETED),
        (MissionStatus.EXPLORING, MissionStatus.CREATING_PR),
        (MissionStatus.PATCHING, MissionStatus.AWAITING_APPROVAL),
        (MissionStatus.COMPLETED, MissionStatus.PLANNING),
        (MissionStatus.CANCELLED, MissionStatus.PATCHING),
    ],
)
def test_invalid_transitions_are_rejected(source: MissionStatus, target: MissionStatus) -> None:
    with pytest.raises(InvalidTransitionError):
        ensure_transition(source, target)


def test_production_refuses_schema_autocreate() -> None:
    with pytest.raises(ValidationError, match="Alembic"):
        Settings(
            environment="production",
            auto_create_schema=True,
            artifact_bearer_token="production-test-token",
            api_bearer_token="production-api-token",
        )


def test_production_refuses_wildcard_cors() -> None:
    with pytest.raises(ValidationError, match="wildcard CORS"):
        Settings(
            environment="production",
            cors_origins=["*"],
            artifact_bearer_token="production-test-token",
            api_bearer_token="production-api-token",
        )


def test_production_refuses_private_network_targets() -> None:
    with pytest.raises(ValidationError, match="private-network"):
        Settings(
            environment="production",
            allow_private_networks=True,
            artifact_bearer_token="production-test-token",
            api_bearer_token="production-api-token",
        )


def test_production_requires_artifact_authentication() -> None:
    with pytest.raises(ValidationError, match="ARTIFACT_BEARER_TOKEN"):
        Settings(environment="production")


def test_production_requires_api_authentication() -> None:
    with pytest.raises(ValidationError, match="API_BEARER_TOKEN"):
        Settings(environment="production", artifact_bearer_token="artifact-token")


def test_production_requires_postgres_for_cross_instance_locks() -> None:
    with pytest.raises(ValidationError, match="PostgreSQL"):
        Settings(
            environment="production",
            artifact_bearer_token=ARTIFACT_TOKEN,
            api_bearer_token=API_TOKEN,
        )


def test_production_requires_request_execution_mode() -> None:
    with pytest.raises(ValidationError, match="EXECUTION_MODE=request"):
        Settings(
            environment="production",
            database_url="postgresql+asyncpg://user:pass@db.example/accessforge",
            artifact_bearer_token=ARTIFACT_TOKEN,
            api_bearer_token=API_TOKEN,
        )


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        (
            {
                "qwen_base_url": "http://workspace.ap-southeast-1.maas.aliyuncs.com/v1",
            },
            "QWEN_BASE_URL",
        ),
        (
            {"github_api_url": "https://api.github.com?token=bad"},
            "GITHUB_API_URL",
        ),
        (
            {
                "preview_webhook_url": "https://169.254.169.254/deploy",
                "preview_webhook_allowed_hosts": ["169.254.169.254"],
            },
            "PREVIEW_WEBHOOK_URL",
        ),
    ],
)
def test_production_rejects_unsafe_secret_endpoints(
    overrides: dict[str, object], message: str
) -> None:
    with pytest.raises(ValidationError, match=message):
        Settings(
            environment="production",
            execution_mode="request",
            database_url="postgresql+asyncpg://user:pass@db.example/accessforge",
            artifact_bearer_token=ARTIFACT_TOKEN,
            api_bearer_token=API_TOKEN,
            **overrides,
        )


def test_production_accepts_allowlisted_https_service_endpoints() -> None:
    settings = Settings(
        environment="production",
        execution_mode="request",
        database_url="postgresql+asyncpg://user:pass@db.example/accessforge",
        artifact_bearer_token=ARTIFACT_TOKEN,
        api_bearer_token=API_TOKEN,
        qwen_base_url=("https://workspace.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1"),
        preview_webhook_url="https://preview.example.com/deploy",
        preview_webhook_allowed_hosts=["preview.example.com"],
    )
    assert settings.execution_mode == "request"

    us_settings = Settings(
        environment="production",
        execution_mode="request",
        database_url="postgresql+asyncpg://user:pass@db.example/accessforge",
        artifact_bearer_token=ARTIFACT_TOKEN,
        api_bearer_token=API_TOKEN,
        qwen_base_url="https://dashscope-us.aliyuncs.com/compatible-mode/v1",
    )
    assert us_settings.qwen_base_url == ("https://dashscope-us.aliyuncs.com/compatible-mode/v1")


def test_real_production_requires_explicit_trusted_local_repository_opt_in() -> None:
    with pytest.raises(ValidationError, match="REPOSITORY_TRUSTED_LOCAL"):
        Settings(
            environment="production",
            demo_mode=False,
            execution_mode="request",
            database_url="postgresql+asyncpg://user:pass@db.example/accessforge",
            artifact_bearer_token=ARTIFACT_TOKEN,
            api_bearer_token=API_TOKEN,
        )


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"api_bearer_token": "short"}, "API_BEARER_TOKEN"),
        ({"artifact_bearer_token": "short"}, "ARTIFACT_BEARER_TOKEN"),
    ],
)
def test_production_rejects_short_bearer_tokens(overrides: dict[str, object], message: str) -> None:
    values: dict[str, object] = {
        "environment": "production",
        "execution_mode": "request",
        "database_url": "postgresql+asyncpg://user:pass@db.example/accessforge",
        "artifact_bearer_token": ARTIFACT_TOKEN,
        "api_bearer_token": API_TOKEN,
    }
    values.update(overrides)
    with pytest.raises(ValidationError, match=message):
        Settings(**values)


def test_alibaba_fc_temporary_credentials_are_supported(monkeypatch) -> None:
    monkeypatch.setenv("ALIBABA_CLOUD_ACCESS_KEY_ID", "temporary-key")
    monkeypatch.setenv("ALIBABA_CLOUD_ACCESS_KEY_SECRET", "temporary-secret")
    monkeypatch.setenv("ALIBABA_CLOUD_SECURITY_TOKEN", "temporary-token")
    settings = Settings(_env_file=None, s3_addressing_style="virtual")
    assert settings.s3_access_key_id == "temporary-key"
    assert settings.s3_secret_access_key is not None
    assert settings.s3_secret_access_key.get_secret_value() == "temporary-secret"
    assert settings.s3_session_token is not None
    assert settings.s3_session_token.get_secret_value() == "temporary-token"
    assert settings.s3_addressing_style == "virtual"


def test_qwen_token_limit_is_bounded() -> None:
    with pytest.raises(ValidationError):
        Settings(qwen_max_tokens=8193)


def test_provider_secrets_are_masked_in_settings_repr() -> None:
    settings = Settings(
        qwen_api_key="qwen-super-secret",
        github_token="github-super-secret",
        s3_secret_access_key="s3-super-secret",
        s3_session_token="session-super-secret",
    )
    rendered = repr(settings)
    assert "qwen-super-secret" not in rendered
    assert "github-super-secret" not in rendered
    assert "s3-super-secret" not in rendered
    assert "session-super-secret" not in rendered
