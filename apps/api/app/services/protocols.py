from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol


class AdapterError(RuntimeError):
    """Base error for an external capability."""


class AdapterNotConfiguredError(AdapterError):
    """Raised when a real adapter lacks required configuration."""


class ExternalApprovalRequiredError(AdapterError):
    """Raised before an externally visible write without human approval."""


@dataclass(slots=True)
class BrowserFinding:
    rule_id: str
    fingerprint: str
    title: str
    description: str
    severity: str
    selector: str
    impact: str
    wcag: list[str] = field(default_factory=list)


@dataclass(slots=True)
class BrowserScan:
    page_title: str
    findings: list[BrowserFinding]
    interaction_trace: list[dict[str, Any]]
    accessibility_tree: dict[str, Any]
    screenshot: bytes | None = None
    task_completed: bool = False
    has_successful_assertion: bool = False
    failed_step: dict[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class PreviewDeployment:
    """Provider identity and browser URL for one isolated preview deployment."""

    deployment_id: str
    preview_url: str


@dataclass(frozen=True, slots=True)
class ArtifactDownload:
    """A bounded artifact body whose resources are closed by its iterator."""

    content_length: int
    chunks: AsyncIterator[bytes]


class QwenService(Protocol):
    async def complete(self, messages: list[dict[str, Any]], *, vision: bool = False) -> str: ...


class BrowserScanner(Protocol):
    async def capability_check(self) -> None: ...

    async def scan(
        self,
        url: str,
        journey: str,
        persona: str,
        execution_plan: dict[str, Any] | None = None,
    ) -> BrowserScan: ...


class RepositoryService(Protocol):
    async def assert_origin(self, repository_url: str) -> None: ...

    async def locate_source(
        self, selector: str, visible_text: str | None = None
    ) -> dict[str, Any]: ...

    async def read_sources(self, paths: list[str]) -> dict[str, str]: ...

    async def create_branch(self, name: str, *, approved: bool) -> str: ...

    async def apply_patch(self, patch: str, *, approved: bool) -> str: ...

    async def run_checks(self) -> dict[str, str]: ...

    async def finalize(self, branch: str, message: str, *, approved: bool) -> str: ...

    async def rollback(self, *, approved: bool) -> None: ...


class PreviewDeploymentService(Protocol):
    async def deploy(
        self,
        branch: str,
        *,
        repository_url: str,
        patch: str,
        attempt: int,
        approved: bool,
    ) -> PreviewDeployment: ...

    async def rollback(self, deployment_id: str, *, approved: bool) -> None: ...


class GitHubPullRequestService(Protocol):
    async def create_pull_request(
        self,
        repository_url: str,
        *,
        branch: str,
        title: str,
        body: str,
        base_branch: str | None,
        approved: bool,
    ) -> str: ...


class ArtifactStore(Protocol):
    async def put_bytes(self, key: str, content: bytes, content_type: str) -> str: ...

    async def get_bytes(self, key: str, *, max_bytes: int = 5_000_000) -> bytes: ...

    async def stream_bytes(
        self,
        key: str,
        *,
        max_bytes: int = 5_000_000,
        chunk_size: int = 64 * 1024,
    ) -> ArtifactDownload: ...

    async def signed_url(self, key: str, *, expires_seconds: int = 900) -> str: ...

    def local_path(self, key: str) -> Path | None: ...
