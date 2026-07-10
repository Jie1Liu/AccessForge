from __future__ import annotations

import base64
import subprocess
from pathlib import Path

import pytest
from app.services.adapters import (
    LocalGitRepositoryService,
    safe_repository_subprocess_environment,
)


def git(worktree: Path, *args: str) -> None:
    subprocess.run(
        ["git", "-C", str(worktree), *args],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def managed_repository(tmp_path: Path) -> Path:
    worktree = tmp_path / "managed-repository"
    worktree.mkdir()
    git(worktree, "init")
    git(worktree, "config", "user.name", "Fixture")
    git(worktree, "config", "user.email", "fixture@example.com")
    source = worktree / "src" / "App.tsx"
    source.parent.mkdir()
    source.write_text(
        "export const label = 'Before';\n"
        'export const form = <><input id="card-number" data-testid="checkout-card" />'
        '<button className="confirm-icon">Confirm</button></>;\n',
        encoding="utf-8",
    )
    git(worktree, "add", ".")
    git(worktree, "commit", "-m", "initial")
    git(worktree, "remote", "add", "origin", "https://github.com/accessforge/benchmark.git")
    (worktree / ".git" / "accessforge-managed").write_text("managed", encoding="utf-8")
    return worktree


def adapter_for(worktree: Path) -> LocalGitRepositoryService:
    return LocalGitRepositoryService(
        str(worktree),
        ["true"],
        ["src", "app", "pages", "components", "styles", "tests", "public"],
        [".ts", ".tsx", ".js", ".jsx", ".css", ".scss", ".html"],
        ["github.com"],
        "test-github-token",
    )


def test_repository_subprocess_environment_drops_service_secrets(tmp_path, monkeypatch) -> None:
    secrets = {
        "ACCESSFORGE_DATABASE_URL": "postgres://secret",
        "QWEN_API_KEY": "qwen-secret",
        "GITHUB_TOKEN": "github-secret",
        "OSS_ACCESS_KEY_SECRET": "oss-secret",
        "ALIBABA_CLOUD_SECURITY_TOKEN": "ram-token",
        "AWS_SECRET_ACCESS_KEY": "aws-secret",
    }
    for name, value in secrets.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PATH", "relative:/usr/bin::/bin")
    environment = safe_repository_subprocess_environment(tmp_path)
    assert all(name not in environment for name in secrets)
    assert environment["HOME"] == str(tmp_path)
    assert environment["GIT_TERMINAL_PROMPT"] == "0"
    assert environment["PATH"] == "/usr/bin:/bin"


@pytest.mark.asyncio
async def test_repository_origin_and_bounded_source_reads(tmp_path) -> None:
    worktree = managed_repository(tmp_path)
    adapter = adapter_for(worktree)
    with pytest.raises(RuntimeError, match="does not match"):
        await adapter.assert_origin("https://github.com/other/repository")

    await adapter.assert_origin("https://github.com/accessforge/benchmark")
    sources = await adapter.read_sources(["src/App.tsx"])
    assert "card-number" in sources["src/App.tsx"]
    card = await adapter.locate_source("#card-number")
    button = await adapter.locate_source("button.confirm-icon")
    attribute = await adapter.locate_source('[data-testid^="checkout"]')
    assert card["file"] == "src/App.tsx"
    assert card["matched_token"] == "card-number"
    assert button["file"] == "src/App.tsx"
    assert button["matched_token"] == "confirm-icon"
    assert attribute["file"] == "src/App.tsx"
    assert attribute["matched_token"] == "checkout"

    link = worktree / "src" / "Linked.tsx"
    link.symlink_to(worktree / "src" / "App.tsx")
    with pytest.raises(ValueError, match="symlink"):
        await adapter.read_sources(["src/Linked.tsx"])


@pytest.mark.asyncio
async def test_private_git_auth_is_scoped_to_origin_and_disables_redirects(tmp_path) -> None:
    worktree = managed_repository(tmp_path)
    adapter = adapter_for(worktree)
    await adapter.assert_origin("https://github.com/accessforge/benchmark")

    environment = adapter._private_git_environment()
    assert environment["GIT_CONFIG_COUNT"] == "2"
    assert environment["GIT_CONFIG_KEY_0"] == "http.https://github.com/.extraheader"
    scheme, encoded = environment["GIT_CONFIG_VALUE_0"].split()[-2:]
    assert scheme.lower() == "basic"
    assert base64.b64decode(encoded).decode() == "x-access-token:test-github-token"
    assert environment["GIT_CONFIG_KEY_1"] == "http.followRedirects"
    assert environment["GIT_CONFIG_VALUE_1"] == "false"
    assert "test-github-token" not in str(adapter.process_environment)


@pytest.mark.asyncio
async def test_repository_patch_policy_rejects_protected_operations(tmp_path) -> None:
    worktree = managed_repository(tmp_path)
    adapter = adapter_for(worktree)
    await adapter.assert_origin("https://github.com/accessforge/benchmark")
    await adapter.create_branch("accessforge/policy-test", approved=True)

    malicious = [
        """diff --git a/package.json b/package.json
--- a/package.json
+++ b/package.json
@@ -1 +1 @@
-{}
+{"scripts": {}}
""",
        """diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -1 +1 @@
-safe
+unsafe
""",
        """diff --git a/src/App.tsx b/src/App.tsx
old mode 100644
new mode 100755
--- a/src/App.tsx
+++ b/src/App.tsx
@@ -1 +1 @@
-safe
+unsafe
""",
        """diff --git a/src/App.tsx b/src/Renamed.tsx
similarity index 100%
rename from src/App.tsx
rename to src/Renamed.tsx
""",
        """diff --git a/src/App.tsx b/src/App.tsx
GIT binary patch
literal 3
abc
""",
        """diff --git a/src/App.tsx b/../outside.tsx
--- a/src/App.tsx
+++ b/../outside.tsx
@@ -1 +1 @@
-safe
+unsafe
""",
    ]
    for patch in malicious:
        with pytest.raises(ValueError):
            await adapter.apply_patch(patch, approved=True)

    valid = (
        """diff --git a/src/App.tsx b/src/App.tsx
--- a/src/App.tsx
+++ b/src/App.tsx
@@ -1,2 +1,2 @@
-export const label = 'Before';
+export const label = 'After';
"""
        ' export const form = <><input id="card-number" data-testid="checkout-card" />'
        '<button className="confirm-icon">Confirm</button></>;\n'
    )
    stat = await adapter.apply_patch(valid, approved=True)
    assert "src/App.tsx" in stat
