"""Restart-safe, single-slot job queue. One worker process at a time keeps the GPU to one model."""

from __future__ import annotations

import logging
import os
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

from localdub.api.db import Database
from localdub.config import Settings
from localdub.core.platform import kill_tree, pid_alive
from localdub.core.translation.cli import is_cloud

log = logging.getLogger(__name__)

HEARTBEAT_STALE_S = 15.0
CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


class JobManager:
    def __init__(
        self,
        db: Database,
        settings: Settings,
        poll_s: float = 0.5,
        worker_command: Callable[[int], list[str]] | None = None,
    ) -> None:
        self.db = db
        self.worker_command = worker_command or self._default_command
        self.settings = settings
        self.poll_s = poll_s
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None
        self._proc: subprocess.Popen[bytes] | None = None
        self._current: int | None = None
        self._lock = threading.Lock()

    # ----- lifecycle ---------------------------------------------------------------------
    def start(self) -> None:
        self.recover()
        self._thread = threading.Thread(target=self._loop, name="job-manager", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Stop the queue; a running job is stopped and re-queued so it resumes next start."""
        self._stop.set()
        self._wake.set()
        with self._lock:
            proc, job_id = self._proc, self._current
        if proc is not None and job_id is not None:
            kill_tree(proc.pid)
            self.db.requeue_job(job_id, "interrupted")
        if self._thread:
            self._thread.join(timeout=10)

    def recover(self) -> None:
        """After a server crash/restart: running jobs go back to the queue (or fail after N)."""
        for job in self.db.running_jobs():
            pid = job["pid"]
            if pid and pid_alive(pid) and time.time() - (job["heartbeat"] or 0) < HEARTBEAT_STALE_S:
                # An orphaned worker notices the missing server within seconds and exits.
                deadline = time.time() + HEARTBEAT_STALE_S
                while pid_alive(pid) and time.time() < deadline:
                    time.sleep(0.5)
                if pid_alive(pid):
                    kill_tree(pid)
            if job["attempts"] >= self.settings.max_job_attempts:
                self.db.finish_job(
                    job["id"], "failed", f"Interrupted {job['attempts']} times; giving up"
                )
            else:
                log.warning("Re-queueing interrupted job %s", job["id"])
                self.db.requeue_job(job["id"], "resuming after restart")

    # ----- API used by routes ------------------------------------------------------------
    def submit(self, project_id: int, from_stage: str | None = None) -> int:
        job_id = self.db.create_job(project_id, from_stage)
        self._wake.set()
        return job_id

    def submit_if_idle(self, project_id: int, from_stage: str | None = None) -> int | None:
        """None if the project already has a job that waits or runs."""
        job_id = self.db.create_job_if_idle(project_id, from_stage)
        self._wake.set()
        return job_id

    def cancel(self, job_id: int) -> bool:
        job = self.db.get_job(job_id)
        if job is None or job["status"] not in ("queued", "running"):
            return False
        if not self.db.finish_job(job_id, "cancelled"):
            return False
        with self._lock:
            proc = self._proc if self._current == job_id else None
        if proc is not None:
            kill_tree(proc.pid)
            self._unload_ollama(job["project_id"])
        return True

    def _default_command(self, job_id: int) -> list[str]:
        return [
            sys.executable, "-m", "localdub.worker",
            "--data-dir", str(self.settings.data_dir),
            "--job", str(job_id),
            "--parent-pid", str(os.getpid()),
        ]  # fmt: skip

    # ----- internals ---------------------------------------------------------------------
    def _unload_ollama(self, project_id: int) -> None:
        project = self.db.get_project(project_id)
        if project is None or is_cloud(project["llm_model"]):
            return
        from localdub.core.translation.ollama_provider import OllamaClient

        try:
            client = OllamaClient(self.settings.ollama_url)
            try:
                client.unload(project["llm_model"])
            finally:
                client.close()
        except Exception:  # noqa: BLE001 - best effort
            log.debug("Could not unload Ollama model", exc_info=True)

    def _loop(self) -> None:
        while not self._stop.is_set():
            job = self.db.next_queued()
            if job is None:
                self._wake.wait(self.poll_s)
                self._wake.clear()
                continue
            try:
                self._run(job)
            except Exception:  # noqa: BLE001 - the queue must survive any single job
                log.exception("Job %s crashed the manager", job["id"])
                self.db.finish_job(job["id"], "failed", "Internal error; see server log")

    def _run(self, job: dict[str, object]) -> None:
        job_id = int(job["id"])  # type: ignore[call-overload]
        if not self.db.claim_job(job_id):
            return  # cancelled since the queue was read
        output = self.settings.data_dir / "logs" / f"job-{job_id}.log.err"
        output.parent.mkdir(parents=True, exist_ok=True)
        with output.open("wb") as err:  # what the worker says before (or instead of) its own log
            proc = subprocess.Popen(  # noqa: S603
                self.worker_command(job_id),
                stdin=subprocess.DEVNULL,
                stdout=err,
                stderr=err,
                creationflags=CREATE_NO_WINDOW,
                start_new_session=sys.platform != "win32",  # its own process group on macOS
            )
        with self._lock:
            self._proc, self._current = proc, job_id
        row = self.db.get_job(job_id)
        if self._stop.is_set() or row is None or row["status"] != "running":
            # Cancelled, or the program is closing, while there was no process to stop yet.
            kill_tree(proc.pid)
            self.db.requeue_job(job_id, "interrupted")
        try:
            code = proc.wait()
        finally:
            with self._lock:
                self._proc, self._current = None, None
        said = self._keep_output(job_id, output)
        row = self.db.get_job(job_id)
        if row and row["status"] == "running" and not self._stop.is_set():
            # Exited without reporting a result: crashed or was killed from outside.
            reason = f"Worker exited unexpectedly (code {code})"
            self.db.finish_job(job_id, "failed", f"{reason}: {said}" if said else reason)

    def _keep_output(self, job_id: int, output: Path) -> str:
        """Move what the worker printed into the job log; returns its last line."""
        try:
            text = output.read_text(encoding="utf-8", errors="replace").strip()
            if text:
                log_path = self.settings.data_dir / "logs" / f"job-{job_id}.log"
                with log_path.open("a", encoding="utf-8") as fh:
                    fh.write(f"--- output of the worker process ---\n{text}\n")
            output.unlink(missing_ok=True)
        except OSError:
            log.warning("Could not keep the output of job %s", job_id, exc_info=True)
            return ""
        return text.splitlines()[-1].strip()[:300] if text else ""
