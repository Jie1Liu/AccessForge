from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urlparse

from app.config import Settings
from app.errors import ProblemError


def _is_forbidden_ip(value: str) -> bool:
    address = ipaddress.ip_address(value)
    return bool(
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_multicast
        or address.is_reserved
        or address.is_unspecified
    )


async def validate_external_url(value: str, settings: Settings, *, field: str) -> None:
    parsed = urlparse(value)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ProblemError(
            status=422,
            code="invalid_url",
            title="Invalid URL",
            detail=f"{field} must be an absolute HTTP or HTTPS URL.",
        )
    if parsed.username or parsed.password:
        raise ProblemError(
            status=422,
            code="url_credentials_not_allowed",
            title="Invalid URL",
            detail=f"{field} must not contain embedded credentials.",
        )
    if settings.allow_private_networks:
        return

    host = parsed.hostname.rstrip(".").lower()
    if host in {"localhost", "localhost.localdomain", "metadata.google.internal"} or host.endswith(
        (".localhost", ".local", ".internal")
    ):
        raise ProblemError(
            status=422,
            code="private_network_url",
            title="Unsafe target URL",
            detail=f"{field} resolves to a local or internal host.",
        )
    try:
        if _is_forbidden_ip(host):
            raise ProblemError(
                status=422,
                code="private_network_url",
                title="Unsafe target URL",
                detail=f"{field} resolves to a non-public address.",
            )
    except ValueError:
        pass

    # Production also checks current DNS answers. Adapters must repeat this check at fetch time
    # to protect against DNS rebinding.
    if settings.environment == "production":
        try:
            addresses = await asyncio.to_thread(
                socket.getaddrinfo, host, parsed.port or (443 if parsed.scheme == "https" else 80)
            )
        except socket.gaierror as exc:
            raise ProblemError(
                status=422,
                code="unresolvable_url",
                title="Unresolvable target URL",
                detail=f"{field} could not be resolved.",
            ) from exc
        if any(_is_forbidden_ip(str(item[4][0]).split("%", 1)[0]) for item in addresses):
            raise ProblemError(
                status=422,
                code="private_network_url",
                title="Unsafe target URL",
                detail=f"{field} resolves to a non-public address.",
            )


async def validate_repository_url(value: str, settings: Settings) -> None:
    await validate_external_url(value, settings, field="repository_url")
    parsed = urlparse(value)
    allowed = {item.lower() for item in settings.github_allowed_hosts}
    if parsed.scheme != "https" or (parsed.hostname or "").lower() not in allowed:
        raise ProblemError(
            status=422,
            code="unsupported_repository",
            title="Unsupported repository URL",
            detail=(
                "repository_url must be HTTPS and hosted by an explicitly allowed GitHub or "
                "GitHub Enterprise host."
            ),
        )
    path = parsed.path.strip("/")
    if path.endswith(".git"):
        path = path[:-4]
    if len(path.split("/")) != 2 or parsed.query or parsed.fragment:
        raise ProblemError(
            status=422,
            code="unsupported_repository",
            title="Unsupported repository URL",
            detail="repository_url must identify exactly one GitHub owner/repository pair.",
        )
