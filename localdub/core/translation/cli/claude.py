"""Claude Code in its print mode: the request goes in, one JSON object comes out."""

from __future__ import annotations

import contextlib
import json
import sys
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Any

from localdub.core.translation.cli.base import (
    About,
    Busy,
    CliError,
    CliModel,
    Limit,
    LimitReached,
    NotInstalled,
    Running,
    SignedOut,
    behind_npm,
    find,
)

ABOUT_S = 20.0
LIMITS_S = 90.0
# No tools, no files, no other servers, none of the user's hooks and instructions, and nothing kept
# afterwards: the lines come from a video somebody else made.
CLOSED = [
    "--no-session-persistence", "--restricted", "--strict-mcp-config", "--no-chrome",
    "--disable-slash-commands", "--tools", "",
]  # fmt: skip
# Names that always mean the newest model of their kind, for a Claude Code that cannot list them.
FALLBACK = (("opus", "Claude Opus"), ("sonnet", "Claude Sonnet"), ("haiku", "Claude Haiku"))


def trouble(text: str) -> CliError:
    small = text.lower()
    if "/login" in small or "not logged in" in small or "authentication" in small:
        return SignedOut("Claude Code is not signed in.")
    if "limit" in small:
        return LimitReached(text)
    return Busy(text or "Claude Code failed without a reason.")


def models_of(listed: object, applied: object) -> tuple[CliModel, ...]:
    """`applied` is what the program takes by its own settings when it is not told a model."""
    usual = applied.get("model") if isinstance(applied, dict) else None
    out: list[CliModel] = []
    for m in listed if isinstance(listed, list) else []:
        if not isinstance(m, dict) or m.get("value") == "default" or m.get("overflow") is True:
            continue  # "default" is one of the others by another name; "overflow" are older ones
        model, name = m.get("value"), m.get("displayName")
        if not isinstance(model, str) or not isinstance(name, str) or not model or not name:
            continue
        is_default = usual is not None and m.get("resolvedModel") == usual
        usual = None if is_default else usual
        efforts = m.get("supportedEffortLevels")
        out.append(
            CliModel(
                id=model,
                name=name if name.startswith("Claude") else f"Claude {name}",
                is_default=is_default,
                efforts=tuple(str(e) for e in efforts) if isinstance(efforts, list) else (),
            )
        )
    return tuple(out)


def limits_of(usage: object) -> tuple[Limit, ...]:
    found: list[Limit] = []
    limits = usage.get("rate_limits") if isinstance(usage, dict) else None
    for name, minutes in (("five_hour", 300), ("seven_day", 10_080)):
        one = limits.get(name) if isinstance(limits, dict) else None
        if not isinstance(one, dict) or not isinstance(one.get("utilization"), int | float):
            continue
        again: float | None = None
        with contextlib.suppress(ValueError, TypeError):
            again = datetime.fromisoformat(str(one.get("resets_at"))).timestamp()
        found.append(Limit(minutes, float(one["utilization"]), again))
    return tuple(found)


class _Session:
    def __init__(self, program: Path) -> None:
        self.program = program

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
        cmd: list[str | Path] = [
            self.program, "-p", "--output-format", "json", *CLOSED, "--permission-prompts", "none",
            "--system-prompt", role, "--json-schema", json.dumps(schema), "--model", model,
            "--effort", effort,  # a model without this level takes the next lower one
        ]  # fmt: skip
        with Running(cmd) as run:
            run.write(text, last=True)
            result: dict[str, Any] | None = None
            for message in run.messages(timeout):
                if message.get("type") == "result":
                    result = message
        if result is None:
            raise Busy("Claude Code ended without an answer.")
        # `subtype` can say "success" although it failed.
        if result.get("is_error"):
            errors = result.get("errors")
            first = errors[0] if isinstance(errors, list) and errors else ""
            raise trouble(str(result.get("result") or first or result.get("subtype") or ""))
        answer = result.get("structured_output")
        if not isinstance(answer, dict):
            raise Busy("Claude answered in an unexpected form.")
        return answer


class Claude:
    key = "claude"
    title = "Claude"
    program_title = "Claude Code"
    install_url = "https://code.claude.com/docs/en/setup"

    def program(self) -> Path | None:
        more = [Path.home() / ".local" / "bin"]
        if sys.platform != "win32":
            return find(["claude"], [*more, Path("/opt/homebrew/bin"), Path("/usr/local/bin")])
        found = find(["claude.exe", "claude.cmd"], more)
        if found is not None and found.suffix.lower() == ".cmd":
            return behind_npm(found, "@anthropic-ai/claude-code", "claude.exe")
        return found

    def sign_in_arguments(self) -> list[str]:
        return ["auth", "login"]

    def _status(self, program: Path) -> dict[str, Any]:
        with Running([program, "auth", "status", "--json"]) as run:
            run.write("", last=True)
            value = json.loads(run.rest(ABOUT_S) or "{}")
        return value if isinstance(value, dict) else {}

    def _answers(self, program: Path, asked: list[str], timeout: float) -> dict[str, Any]:
        """Ask the program about itself. No model is asked, so it costs nothing."""
        told: dict[str, Any] = {}
        cmd: list[str | Path] = [
            program, "-p", "--input-format", "stream-json", "--output-format", "stream-json",
            "--verbose", *CLOSED,
        ]  # fmt: skip
        with Running(cmd) as run:
            for name in asked:
                request = {"subtype": name}
                run.send({"type": "control_request", "request_id": name, "request": request})
            for message in run.messages(timeout):
                answer = message.get("response")
                if message.get("type") == "control_response" and isinstance(answer, dict):
                    told[str(answer.get("request_id"))] = answer.get("response")
                    if len(told) == len(asked):
                        break
        return told

    def about(self) -> About:
        program = self.program()
        if program is None:
            return About()

        def ask_models() -> dict[str, Any]:
            with contextlib.suppress(CliError):
                return self._answers(program, ["initialize", "get_settings"], ABOUT_S)
            return {}

        with ThreadPoolExecutor(1) as pool:  # both take seconds: ask at the same time
            asked = pool.submit(ask_models)
            try:
                status = self._status(program)
            except (CliError, ValueError):
                status = {}
            told = asked.result()
        if status.get("loggedIn") is not True:
            return About(installed=True)
        first, settings = told.get("initialize"), told.get("get_settings")
        models = models_of(
            first.get("models") if isinstance(first, dict) else None,
            settings.get("applied") if isinstance(settings, dict) else None,
        )
        plan = status.get("subscriptionType")
        return About(
            installed=True,
            signed_in=True,
            plan=plan if isinstance(plan, str) else None,
            pays_per_use=status.get("authMethod") != "claude.ai" and not plan,
            models=models or tuple(CliModel(i, n) for i, n in FALLBACK),
        )

    def limits(self) -> tuple[Limit, ...]:
        """Claude Code also sums up the history on this computer for it, which takes a while."""
        program = self.program()
        if program is None:
            return ()
        try:
            told = self._answers(program, ["initialize", "get_usage"], LIMITS_S)
        except CliError:
            return ()
        return limits_of(told.get("get_usage"))

    @contextlib.contextmanager
    def session(self) -> Iterator[_Session]:
        program = self.program()
        if program is None:
            raise NotInstalled("Claude Code is not installed on this computer.")
        yield _Session(program)
