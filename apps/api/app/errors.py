from __future__ import annotations

from dataclasses import dataclass


@dataclass(slots=True)
class ProblemError(Exception):
    status: int
    code: str
    title: str
    detail: str

    def __str__(self) -> str:
        return self.detail


def not_found(entity: str, identifier: str) -> ProblemError:
    return ProblemError(
        status=404,
        code="not_found",
        title=f"{entity} not found",
        detail=f"No {entity.lower()} exists with id '{identifier}'.",
    )


def conflict(code: str, detail: str) -> ProblemError:
    return ProblemError(status=409, code=code, title="Operation rejected", detail=detail)


def forbidden(code: str, detail: str) -> ProblemError:
    return ProblemError(status=403, code=code, title="Operation not permitted", detail=detail)
