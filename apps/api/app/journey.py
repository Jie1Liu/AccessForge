from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

JourneyAction = Literal[
    "click",
    "fill",
    "press",
    "select",
    "check",
    "assert_visible",
    "assert_text",
    "assert_url",
]
AllowedKey = Literal[
    "Tab",
    "Shift+Tab",
    "Enter",
    "Escape",
    "Space",
    "ArrowUp",
    "ArrowDown",
]
TextMatch = Literal["contains", "equals"]


class JourneyStep(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    action: JourneyAction
    timeout_ms: int = Field(default=5000, alias="timeoutMs", ge=100, le=10_000)
    selector: str | None = Field(default=None, min_length=1, max_length=500)
    value: str | None = Field(default=None, max_length=1000)
    key: AllowedKey | None = None
    text: str | None = Field(default=None, min_length=1, max_length=1000)
    url: str | None = Field(default=None, min_length=1, max_length=2000)
    match: TextMatch | None = None

    @model_validator(mode="after")
    def validate_action_fields(self) -> JourneyStep:
        selector_actions = {
            "click",
            "fill",
            "select",
            "check",
            "assert_visible",
            "assert_text",
        }
        if self.action in selector_actions and not self.selector:
            raise ValueError(f"{self.action} requires selector")
        if self.selector and ("\x00" in self.selector or "\n" in self.selector):
            raise ValueError("selector contains forbidden control characters")
        if self.action in {"fill", "select"} and self.value is None:
            raise ValueError(f"{self.action} requires value")
        if self.action == "press" and self.key is None:
            raise ValueError("press requires a whitelisted key")
        if self.action == "assert_text" and self.text is None:
            raise ValueError("assert_text requires text")
        if self.action == "assert_url" and self.url is None:
            raise ValueError("assert_url requires url")
        action_fields = {
            "click": {"selector"},
            "fill": {"selector", "value"},
            "press": {"selector", "key"},
            "select": {"selector", "value"},
            "check": {"selector"},
            "assert_visible": {"selector"},
            "assert_text": {"selector", "text", "match"},
            "assert_url": {"url", "match"},
        }
        values = {
            "selector": self.selector,
            "value": self.value,
            "key": self.key,
            "text": self.text,
            "url": self.url,
            "match": self.match,
        }
        unexpected = [
            name
            for name, field_value in values.items()
            if field_value is not None and name not in action_fields[self.action]
        ]
        if unexpected:
            raise ValueError(
                f"{self.action} does not accept fields: {', '.join(sorted(unexpected))}"
            )
        return self


class JourneyPlan(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    version: Literal["1.0"] = "1.0"
    steps: list[JourneyStep] = Field(min_length=1, max_length=30)

    @model_validator(mode="after")
    def require_assertion_and_unique_ids(self) -> JourneyPlan:
        identifiers = [step.id for step in self.steps]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("journey step ids must be unique")
        if not any(step.action.startswith("assert_") for step in self.steps):
            raise ValueError("journey plan requires at least one success assertion")
        return self

    def scanner_payload(self) -> dict[str, object]:
        return self.model_dump(by_alias=True, exclude_none=True)
