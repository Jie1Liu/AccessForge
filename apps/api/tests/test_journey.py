from __future__ import annotations

import pytest
from app.journey import JourneyPlan
from pydantic import ValidationError


def test_journey_plan_serializes_exact_scanner_contract() -> None:
    plan = JourneyPlan.model_validate(
        {
            "version": "1.0",
            "steps": [
                {"id": "email", "action": "fill", "selector": "#email", "value": "qa@example.com"},
                {"id": "submit", "action": "click", "selector": "button[type=submit]"},
                {
                    "id": "done",
                    "action": "assert_text",
                    "selector": "h1",
                    "text": "Order confirmed",
                    "match": "contains",
                    "timeoutMs": 8000,
                },
            ],
        }
    )
    payload = plan.scanner_payload()
    assert payload["version"] == "1.0"
    assert payload["steps"][2]["timeoutMs"] == 8000  # type: ignore[index]
    assert "timeout_ms" not in payload["steps"][2]  # type: ignore[operator]


@pytest.mark.parametrize(
    "steps",
    [
        [{"id": "click", "action": "click", "selector": "button"}],
        [{"id": "script", "action": "evaluate", "value": "alert(1)"}],
        [
            {"id": "click", "action": "click", "selector": "button", "value": "hidden"},
            {"id": "done", "action": "assert_url", "url": "/done"},
        ],
        [
            {"id": "press", "action": "press", "key": "Control+L"},
            {"id": "done", "action": "assert_url", "url": "/done"},
        ],
        [
            {"id": "fill", "action": "fill", "selector": "#a\nbody", "value": "x"},
            {"id": "done", "action": "assert_url", "url": "/done"},
        ],
    ],
)
def test_journey_plan_rejects_unsafe_or_unprovable_steps(steps: list[dict[str, object]]) -> None:
    with pytest.raises(ValidationError):
        JourneyPlan.model_validate({"version": "1.0", "steps": steps})
