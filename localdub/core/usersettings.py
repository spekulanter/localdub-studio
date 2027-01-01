"""Settings the user changes in the app (kept in the data folder, so they survive updates)."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from localdub.core.translation.cli.base import EFFORTS

log = logging.getLogger(__name__)

FILE_NAME = "user-settings.json"  # in the data folder
MIN_UPLOAD_MB = 100
MAX_UPLOAD_MB = 1_000_000  # about 1 TB


def valid_upload_mb(value: object) -> bool:
    if not isinstance(value, int) or isinstance(value, bool):
        return False
    return MIN_UPLOAD_MB <= value <= MAX_UPLOAD_MB


def valid_efforts(value: object) -> bool:
    """Level of thinking by account, e.g. {"claude": "high"}."""
    return isinstance(value, dict) and all(
        k in ("claude", "gpt") and v in EFFORTS for k, v in value.items()
    )


def load(path: Path) -> dict[str, Any]:
    """What the user changed; anything unreadable or out of range is left out."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        log.warning("Ignoring unreadable %s", path)
        return {}
    if not isinstance(raw, dict):
        return {}
    out: dict[str, Any] = {}
    if valid_upload_mb(raw.get("max_upload_mb")):
        out["max_upload_mb"] = raw["max_upload_mb"]
    if isinstance(raw.get("cloud_accounts"), bool):
        out["cloud_accounts"] = raw["cloud_accounts"]
    if valid_efforts(raw.get("cloud_effort")):
        out["cloud_effort"] = raw["cloud_effort"]
    return out


def save(path: Path, values: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(values, indent=2), encoding="utf-8")
    tmp.replace(path)
