from __future__ import annotations

import json
import stat
import sys
from pathlib import Path

if "--help" in sys.argv:
    print("usage: fake-scanner <url> --journey-plan <file>")
    raise SystemExit(0)


def option(name: str) -> str:
    index = sys.argv.index(name)
    return sys.argv[index + 1]


root = Path(option("--artifact-root")).resolve()
screenshot = root / "scan-fixture" / "page.png"
screenshot.parent.mkdir(parents=True)
screenshot.write_bytes(b"bounded-png-fixture")

report = {
    "schemaVersion": "1.0",
    "scanId": "scan-fixture",
    "axe": {
        "violationCount": 1,
        "incompleteCount": 0,
        "violations": [
            {
                "id": "label",
                "impact": "serious",
                "description": "Ensure controls have labels",
                "help": "Form elements must have labels",
                "tags": ["wcag2a", "wcag412"],
                "nodes": [
                    {
                        "impact": "serious",
                        "target": ["#email"],
                        "failureSummary": "Fix the missing email label",
                    },
                    {
                        "impact": "serious",
                        "target": ["#phone"],
                        "failureSummary": "Fix the missing phone label",
                    },
                ],
            }
        ],
    },
    "keyboard": {
        "trace": [
            {
                "index": 0,
                "key": "Tab",
                "selector": "#email",
                "focusVisible": True,
            }
        ]
    },
    "page": {"dom": {"title": "Fixture checkout", "nodeCount": 12}},
    "artifacts": {"screenshot": str(screenshot)},
    "warnings": [],
}

if "--journey-plan" in sys.argv:
    plan_path = Path(option("--journey-plan"))
    if stat.S_IMODE(plan_path.stat().st_mode) != 0o600:
        raise RuntimeError("journey plan must use mode 0600")
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    assertion = next(step for step in plan["steps"] if step["action"].startswith("assert_"))
    report["journey"] = {
        "taskCompleted": True,
        "hasSuccessfulAssertion": True,
        "failedStep": None,
        "trace": [
            {"id": "email", "action": "fill", "value": "secret-test-value", "status": "passed"},
            {"id": assertion["id"], "action": assertion["action"], "status": "passed"},
        ],
    }

print(json.dumps(report))
