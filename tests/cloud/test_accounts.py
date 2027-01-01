"""The accounts as the page sees them, and how a cloud model changes what a dub needs."""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from localdub.api.app import create_app
from localdub.config import Settings
from localdub.core.timeline.models import DialogueSegment
from localdub.core.translation import ollama_setup
from localdub.core.translation.cli import accounts as accounts_mod
from localdub.core.translation.cli.codex import newest, version_of
from tests.cloud.conftest import Stage

SIGNED_IN: dict[str, Any] = {
    "status": {"loggedIn": True, "authMethod": "claude.ai", "subscriptionType": "max",
               "email": "somebody@example.com"},
    "initialize": {"models": [
        {"value": "default", "displayName": "Default", "resolvedModel": "claude-opus-9"},
        {"value": "opus", "displayName": "Opus 9", "resolvedModel": "claude-opus-9"},
        {"value": "old", "displayName": "Opus 1", "resolvedModel": "x", "overflow": True},
        {"value": "haiku", "displayName": "Haiku 9", "resolvedModel": "claude-haiku-9",
         "supportedEffortLevels": ["low", "medium", "high"]}]},
    "get_settings": {"applied": {"model": "claude-opus-9"}},
    "get_usage": {"rate_limits": {"five_hour": {"utilization": 22,
                                                "resets_at": "2027-01-01T12:00:00Z"}}},
    "account/read": {"account": {"type": "chatgpt", "planType": "plus", "email": "x@example.com"}},
    "model/list": {"data": [{"model": "gpt-9", "displayName": "GPT-9", "isDefault": True,
                             "supportedReasoningEfforts": [
                                 {"reasoningEffort": e} for e in ("medium", "high", "ultra")]},
                            {"model": "gpt-h", "displayName": "Hidden", "hidden": True}]},
    "account/rateLimits/read": {"rateLimits": {"primary": {
        "usedPercent": 10, "windowDurationMins": 300, "resetsAt": 1798800000}}},
}  # fmt: skip


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        models_dir=tmp_path / "models",
        ollama_url="http://127.0.0.1:9",  # nobody there
        require_models_before_jobs=True,
        cloud_accounts=True,
    )


@pytest.fixture
def client(stage: Stage, settings: Settings) -> Iterator[TestClient]:
    stage.plan(**SIGNED_IN)
    app = create_app(settings, start_queue=False)
    with TestClient(app, base_url="http://127.0.0.1:8765") as c:
        yield c


def test_both_accounts_with_their_models(client: TestClient) -> None:
    data = client.get("/api/accounts").json()
    claude, gpt = data["accounts"]
    assert (claude["signed_in"], claude["plan"], claude["pays_per_use"]) == (True, "max", False)
    assert claude["models"] == [
        {"id": "@claude/opus", "name": "Claude Opus 9", "default": True, "efforts": []},
        {"id": "@claude/haiku", "name": "Claude Haiku 9", "default": False,
         "efforts": ["low", "medium", "high"]},
    ]  # fmt: skip
    assert gpt["models"] == [  # "ultra" is for long work on code and is not offered
        {"id": "@gpt/gpt-9", "name": "GPT-9", "default": True, "efforts": ["medium", "high"]}
    ]
    assert claude["effort"] == gpt["effort"] == "medium"
    assert data["selected"] is None
    assert "example.com" not in json.dumps(data)  # nobody's address is passed on


def test_the_level_of_thinking_is_kept_for_each_account(
    client: TestClient, settings: Settings
) -> None:
    def efforts() -> list[str]:
        return [a["effort"] for a in client.get("/api/accounts").json()["accounts"]]

    assert client.put("/api/accounts/gpt/effort", json={"effort": "high"}).json() == {
        "effort": "high"
    }
    assert efforts() == ["medium", "high"]  # at once, although the rest is remembered
    client.put("/api/accounts/claude/effort", json={"effort": "low"})
    client.put("/api/settings", json={"max_upload_mb": 9000})  # leaves it alone
    assert efforts() == ["low", "high"]
    assert client.put("/api/accounts/gpt/effort", json={"effort": "--x"}).status_code == 422
    assert client.put("/api/accounts/other/effort", json={"effort": "low"}).status_code == 404
    fresh = settings.model_copy(update={"cloud_effort": {}})
    create_app(fresh, start_queue=False)  # the next start
    assert fresh.cloud_effort == {"claude": "low", "gpt": "high"}


def test_limits_come_separately(client: TestClient) -> None:
    claude = client.get("/api/accounts/claude/limits").json()["limits"]
    assert claude == [{"minutes": 300, "used_percent": 22.0, "resets_at": 1798804800.0}]
    gpt = client.get("/api/accounts/gpt/limits").json()["limits"]
    assert gpt[0]["used_percent"] == 10
    assert client.get("/api/accounts/nobody/limits").status_code == 404


def test_signed_out_accounts_and_paid_keys(client: TestClient, stage: Stage) -> None:
    stage.plan(status={"loggedIn": False}, **{"account/read": {"account": None}})
    rows = client.get("/api/accounts?refresh=true").json()["accounts"]
    assert [(r["installed"], r["signed_in"]) for r in rows] == [(True, False)] * 2
    stage.plan(status={"loggedIn": True, "authMethod": "api_key"},
               **{"account/read": {"account": {"type": "apiKey"}}})  # fmt: skip
    rows = client.get("/api/accounts?refresh=true").json()["accounts"]
    assert [r["pays_per_use"] for r in rows] == [True, True]


def test_signing_in_opens_the_program_and_forgets_the_old_answer(
    client: TestClient, stage: Stage, monkeypatch: pytest.MonkeyPatch
) -> None:
    opened: list[list[str]] = []
    monkeypatch.setattr(accounts_mod, "open_sign_in", lambda program, args: opened.append(args))
    stage.plan(status={"loggedIn": False})
    assert client.get("/api/accounts/claude").json()["signed_in"] is False
    assert client.post("/api/accounts/claude/sign-in").json() == {"opened": True}
    assert client.post("/api/accounts/gpt/sign-in").status_code == 200
    assert opened == [["auth", "login"], ["login"]]
    stage.plan(**SIGNED_IN)
    assert client.get("/api/accounts/claude").json()["signed_in"] is True


def test_a_page_from_elsewhere_cannot_open_the_sign_in(client: TestClient) -> None:
    r = client.post("/api/accounts/claude/sign-in", headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_with_a_cloud_model_no_ollama_is_needed(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(ollama_setup, "is_present", lambda: False)
    before = client.get("/api/models").json()
    roles = {m["id"]: m["role"] for m in before["models"]}
    assert {"ollama", "translation"} & {roles[i] for i in before["required_missing"]}

    r = client.put("/api/accounts/selected", json={"model": "@claude/opus"})
    assert r.json() == {"selected": "@claude/opus"}
    after = client.get("/api/models").json()
    assert not {"ollama", "translation"} & {roles[i] for i in after["required_missing"]}
    assert not any(m["selected"] for m in after["models"] if m["role"] == "translation")
    assert client.get("/api/options").json()["default_llm"] == "@claude/opus"

    assert client.put("/api/accounts/selected", json={"model": None}).json()["selected"] is None
    assert not client.get("/api/options").json()["default_llm"].startswith("@")


def test_a_dub_that_cannot_be_translated_does_not_start(client: TestClient, stage: Stage) -> None:
    def create(model: str) -> Any:
        return client.post(
            "/api/projects",
            files={"file": ("a.mp4", b"x", "video/mp4")},
            data={"llm_model": model},
        )

    stage.plan(status={"loggedIn": False})
    r = create("@claude/opus")
    assert r.status_code == 409 and "Sign in to Claude Code" in r.json()["detail"]
    assert create("@claude/--settings").status_code == 409
    r = client.put("/api/accounts/selected", json={"model": "@claude/opus"})
    assert r.status_code == 409
    assert client.put("/api/accounts/selected", json={"model": "gemma"}).status_code == 422


def test_it_is_off_until_the_user_wants_it(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LOCALDUB_CLOUD_ACCOUNTS", raising=False)
    assert Settings(_env_file=None).cloud_accounts is False  # type: ignore[call-arg]


def test_the_switch_in_the_app_works_at_once_and_is_remembered(
    stage: Stage, settings: Settings
) -> None:
    stage.plan(**SIGNED_IN)
    settings.cloud_accounts = False

    def open_app() -> TestClient:
        fresh = settings.model_copy(update={"cloud_accounts": False})
        return TestClient(create_app(fresh, start_queue=False), base_url="http://127.0.0.1:8765")

    pick = {"model": "@claude/opus"}
    with open_app() as c:
        refused = c.put("/api/accounts/selected", json=pick)
        assert refused.status_code == 409 and "switched off" in refused.json()["detail"]
        assert c.put("/api/settings", json={"max_upload_mb": 9000}).status_code == 200
        assert c.put("/api/settings", json={"cloud_accounts": "yes"}).status_code == 422
        assert c.put("/api/settings", json={"cloud_accounts": True}).json() == {
            "max_upload_mb": 9000, "default_max_upload_mb": 4096, "cloud_accounts": True,
        }  # fmt: skip
        assert c.get("/api/accounts").json()["enabled"] is True
        assert c.put("/api/accounts/selected", json=pick).status_code == 200
        assert c.get("/api/options").json()["default_llm"] == "@claude/opus"
    with open_app() as c:  # the next start
        options = c.get("/api/options").json()
        assert options["cloud_accounts"] is True and options["max_upload_mb"] == 9000
        assert options["default_llm"] == "@claude/opus"
        # the other setting keeps its value, and off means the local model again
        assert c.put("/api/settings", json={"max_upload_mb": None}).json()["cloud_accounts"] is True
        assert c.put("/api/settings", json={"cloud_accounts": False}).status_code == 200
        options = c.get("/api/options").json()
        assert options["cloud_accounts"] is False
        assert options["default_llm"] == settings.translation_model


@pytest.mark.parametrize("on", [True, False])
def test_the_worker_follows_the_switch_in_the_app(
    settings: Settings, monkeypatch: pytest.MonkeyPatch, on: bool
) -> None:
    """It is a process of its own and reads the settings itself."""
    from localdub import worker
    from localdub.api.db import Database
    from localdub.core import usersettings

    settings.cloud_accounts = not on
    usersettings.save(
        settings.data_dir / usersettings.FILE_NAME,
        {"cloud_accounts": on, "cloud_effort": {"claude": "high"}},
    )
    db = Database(settings.data_dir / "localdub.sqlite")
    pid = db.create_project(
        name="a", original_name="a.mp4", input_rel="input/a.mp4", duration=12.0,
        source_lang="en", voice="F1", llm_model="@claude/opus", asr_id="whisper-large-v3",
    )  # fmt: skip
    job = db.create_job(pid)
    seen: list[bool] = []

    class Stop(Exception):
        pass

    def look(base: Settings, project: dict[str, object]) -> Settings:
        seen.append(base.cloud_accounts)
        assert base.cloud_effort == {"claude": "high"}
        raise Stop

    monkeypatch.setattr(worker, "project_settings", look)
    monkeypatch.setattr(worker, "_watch", lambda *a: None)
    with pytest.raises(Stop):
        worker.run_job(
            settings.data_dir, int(job["id"] if isinstance(job, dict) else job), 1, settings
        )
    assert seen == [on]


def test_switched_off_nothing_is_offered(stage: Stage, settings: Settings) -> None:
    settings.cloud_accounts = False
    with TestClient(create_app(settings, start_queue=False), base_url="http://127.0.0.1:8765") as c:
        assert c.get("/api/accounts").json() == {
            "enabled": False, "accounts": [], "selected": None,
        }  # fmt: skip
        assert c.get("/api/options").json()["cloud_accounts"] is False
        assert c.post("/api/accounts/claude/sign-in").status_code == 409
        assert c.put("/api/accounts/selected", json={"model": "@gpt/x"}).status_code == 409
    assert stage.log() == []


def test_of_two_codex_programs_the_newer_is_used(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from localdub.core.translation.cli import codex

    assert version_of("codex-cli 0.159.2") == (0, 159, 2, True)
    assert version_of("nothing 1.2") is None
    a, b, c = (tmp_path / n for n in "abc")
    for f in (a, b, c):
        f.write_bytes(b"")
    versions = {a: (0, 159, 2, True), b: (0, 180, 0, False), c: None}
    monkeypatch.setattr(codex, "_ask_version", versions.__getitem__)
    assert newest([a, b, c]) == b
    assert newest([c]) == c and newest([]) is None


@pytest.fixture
def translated(client: TestClient, settings: Settings) -> int:
    """A project that Claude has translated, made without any video."""
    db = client.app.state.db  # type: ignore[attr-defined]
    pid = int(
        db.create_project(
            name="a", original_name="a.mp4", input_rel="input/a.mp4", duration=12.0,
            source_lang="de", voice="F1", llm_model="@claude/opus", asr_id="whisper-large-v3",
        )
    )  # fmt: skip
    work = settings.data_dir / "projects" / str(pid) / "work"
    work.mkdir(parents=True, exist_ok=True)
    segs = [
        DialogueSegment(id=i, start=i * 3.0, end=i * 3.0 + 2, source_text=f"Line {i}",
                        translated_text=f"Veta {i}").model_dump(mode="json")
        for i in (1, 2, 3)
    ]  # fmt: skip
    (work / "translation.json").write_text(
        json.dumps({"segments": segs, "source_lang": "de"}), encoding="utf-8"
    )
    return pid


def test_a_suggestion_changes_nothing(client: TestClient, stage: Stage, translated: int) -> None:
    url = f"/api/projects/{translated}/segments"
    client.patch(f"{url}/1", json={"translated_text": "Upravená veta"})
    before = client.get(url).json()
    client.put("/api/accounts/claude/effort", json={"effort": "low"})
    stage.plan(**SIGNED_IN, steps=[{"options": ["Iná veta.", "Veta."]}])
    body = {"model": "@claude/opus", "text": "Rozpísaná veta", "kind": "better"}
    r = client.post(f"{url}/2/suggest", json=body)
    assert r.status_code == 200 and r.json() == {"options": ["Iná veta.", "Veta."]}
    assert client.get(url).json() == before
    sent = stage.requests()[-1]
    assert sent["args"][sent["args"].index("--effort") + 1] == "low"
    assert sent["body"]["line"]["translation"] == "Rozpísaná veta"
    assert sent["body"]["context_before"][0]["translation"] == "Upravená veta"
    assert "from German to Slovak" in sent["args"][sent["args"].index("--system-prompt") + 1]


def test_suggestions_that_cannot_be_made(client: TestClient, stage: Stage, translated: int) -> None:
    url = f"/api/projects/{translated}/segments"
    body = {"model": "@claude/opus", "text": "x", "kind": "better"}
    assert client.post(f"{url}/99/suggest", json=body).status_code == 404
    local = client.post(f"{url}/1/suggest", json=body | {"model": "gemma:4b"})
    assert local.status_code == 409
    stage.plan(**SIGNED_IN, steps=["You've hit your session limit"])
    r = client.post(f"{url}/1/suggest", json=body)
    assert r.status_code == 502 and "limit of your Claude plan" in r.json()["detail"]


def test_rendering_edited_lines_asks_no_account(
    client: TestClient, stage: Stage, translated: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    accounts = client.app.state.ctx.accounts  # type: ignore[attr-defined]
    asked: list[str] = []
    monkeypatch.setattr(accounts, "problem", lambda m: asked.append(m))
    client.post(f"/api/projects/{translated}/jobs", json={"from_stage": "tts"})
    assert asked == []
    client.post(f"/api/projects/{translated}/jobs", json={"from_stage": "translate"})
    assert asked
