from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from localdub.core.translation.cli import base
from localdub.core.translation.cli.claude import Claude
from localdub.core.translation.cli.codex import Codex

STAND_IN = Path(__file__).with_name("stand_in.py")


class Stage:
    """Both programs replaced by the stand-in; `plan` says what it answers."""

    def __init__(self, folder: Path) -> None:
        self.file = folder / "plan.json"
        self.plan()

    def plan(self, **plan: Any) -> None:
        self.file.write_text(json.dumps(plan), encoding="utf-8")

    def log(self) -> list[dict[str, Any]]:
        log = self.file.with_suffix(".log")
        lines = log.read_text(encoding="utf-8").splitlines() if log.is_file() else []
        return [json.loads(x) for x in lines]

    def requests(self) -> list[dict[str, Any]]:
        return [x for x in self.log() if "body" in x]


@pytest.fixture
def stage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Stage:
    made = Stage(tmp_path)
    monkeypatch.setenv("LOCALDUB_STAND_IN", str(made.file))
    empty = tmp_path / "empty"
    empty.mkdir()
    monkeypatch.setattr(base, "work_folder", lambda: empty)
    real = subprocess.Popen

    def start(cmd: list[str], **kw: Any) -> Any:
        if Path(cmd[0]).name.startswith("stand-in-"):
            cmd = [sys.executable, str(STAND_IN), *cmd[1:]]
        return real(cmd, **kw)

    monkeypatch.setattr(base.subprocess, "Popen", start)
    monkeypatch.setattr(Claude, "program", lambda self: tmp_path / "stand-in-claude")
    monkeypatch.setattr(Codex, "program", lambda self: tmp_path / "stand-in-codex")
    return made
