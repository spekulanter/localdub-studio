"""The local server must only serve its own window, not any web page open in the browser."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from localdub.api.app import create_app
from localdub.config import Settings

BASE = "http://127.0.0.1:8765"


@pytest.fixture
def client(settings: Settings):
    with TestClient(create_app(settings, start_queue=False), base_url=BASE) as c:
        yield c


# ----- who may ask -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "host",
    ["evil.example", "evil.example:8765", "127.0.0.1.evil.example:8765", "localhost.evil.example",
     "127.0.0.1@evil.example", "192.168.1.5:8765", ""],
)  # fmt: skip
def test_foreign_host_is_refused(client: TestClient, host: str):
    """DNS rebinding: the page's own name is pointed at 127.0.0.1, only `Host` gives it away."""
    for path in ("/api/projects", "/api/ping", "/"):
        assert client.get(path, headers={"Host": host}).status_code == 421


@pytest.mark.parametrize("host", ["127.0.0.1:8765", "localhost:8765", "LOCALHOST", "[::1]:8765"])
def test_local_hosts_are_served(client: TestClient, host: str):
    assert client.get("/api/projects", headers={"Host": host}).status_code == 200


@pytest.mark.parametrize(
    "origin", ["https://evil.example", "http://127.0.0.1:3000", "http://localhost:8765", "null"]
)
def test_write_from_another_origin_is_refused(client: TestClient, sample_mp4: Path, origin: str):
    with sample_mp4.open("rb") as fh:
        r = client.post(
            "/api/projects",
            files={"file": ("x.mp4", fh, "video/mp4")},
            data={"start": "false"},
            headers={"Origin": origin},
        )
    assert r.status_code == 403
    assert client.get("/api/projects").json() == []


@pytest.mark.parametrize("site", ["cross-site", "same-site"])
def test_browser_says_the_request_comes_from_another_page(client: TestClient, site: str):
    headers = {"Sec-Fetch-Site": site}
    assert client.post("/api/models/check-updates", headers=headers).status_code == 403
    assert client.get("/api/projects", headers=headers).status_code == 403
    # opening the program from a link is fine: it only shows the page
    assert client.get("/", headers=headers).status_code != 403


def test_own_page_and_programs_are_served(client: TestClient, sample_mp4: Path):
    own = {"Origin": BASE, "Sec-Fetch-Site": "same-origin"}
    with sample_mp4.open("rb") as fh:
        r = client.post(
            "/api/projects",
            files={"file": ("x.mp4", fh, "video/mp4")},
            data={"start": "false"},
            headers=own,
        )
    assert r.status_code == 201
    pid = r.json()["id"]
    assert client.patch(f"/api/projects/{pid}", json={"name": "b"}, headers=own).status_code == 200
    assert client.delete(f"/api/projects/{pid}").status_code == 204  # curl sends no Origin


def test_dev_server_proxy_keeps_working(client: TestClient):
    """Vite (npm run dev) forwards the browser's own Host and Origin, both on port 5173."""
    dev = {"Host": "localhost:5173", "Origin": "http://localhost:5173"}
    assert client.put("/api/settings", json={"max_upload_mb": None}, headers=dev).status_code == 200


def test_server_opened_to_the_network_on_purpose(tmp_path: Path):
    """LOCALDUB_API_HOST=0.0.0.0: numeric addresses work, names only when they are listed."""
    s = Settings(
        data_dir=tmp_path / "data", models_dir=tmp_path / "m", api_host="0.0.0.0",  # noqa: S104
        allowed_hosts=["studio-pc"],
    )  # fmt: skip
    with TestClient(create_app(s, start_queue=False), base_url=BASE) as c:
        assert c.get("/api/ping", headers={"Host": "192.168.1.5:8765"}).status_code == 200
        assert c.get("/api/ping", headers={"Host": "studio-pc:8765"}).status_code == 200
        assert c.get("/api/ping", headers={"Host": "evil.example:8765"}).status_code == 421


# ----- what the answers say ----------------------------------------------------------------------


def test_security_headers_on_every_answer(client: TestClient):
    for path in ("/", "/api/projects", "/api/projects/999"):
        h = client.get(path).headers
        assert h["x-content-type-options"] == "nosniff"
        assert h["x-frame-options"] == "DENY"
        assert h["cross-origin-resource-policy"] == "same-origin"
        assert h["referrer-policy"] == "no-referrer"
        csp = h["content-security-policy"]
        assert "script-src 'self'" in csp and "frame-ancestors 'none'" in csp
        assert "unsafe-eval" not in csp
        assert "'unsafe-inline'" not in csp.split("script-src", 1)[1].split(";", 1)[0]


def test_no_public_api_description(client: TestClient):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_page_has_no_inline_script():
    """The policy forbids inline scripts, so the page must not depend on one."""
    html = (Path(__file__).resolve().parents[2] / "frontend" / "index.html").read_text("utf-8")
    for tag in html.split("<script")[1:]:
        assert "src=" in tag.split(">", 1)[0]


def test_page_is_checked_again_after_an_update(client: TestClient):
    """An old page kept by the window would ask for files the new version no longer has."""
    r = client.get("/")
    if r.status_code == 404:
        pytest.skip("frontend/dist is not built")
    assert r.headers["cache-control"] == "no-cache"
    asset = r.text.split('src="/assets/', 1)[1].split('"', 1)[0]
    assert "immutable" in client.get(f"/assets/{asset}").headers["cache-control"]


# ----- size limits before the body is stored -----------------------------------------------------


def test_too_big_upload_is_refused_before_it_is_read(client: TestClient):
    def body():
        raise AssertionError("the body must not be read")
        yield b""

    r = client.post(
        "/api/projects",
        content=body(),
        headers={"Content-Length": str(50 * 1024 * 1024), "Content-Type": "multipart/form-data"},
    )
    assert r.status_code == 413
    assert "5 MB" in r.json()["detail"]


def test_upload_without_a_length_is_refused(client: TestClient):
    r = client.post(
        "/api/projects",
        content=iter([b"x"]),
        headers={"Content-Type": "multipart/form-data; boundary=x"},
    )
    assert r.status_code == 411


def test_other_requests_have_a_small_limit(client: TestClient):
    r = client.put("/api/settings", json={"max_upload_mb": 5, "pad": "x" * 2_000_000})
    assert r.status_code == 413
