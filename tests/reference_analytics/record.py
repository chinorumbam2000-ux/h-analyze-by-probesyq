"""Write assurance summaries for the build's analytical_assurance.json (generated/, never committed)."""

from __future__ import annotations

import json
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "generated" / "assurance"


def write_summary(name: str, data: dict) -> Path:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{name}.json"
    path.write_text(json.dumps(data, indent=1, default=float), encoding="utf-8")
    return path
