from __future__ import annotations

import ipaddress
from functools import lru_cache
from typing import Literal
from urllib.parse import urlparse

from pydantic import AliasChoices, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="ACCESSFORGE_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        populate_by_name=True,
    )

    app_name: str = "AccessForge API"
    environment: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"
    database_url: str = "sqlite+aiosqlite:///./accessforge.db"
    auto_create_schema: bool = False
    cors_origins: list[str] = ["http://localhost:3000"]
    demo_mode: bool = True
    execution_mode: Literal["in_process", "request"] = "in_process"
    demo_stage_delay: float = Field(default=0.35, ge=0, le=10)
    mission_max_seconds: int = Field(default=900, ge=30, le=3600)
    mission_recovery_stale_seconds: int = Field(default=300, ge=30, le=1800)
    allow_private_networks: bool = False
    api_bearer_token: SecretStr | None = None

    qwen_api_key: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices("QWEN_API_KEY", "ACCESSFORGE_QWEN_API_KEY"),
    )
    qwen_base_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("QWEN_BASE_URL", "ACCESSFORGE_QWEN_BASE_URL"),
    )
    qwen_planner_model: str = Field(
        default="qwen3.7-max",
        validation_alias=AliasChoices("QWEN_PLANNER_MODEL", "ACCESSFORGE_QWEN_PLANNER_MODEL"),
    )
    qwen_vision_model: str = Field(
        default="qwen3.7-plus",
        validation_alias=AliasChoices("QWEN_VISION_MODEL", "ACCESSFORGE_QWEN_VISION_MODEL"),
    )
    qwen_max_tokens: int = Field(default=4096, ge=1, le=8192)
    qwen_max_response_bytes: int = Field(default=262_144, ge=16_384, le=1_048_576)
    qwen_allowed_hosts: list[str] = [
        ".maas.aliyuncs.com",
        "dashscope-us.aliyuncs.com",
    ]

    browser_max_navigation_seconds: float = Field(default=45, ge=5, le=120)
    scanner_command: list[str] = []
    scanner_temp_root: str = "/tmp"
    repository_worktree: str | None = None
    repository_executor: Literal["local", "external"] = "local"
    repository_trusted_local: bool = False
    repository_executor_url: str | None = None
    repository_allowed_roots: list[str] = [
        "src",
        "app",
        "pages",
        "components",
        "styles",
        "tests",
        "public",
    ]
    repository_allowed_extensions: list[str] = [
        ".ts",
        ".tsx",
        ".js",
        ".jsx",
        ".mjs",
        ".css",
        ".scss",
        ".sass",
        ".html",
    ]
    repository_check_commands: list[str] = [
        "npm run lint",
        "npm run typecheck",
        "npm test -- --run",
    ]
    preview_webhook_url: str | None = None
    preview_webhook_allowed_hosts: list[str] = []
    preview_webhook_token: SecretStr | None = None
    github_token: SecretStr | None = None
    github_api_url: str = "https://api.github.com"
    github_api_allowed_hosts: list[str] = ["api.github.com"]
    github_allowed_hosts: list[str] = ["github.com"]
    github_base_branch: str | None = None
    github_api_version: str = "2026-03-10"

    artifact_backend: Literal["local", "s3"] = "local"
    artifact_local_dir: str = "./artifacts"
    artifact_bearer_token: SecretStr | None = None
    s3_endpoint_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("S3_ENDPOINT_URL", "OSS_ENDPOINT"),
    )
    s3_bucket: str | None = Field(
        default=None, validation_alias=AliasChoices("S3_BUCKET", "OSS_BUCKET")
    )
    s3_access_key_id: str | None = Field(
        default=None,
        validation_alias=AliasChoices(
            "S3_ACCESS_KEY_ID",
            "AWS_ACCESS_KEY_ID",
            "OSS_ACCESS_KEY_ID",
            "ALIBABA_CLOUD_ACCESS_KEY_ID",
        ),
    )
    s3_secret_access_key: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices(
            "S3_SECRET_ACCESS_KEY",
            "AWS_SECRET_ACCESS_KEY",
            "OSS_ACCESS_KEY_SECRET",
            "ALIBABA_CLOUD_ACCESS_KEY_SECRET",
        ),
    )
    s3_session_token: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices(
            "S3_SESSION_TOKEN",
            "AWS_SESSION_TOKEN",
            "ALIBABA_CLOUD_SECURITY_TOKEN",
        ),
    )
    s3_region: str = Field(default="auto", validation_alias=AliasChoices("S3_REGION", "OSS_REGION"))
    s3_public_base_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("S3_PUBLIC_BASE_URL", "OSS_PUBLIC_BASE_URL"),
    )
    s3_addressing_style: Literal["auto", "path", "virtual"] = "auto"

    @field_validator("database_url")
    @classmethod
    def normalize_database_driver(cls, value: str) -> str:
        if value.startswith("postgresql://"):
            return value.replace("postgresql://", "postgresql+asyncpg://", 1)
        if value.startswith("postgres://"):
            return value.replace("postgres://", "postgresql+asyncpg://", 1)
        return value

    @field_validator(
        "api_bearer_token",
        "artifact_bearer_token",
        "preview_webhook_token",
        mode="before",
    )
    @classmethod
    def empty_artifact_token_is_unset(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("log_level")
    @classmethod
    def valid_log_level(cls, value: str) -> str:
        normalized = value.upper()
        if normalized not in {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}:
            raise ValueError("invalid log level")
        return normalized

    @model_validator(mode="after")
    def validate_production_safety(self) -> Settings:
        if self.environment == "production" and self.auto_create_schema:
            raise ValueError(
                "ACCESSFORGE_AUTO_CREATE_SCHEMA must be false in production; run Alembic migrations"
            )
        if self.environment == "production" and "*" in self.cors_origins:
            raise ValueError("wildcard CORS origins are forbidden in production")
        if self.environment == "production" and self.allow_private_networks:
            raise ValueError("private-network targets are forbidden in production")
        if self.environment == "production" and self.artifact_bearer_token is None:
            raise ValueError("ACCESSFORGE_ARTIFACT_BEARER_TOKEN is required in production")
        if self.environment == "production" and self.api_bearer_token is None:
            raise ValueError("ACCESSFORGE_API_BEARER_TOKEN is required in production")
        if self.environment == "production" and self.database_url.startswith("sqlite"):
            raise ValueError("production requires PostgreSQL for cross-instance row locking")
        if self.environment == "production":
            assert self.api_bearer_token is not None
            assert self.artifact_bearer_token is not None
            if len(self.api_bearer_token.get_secret_value()) < 32:
                raise ValueError("ACCESSFORGE_API_BEARER_TOKEN must be at least 32 characters")
            if len(self.artifact_bearer_token.get_secret_value()) < 32:
                raise ValueError("ACCESSFORGE_ARTIFACT_BEARER_TOKEN must be at least 32 characters")
            if self.qwen_base_url:
                validate_secret_endpoint(
                    self.qwen_base_url, self.qwen_allowed_hosts, "QWEN_BASE_URL"
                )
            validate_secret_endpoint(
                self.github_api_url,
                self.github_api_allowed_hosts,
                "ACCESSFORGE_GITHUB_API_URL",
            )
            if self.preview_webhook_url:
                validate_secret_endpoint(
                    self.preview_webhook_url,
                    self.preview_webhook_allowed_hosts,
                    "ACCESSFORGE_PREVIEW_WEBHOOK_URL",
                )
            if self.execution_mode != "request":
                raise ValueError("production requires ACCESSFORGE_EXECUTION_MODE=request")
            if (
                not self.demo_mode
                and self.repository_executor == "local"
                and not self.repository_trusted_local
            ):
                raise ValueError(
                    "real production local repository execution requires "
                    "ACCESSFORGE_REPOSITORY_TRUSTED_LOCAL=true"
                )
            if not self.demo_mode and self.preview_webhook_token is None:
                raise ValueError(
                    "real mode requires ACCESSFORGE_PREVIEW_WEBHOOK_TOKEN for authenticated "
                    "preview deploy and rollback requests"
                )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


def validate_secret_endpoint(value: str, allowed_hosts: list[str], name: str) -> None:
    parsed = urlparse(value)
    host = (parsed.hostname or "").lower()
    if (
        parsed.scheme != "https"
        or not host
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(f"{name} must be an absolute credential-free HTTPS URL")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None
    if address is not None and not address.is_global:
        raise ValueError(f"{name} must not target a private or metadata address")
    if host in {"localhost", "metadata.google.internal"} or host.endswith(
        (".localhost", ".local", ".internal")
    ):
        raise ValueError(f"{name} must not target a private or metadata host")
    allowed = any(
        host == rule.lower() or (rule.startswith(".") and host.endswith(rule.lower()))
        for rule in allowed_hosts
    )
    if not allowed:
        raise ValueError(f"{name} host is not in its explicit allowlist")
