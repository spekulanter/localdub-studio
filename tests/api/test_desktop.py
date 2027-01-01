from __future__ import annotations

import http.server
import socket
import threading

from localdub import desktop
from localdub.config import Settings
from localdub.desktop import ERROR_PAGE, EmbeddedServer, healthy, probe


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def test_embedded_server_starts_answers_and_stops(tmp_path):
    settings = Settings(data_dir=tmp_path / "data", api_port=free_port())
    server = EmbeddedServer(settings)
    assert not healthy(server.url, server.instance, 0.3)
    server.start()
    try:
        assert server.wait_ready(30)
        assert healthy(server.url, server.instance)
        assert probe(server.url, "somebody-else") == "other"
        assert server.has_active_jobs() is False
        server.app.state.db.create_project(
            name="p", original_name="p.mp4", input_rel="input/p.mp4", duration=1.0,
            source_lang="en", voice="F1", llm_model="m",
        )  # fmt: skip
        pid = server.app.state.db.list_projects()[0]["id"]
        server.app.state.db.create_job(pid)
        assert server.has_active_jobs() is True  # the window asks before closing
    finally:
        server.stop()
    assert probe(server.url, server.instance, 0.3) == "none"


def test_port_in_use_is_reported_not_hung(tmp_path):
    port = free_port()
    with socket.socket() as blocker:
        blocker.bind(("127.0.0.1", port))
        blocker.listen()
        server = EmbeddedServer(Settings(data_dir=tmp_path / "data", api_port=port))
        server.start()
        assert server.wait_ready(10) is False  # a stranger owns the port: no false "ready"
        server.stop()


def test_error_page_escapes_nothing_unexpected():
    html = ERROR_PAGE.format(message="boom", log="C:\\x\\app.log")
    assert "boom" in html and "app.log" in html


def test_a_stranger_on_the_port_is_never_shown_in_the_window(tmp_path, monkeypatch):
    """Another program that answers 200 to everything must not end up in our window."""

    class Stranger(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"ok": true}')

        def log_message(self, *args: object) -> None: ...

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Stranger)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    said: list[str] = []
    monkeypatch.setattr(desktop, "message_box", lambda text, title="": said.append(text))
    monkeypatch.setattr(desktop, "_setup_file_logging", lambda s: tmp_path / "app.log")
    monkeypatch.setattr(desktop, "MUTEX_NAME", f"LocalDubTest{srv.server_port}")
    try:
        code = desktop.run_app(Settings(data_dir=tmp_path / "data", api_port=srv.server_port))
    finally:
        srv.shutdown()
        srv.server_close()
    assert code == 1
    assert len(said) == 1 and str(srv.server_port) in said[0]
