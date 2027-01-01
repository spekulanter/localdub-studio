"""Translation through Claude Code and Codex, with a stand-in for both programs."""

from __future__ import annotations

import sys
import threading
import time
from pathlib import Path

import pytest

from localdub.core.timeline.models import DialogueSegment
from localdub.core.translation.cli import CliError, base, is_cloud, split_id
from localdub.core.translation.cli.translator import BATCH_LINES, CliTranslator
from tests.cloud.conftest import Stage

BOTH = pytest.mark.parametrize("model", ["@claude/opus", "@gpt/gpt-9"])


def segs(n: int, text: str = "Line") -> list[DialogueSegment]:
    return [
        DialogueSegment(id=i, start=i * 3.0, end=i * 3.0 + 2, source_text=f"{text} {i}")
        for i in range(1, n + 1)
    ]


def translator(model: str = "@claude/opus") -> CliTranslator:
    return CliTranslator(model, sleep=lambda _: None)


def lines(**texts: str) -> dict[str, object]:
    return {"lines": [{"id": int(k[1:]), "text": v} for k, v in texts.items()]}


def sent_effort(stage: Stage, model: str) -> str | None:
    if model.startswith("@claude"):
        args = stage.requests()[-1]["args"]
        return str(args[args.index("--effort") + 1])
    return next(x["turn"] for x in reversed(stage.log()) if "turn" in x).get("effort")


@BOTH
def test_the_level_of_thinking_is_always_sent(stage: Stage, model: str) -> None:
    translator(model).translate_segments(segs(1), "en", "sk")
    assert sent_effort(stage, model) == "medium"  # not what the program is set to for other work
    CliTranslator(model, effort="high").translate_segments(segs(1), "en", "sk")
    assert sent_effort(stage, model) == "high"


@pytest.mark.parametrize(
    ("offered", "sent"),
    [(["low", "high"], "low"), (["high", "ultra"], "high"), (["none"], None), ([], "medium")],
)
def test_codex_gets_only_a_level_the_model_has(
    stage: Stage, offered: list[str], sent: str | None
) -> None:
    levels = [{"reasoningEffort": e} for e in offered]
    stage.plan(
        **{"model/list": {"data": [{"model": "gpt-9", "supportedReasoningEfforts": levels}]}}
    )
    translator("@gpt/gpt-9").translate_segments(segs(1), "en", "sk")
    assert sent_effort(stage, "@gpt/gpt-9") == sent


def test_a_damaged_level_becomes_the_usual_one() -> None:
    assert base.effort_for({"claude": "high"}, "@claude/opus") == "high"
    assert base.effort_for({"claude": "high"}, "@gpt/gpt-9") == "medium"
    assert base.effort_for({"gpt": "--dangerous"}, "@gpt/gpt-9") == "medium"


def test_more_thinking_gets_more_time() -> None:
    given: list[float] = []

    class Sessionlike:
        def ask(self, *, timeout: float, **_: object) -> dict[str, object]:
            given.append(timeout)
            return {}

    for effort in ("low", "medium", "max"):
        made = CliTranslator("@claude/opus", effort=effort)
        made._ask(Sessionlike(), "", {}, {}, timeout=100.0)  # type: ignore[arg-type]
    assert given == [100.0, 100.0, 400.0]


def test_names_of_cloud_models() -> None:
    assert is_cloud("@claude/opus") and not is_cloud("translategemma:12b") and not is_cloud(None)
    assert split_id("@gpt/gpt-6.3-astra") == ("gpt", "gpt-6.3-astra")
    assert split_id("@claude/claude-opus-5-6[1m]")[1] == "claude-opus-5-6[1m]"
    # the name becomes an argument of a program: nothing that could be an option or a command
    for bad in ("@claude/", "@claude/--settings", "@other/x", "@claude/a b", "@claude/x\n", "opus"):
        with pytest.raises(CliError):
            split_id(bad)


@BOTH
def test_every_line_gets_its_translation(stage: Stage, model: str) -> None:
    out = translator(model).translate_segments(segs(3), "en", "sk")
    assert out == ["Veta 1.", "Veta 2.", "Veta 3."]
    body = stage.requests()[0]["body"]
    assert body["translate"][0] == {
        "id": 1, "speaker": "S1", "text": "Line 1", "max_chars": 34,
    }  # fmt: skip


@BOTH
def test_a_missing_line_is_asked_for_again(stage: Stage, model: str) -> None:
    stage.plan(steps=[lines(_1="Jeden.", _3="Tri.", _77="Navyše."), "ok"])
    assert translator(model).translate_segments(segs(3), "en", "sk") == [
        "Jeden.",
        "Veta 2.",
        "Tri.",
    ]
    again = stage.requests()[1]["body"]
    assert [x["id"] for x in again["translate"]] == [2]
    assert "Jeden." in str(again["context_before"])


@BOTH
def test_a_line_that_never_comes_is_an_error_not_a_gap(stage: Stage, model: str) -> None:
    stage.plan(steps=[lines(_1="Jeden.")])
    with pytest.raises(CliError, match="line 2"):
        translator(model).translate_segments(segs(2), "en", "sk")


def test_a_line_too_long_is_shortened_and_the_shorter_one_is_kept(stage: Stage) -> None:
    stage.plan(steps=[lines(_1="x" * 90), lines(_1="Krátko.")])
    assert translator().translate_segments(segs(1), "en", "sk") == ["Krátko."]
    assert stage.requests()[1]["body"]["translate"][0]["too_long"] == "x" * 90


def test_a_line_that_stays_long_is_kept_for_the_editor(stage: Stage) -> None:
    stage.plan(steps=[lines(_1="x" * 90), lines(_1="y" * 95)])
    assert translator().translate_segments(segs(1), "en", "sk") == ["x" * 90]
    assert len(stage.requests()) == 2


def test_letters_the_voice_cannot_read_are_dropped(stage: Stage) -> None:
    stage.plan(steps=[lines(_1="Dobrý привет deň.")])
    assert translator().translate_segments(segs(1), "en", "sk") == ["Dobrý deň."]


@pytest.mark.parametrize(
    ("model", "said"),
    [("@claude/opus", "You've hit your session limit"), ("@gpt/gpt-9", "usageLimitExceeded")],
)
def test_after_the_limit_the_work_goes_on_where_it_stopped(
    stage: Stage, tmp_path: Path, model: str, said: str
) -> None:
    store = tmp_path / "partial.json"
    all_lines = segs(BATCH_LINES + 5)
    stage.plan(steps=["ok", said])
    first = translator(model)
    first.resume_from(store)
    with pytest.raises(CliError, match="limit of your .* are kept"):
        first.translate_segments(all_lines, "en", "sk")
    assert len(stage.requests()) == 2  # a used-up limit is not asked again and again

    stage.plan()
    second = translator(model)
    second.resume_from(store)
    out = second.translate_segments(all_lines, "en", "sk")
    assert out == [f"Veta {s.id}." for s in all_lines]
    last = stage.requests()[2]["body"]
    assert [x["id"] for x in last["translate"]] == [s.id for s in all_lines[BATCH_LINES:]]
    assert last["context_before"][-1]["translation"] == f"Veta {BATCH_LINES}."
    second.finished()
    assert not store.exists()


def test_kept_lines_are_not_used_for_another_model_or_text(stage: Stage, tmp_path: Path) -> None:
    store = tmp_path / "partial.json"
    for model, text in (
        ("@claude/opus", "Line"),
        ("@claude/haiku", "Line"),
        ("@claude/haiku", "X"),
    ):
        t = translator(model)
        t.resume_from(store)
        t.translate_segments(segs(1, text), "en", "sk")
    assert len(stage.requests()) == 3


@pytest.mark.parametrize(
    ("model", "said"),
    [("@claude/opus", "Not logged in · Please run /login"), ("@gpt/gpt-9", "unauthorized")],
)
def test_signed_out_is_said_plainly(stage: Stage, model: str, said: str) -> None:
    stage.plan(steps=[said])
    with pytest.raises(CliError, match="not signed in. Sign in on the AI models page"):
        translator(model).translate_segments(segs(1), "en", "sk")
    assert len(stage.requests()) == 1


@BOTH
def test_a_passing_problem_is_tried_again(stage: Stage, model: str) -> None:
    stage.plan(steps=["Overloaded", "Overloaded", "ok"])
    assert translator(model).translate_segments(segs(1), "en", "sk") == ["Veta 1."]


@BOTH
def test_cancelling_ends_the_program(stage: Stage, model: str) -> None:
    stage.plan(steps=["hang"])
    failed: list[BaseException] = []

    def work() -> None:
        try:
            CliTranslator(
                model, sleep=lambda _: stage.plan(steps=["unauthorized /login"])
            ).translate_segments(segs(1), "en", "sk")
        except CliError as exc:
            failed.append(exc)

    thread = threading.Thread(target=work)
    thread.start()
    deadline = time.monotonic() + 20
    while not stage.requests() and time.monotonic() < deadline:
        time.sleep(0.05)
    running = list(base._active)
    assert running
    base.terminate_active()
    thread.join(timeout=20)
    assert not thread.is_alive() and failed
    assert all(p.poll() is not None for p in running)


def test_a_program_that_has_ended_is_not_waited_for_again() -> None:
    # It still takes what is written to it, as a program does for a moment while it is being ended.
    script = "import os, time; os.close(1); time.sleep(30)"
    with base.Running([sys.executable, "-c", script]) as run:
        assert list(run.messages(20)) == []
        run.send({"id": 1})
        started = time.monotonic()
        assert list(run.messages(10)) == []
        assert run.rest(10) == ""
        assert time.monotonic() - started < 5


@BOTH
def test_the_programs_get_no_tools_no_keys_and_an_empty_folder(
    stage: Stage, monkeypatch: pytest.MonkeyPatch, model: str
) -> None:
    for name in ("ANTHROPIC_API_KEY", "OPENAI_API_KEY", "CODEX_API_KEY", "ANTHROPIC_BASE_URL",
                 "CLAUDE_CODE_EFFORT_LEVEL", "CLAUDE_EFFORT"):  # fmt: skip
        monkeypatch.setenv(name, "secret")
    stage.plan(**{"config/read": {"config": {"mcp_servers": {"blender": {}}}}})
    translator(model).translate_segments(segs(1), "en", "sk")
    got = stage.requests()[0]
    assert got["files"] == []
    assert not [v for v in got["env"] if "API_KEY" in v or "BASE_URL" in v or "EFFORT" in v]
    if model.startswith("@claude"):
        assert got["args"][got["args"].index("--tools") + 1] == ""
        for flag in ("--restricted", "--strict-mcp-config", "--no-session-persistence"):
            assert flag in got["args"]
    else:
        assert "features.shell_tool=false" in got["args"]
        assert 'web_search="disabled"' in got["args"]
        thread = next(x["thread"] for x in stage.log() if "thread" in x)
        assert thread["sandbox"] == "read-only" and thread["approvalPolicy"] == "never"
        assert thread["ephemeral"] is True
        assert thread["config"]["mcp_servers"] == {"blender": {"enabled": False}}
        refused = [x["unasked"] for x in stage.log() if "unasked" in x and "id" in x["unasked"]]
        assert refused and "error" in refused[0]


@BOTH
def test_suggestions_are_different_and_usable(stage: Stage, model: str) -> None:
    now = "Toto je súčasné znenie."
    stage.plan(steps=[{"options": [now, "Kratšie.", '"Kratšie."', "Инак.", "", "Iné znenie."]}])
    all_lines = segs(3)
    for s in all_lines:
        s.translated_text = f"Preklad {s.id}"
    out = translator(model).suggest(
        all_lines, 2, current=now, budget=34, kind="shorter", source_lang="en"
    )
    assert out == ["Kratšie.", "Iné znenie."]
    body = stage.requests()[0]["body"]
    assert body["line"]["max_chars"] == len(now) - 1
    assert body["context_before"][0]["translation"] == "Preklad 1"
