"""Things that only go wrong when two things happen at once (or a file is in use)."""

from __future__ import annotations

import json
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from localdub.api.app import create_app
from localdub.api.db import Database
from localdub.api.jobs import JobManager
from localdub.config import Settings
from localdub.core.jobs.checkpoints import atomic_write_json
from localdub.core.timeline.edits import Edits, SegmentEdit, load_edits, save_edits, source_hash

BASE = "http://127.0.0.1:8765"


@pytest.fixture
def db(settings: Settings) -> Database:
    return Database(settings.data_dir / "localdub.sqlite")


def make_project(db: Database) -> int:
    return db.create_project(
        name="p", original_name="p.mp4", input_rel="input/p.mp4", duration=60.0,
        source_lang="en", voice="F1", llm_model="m",
    )  # fmt: skip


@pytest.fixture
def client(settings: Settings):
    with TestClient(create_app(settings, start_queue=False), base_url=BASE) as c:
        yield c


def translated(settings: Settings, pid: int, lines: int) -> Path:
    wd = settings.data_dir / "projects" / str(pid) / "work"
    wd.mkdir(parents=True)
    segs = [
        {"id": i, "start": i * 2.0, "end": i * 2.0 + 1.5, "source_text": f"line {i}",
         "translated_text": f"veta {i}"}
        for i in range(1, lines + 1)
    ]  # fmt: skip
    atomic_write_json(wd / "translation.json", {"segments": segs})
    return wd


# ----- jobs --------------------------------------------------------------------------------------


def test_a_job_cancelled_just_before_it_starts_stays_cancelled(db, settings, fake_worker):
    mgr = JobManager(db, settings, worker_command=fake_worker(settings, "ok"))
    job_id = mgr.submit(make_project(db))
    picked = db.next_queued()  # the queue has read the job...
    assert picked is not None
    assert mgr.cancel(job_id)  # ...and the user cancels it before the worker is started
    mgr._run(picked)
    job = db.get_job(job_id)
    assert job["status"] == "cancelled" and job["attempts"] == 0


def test_a_job_cancelled_while_its_worker_starts_is_stopped(db, settings, fake_worker):
    mgr = JobManager(db, settings, worker_command=fake_worker(settings, "hang"))
    job_id = mgr.submit(make_project(db))
    command = mgr.worker_command

    def cancel_then_start(jid: int) -> list[str]:
        mgr.cancel(jid)  # there is no process to stop yet
        return command(jid)

    mgr.worker_command = cancel_then_start
    picked = db.next_queued()
    t0 = time.monotonic()
    mgr._run(picked)
    assert time.monotonic() - t0 < 20  # the worker would sleep for a minute
    assert db.get_job(job_id)["status"] == "cancelled"


def test_closing_the_program_does_not_queue_a_finished_job_again(db, settings, monkeypatch):
    mgr = JobManager(db, settings)
    job_id = mgr.submit(make_project(db))
    db.update_job(job_id, status="running")

    class Process:
        pid = 999_999

    mgr._proc, mgr._current = Process(), job_id  # type: ignore[assignment]
    monkeypatch.setattr(
        "localdub.api.jobs.kill_tree", lambda pid: db.finish_job(job_id, "done")
    )  # it finished at the very moment it was to be stopped
    mgr.stop()
    assert db.get_job(job_id)["status"] == "done"


def test_a_double_click_starts_one_job(client: TestClient, settings: Settings):
    pid = make_project(client.app.state.db)
    gate = threading.Barrier(8)

    def click(_: int) -> int:
        gate.wait()
        return client.post(f"/api/projects/{pid}/jobs").status_code

    with ThreadPoolExecutor(8) as pool:
        codes = sorted(pool.map(click, range(8)))
    assert codes == [201] + [409] * 7
    assert len(client.app.state.db.list_jobs(pid)) == 1


def test_a_worker_that_dies_at_once_leaves_its_reason(db, settings):
    code = "import sys; sys.exit('no such module: numpy')"
    mgr = JobManager(
        db, settings, poll_s=0.05, worker_command=lambda j: [sys.executable, "-c", code]
    )
    job_id = mgr.submit(make_project(db))
    mgr._run(db.next_queued())
    job = db.get_job(job_id)
    assert job["status"] == "failed" and "no such module: numpy" in job["error"]
    log = settings.data_dir / "logs" / f"job-{job_id}.log"
    assert "no such module: numpy" in log.read_text(encoding="utf-8")
    assert [p.name for p in log.parent.glob(f"job-{job_id}.*")] == [log.name]


# ----- edits -------------------------------------------------------------------------------------


def test_quick_edits_of_different_lines_are_all_kept(client: TestClient, settings: Settings):
    pid = make_project(client.app.state.db)
    wd = translated(settings, pid, 24)

    def edit(i: int) -> int:
        url = f"/api/projects/{pid}/segments/{i}"
        return client.patch(url, json={"translated_text": f"nové {i}"}).status_code

    with ThreadPoolExecutor(8) as pool:
        assert set(pool.map(edit, range(1, 25))) == {200}
    saved = load_edits(wd / "edits.json")
    assert {i: e.translated_text for i, e in saved.segments.items()} == {
        i: f"nové {i}" for i in range(1, 25)
    }


def test_unreadable_edits_are_kept_not_overwritten(client: TestClient, settings: Settings):
    pid = make_project(client.app.state.db)
    wd = translated(settings, pid, 3)
    (wd / "edits.json").write_text('{"segments": {"1": {"source_ha', encoding="utf-8")
    r = client.patch(f"/api/projects/{pid}/segments/2", json={"translated_text": "x"})
    assert r.status_code == 200
    kept = list(wd.glob("edits.unreadable-*.json"))
    assert len(kept) == 1 and kept[0].read_text("utf-8").startswith('{"segments": {"1"')
    assert client.get(f"/api/projects/{pid}/segments").json()["edits_set_aside"] == [kept[0].name]
    assert list(load_edits(wd / "edits.json").segments) == [2]


def test_edits_that_cannot_be_read_right_now_are_not_taken_for_empty(tmp_path: Path, monkeypatch):
    path = tmp_path / "edits.json"
    save_edits(path, Edits(segments={1: SegmentEdit(source_hash=source_hash("a"), voice_id="M1")}))
    real, calls = Path.read_text, []

    def busy(self: Path, *a: object, **k: object) -> str:
        calls.append(self)
        if len(calls) < 3:
            raise PermissionError(13, "in use")
        return real(self, *a, **k)  # type: ignore[arg-type]

    monkeypatch.setattr(Path, "read_text", busy)
    assert load_edits(path).segments[1].voice_id == "M1"
    calls.clear()
    monkeypatch.setattr(
        Path, "read_text", lambda *a, **k: (_ for _ in ()).throw(PermissionError(13, "in use"))
    )
    with pytest.raises(PermissionError):
        load_edits(path)


@pytest.mark.skipif(sys.platform != "win32", reason="only Windows refuses to replace an open file")
def test_saving_waits_for_a_reader(tmp_path: Path):
    """The page reads the same files the worker writes; that must not fail the dub."""
    path = tmp_path / "state.json"
    path.write_text("{}", encoding="utf-8")
    opened = threading.Event()

    def read_slowly() -> None:
        with path.open() as fh:
            opened.set()
            time.sleep(0.4)
            fh.read()

    t = threading.Thread(target=read_slowly)
    t.start()
    opened.wait()
    atomic_write_json(path, {"a": 1})
    t.join()
    assert json.loads(path.read_text("utf-8")) == {"a": 1}


# ----- deleting ----------------------------------------------------------------------------------


@pytest.mark.skipif(sys.platform != "win32", reason="only Windows keeps open files from deletion")
def test_a_video_that_is_in_use_is_deleted_at_the_next_start(
    client: TestClient, settings: Settings
):
    pid, other = make_project(client.app.state.db), make_project(client.app.state.db)
    folder = settings.data_dir / "projects" / str(pid)
    for p in (pid, other):
        d = settings.data_dir / "projects" / str(p) / "input"
        d.mkdir(parents=True)
        (d / "p.mp4").write_bytes(b"video")
    lost = settings.data_dir / "projects" / "77" / "input"  # unknown to the database
    lost.mkdir(parents=True)
    with (folder / "input" / "p.mp4").open("rb"):
        assert client.delete(f"/api/projects/{pid}").status_code == 204
        assert (folder / "input" / "p.mp4").exists()
    with TestClient(create_app(settings, start_queue=False), base_url=BASE) as again:
        assert again.get("/api/projects").status_code == 200
    assert not folder.exists()
    assert (settings.data_dir / "projects" / str(other) / "input" / "p.mp4").exists()
    assert lost.exists()  # only what the user deleted, never a folder that merely looks unused
