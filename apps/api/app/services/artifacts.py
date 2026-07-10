from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncIterator
from pathlib import Path
from urllib.parse import quote

from app.config import Settings
from app.services.protocols import AdapterNotConfiguredError, ArtifactDownload, ArtifactStore


def safe_artifact_key(key: str) -> str:
    normalized = key.strip("/").replace("\\", "/")
    if not normalized or ".." in normalized.split("/"):
        raise ValueError("invalid artifact key")
    return normalized


class LocalArtifactStore(ArtifactStore):
    def __init__(self, root: str) -> None:
        self.root = Path(root).resolve()

    def local_path(self, key: str) -> Path:
        path = (self.root / safe_artifact_key(key)).resolve()
        if path != self.root and self.root not in path.parents:
            raise ValueError("artifact key escapes storage root")
        return path

    async def put_bytes(self, key: str, content: bytes, content_type: str) -> str:
        del content_type
        path = self.local_path(key)

        def write() -> None:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)

        await asyncio.to_thread(write)
        return f"/api/v1/artifacts/{quote(safe_artifact_key(key))}"

    async def signed_url(self, key: str, *, expires_seconds: int = 900) -> str:
        del expires_seconds
        if not self.local_path(key).is_file():
            raise FileNotFoundError(key)
        return f"/api/v1/artifacts/{quote(safe_artifact_key(key))}"

    async def get_bytes(self, key: str, *, max_bytes: int = 5_000_000) -> bytes:
        path = self.local_path(key)
        if not path.is_file():
            raise FileNotFoundError(key)
        if path.stat().st_size > max_bytes:
            raise ValueError("artifact exceeds read limit")
        return await asyncio.to_thread(path.read_bytes)

    async def stream_bytes(
        self,
        key: str,
        *,
        max_bytes: int = 5_000_000,
        chunk_size: int = 64 * 1024,
    ) -> ArtifactDownload:
        if not 1 <= chunk_size <= 1024 * 1024:
            raise ValueError("invalid artifact chunk size")
        path = self.local_path(key)
        try:
            handle = await asyncio.to_thread(path.open, "rb")
        except FileNotFoundError:
            raise FileNotFoundError(key) from None
        try:
            size = int((await asyncio.to_thread(os.fstat, handle.fileno())).st_size)
            if size > max_bytes:
                raise ValueError("artifact exceeds read limit")
        except Exception:
            await asyncio.to_thread(handle.close)
            raise

        async def chunks() -> AsyncIterator[bytes]:
            delivered = 0
            try:
                while chunk := await asyncio.to_thread(handle.read, chunk_size):
                    delivered += len(chunk)
                    if delivered > max_bytes:
                        raise ValueError("artifact exceeded read limit while streaming")
                    yield bytes(chunk)
            finally:
                await asyncio.to_thread(handle.close)

        return ArtifactDownload(content_length=size, chunks=chunks())


class S3CompatibleArtifactStore(ArtifactStore):
    def __init__(self, settings: Settings) -> None:
        required = {
            "S3_ENDPOINT_URL": settings.s3_endpoint_url,
            "S3_BUCKET": settings.s3_bucket,
            "S3_ACCESS_KEY_ID": settings.s3_access_key_id,
            "S3_SECRET_ACCESS_KEY": settings.s3_secret_access_key,
        }
        missing = [name for name, value in required.items() if not value]
        if missing:
            raise AdapterNotConfiguredError(
                "S3-compatible artifact storage is not configured; missing " + ", ".join(missing)
            )
        try:
            import boto3  # type: ignore[import-untyped]
            from botocore.config import Config  # type: ignore[import-untyped]
            from botocore.exceptions import ClientError  # type: ignore[import-untyped]
        except ImportError as exc:  # pragma: no cover - optional production dependency
            raise AdapterNotConfiguredError(
                "S3 artifact storage requires the 'artifacts' optional dependency"
            ) from exc
        self.bucket = settings.s3_bucket or ""
        self.client_error = ClientError
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            aws_access_key_id=settings.s3_access_key_id,
            aws_secret_access_key=(
                settings.s3_secret_access_key.get_secret_value()
                if settings.s3_secret_access_key
                else None
            ),
            aws_session_token=(
                settings.s3_session_token.get_secret_value() if settings.s3_session_token else None
            ),
            region_name=settings.s3_region,
            config=Config(
                signature_version="s3v4",
                s3={"addressing_style": settings.s3_addressing_style},
            ),
        )

    def local_path(self, key: str) -> None:
        del key
        return None

    async def put_bytes(self, key: str, content: bytes, content_type: str) -> str:
        normalized = safe_artifact_key(key)
        await asyncio.to_thread(
            self.client.put_object,
            Bucket=self.bucket,
            Key=normalized,
            Body=content,
            ContentType=content_type,
        )
        # Persist only an opaque same-origin key. Signed URLs are minted just-in-time by the
        # artifact route and must never enter the database, event stream or logs.
        return f"/api/v1/artifacts/{quote(normalized)}"

    async def signed_url(self, key: str, *, expires_seconds: int = 900) -> str:
        normalized = safe_artifact_key(key)
        try:
            await asyncio.to_thread(self.client.head_object, Bucket=self.bucket, Key=normalized)
        except self.client_error as exc:
            if str(exc.response.get("Error", {}).get("Code")) in {
                "404",
                "NoSuchKey",
                "NotFound",
            }:
                raise FileNotFoundError(normalized) from exc
            raise
        return await asyncio.to_thread(
            self.client.generate_presigned_url,
            "get_object",
            Params={"Bucket": self.bucket, "Key": normalized},
            ExpiresIn=expires_seconds,
        )

    async def get_bytes(self, key: str, *, max_bytes: int = 5_000_000) -> bytes:
        normalized = safe_artifact_key(key)
        try:
            metadata = await asyncio.to_thread(
                self.client.head_object, Bucket=self.bucket, Key=normalized
            )
        except self.client_error as exc:
            if str(exc.response.get("Error", {}).get("Code")) in {
                "404",
                "NoSuchKey",
                "NotFound",
            }:
                raise FileNotFoundError(normalized) from exc
            raise
        if int(metadata.get("ContentLength", 0)) > max_bytes:
            raise ValueError("artifact exceeds read limit")
        response = await asyncio.to_thread(
            self.client.get_object, Bucket=self.bucket, Key=normalized
        )
        body = response["Body"]
        try:
            content = await asyncio.to_thread(body.read, max_bytes + 1)
        finally:
            await asyncio.to_thread(body.close)
        if len(content) > max_bytes:
            raise ValueError("artifact exceeds read limit")
        return bytes(content)

    async def stream_bytes(
        self,
        key: str,
        *,
        max_bytes: int = 5_000_000,
        chunk_size: int = 64 * 1024,
    ) -> ArtifactDownload:
        if not 1 <= chunk_size <= 1024 * 1024:
            raise ValueError("invalid artifact chunk size")
        normalized = safe_artifact_key(key)
        try:
            metadata = await asyncio.to_thread(
                self.client.head_object, Bucket=self.bucket, Key=normalized
            )
        except self.client_error as exc:
            if str(exc.response.get("Error", {}).get("Code")) in {
                "404",
                "NoSuchKey",
                "NotFound",
            }:
                raise FileNotFoundError(normalized) from exc
            raise
        size = int(metadata.get("ContentLength", 0))
        if size < 0 or size > max_bytes:
            raise ValueError("artifact exceeds read limit")
        try:
            response = await asyncio.to_thread(
                self.client.get_object, Bucket=self.bucket, Key=normalized
            )
        except self.client_error as exc:
            if str(exc.response.get("Error", {}).get("Code")) in {
                "404",
                "NoSuchKey",
                "NotFound",
            }:
                raise FileNotFoundError(normalized) from exc
            raise
        body = response["Body"]
        response_size = int(response.get("ContentLength", size))
        if response_size < 0 or response_size > max_bytes:
            await asyncio.to_thread(body.close)
            raise ValueError("artifact exceeds read limit")

        async def chunks() -> AsyncIterator[bytes]:
            delivered = 0
            try:
                while chunk := await asyncio.to_thread(body.read, chunk_size):
                    delivered += len(chunk)
                    if delivered > max_bytes:
                        raise ValueError("artifact exceeded read limit while streaming")
                    yield bytes(chunk)
                if delivered != response_size:
                    raise RuntimeError("artifact size changed while streaming")
            finally:
                await asyncio.to_thread(body.close)

        return ArtifactDownload(content_length=response_size, chunks=chunks())


def build_artifact_store(settings: Settings) -> ArtifactStore:
    if settings.artifact_backend == "s3":
        return S3CompatibleArtifactStore(settings)
    return LocalArtifactStore(settings.artifact_local_dir)
