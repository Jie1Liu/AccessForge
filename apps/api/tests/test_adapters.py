from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx
import pytest
from app.config import Settings
from app.services.adapters import (
    NodeAxeScannerService,
    QwenOpenAICompatibleService,
    WebhookPreviewDeploymentService,
)
from app.services.protocols import AdapterNotConfiguredError


@pytest.mark.asyncio
async def test_node_scanner_adapter_preserves_axe_nodes_and_contract(tmp_path) -> None:
    fixture = Path(__file__).parent / "fixtures" / "fake_scanner.py"
    settings = Settings(
        environment="test",
        scanner_command=[sys.executable, str(fixture)],
        scanner_temp_root=str(tmp_path),
        browser_max_navigation_seconds=5,
    )
    scanner = NodeAxeScannerService(settings)
    await scanner.capability_check()

    result = await scanner.scan(
        "https://example.com/checkout",
        "Complete checkout with the keyboard",
        "keyboard-only user",
    )

    assert result.page_title == "Fixture checkout"
    assert len(result.findings) == 2
    assert {item.fingerprint for item in result.findings} == {
        "axe:label:#email",
        "axe:label:#phone",
    }
    assert result.interaction_trace[0]["execution_mode"] == "bounded_deterministic_tab_replay"
    assert result.interaction_trace[0]["journey"] == "Complete checkout with the keyboard"
    assert result.screenshot == b"bounded-png-fixture"
    assert not list(tmp_path.glob("accessforge-scanner-*"))

    replay = await scanner.scan(
        "https://example.com/checkout",
        "Complete checkout with the keyboard",
        "keyboard-only user",
        {
            "version": "1.0",
            "steps": [
                {
                    "id": "confirmation",
                    "action": "assert_url",
                    "url": "/confirmation",
                }
            ],
        },
    )
    assert replay.task_completed is True
    assert replay.has_successful_assertion is True
    fill_trace = next(item for item in replay.interaction_trace if item.get("action") == "fill")
    assert "value" not in fill_trace
    assert fill_trace["valueRedacted"] is True


@pytest.mark.asyncio
async def test_qwen_retries_429_then_succeeds() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        payload = json.loads(request.content)
        assert payload["max_tokens"] == 2048
        if calls == 1:
            return httpx.Response(429, headers={"Retry-After": "0"}, request=request)
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": '{"ok":true}'}}]},
            request=request,
        )

    settings = Settings(
        qwen_api_key="secret",
        qwen_base_url="https://qwen.example/v1",
        qwen_allowed_hosts=["qwen.example"],
        qwen_max_tokens=2048,
    )
    service = QwenOpenAICompatibleService(settings, httpx.MockTransport(handler))
    assert await service.complete([{"role": "user", "content": "plan"}]) == '{"ok":true}'
    assert calls == 2


@pytest.mark.asyncio
async def test_qwen_does_not_retry_non_retryable_400() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(400, text="invalid request", request=request)

    settings = Settings(
        qwen_api_key="secret",
        qwen_base_url="https://qwen.example/v1",
        qwen_allowed_hosts=["qwen.example"],
    )
    service = QwenOpenAICompatibleService(settings, httpx.MockTransport(handler))
    with pytest.raises(RuntimeError, match="HTTP 400"):
        await service.complete([{"role": "user", "content": "plan"}])
    assert calls == 1


@pytest.mark.asyncio
async def test_qwen_response_body_is_bounded() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * 20_000, request=request)

    settings = Settings(
        qwen_api_key="secret",
        qwen_base_url="https://qwen.example/v1",
        qwen_allowed_hosts=["qwen.example"],
        qwen_max_response_bytes=16_384,
    )
    service = QwenOpenAICompatibleService(settings, httpx.MockTransport(handler))
    with pytest.raises(RuntimeError, match="byte limit"):
        await service.complete([{"role": "user", "content": "plan"}])


def test_qwen_rejects_a_base_url_outside_the_explicit_host_allowlist() -> None:
    settings = Settings(
        qwen_api_key="secret",
        qwen_base_url="https://attacker.example/v1",
        qwen_allowed_hosts=["qwen.example"],
    )
    with pytest.raises(ValueError, match="allowlist"):
        QwenOpenAICompatibleService(settings, httpx.MockTransport(lambda request: None))


@pytest.mark.asyncio
async def test_preview_webhook_uses_bearer_auth_and_opaque_deployment_id() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        payload = json.loads(request.content)
        if payload["action"] == "deploy":
            assert payload["attempt"] == 2
            assert payload["idempotency_key"].startswith("accessforge-preview:")
            return httpx.Response(
                200,
                json={
                    "deployment_id": "deployments/checkout-42",
                    "preview_url": "https://preview.example.com/checkout-42",
                },
                request=request,
            )
        assert payload == {
            "action": "rollback",
            "deployment_id": "deployments/checkout-42",
        }
        return httpx.Response(204, request=request)

    settings = Settings(
        preview_webhook_url="https://hooks.example.com/accessforge",
        preview_webhook_allowed_hosts=["hooks.example.com"],
        preview_webhook_token="preview-secret-value",
    )
    service = WebhookPreviewDeploymentService(settings, httpx.MockTransport(handler))
    deployment = await service.deploy(
        "accessforge/checkout",
        repository_url="https://github.com/accessforge/benchmark",
        patch="diff --git a/src/App.tsx b/src/App.tsx\n",
        attempt=2,
        approved=True,
    )
    assert deployment.deployment_id == "deployments/checkout-42"
    assert deployment.preview_url == "https://preview.example.com/checkout-42"
    await service.rollback(deployment.deployment_id, approved=True)
    assert len(requests) == 2
    assert all(
        request.headers["Authorization"] == "Bearer preview-secret-value" for request in requests
    )


def test_preview_webhook_requires_a_server_to_server_token() -> None:
    settings = Settings(
        preview_webhook_url="https://hooks.example.com/accessforge",
        preview_webhook_allowed_hosts=["hooks.example.com"],
    )
    with pytest.raises(AdapterNotConfiguredError, match="PREVIEW_WEBHOOK_TOKEN"):
        WebhookPreviewDeploymentService(settings)
