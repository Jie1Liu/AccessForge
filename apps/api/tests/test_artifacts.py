from __future__ import annotations

import sys
from types import ModuleType
from typing import Any

import pytest
from app.config import Settings
from app.services.artifacts import S3CompatibleArtifactStore


def test_s3_client_uses_v4_signature_virtual_addressing_and_session_token(monkeypatch) -> None:
    captured: dict[str, Any] = {}

    class FakeConfig:
        def __init__(self, **kwargs: Any) -> None:
            self.kwargs = kwargs

    class FakeClientError(Exception):
        pass

    boto3 = ModuleType("boto3")

    def client(service: str, **kwargs: Any) -> object:
        captured["service"] = service
        captured.update(kwargs)
        return object()

    boto3.client = client  # type: ignore[attr-defined]
    config_module = ModuleType("botocore.config")
    config_module.Config = FakeConfig  # type: ignore[attr-defined]
    exceptions_module = ModuleType("botocore.exceptions")
    exceptions_module.ClientError = FakeClientError  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "boto3", boto3)
    monkeypatch.setitem(sys.modules, "botocore.config", config_module)
    monkeypatch.setitem(sys.modules, "botocore.exceptions", exceptions_module)

    settings = Settings(
        artifact_backend="s3",
        s3_endpoint_url="https://bucket.oss.example.com",
        s3_bucket="evidence",
        s3_access_key_id="temporary-key",
        s3_secret_access_key="temporary-secret",
        s3_session_token="temporary-token",
        s3_addressing_style="virtual",
    )
    S3CompatibleArtifactStore(settings)

    assert captured["service"] == "s3"
    assert captured["aws_session_token"] == "temporary-token"
    config = captured["config"]
    assert config.kwargs["signature_version"] == "s3v4"
    assert config.kwargs["s3"] == {"addressing_style": "virtual"}


@pytest.mark.asyncio
async def test_s3_get_bytes_closes_streaming_body() -> None:
    class Body:
        closed = False

        def read(self, size: int) -> bytes:
            assert size == 1025
            return b"evidence"

        def close(self) -> None:
            self.closed = True

    body = Body()

    class Client:
        def head_object(self, **kwargs: object) -> dict[str, int]:
            del kwargs
            return {"ContentLength": 8}

        def get_object(self, **kwargs: object) -> dict[str, Body]:
            del kwargs
            return {"Body": body}

    store = object.__new__(S3CompatibleArtifactStore)
    store.bucket = "evidence"
    store.client = Client()
    store.client_error = RuntimeError
    result = await store.get_bytes("mission/report.json", max_bytes=1024)
    assert result == b"evidence"
    assert body.closed is True


@pytest.mark.asyncio
async def test_s3_stream_bytes_is_chunked_bounded_and_closes_body() -> None:
    class Body:
        def __init__(self) -> None:
            self.parts = [b"abc", b"def", b""]
            self.closed = False
            self.read_sizes: list[int] = []

        def read(self, size: int) -> bytes:
            self.read_sizes.append(size)
            return self.parts.pop(0)

        def close(self) -> None:
            self.closed = True

    body = Body()

    class Client:
        def head_object(self, **kwargs: object) -> dict[str, int]:
            del kwargs
            return {"ContentLength": 6}

        def get_object(self, **kwargs: object) -> dict[str, object]:
            del kwargs
            return {"Body": body, "ContentLength": 6}

    store = object.__new__(S3CompatibleArtifactStore)
    store.bucket = "evidence"
    store.client = Client()
    store.client_error = RuntimeError
    download = await store.stream_bytes("mission/report.json", max_bytes=6, chunk_size=3)

    assert download.content_length == 6
    assert b"".join([chunk async for chunk in download.chunks]) == b"abcdef"
    assert body.read_sizes == [3, 3, 3]
    assert body.closed is True


@pytest.mark.asyncio
async def test_s3_stream_rejects_large_metadata_before_get() -> None:
    class Client:
        get_called = False

        def head_object(self, **kwargs: object) -> dict[str, int]:
            del kwargs
            return {"ContentLength": 7}

        def get_object(self, **kwargs: object) -> object:
            del kwargs
            self.get_called = True
            raise AssertionError("oversized objects must not be opened")

    client = Client()
    store = object.__new__(S3CompatibleArtifactStore)
    store.bucket = "evidence"
    store.client = client
    store.client_error = RuntimeError

    with pytest.raises(ValueError, match="limit"):
        await store.stream_bytes("mission/report.json", max_bytes=6)
    assert client.get_called is False
