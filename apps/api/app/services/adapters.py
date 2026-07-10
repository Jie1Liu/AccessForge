from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import re
import shlex
import shutil
import tempfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import quote, urlparse

import httpx

from app.config import Settings, validate_secret_endpoint
from app.security import validate_external_url
from app.services.protocols import (
    AdapterNotConfiguredError,
    BrowserFinding,
    BrowserScan,
    BrowserScanner,
    ExternalApprovalRequiredError,
    PreviewDeployment,
    PreviewDeploymentService,
    QwenService,
    RepositoryService,
)
from app.services.protocols import (
    GitHubPullRequestService as GitHubPullRequestServiceProtocol,
)


def require_approval(approved: bool, operation: str) -> None:
    if not approved:
        raise ExternalApprovalRequiredError(
            f"Human approval is required before external write: {operation}."
        )


class DemoQwenService:
    async def complete(self, messages: list[dict[str, Any]], *, vision: bool = False) -> str:
        del messages, vision
        return json.dumps(
            {
                "goal": "Complete checkout with keyboard only",
                "success_condition": "Order confirmation is reached",
                "risk": "low",
            }
        )


class QwenOpenAICompatibleService:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if not settings.qwen_api_key or not settings.qwen_base_url:
            raise AdapterNotConfiguredError(
                "Qwen is not configured; set QWEN_API_KEY and the workspace-specific QWEN_BASE_URL."
            )
        validate_secret_endpoint(
            settings.qwen_base_url,
            settings.qwen_allowed_hosts,
            "QWEN_BASE_URL",
        )
        self.api_key = settings.qwen_api_key.get_secret_value()
        self.base_url = settings.qwen_base_url.rstrip("/")
        self.planner_model = settings.qwen_planner_model
        self.vision_model = settings.qwen_vision_model
        self.max_tokens = settings.qwen_max_tokens
        self.max_response_bytes = settings.qwen_max_response_bytes
        self.transport = transport

    async def _post_bounded(
        self, client: httpx.AsyncClient, payload: dict[str, Any]
    ) -> httpx.Response:
        request = client.build_request(
            "POST",
            f"{self.base_url}/chat/completions",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json=payload,
        )
        streamed = await client.send(request, stream=True)
        body = bytearray()
        try:
            async for chunk in streamed.aiter_bytes():
                body.extend(chunk)
                if len(body) > self.max_response_bytes:
                    raise RuntimeError("Qwen response exceeded the configured byte limit")
        finally:
            await streamed.aclose()
        return httpx.Response(
            streamed.status_code,
            headers=streamed.headers,
            content=bytes(body),
            request=request,
        )

    async def complete(self, messages: list[dict[str, Any]], *, vision: bool = False) -> str:
        async with httpx.AsyncClient(timeout=httpx.Timeout(90), transport=self.transport) as client:
            response: httpx.Response | None = None
            for attempt in range(3):
                try:
                    response = await self._post_bounded(
                        client,
                        {
                            "model": self.vision_model if vision else self.planner_model,
                            "messages": messages,
                            "temperature": 0.1,
                            "max_tokens": self.max_tokens,
                        },
                    )
                except httpx.TransportError as exc:
                    if attempt == 2:
                        raise RuntimeError(
                            f"Qwen transport failed after 3 attempts: {type(exc).__name__}"
                        ) from exc
                    await asyncio.sleep(min(0.5 * (2**attempt), 10.0))
                    continue
                retryable = response.status_code in {408, 429} or response.status_code >= 500
                if not retryable or attempt == 2:
                    break
                retry_after = response.headers.get("Retry-After")
                try:
                    delay = float(retry_after) if retry_after is not None else 0.5 * (2**attempt)
                except ValueError:
                    delay = 0.5 * (2**attempt)
                await asyncio.sleep(min(max(delay, 0.0), 10.0))
        if response is None:
            raise RuntimeError("Qwen request produced no response")
        if response.is_error:
            raise RuntimeError(
                f"Qwen request failed with HTTP {response.status_code}: {response.text[:300]}"
            )
        data = response.json()
        if not isinstance(data, dict) or not isinstance(data.get("choices"), list):
            raise RuntimeError("Qwen response has an invalid top-level schema")
        choices = data["choices"]
        if not choices or len(choices) > 8:
            raise RuntimeError("Qwen response has an invalid choices field")
        first = choices[0]
        message = first.get("message") if isinstance(first, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str) or len(content.encode()) > self.max_response_bytes:
            raise RuntimeError("Qwen response content is missing or oversized")
        return content


class DemoBrowserScanner:
    async def capability_check(self) -> None:
        return None

    async def scan(
        self,
        url: str,
        journey: str,
        persona: str,
        execution_plan: dict[str, Any] | None = None,
    ) -> BrowserScan:
        del url, journey, persona, execution_plan
        return BrowserScan(
            page_title="Checkout — AccessForge Benchmark",
            findings=[
                BrowserFinding(
                    rule_id="focus-trap",
                    fingerprint="focus-trap:#shipping-address-modal",
                    title="Keyboard focus cannot leave shipping address modal",
                    description=(
                        "Twelve Tab key presses cycle inside the dialog and closing it does not "
                        "restore focus to the trigger."
                    ),
                    severity="critical",
                    selector="#shipping-address-modal",
                    impact="A keyboard-only shopper cannot continue to payment.",
                    wcag=["2.1.2", "2.4.3"],
                ),
                BrowserFinding(
                    rule_id="label",
                    fingerprint="label:#card-number",
                    title="Card number field has no programmatic label",
                    description="The visual placeholder is not exposed as a persistent label.",
                    severity="serious",
                    selector="#card-number",
                    impact="Screen-reader users cannot identify the requested value.",
                    wcag=["1.3.1", "3.3.2"],
                ),
                BrowserFinding(
                    rule_id="button-name",
                    fingerprint="button-name:button.confirm-icon",
                    title="Confirm button has an ambiguous accessible name",
                    description="The icon-only payment action is announced as 'button'.",
                    severity="serious",
                    selector="button.confirm-icon",
                    impact="Users cannot determine that the action confirms payment.",
                    wcag=["4.1.2"],
                ),
            ],
            interaction_trace=[
                {"step": 1, "action": "open", "target": "/checkout", "result": "ok"},
                {"step": 2, "action": "press", "key": "Tab", "count": 12},
                {
                    "step": 3,
                    "action": "assert",
                    "condition": "focus reaches Continue to payment",
                    "result": "failed",
                },
            ],
            accessibility_tree={
                "role": "main",
                "children": [
                    {"role": "dialog", "name": "Shipping address", "modal": True},
                    {"role": "textbox", "name": "", "selector": "#card-number"},
                    {"role": "button", "name": "", "selector": "button.confirm-icon"},
                ],
            },
        )


class NodeAxeScannerService:
    """Adapter for the bounded @accessforge/scanner CLI.

    The scanner runs axe-core and a deterministic, explicitly limited Tab-key replay. It does not
    claim to execute arbitrary natural-language journeys; that limitation is included in evidence
    so the later validator must fail closed when the replay cannot prove task completion.
    """

    def __init__(self, settings: Settings) -> None:
        if not settings.scanner_command:
            raise AdapterNotConfiguredError(
                "Real scanning requires ACCESSFORGE_SCANNER_COMMAND pointing to the built "
                "@accessforge/scanner CLI."
            )
        executable = settings.scanner_command[0]
        if shutil.which(executable) is None:
            raise AdapterNotConfiguredError(
                f"Configured scanner executable is unavailable: {executable}"
            )
        temp_root = Path(settings.scanner_temp_root).resolve()
        if not temp_root.is_dir():
            raise AdapterNotConfiguredError(f"Scanner temporary root does not exist: {temp_root}")
        self.settings = settings
        self.command = list(settings.scanner_command)
        self.temp_root = temp_root

    async def capability_check(self) -> None:
        process = await asyncio.create_subprocess_exec(
            *self.command,
            "--help",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        try:
            stdout, _ = await asyncio.wait_for(process.communicate(), timeout=10)
        except TimeoutError:
            process.kill()
            await process.wait()
            raise AdapterNotConfiguredError("scanner capability check timed out") from None
        except asyncio.CancelledError:
            process.kill()
            await process.wait()
            raise
        help_text = stdout.decode(errors="replace")
        if process.returncode or "--journey-plan" not in help_text:
            raise AdapterNotConfiguredError(
                "Configured scanner must support the audited --journey-plan capability."
            )

    @staticmethod
    def _validated_screenshot_path(root: Path, value: str) -> Path:
        screenshot = Path(value).resolve()
        if root not in screenshot.parents or not screenshot.is_file():
            raise RuntimeError("scanner returned an unsafe or missing screenshot path")
        if screenshot.stat().st_size > 10 * 1024 * 1024:
            raise RuntimeError("scanner screenshot exceeded the configured limit")
        return screenshot

    @staticmethod
    def _write_private_plan(path: Path, payload: dict[str, Any]) -> None:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))

    async def scan(
        self,
        url: str,
        journey: str,
        persona: str,
        execution_plan: dict[str, Any] | None = None,
    ) -> BrowserScan:
        await validate_external_url(url, self.settings, field="website_url")
        temporary = Path(
            await asyncio.to_thread(
                tempfile.mkdtemp,
                prefix="accessforge-scanner-",
                dir=self.temp_root,
            )
        )
        command = [
            *self.command,
            url,
            "--artifact-root",
            str(temporary),
            "--navigation-timeout",
            str(int(self.settings.browser_max_navigation_seconds * 1000)),
            "--total-timeout",
            str(int((self.settings.browser_max_navigation_seconds + 30) * 1000)),
            "--max-response-bytes",
            str(5 * 1024 * 1024),
            "--max-dom-bytes",
            str(2 * 1024 * 1024),
            "--max-screenshot-bytes",
            str(10 * 1024 * 1024),
            "--max-page-height",
            "12000",
            "--focus-steps",
            "20",
        ]
        if execution_plan is not None:
            plan_path = temporary / "journey-plan.json"
            await asyncio.to_thread(self._write_private_plan, plan_path, execution_plan)
            command.extend(["--journey-plan", str(plan_path)])
        if self.settings.allow_private_networks:
            command.append("--allow-private-network")
        try:
            process = await asyncio.create_subprocess_exec(
                *command,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                stdout, stderr = await asyncio.wait_for(
                    process.communicate(),
                    timeout=self.settings.browser_max_navigation_seconds + 35,
                )
            except TimeoutError:
                process.kill()
                await process.wait()
                raise RuntimeError("bounded scanner process exceeded its hard deadline") from None
            except asyncio.CancelledError:
                process.kill()
                await process.wait()
                raise
            if len(stdout) > 5 * 1024 * 1024 or len(stderr) > 512 * 1024:
                raise RuntimeError("scanner output exceeded the backend transport limit")
            try:
                report = json.loads(stdout)
            except json.JSONDecodeError as exc:
                raise RuntimeError(
                    f"scanner returned invalid JSON: {stderr.decode(errors='replace')[-500:]}"
                ) from exc
            if process.returncode or report.get("ok") is False:
                error = report.get("error", {})
                raise RuntimeError(
                    f"scanner failed ({error.get('code', process.returncode)}): "
                    f"{error.get('message', stderr.decode(errors='replace')[-500:])}"
                )
            screenshot_path = await asyncio.to_thread(
                self._validated_screenshot_path,
                temporary,
                str(report["artifacts"]["screenshot"]),
            )
            screenshot = await asyncio.to_thread(screenshot_path.read_bytes)
            findings: list[BrowserFinding] = []
            for violation in report.get("axe", {}).get("violations", []):
                for index, node in enumerate(violation.get("nodes", [])):
                    target = [str(item) for item in node.get("target", [])]
                    selector = " ".join(target) or f"axe-node-{index}"
                    rule_id = str(violation.get("id", "axe-unknown"))
                    findings.append(
                        BrowserFinding(
                            rule_id=rule_id,
                            fingerprint=f"axe:{rule_id}:{selector}",
                            title=str(violation.get("help", rule_id)),
                            description=(
                                str(node.get("failureSummary") or violation.get("description", ""))
                            ),
                            severity=str(
                                node.get("impact") or violation.get("impact") or "unknown"
                            ),
                            selector=selector,
                            impact=str(violation.get("description", "Accessibility barrier")),
                            wcag=[
                                str(tag)
                                for tag in violation.get("tags", [])
                                if str(tag).startswith("wcag")
                            ],
                        )
                    )
            journey_report = report.get("journey")
            if execution_plan is not None and not isinstance(journey_report, dict):
                raise RuntimeError(
                    "scanner omitted journey results for a supplied plan; refusing task proof"
                )
            if isinstance(journey_report, dict):
                trace = []
                for raw_step in journey_report.get("trace", []):
                    step = dict(raw_step)
                    if step.get("action") == "fill":
                        step.pop("value", None)
                        step["valueRedacted"] = True
                    trace.append(step)
                task_completed = journey_report.get("taskCompleted") is True
                has_successful_assertion = journey_report.get("hasSuccessfulAssertion") is True
                failed_step_raw = journey_report.get("failedStep")
                failed_step = dict(failed_step_raw) if isinstance(failed_step_raw, dict) else None
                if failed_step and failed_step.get("action") == "fill":
                    failed_step.pop("value", None)
                    failed_step["valueRedacted"] = True
                if failed_step is not None:
                    task_completed = False
                execution_trace = [
                    {
                        "execution_mode": "audited_journey_plan_replay",
                        "journey": journey,
                        "persona": persona,
                    },
                    *trace,
                ]
            else:
                task_completed = False
                has_successful_assertion = False
                failed_step = None
                execution_trace = [
                    {
                        "execution_mode": "bounded_deterministic_tab_replay",
                        "journey": journey,
                        "persona": persona,
                        "limitation": "Discovery scan cannot prove task completion.",
                    },
                    *[dict(item) for item in report.get("keyboard", {}).get("trace", [])],
                ]
            dom = dict(report.get("page", {}).get("dom", {}))
            return BrowserScan(
                page_title=str(dom.get("title", "")),
                findings=findings,
                interaction_trace=execution_trace,
                accessibility_tree={
                    "source": "axe-core + bounded DOM summary",
                    "dom": dom,
                    "axe_incomplete_count": report.get("axe", {}).get("incompleteCount", 0),
                    "warnings": report.get("warnings", []),
                },
                screenshot=screenshot,
                task_completed=task_completed,
                has_successful_assertion=has_successful_assertion,
                failed_step=failed_step,
            )
        finally:
            await asyncio.to_thread(shutil.rmtree, temporary, True)


def repository_identity(repository_url: str, allowed_hosts: set[str]) -> tuple[str, str, str]:
    parsed = urlparse(repository_url)
    host = (parsed.hostname or "").lower()
    if (
        parsed.scheme != "https"
        or host not in allowed_hosts
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or "%" in parsed.path
    ):
        raise ValueError("repository must be a credential-free HTTPS URL on an allowed host")
    path = parsed.path.strip("/")
    if path.endswith(".git"):
        path = path[:-4]
    parts = path.split("/")
    if len(parts) != 2 or not all(re.fullmatch(r"[A-Za-z0-9_.-]+", item) for item in parts):
        raise ValueError("repository URL must identify exactly one owner/repository pair")
    return host, parts[0].casefold(), parts[1].casefold()


def safe_repository_subprocess_environment(home: Path) -> dict[str, str]:
    inherited_path = os.environ.get("PATH", os.defpath)
    safe_path = (
        os.pathsep.join(
            dict.fromkeys(
                item
                for item in inherited_path.split(os.pathsep)
                if item and Path(item).is_absolute()
            )
        )
        or os.defpath
    )
    environment = {
        "HOME": str(home),
        "PATH": safe_path,
        "CI": "true",
        "NO_COLOR": "1",
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "npm_config_audit": "false",
        "npm_config_fund": "false",
    }
    for name in ("LANG", "LC_ALL", "TZ", "TMPDIR"):
        if value := os.environ.get(name):
            environment[name] = value
    return environment


class DemoRepositoryService:
    async def assert_origin(self, repository_url: str) -> None:
        del repository_url

    async def locate_source(self, selector: str, visible_text: str | None = None) -> dict[str, Any]:
        del visible_text
        mappings = {
            "#shipping-address-modal": ("src/components/AddressModal.tsx", "71-108"),
            "#card-number": ("src/components/PaymentForm.tsx", "42-58"),
            "button.confirm-icon": ("src/components/PaymentDialog.tsx", "93-101"),
        }
        file, lines = mappings.get(selector, ("src/app/checkout/page.tsx", "1-40"))
        return {"file": file, "lines": lines, "confidence": 0.94}

    async def read_sources(self, paths: list[str]) -> dict[str, str]:
        examples = {
            "src/components/AddressModal.tsx": (
                'export function AddressModal() { return <dialog id="shipping-address-modal" /> }'
            ),
            "src/components/PaymentForm.tsx": (
                'export function PaymentForm() { return <input id="card-number" /> }'
            ),
            "src/components/PaymentDialog.tsx": (
                'export function PaymentDialog() { return <button className="confirm-icon" /> }'
            ),
            "src/app/checkout/page.tsx": "export default function Checkout() { return null }",
        }
        return {path: examples.get(path, "// bounded demo source") for path in paths}

    async def create_branch(self, name: str, *, approved: bool) -> str:
        del approved
        return name

    async def apply_patch(self, patch: str, *, approved: bool) -> str:
        del approved
        return hashlib.sha256(patch.encode()).hexdigest()[:12]

    async def run_checks(self) -> dict[str, str]:
        return {"lint": "pass", "typecheck": "pass", "unit_tests": "48 passed"}

    async def finalize(self, branch: str, message: str, *, approved: bool) -> str:
        del message, approved
        return hashlib.sha256(branch.encode()).hexdigest()[:40]

    async def rollback(self, *, approved: bool) -> None:
        del approved


class LocalGitRepositoryService:
    def __init__(
        self,
        worktree: str | None,
        check_commands: list[str],
        allowed_roots: list[str],
        allowed_extensions: list[str],
        allowed_hosts: list[str],
        github_token: str | None,
    ) -> None:
        if not worktree:
            raise AdapterNotConfiguredError(
                "Local repository adapter is not configured; set ACCESSFORGE_REPOSITORY_WORKTREE."
            )
        self.worktree = Path(worktree).resolve()
        git_directory = self.worktree / ".git"
        if not git_directory.is_dir():
            raise AdapterNotConfiguredError(
                "The repository adapter requires a dedicated isolated clone, not a linked or "
                f"user worktree: {worktree}"
            )
        self.marker = git_directory / "accessforge-managed"
        if (
            not self.marker.is_file()
            or self.marker.read_text(encoding="utf-8").strip() != "managed"
        ):
            raise AdapterNotConfiguredError(
                "Refusing the configured repository: create .git/accessforge-managed containing "
                "'managed' only in a clean, disposable clone dedicated to AccessForge."
            )
        if not check_commands:
            raise AdapterNotConfiguredError("At least one repository check command is required.")
        if not allowed_roots or not allowed_extensions or not allowed_hosts:
            raise AdapterNotConfiguredError(
                "Repository roots, extensions and GitHub hosts must be explicitly configured."
            )
        self.check_commands = list(check_commands)
        self.allowed_roots = frozenset(allowed_roots)
        self.allowed_extensions = frozenset(
            value if value.startswith(".") else f".{value}" for value in allowed_extensions
        )
        self.allowed_hosts = {value.lower() for value in allowed_hosts}
        self.github_token = github_token
        self.safe_home = git_directory / "accessforge-home"
        self.safe_home.mkdir(mode=0o700, exist_ok=True)
        self.process_environment = safe_repository_subprocess_environment(self.safe_home)
        self.existing_allowed_roots = [
            value for value in self.allowed_roots if (self.worktree / value).is_dir()
        ]
        self.asserted_origin: tuple[str, str, str] | None = None
        self.base_sha: str | None = None
        self.touched_files: set[str] = set()

    async def _git(
        self,
        *args: str,
        stdin: bytes | None = None,
        allowed_returncodes: frozenset[int] = frozenset({0}),
        environment_overrides: dict[str, str] | None = None,
    ) -> str:
        environment = dict(self.process_environment)
        environment.update(environment_overrides or {})
        process = await asyncio.create_subprocess_exec(
            "git",
            "-C",
            str(self.worktree),
            "-c",
            f"core.hooksPath={os.devnull}",
            *args,
            env=environment,
            stdin=asyncio.subprocess.PIPE if stdin is not None else None,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            stdout, stderr = await process.communicate(stdin)
        except asyncio.CancelledError:
            process.kill()
            await process.wait()
            raise
        if process.returncode not in allowed_returncodes:
            raise RuntimeError(stderr.decode(errors="replace")[:1000])
        return stdout.decode().strip()

    async def _assert_managed_clean_clone(self) -> None:
        if not self.marker.is_file():
            raise RuntimeError("managed clone marker disappeared; refusing repository mutation")
        status = await self._git("status", "--porcelain=v1", "--untracked-files=all")
        if status:
            raise RuntimeError(
                "AccessForge isolated clone is not clean; refusing to overwrite any "
                "existing changes."
            )

    async def assert_origin(self, repository_url: str) -> None:
        requested = repository_identity(repository_url, self.allowed_hosts)
        origin_url = await self._git("remote", "get-url", "origin")
        configured = repository_identity(origin_url, self.allowed_hosts)
        if configured != requested:
            raise RuntimeError(
                "Configured isolated clone origin does not match the mission repository URL."
            )
        self.asserted_origin = requested

    def _validate_source_path(self, value: str) -> Path:
        relative = PurePosixPath(value)
        if (
            relative.is_absolute()
            or ".." in relative.parts
            or not relative.parts
            or relative.parts[0] not in self.allowed_roots
            or relative.suffix.lower() not in self.allowed_extensions
        ):
            raise ValueError(f"source path is outside the repair allowlist: {value}")
        candidate = self.worktree.joinpath(*relative.parts)
        current = self.worktree
        for part in relative.parts:
            current = current / part
            if current.is_symlink():
                raise ValueError(f"symlink source paths are forbidden: {value}")
        resolved = candidate.resolve()
        if self.worktree not in resolved.parents:
            raise ValueError(f"source path escapes the managed clone: {value}")
        return resolved

    def _read_sources_sync(self, paths: list[str]) -> dict[str, str]:
        if len(paths) > 12:
            raise ValueError("at most 12 mapped source files may be read")
        result: dict[str, str] = {}
        total = 0
        for value in dict.fromkeys(paths):
            path = self._validate_source_path(value)
            if not path.is_file():
                continue
            size = path.stat().st_size
            if size > 64 * 1024:
                raise ValueError(f"source file exceeds 64 KiB: {value}")
            total += size
            if total > 256 * 1024:
                raise ValueError("mapped source files exceed the 256 KiB total limit")
            content = path.read_bytes()
            if b"\x00" in content:
                raise ValueError(f"binary source file is forbidden: {value}")
            try:
                result[value] = content.decode("utf-8")
            except UnicodeDecodeError as exc:
                raise ValueError(f"source file is not UTF-8 text: {value}") from exc
        return result

    async def read_sources(self, paths: list[str]) -> dict[str, str]:
        if self.asserted_origin is None:
            raise RuntimeError("repository origin must be verified before reading source")
        return await asyncio.to_thread(self._read_sources_sync, paths)

    async def locate_source(self, selector: str, visible_text: str | None = None) -> dict[str, Any]:
        if self.asserted_origin is None:
            raise RuntimeError("repository origin must be verified before source mapping")
        if not selector or len(selector) > 2000 or "\x00" in selector:
            return {"file": None, "lines": None, "confidence": 0.0}
        candidates: list[str] = []
        candidates.extend(re.findall(r"#([A-Za-z0-9_-]{1,100})", selector))
        candidates.extend(re.findall(r"\.([A-Za-z0-9_-]{1,100})", selector))
        candidates.extend(
            match[0] or match[1]
            for match in re.findall(
                r"\[[A-Za-z0-9_:-]+(?:[~|^$*])?=(?:\"([^\"]{1,100})\"|'([^']{1,100})')\]",
                selector,
            )
        )
        candidates.extend(
            re.findall(
                r"\[[A-Za-z0-9_:-]+(?:[~|^$*])?=([A-Za-z0-9_.:-]{1,100})\]",
                selector,
            )
        )
        candidates.extend(re.findall(r"\[([A-Za-z][A-Za-z0-9_:-]{1,100})\]", selector))
        if visible_text:
            normalized_text = " ".join(visible_text.split())
            if normalized_text and len(normalized_text) <= 160 and "\x00" not in normalized_text:
                candidates.append(normalized_text)
        unique_candidates = list(dict.fromkeys(candidates))[:8]
        if not unique_candidates or not self.existing_allowed_roots:
            return {"file": None, "lines": None, "confidence": 0.0}
        for index, needle in enumerate(unique_candidates):
            output = await self._git(
                "grep",
                "-n",
                "-F",
                "-e",
                needle,
                "--",
                *self.existing_allowed_roots,
                allowed_returncodes=frozenset({0, 1}),
            )
            for result in output.splitlines():
                file, separator, remainder = result.partition(":")
                if not separator:
                    continue
                try:
                    self._validate_source_path(file)
                except ValueError:
                    continue
                line, _, _ = remainder.partition(":")
                if line.isdigit():
                    return {
                        "file": file,
                        "lines": line,
                        "confidence": max(0.6, 0.92 - (index * 0.05)),
                        "matched_token": needle,
                    }
        return {"file": None, "lines": None, "confidence": 0.0}

    async def create_branch(self, name: str, *, approved: bool) -> str:
        require_approval(approved, "create repository branch")
        if self.asserted_origin is None:
            raise RuntimeError("repository origin must be verified before branch creation")
        if (
            not name.startswith("accessforge/")
            or not re.fullmatch(r"[A-Za-z0-9._/-]{1,120}", name)
            or ".." in name
        ):
            raise ValueError("unsafe branch name")
        await self._assert_managed_clean_clone()
        self.base_sha = await self._git("rev-parse", "HEAD")
        await self._git("switch", "-c", name)
        return name

    def _validate_patch_targets(self, patch: str) -> set[str]:
        if len(patch.encode("utf-8")) > 200_000:
            raise ValueError("patch exceeds the 200 KB hard limit")
        if "\x00" in patch:
            raise ValueError("binary patch content is forbidden")
        forbidden_markers = (
            r"^GIT binary patch$",
            r"^Binary files ",
            r"^(old|new|deleted file) mode ",
            r"^similarity index ",
            r"^rename (from|to) ",
            r"^copy (from|to) ",
        )
        if any(re.search(marker, patch, flags=re.MULTILINE) for marker in forbidden_markers):
            raise ValueError("binary, mode, rename and copy patch operations are forbidden")
        headers = re.findall(r"^diff --git a/(\S+) b/(\S+)$", patch, flags=re.MULTILINE)
        if not headers or len(headers) > 8:
            raise ValueError("patch must modify between 1 and 8 files")
        touched: set[str] = set()
        for old_value, new_value in headers:
            if old_value != new_value:
                raise ValueError("patch renames are forbidden")
            relative = PurePosixPath(new_value)
            if (
                relative.name in {"package.json", "Dockerfile"}
                or relative.name.startswith(".env")
                or relative.suffix in {".lock", ".pem", ".key"}
                or any(
                    part in {".git", ".github", "infra", "scripts", "secrets"}
                    for part in relative.parts
                )
            ):
                raise ValueError(f"protected repository path cannot be modified: {new_value}")
            self._validate_source_path(new_value)
            touched.add(new_value)
        declared_new_paths = set(re.findall(r"^\+\+\+ b/(\S+)$", patch, flags=re.MULTILINE))
        if declared_new_paths != touched or "/dev/null" in patch:
            raise ValueError("file creation/deletion or inconsistent patch headers are forbidden")
        return touched

    async def apply_patch(self, patch: str, *, approved: bool) -> str:
        require_approval(approved, "apply repository patch")
        if self.asserted_origin is None:
            raise RuntimeError("repository origin must be verified before patch application")
        branch = await self._git("branch", "--show-current")
        if not branch.startswith("accessforge/") or self.base_sha is None:
            raise RuntimeError("patches may only be applied to an AccessForge-created branch")
        touched = self._validate_patch_targets(patch)
        await self._git("apply", "--check", "-", stdin=patch.encode())
        await self._git("apply", "--index", "-", stdin=patch.encode())
        self.touched_files = touched
        return await self._git("diff", "--cached", "--stat")

    async def run_checks(self) -> dict[str, str]:
        if self.asserted_origin is None:
            raise RuntimeError("repository origin must be verified before running checks")
        results: dict[str, str] = {}
        for command in self.check_commands:
            args = shlex.split(command)
            if not args:
                raise RuntimeError("empty repository check command")
            process = await asyncio.create_subprocess_exec(
                *args,
                cwd=self.worktree,
                env=self.process_environment,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
            )
            try:
                stdout, _ = await asyncio.wait_for(process.communicate(), timeout=180)
            except TimeoutError:
                process.kill()
                await process.wait()
                raise RuntimeError(f"repository check timed out: {command}") from None
            except asyncio.CancelledError:
                process.kill()
                await process.wait()
                raise
            output = stdout.decode(errors="replace")
            if process.returncode:
                raise RuntimeError(f"repository check failed ({command}): {output[-1200:]}")
            results[command] = "pass"
        return results

    def _private_git_environment(self) -> dict[str, str]:
        if not self.github_token or self.asserted_origin is None:
            raise RuntimeError("GitHub token is required to access the private repository")
        host = self.asserted_origin[0]
        authorization = base64.b64encode(f"x-access-token:{self.github_token}".encode()).decode()
        return {
            "GIT_CONFIG_COUNT": "2",
            "GIT_CONFIG_KEY_0": f"http.https://{host}/.extraheader",
            "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {authorization}",
            "GIT_CONFIG_KEY_1": "http.followRedirects",
            "GIT_CONFIG_VALUE_1": "false",
        }

    async def finalize(self, branch: str, message: str, *, approved: bool) -> str:
        require_approval(approved, "commit and push verified repair branch")
        if self.asserted_origin is None:
            raise RuntimeError("repository origin must be verified before publication")
        current = await self._git("branch", "--show-current")
        if current != branch or not current.startswith("accessforge/"):
            raise RuntimeError("refusing to publish a branch not created by AccessForge")
        staged = await self._git("diff", "--cached", "--name-only")
        staged_files = {item for item in staged.splitlines() if item}
        if staged_files:
            for item in staged_files:
                self._validate_source_path(item)
            self.touched_files = staged_files
            await self._git(
                "-c",
                "user.name=AccessForge",
                "-c",
                "user.email=accessforge@users.noreply.github.com",
                "commit",
                "-m",
                message[:200],
            )
        else:
            # Recover idempotently if the process stopped after commit or push. Only an exact
            # AccessForge-authored commit with the requested subject and allowlisted paths
            # qualifies.
            subject = await self._git("log", "-1", "--pretty=%s")
            author_email = await self._git("log", "-1", "--pretty=%ae")
            if subject != message[:200] or author_email != "accessforge@users.noreply.github.com":
                raise RuntimeError("no staged patch or matching AccessForge commit to publish")
            changed = await self._git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD")
            self.touched_files = {item for item in changed.splitlines() if item}
            if not self.touched_files:
                raise RuntimeError("matching AccessForge commit has no changed files")
            for item in self.touched_files:
                self._validate_source_path(item)
        sha = await self._git("rev-parse", "HEAD")
        network_auth = self._private_git_environment()
        remote = await self._git(
            "ls-remote",
            "--heads",
            "origin",
            f"refs/heads/{branch}",
            environment_overrides=network_auth,
        )
        if remote:
            remote_sha = remote.split(maxsplit=1)[0]
            if remote_sha == sha:
                return sha
            raise RuntimeError(
                "remote repair branch exists at a different commit; refusing force push"
            )
        # No force option is ever used. A non-fast-forward or pre-existing conflicting branch
        # fails closed and is reported to the reviewer.
        await self._git(
            "push",
            "--porcelain",
            "origin",
            f"HEAD:refs/heads/{branch}",
            environment_overrides=network_auth,
        )
        return sha

    async def rollback(self, *, approved: bool) -> None:
        require_approval(approved, "rollback repository worktree")
        if not (await self._git("branch", "--show-current")).startswith("accessforge/"):
            raise RuntimeError("no managed AccessForge patch is available to roll back")
        if self.base_sha is None:
            # Before finalization a staged patch does not move HEAD, so HEAD remains the exact
            # pre-patch base even after a service restart.
            self.base_sha = await self._git("rev-parse", "HEAD")
        # This hard reset is permitted only because construction required a clean, disposable,
        # marker-protected clone and create_branch captured the exact base SHA.
        await self._git("reset", "--hard", self.base_sha)
        self.touched_files.clear()


class DemoPreviewDeploymentService:
    async def deploy(
        self,
        branch: str,
        *,
        repository_url: str,
        patch: str,
        attempt: int,
        approved: bool,
    ) -> PreviewDeployment:
        del repository_url, patch, attempt, approved
        slug = re.sub(r"[^a-z0-9-]", "-", branch.lower()).strip("-")
        return PreviewDeployment(
            deployment_id=f"demo:{slug}",
            preview_url=f"https://preview.accessforge.dev/{slug}",
        )

    async def rollback(self, deployment_id: str, *, approved: bool) -> None:
        del deployment_id, approved


class WebhookPreviewDeploymentService:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if not settings.preview_webhook_url:
            raise AdapterNotConfiguredError(
                "Preview deployment is not configured; set ACCESSFORGE_PREVIEW_WEBHOOK_URL."
            )
        if not settings.preview_webhook_token:
            raise AdapterNotConfiguredError(
                "Preview deployment authentication is not configured; set "
                "ACCESSFORGE_PREVIEW_WEBHOOK_TOKEN."
            )
        validate_secret_endpoint(
            settings.preview_webhook_url,
            settings.preview_webhook_allowed_hosts,
            "ACCESSFORGE_PREVIEW_WEBHOOK_URL",
        )
        self.webhook_url = settings.preview_webhook_url
        self.token = settings.preview_webhook_token.get_secret_value()
        self.settings = settings
        self.transport = transport

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}

    async def _validate_url(self, value: str, field: str) -> None:
        parsed = urlparse(value)
        if parsed.fragment:
            raise RuntimeError(f"{field} must not contain a URL fragment")
        await validate_external_url(value, self.settings, field=field)

    async def deploy(
        self,
        branch: str,
        *,
        repository_url: str,
        patch: str,
        attempt: int,
        approved: bool,
    ) -> PreviewDeployment:
        require_approval(approved, "create preview deployment")
        await self._validate_url(self.webhook_url, "preview_webhook_url")
        async with httpx.AsyncClient(timeout=60, transport=self.transport) as client:
            response = await client.post(
                self.webhook_url,
                headers=self.headers,
                json={
                    "action": "deploy",
                    "branch": branch,
                    "repository_url": repository_url,
                    "unified_diff": patch,
                    "attempt": attempt,
                    "isolated": True,
                    "idempotency_key": (
                        "accessforge-preview:"
                        f"{branch}:{attempt}:{hashlib.sha256(patch.encode()).hexdigest()}"
                    ),
                },
            )
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise RuntimeError("preview webhook response must be a JSON object")
        deployment_id = payload.get("deployment_id")
        url = payload.get("preview_url")
        if not isinstance(deployment_id, str) or not re.fullmatch(
            r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,299}", deployment_id
        ):
            raise RuntimeError("preview webhook response omitted a safe deployment_id")
        if not isinstance(url, str) or not url:
            raise RuntimeError("preview webhook response omitted preview_url")
        preview_url = str(url)
        await self._validate_url(preview_url, "preview_url")
        return PreviewDeployment(deployment_id=deployment_id, preview_url=preview_url)

    async def rollback(self, deployment_id: str, *, approved: bool) -> None:
        require_approval(approved, "rollback preview deployment")
        await self._validate_url(self.webhook_url, "preview_webhook_url")
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,299}", deployment_id):
            raise ValueError("unsafe preview deployment ID")
        async with httpx.AsyncClient(timeout=60, transport=self.transport) as client:
            response = await client.post(
                self.webhook_url,
                headers=self.headers,
                json={"action": "rollback", "deployment_id": deployment_id},
            )
        response.raise_for_status()


def github_repository_name(
    repository_url: str, allowed_hosts: set[str] | None = None
) -> tuple[str, str]:
    allowed = allowed_hosts or {"github.com"}
    _, owner, repository = repository_identity(repository_url, allowed)
    return owner, repository


class DemoGitHubPullRequestService:
    def __init__(self, allowed_hosts: list[str] | None = None) -> None:
        self.allowed_hosts = {item.lower() for item in (allowed_hosts or ["github.com"])}

    async def create_pull_request(
        self,
        repository_url: str,
        *,
        branch: str,
        title: str,
        body: str,
        base_branch: str | None,
        approved: bool,
    ) -> str:
        del branch, title, body, base_branch, approved
        owner, repository = github_repository_name(repository_url, self.allowed_hosts)
        return f"https://github.com/{owner}/{repository}/pull/42"


class GitHubPullRequestService:
    def __init__(self, settings: Settings) -> None:
        token = settings.github_token.get_secret_value() if settings.github_token else None
        if not token:
            raise AdapterNotConfiguredError(
                "GitHub PR creation is not configured; set ACCESSFORGE_GITHUB_TOKEN."
            )
        self.token = token
        self.api_url = settings.github_api_url.rstrip("/")
        self.allowed_hosts = {item.lower() for item in settings.github_allowed_hosts}
        self.configured_base_branch = settings.github_base_branch
        self.api_version = settings.github_api_version

    @property
    def headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": self.api_version,
        }

    async def _request(
        self,
        client: httpx.AsyncClient,
        method: str,
        url: str,
        *,
        params: dict[str, str] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> httpx.Response:
        for attempt in range(2):
            response = await client.request(
                method,
                url,
                headers=self.headers,
                params=params,
                json=json_body,
            )
            if response.status_code not in {403, 429} or attempt == 1:
                return response
            retry_after = response.headers.get("Retry-After")
            if not retry_after:
                return response
            try:
                delay = min(float(retry_after), 10.0)
            except ValueError:
                return response
            await asyncio.sleep(max(0.0, delay))
        raise AssertionError("unreachable")

    async def _existing_pull_request(
        self,
        client: httpx.AsyncClient,
        owner: str,
        repository: str,
        branch: str,
        base_branch: str,
    ) -> str | None:
        response = await self._request(
            client,
            "GET",
            f"{self.api_url}/repos/{owner}/{repository}/pulls",
            params={"state": "all", "head": f"{owner}:{branch}", "base": base_branch},
        )
        if response.is_error:
            return None
        items = response.json()
        return str(items[0]["html_url"]) if items else None

    async def create_pull_request(
        self,
        repository_url: str,
        *,
        branch: str,
        title: str,
        body: str,
        base_branch: str | None,
        approved: bool,
    ) -> str:
        require_approval(approved, "create GitHub pull request")
        owner, repository = github_repository_name(repository_url, self.allowed_hosts)
        if not re.fullmatch(r"[A-Za-z0-9._/-]{1,120}", branch) or ".." in branch:
            raise ValueError("unsafe pull-request head branch")
        async with httpx.AsyncClient(timeout=30) as client:
            repository_response = await self._request(
                client, "GET", f"{self.api_url}/repos/{owner}/{repository}"
            )
            if repository_response.is_error:
                raise RuntimeError(
                    "GitHub repository lookup failed with HTTP "
                    f"{repository_response.status_code}: {repository_response.text[:400]}"
                )
            resolved_base = (
                base_branch
                or self.configured_base_branch
                or str(repository_response.json()["default_branch"])
            )
            if not re.fullmatch(r"[A-Za-z0-9._/-]{1,120}", resolved_base) or ".." in resolved_base:
                raise ValueError("unsafe pull-request base branch")
            branch_response = await self._request(
                client,
                "GET",
                f"{self.api_url}/repos/{owner}/{repository}/branches/{quote(branch, safe='')}",
            )
            if branch_response.status_code == 404:
                raise RuntimeError(
                    "Verified branch does not exist on GitHub; commit and non-force push must "
                    "succeed before PR creation."
                )
            if branch_response.is_error:
                raise RuntimeError(
                    f"GitHub branch lookup failed with HTTP {branch_response.status_code}."
                )
            existing = await self._existing_pull_request(
                client, owner, repository, branch, resolved_base
            )
            if existing:
                return existing
            response = await self._request(
                client,
                "POST",
                f"{self.api_url}/repos/{owner}/{repository}/pulls",
                json_body={
                    "title": title,
                    "head": branch,
                    "base": resolved_base,
                    "body": body,
                    "draft": True,
                },
            )
            if response.status_code == 422:
                # A timed-out/retried request may have succeeded. Resolve it by head/base instead
                # of creating a duplicate or reporting a false failure.
                existing = await self._existing_pull_request(
                    client, owner, repository, branch, resolved_base
                )
                if existing:
                    return existing
            if response.is_error:
                raise RuntimeError(
                    "GitHub PR creation failed with HTTP "
                    f"{response.status_code}: {response.text[:400]}"
                )
            return str(response.json()["html_url"])


@dataclass(slots=True)
class ServiceBundle:
    qwen: QwenService
    browser: BrowserScanner
    repository: RepositoryService
    preview: PreviewDeploymentService
    github: GitHubPullRequestServiceProtocol


def build_services(settings: Settings) -> ServiceBundle:
    if settings.demo_mode:
        return ServiceBundle(
            qwen=DemoQwenService(),
            browser=DemoBrowserScanner(),
            repository=DemoRepositoryService(),
            preview=DemoPreviewDeploymentService(),
            github=DemoGitHubPullRequestService(settings.github_allowed_hosts),
        )
    if settings.repository_executor == "external":
        raise AdapterNotConfiguredError(
            "External repository executor protocol is reserved but no trusted executor adapter "
            "is bundled; select local only for an explicitly trusted single-tenant repository."
        )
    return ServiceBundle(
        qwen=QwenOpenAICompatibleService(settings),
        browser=NodeAxeScannerService(settings),
        repository=LocalGitRepositoryService(
            settings.repository_worktree,
            settings.repository_check_commands,
            settings.repository_allowed_roots,
            settings.repository_allowed_extensions,
            settings.github_allowed_hosts,
            settings.github_token.get_secret_value() if settings.github_token else None,
        ),
        preview=WebhookPreviewDeploymentService(settings),
        github=GitHubPullRequestService(settings),
    )
