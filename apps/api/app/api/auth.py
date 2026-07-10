from __future__ import annotations

# ruff: noqa: B008 -- FastAPI security dependencies are definition-time markers.
import hmac

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.errors import ProblemError

bearer_scheme = HTTPBearer(auto_error=False)


async def require_api_auth(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> None:
    expected = request.app.state.settings.api_bearer_token
    if expected is None:
        return
    supplied = (
        credentials.credentials if credentials and credentials.scheme.casefold() == "bearer" else ""
    )
    if not supplied or not hmac.compare_digest(supplied, expected.get_secret_value()):
        raise ProblemError(
            status=401,
            code="authentication_required",
            title="Authentication required",
            detail="A valid API bearer token is required.",
        )
