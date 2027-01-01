"""Codex through its app server: one JSON message per line in both directions."""

from __future__ import annotations

import contextlib
import json
import os
import re
import sys
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from localdub.core import updates
from localdub.core.translation.cli.base import (
    EFFORTS,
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
    nearest_effort,
    work_folder,
)

ABOUT_S = 20.0
# Everything a translator has no use for.
OFF = (
    "apps", "browser_use", "browser_use_external", "computer_use", "goals", "hooks",
    "image_generation", "in_app_browser", "memories", "multi_agent", "plugins", "shell_tool",
    "tool_suggest", "unified_exec",
)  # fmt: skip
_VERSION = re.compile(r"(\d+)\.(\d+)\.(\d+)(\S*)")


def version_of(text: str) -> tuple[int, int, int, bool] | None:
    """`codex-cli 0.180.0-alpha.5` -> (0, 180, 0, False); a finished version beats a trial."""
    m = _VERSION.search(text)
    return (int(m[1]), int(m[2]), int(m[3]), not m[4]) if m else None


def _ask_version(program: Path) -> tuple[int, int, int, bool] | None:
    try:
        with Running([program, "--version"]) as run:
            return version_of(run.rest(6.0))
    except CliError:
        return None


_newest: dict[tuple[tuple[Path, float], ...], Path] = {}
_newest_lock = threading.Lock()


def newest(files: list[Path]) -> Path | None:
    """Codex can be here twice: as a command and inside the app from the Store. Only the newer one
    knows the newest models. Each is asked for its version once, and again when it was replaced."""
    if len(files) < 2:
        return files[0] if files else None
    key = tuple((f, f.stat().st_mtime) for f in files)
    with _newest_lock:
        if key not in _newest:
            versions = [_ask_version(f) or (-1, 0, 0, False) for f in files]
            _newest.clear()
            _newest[key] = files[versions.index(max(versions))]
        return _newest[key]


def store_programs() -> list[Path]:
    """The Codex inside the Store app. Its folder cannot be listed, but Windows notes its place."""
    if sys.platform != "win32":
        return []
    import winreg

    base = (
        r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel"
        r"\Repository\Packages"
    )
    found: list[Path] = []
    with contextlib.suppress(OSError), winreg.OpenKey(winreg.HKEY_CURRENT_USER, base) as packages:
        for i in range(winreg.QueryInfoKey(packages)[0]):
            name = winreg.EnumKey(packages, i)
            if not name.startswith("OpenAI.Codex_"):
                continue
            with contextlib.suppress(OSError), winreg.OpenKey(packages, name) as one:
                folder, _ = winreg.QueryValueEx(one, "PackageRootFolder")
                program = Path(str(folder)) / "app" / "resources" / "codex.exe"
                if program.is_file():
                    found.append(program)
    return found


def trouble(error: object) -> CliError:
    e = error if isinstance(error, dict) else {}
    why = str(e.get("message") or "Codex failed without a reason.")
    kind = e.get("codexErrorInfo")
    if kind in ("usageLimitExceeded", "rateLimitExceeded", "sessionBudgetExceeded"):
        return LimitReached(why)
    if kind == "unauthorized":
        return SignedOut("Codex is not signed in.")
    return Busy(why)


class _Server:
    """A conversation with the app server."""

    def __init__(self, run: Running) -> None:
        self.run = run
        self._asked = 0

    def _hear(self, timeout: float) -> Iterator[dict[str, Any]]:
        for message in self.run.messages(timeout):
            if "method" in message and "id" in message:
                # It asks for a permission or a tool: nothing is ever granted.
                refusal = {"code": -32601, "message": "not available"}
                self.run.send({"id": message["id"], "error": refusal})
                continue
            yield message
        raise Busy("Codex ended without an answer.")

    def call(self, method: str, params: dict[str, Any], timeout: float = ABOUT_S) -> dict[str, Any]:
        self._asked += 1
        self.run.send({"id": self._asked, "method": method, "params": params})
        for message in self._hear(timeout):
            if message.get("id") == self._asked:
                if message.get("error"):
                    raise trouble(message["error"])
                result = message.get("result")
                return result if isinstance(result, dict) else {}
        raise AssertionError  # _hear never ends without raising

    def greet(self) -> None:
        me = {"name": "localdub", "title": "LocalDub Studio", "version": updates.current_version()}
        self.call("initialize", {"clientInfo": me})
        self.run.send({"method": "initialized"})

    def turn(self, params: dict[str, Any], timeout: float) -> str:
        self.call("turn/start", params)
        last = ""
        for message in self._hear(timeout):
            method, p = message.get("method"), message.get("params") or {}
            if method == "item/completed" and (p.get("item") or {}).get("type") == "agentMessage":
                last = str(p["item"].get("text") or "")
            elif method == "error" and p.get("willRetry") is not True:
                raise trouble(p.get("error"))
            elif method == "turn/completed":
                turn = p.get("turn") or {}
                if turn.get("status") == "failed":
                    raise trouble(turn.get("error"))
                if turn.get("status") == "interrupted":
                    raise Busy("Codex was interrupted.")
                return last
        raise AssertionError


def models_of(listed: dict[str, Any]) -> tuple[CliModel, ...]:
    out: list[CliModel] = []
    data = listed.get("data")
    for m in data if isinstance(data, list) else []:
        if not isinstance(m, dict) or m.get("hidden") is True:
            continue
        model = m.get("model") or m.get("id")
        if not isinstance(model, str):
            continue
        efforts = [
            str(e["reasoningEffort"])
            for e in m.get("supportedReasoningEfforts") or []
            if isinstance(e, dict) and "reasoningEffort" in e
        ]
        name = str(m.get("displayName") or model)
        out.append(CliModel(model, name, m.get("isDefault") is True, tuple(efforts)))
    return tuple(out)


def limits_of(answer: dict[str, Any]) -> tuple[Limit, ...]:
    limits = answer.get("rateLimits")
    found: list[Limit] = []
    for which in ("primary", "secondary"):
        one = limits.get(which) if isinstance(limits, dict) else None
        if not isinstance(one, dict):
            continue
        minutes, used, again = (
            one.get("windowDurationMins"), one.get("usedPercent"), one.get("resetsAt"),
        )  # fmt: skip
        if isinstance(minutes, int) and isinstance(used, int | float):
            resets = float(again) if isinstance(again, int | float) else None
            found.append(Limit(minutes, float(used), resets))
    return tuple(found)


class _Session:
    def __init__(self, server: _Server, others: list[str]) -> None:
        self.server = server
        # The servers the user connected to Codex for other work are not started for us.
        self.config = {"mcp_servers": {name: {"enabled": False} for name in others}}
        self._offered: dict[str, tuple[str, ...]] | None = None

    def _level(self, model: str, effort: str) -> dict[str, str]:
        """A level the model does not have would be refused, so look first (no model is asked)."""
        if self._offered is None:
            try:
                listed = models_of(self.server.call("model/list", {}))
            except CliError:
                listed = ()
            self._offered = {m.id: m.efforts for m in listed}
        level = nearest_effort(effort, self._offered.get(model) or EFFORTS)
        return {"effort": level} if level else {}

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
        opened = self.server.call(
            "thread/start",
            {
                "cwd": str(work_folder()),
                "sandbox": "read-only",
                "approvalPolicy": "never",
                "ephemeral": True,  # nothing of it stays in the user's list of conversations
                "baseInstructions": role,
                "config": self.config,
                "model": model,
            },
            timeout=60.0,
        )
        thread = (opened.get("thread") or {}).get("id")
        if not isinstance(thread, str):
            raise Busy("Codex did not open a conversation.")
        said = self.server.turn(
            {
                "threadId": thread,
                "input": [{"type": "text", "text": text, "text_elements": []}],
                "outputSchema": schema,
                **self._level(model, effort),
            },
            timeout,
        )
        try:
            answer = json.loads(said)
        except ValueError:
            answer = None
        if not isinstance(answer, dict):
            raise Busy("GPT answered in an unexpected form.")
        return answer


class Codex:
    key = "gpt"
    title = "ChatGPT"
    program_title = "Codex"
    install_url = "https://developers.openai.com/codex/cli"

    def program(self) -> Path | None:
        home = Path.home() / ".local" / "bin"
        if sys.platform != "win32":
            return find(["codex"], [home, Path("/opt/homebrew/bin"), Path("/usr/local/bin")])
        npm = [Path(os.environ["APPDATA"]) / "npm"] if os.environ.get("APPDATA") else []
        found = find(["codex.exe", "codex.cmd"], [*npm, home])
        if found is not None and found.suffix.lower() == ".cmd":
            found = behind_npm(found, "@openai/codex", "codex.exe")
        return newest([*([found] if found else []), *store_programs()])

    def sign_in_arguments(self) -> list[str]:
        return ["login"]

    @contextlib.contextmanager
    def _server(self, settings: tuple[str, ...] = ()) -> Iterator[_Server]:
        program = self.program()
        if program is None:
            raise NotInstalled("Codex is not installed on this computer.")
        with Running([program, "app-server", *(x for s in settings for x in ("-c", s))]) as run:
            server = _Server(run)
            server.greet()
            yield server

    def about(self) -> About:
        if self.program() is None:
            return About()
        try:
            with self._server() as server:
                account = server.call("account/read", {"refreshToken": False}).get("account")
                if not isinstance(account, dict):
                    return About(installed=True)
                models = models_of(server.call("model/list", {}))
        except CliError:
            return About(installed=True)
        plan = account.get("planType")
        return About(
            installed=True,
            signed_in=True,
            plan=plan if isinstance(plan, str) else None,
            pays_per_use=account.get("type") != "chatgpt",
            models=models,
        )

    def limits(self) -> tuple[Limit, ...]:
        try:
            with self._server() as server:
                return limits_of(server.call("account/rateLimits/read", {}))
        except CliError:  # not every kind of account has them
            return ()

    @contextlib.contextmanager
    def session(self) -> Iterator[_Session]:
        settings = (
            *(f"features.{name}=false" for name in OFF),
            'web_search="disabled"',
            "project_doc_max_bytes=0",  # the user's notes for programming do not matter here
        )
        with self._server(settings) as server:
            config = server.call("config/read", {}).get("config")
            others = config.get("mcp_servers") if isinstance(config, dict) else None
            yield _Session(server, list(others) if isinstance(others, dict) else [])
