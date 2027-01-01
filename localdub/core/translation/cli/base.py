"""What Claude Code and Codex have in common: finding them, starting them, and what can go wrong."""

from __future__ import annotations

import contextlib
import json
import logging
import os
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from localdub.core.platform import kill_tree

log = logging.getLogger(__name__)

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
CREATE_NEW_CONSOLE = 0x00000010
# The first character may not be a dash: the name becomes an argument of the program.
_CLOUD_ID = re.compile(r"@(claude|gpt)/([A-Za-z0-9][A-Za-z0-9._\[\]-]{0,79})")

# Variables that would make the programs bill an API account instead of using the subscription, or
# talk to another server. Also the marks of a session this program may have been started from.
_DROP_PREFIXES = ("ANTHROPIC_", "OPENAI_", "AZURE_OPENAI_")
_DROP = {
    "CODEX_API_KEY", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT",
    "CLAUDE_EFFORT",
    "CLAUDE_CODE_EFFORT_LEVEL",  # would win over the level chosen in LocalDub
    "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY",
}  # fmt: skip


class CliError(RuntimeError):
    """The program could not do what was asked; the message is shown to the user."""


class NotInstalled(CliError):
    pass


class SignedOut(CliError):
    pass


class LimitReached(CliError):
    """The plan has nothing left for now."""


class Busy(CliError):
    """A passing problem (network, overloaded servers): worth another try."""


@dataclass(frozen=True)
class CliModel:
    id: str  # as the program knows it
    name: str
    is_default: bool = False
    efforts: tuple[str, ...] = ()


@dataclass(frozen=True)
class Limit:
    minutes: int  # length of the window
    used_percent: float
    resets_at: float | None  # Unix time


@dataclass(frozen=True)
class About:
    installed: bool = False
    signed_in: bool = False
    plan: str | None = None  # "max", "plus", ...
    pays_per_use: bool = False  # signed in with an API key: every request costs money
    models: tuple[CliModel, ...] = ()


class Helper(Protocol):
    """One of the two programs."""

    key: str  # "claude" | "gpt"
    title: str
    program_title: str
    install_url: str

    def program(self) -> Path | None: ...

    def about(self) -> About:
        """Installed, signed in, which models. Takes a few seconds; asks no model."""
        ...

    def limits(self) -> tuple[Limit, ...]:
        """What is used of the plan. Can take a minute; asks no model."""
        ...

    def sign_in_arguments(self) -> list[str]: ...

    def session(self) -> contextlib.AbstractContextManager[Session]: ...


class Session(Protocol):
    def ask(
        self,
        *,
        role: str,
        text: str,
        schema: dict[str, Any],
        model: str,
        effort: str,
        timeout: float,
    ) -> dict[str, Any]:
        """One request without any memory of earlier ones; the answer follows `schema`."""
        ...


def is_cloud(model: str | None) -> bool:
    return bool(model) and str(model).startswith("@")


def split_id(model: str) -> tuple[str, str]:
    """'@claude/opus' -> ('claude', 'opus'). Raises CliError for anything else."""
    m = _CLOUD_ID.fullmatch(model)
    if m is None:
        raise CliError(f"'{model}' is not a known translation model.")
    return m.group(1), m.group(2)


# How much a model thinks before it answers, from the quickest. The programs know more levels, but
# those are for long work on code.
EFFORTS = ("low", "medium", "high", "xhigh", "max")
DEFAULT_EFFORT = "medium"


def effort_for(chosen: Mapping[str, str], model: str) -> str:
    """The level the user chose for the account of this model."""
    effort = chosen.get(split_id(model)[0], DEFAULT_EFFORT)
    return effort if effort in EFFORTS else DEFAULT_EFFORT  # it becomes a program argument


def nearest_effort(wanted: str, offered: Sequence[str]) -> str | None:
    """The level itself or the next lower one the model has; None if it has none of them."""
    known = [e for e in EFFORTS if e in offered]
    below = [e for e in known if EFFORTS.index(e) <= EFFORTS.index(wanted)]
    return below[-1] if below else (known[0] if known else None)


# ----- finding and starting ------------------------------------------------------------------


def find(names: Sequence[str], more: Sequence[Path] = ()) -> Path | None:
    """The first of `names` on the PATH or in `more`. Never the current folder."""
    on_path = [Path(p.strip('"')) for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    for folder in [*(p for p in on_path if p.is_absolute()), *more]:
        for name in names:
            file = folder / name
            with contextlib.suppress(OSError):
                if file.is_file():
                    return file
    return None


def behind_npm(script: Path, package: str, exe: str) -> Path | None:
    """The real program behind the .cmd script npm makes. Starting the script would pass our
    arguments through the command interpreter, which reads special characters in them."""
    root = script.parent / "node_modules" / package
    with contextlib.suppress(OSError):
        return next((p for p in sorted(root.rglob(exe)) if p.is_file()), None)
    return None


def clean_env() -> dict[str, str]:
    return {
        k: v
        for k, v in os.environ.items()
        if k.upper() not in _DROP and not k.upper().startswith(_DROP_PREFIXES)
    }


def work_folder() -> Path:
    """An empty folder: the programs look for instructions and settings where they are started."""
    folder = Path(tempfile.gettempdir()) / "localdub-empty"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


_active: set[subprocess.Popen[str]] = set()
_active_lock = threading.Lock()


def terminate_active() -> None:
    """Stop every program that is still answering (the dub was cancelled)."""
    with _active_lock:
        running = list(_active)
    for proc in running:
        kill_tree(proc.pid)


class Running:
    """A started program whose output is read line by line, each line one JSON value."""

    def __init__(self, cmd: Sequence[str | Path]) -> None:
        try:
            self.proc = subprocess.Popen(  # noqa: S603 - list arguments, no shell
                [str(c) for c in cmd],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                cwd=work_folder(),
                env=clean_env(),
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=CREATE_NO_WINDOW,
            )
        except OSError as exc:
            raise NotInstalled(f"{Path(str(cmd[0])).name} could not be started: {exc}") from exc
        self._lines: queue.Queue[str | None] = queue.Queue()
        with _active_lock:
            _active.add(self.proc)
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self) -> None:
        assert self.proc.stdout is not None
        with contextlib.suppress(OSError, ValueError):
            for line in self.proc.stdout:
                self._lines.put(line)
        self._lines.put(None)

    def _next(self, deadline: float) -> str | None:
        """The next line, None once the program has ended. queue.Empty when nothing came in time."""
        line = self._lines.get(timeout=max(deadline - time.monotonic(), 0.01))
        if line is None:
            self._lines.put(None)  # whoever listens again must not wait for a program that is gone
        return line

    def write(self, text: str, *, last: bool = False) -> None:
        assert self.proc.stdin is not None
        try:
            self.proc.stdin.write(text)
            self.proc.stdin.flush()
            if last:
                self.proc.stdin.close()
        except (OSError, ValueError) as exc:
            raise Busy("The program ended without an answer.") from exc

    def send(self, message: dict[str, Any]) -> None:
        self.write(json.dumps(message, ensure_ascii=False) + "\n")

    def messages(self, timeout: float) -> Iterator[dict[str, Any]]:
        """JSON objects until the program ends. Raises Busy when it stays silent for too long."""
        deadline = time.monotonic() + timeout
        while True:
            try:
                line = self._next(deadline)
            except queue.Empty:
                raise Busy(f"No answer within {timeout / 60:.0f} minutes.") from None
            if line is None:
                return
            try:
                value = json.loads(line)
            except ValueError:
                continue  # a note for people, not for us
            if isinstance(value, dict):
                yield value

    def rest(self, timeout: float) -> str:
        """Everything the program still says, as text."""
        out: list[str] = []
        deadline = time.monotonic() + timeout
        while True:
            try:
                line = self._next(deadline)
            except queue.Empty:
                raise Busy(f"No answer within {timeout:.0f} seconds.") from None
            if line is None:
                return "".join(out)
            out.append(line)

    def close(self, patience: float = 2.0) -> None:
        with contextlib.suppress(OSError, ValueError):
            if self.proc.stdin is not None:
                self.proc.stdin.close()
        try:
            self.proc.wait(timeout=patience)
        except subprocess.TimeoutExpired:
            kill_tree(self.proc.pid)
            with contextlib.suppress(subprocess.TimeoutExpired):
                self.proc.wait(timeout=5)
        with _active_lock:
            _active.discard(self.proc)

    def __enter__(self) -> Running:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()


def open_sign_in(program: Path, arguments: list[str]) -> None:
    """Open the program's own sign-in in a window of its own. Nothing of it comes back to us."""
    if sys.platform == "win32":
        subprocess.Popen(  # noqa: S603 - list arguments, no shell
            [str(program), *arguments],
            cwd=work_folder(),
            env=clean_env(),
            creationflags=CREATE_NEW_CONSOLE,
        )
    elif sys.platform == "darwin":
        import shlex

        script = work_folder().parent / f"localdub-sign-in-{program.stem}.command"
        script.write_text(
            f"#!/bin/bash\nexec {shlex.join([str(program), *arguments])}\n", encoding="utf-8"
        )
        script.chmod(0o700)
        subprocess.Popen(["open", str(script)])  # noqa: S603,S607 - Terminal, list arguments
    else:
        raise CliError("Sign in from a terminal on this system.")
