from __future__ import annotations

# ruff: noqa: B008 -- FastAPI dependency markers are intentionally evaluated at definition time.
import hmac
import re
from pathlib import PurePosixPath

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import StreamingResponse

from app.api.dependencies import get_artifact_store
from app.errors import ProblemError, not_found
from app.services.protocols import ArtifactStore

router = APIRouter(prefix="/artifacts", tags=["artifacts"])


SAFE_CONTENT_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".json": "application/json",
    ".txt": "text/plain",
}


@router.get("/{key:path}", response_class=StreamingResponse, response_model=None)
async def get_artifact(
    key: str,
    request: Request,
    authorization: str | None = Header(default=None),
    store: ArtifactStore = Depends(get_artifact_store),
) -> StreamingResponse:
    expected = request.app.state.settings.artifact_bearer_token
    if expected is not None:
        supplied = ""
        if authorization and authorization.startswith("Bearer "):
            supplied = authorization.removeprefix("Bearer ").strip()
        if not supplied or not hmac.compare_digest(supplied, expected.get_secret_value()):
            raise ProblemError(
                status=401,
                code="artifact_authentication_required",
                title="Artifact authentication required",
                detail="A valid artifact bearer token is required.",
            )
    try:
        download = await store.stream_bytes(
            key,
            max_bytes=10 * 1024 * 1024,
            chunk_size=64 * 1024,
        )
    except FileNotFoundError as exc:
        raise not_found("Artifact", key) from exc
    except ValueError as exc:
        if "limit" in str(exc) or "exceed" in str(exc):
            raise ProblemError(
                status=413,
                code="artifact_too_large",
                title="Artifact is too large",
                detail="Artifact exceeds the 10 MiB response limit.",
            ) from exc
        raise not_found("Artifact", key) from exc
    suffix = PurePosixPath(key).suffix.lower()
    content_type = SAFE_CONTENT_TYPES.get(suffix, "application/octet-stream")
    raw_filename = PurePosixPath(key).name
    filename = re.sub(r"[^A-Za-z0-9._-]", "_", raw_filename)[:180] or "artifact"
    return StreamingResponse(
        content=download.chunks,
        media_type=content_type,
        headers={
            "Content-Length": str(download.content_length),
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Referrer-Policy": "no-referrer",
        },
    )
