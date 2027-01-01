"""LocalDub Studio as a desktop program: its own window around the local app.

The window is Edge WebView2 on Windows and the system WebKit view on macOS.

The server runs inside this process; closing the window stops it (a running job is paused and
resumes the next time). If the window component is unavailable the app opens in the browser.
"""

from __future__ import annotations

import ctypes
import html
import http.client
import json
import logging
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any, Literal

from localdub.config import Settings
from localdub.core.platform import disable_power_throttling, keep_awake
from localdub.window_frame import OwnFrame

log = logging.getLogger("localdub.desktop")

TITLE = "LocalDub Studio"
APP_ID = "LocalDub.Studio"
MAX_LOG_BYTES = 5 * 1024 * 1024
MUTEX_NAME = "LocalDubStudioRunning"
ICON = Path(__file__).resolve().parent / "assets" / "localdub-orange.ico"
ICON_PNG = Path(__file__).resolve().parent / "assets" / "localdub-orange.png"

# The two pages the window shows without the server. They wear the dark colours of the app.
BAR = """<header><b>LocalDub Studio</b>
<button data-do="minimize" aria-label="Minimise"><svg><path d="M0 5.5h10"/></svg></button>
<button data-do="close" aria-label="Close"><svg><path d="M.5.5l9 9M9.5.5l-9 9"/></svg></button>
</header>
<script>
  const tell = (action) => {
    const shared = window.pywebview && window.pywebview.state;
    if (shared) shared.window_action = action + " " + Date.now();
  };
  const bar = document.querySelector("header");
  for (const b of bar.querySelectorAll("button")) b.onclick = () => tell(b.dataset.do);
  bar.onmousedown = (e) => {
    if (e.button === 0 && !e.target.closest("button")) tell(e.detail > 1 ? "maximize" : "drag");
  };
</script>"""

STYLE = """<style>
  html,body{height:100%;margin:0}
  body{font:15px/1.5 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}
  body{background:#0b1016;color:#eef3f8}
  header{position:fixed;inset:0 0 auto;height:48px;display:flex;align-items:center;
         padding-left:16px;background:#0f151d;border-bottom:1px solid #222b35;
         user-select:none}
  header b{flex:1;font-weight:600}
  header button{width:46px;height:48px;border:0;background:none;color:inherit}
  header button:hover{background:#1d2733}
  header svg{width:10px;height:10px;fill:none;stroke:currentColor}
  h1{font-size:26px;font-weight:600;letter-spacing:-.02em;margin:0}
  p{color:#9dacbb;margin:0}
  .box{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center}
  .box p{margin-top:6px}
  .wave{display:flex;gap:4px;align-items:center;height:56px;margin-bottom:14px}
  .wave i{width:5px;border-radius:3px;background:#ff6f4e;animation:w 1.4s infinite ease-in-out}
  .wave i:nth-child(-n+4){background:#5c9dff}
  @keyframes w{0%,100%{transform:scaleY(.45)}50%{transform:none}}
  @media (prefers-reduced-motion:reduce){.wave i{animation:none}}
  .wrong{max-width:70ch;padding:96px 48px 48px}
  pre{white-space:pre-wrap;color:#ff8795;background:#141c26;border-radius:12px;padding:16px}
  code{color:#eef3f8}
</style>"""

_WAVE = "".join(
    f'<i style="height:{h}%;animation-delay:{n * 90}ms"></i>'
    for n, h in enumerate((34, 62, 100, 54, 78, 40, 92, 60, 30))
)


def _page(body: str, own_frame: bool) -> str:
    head = '<!doctype html><meta charset="utf-8"><title>LocalDub Studio</title>'
    return f"{head}{STYLE}{BAR if own_frame else ''}{body}"


def splash_page(own_frame: bool = False) -> str:
    return _page(
        f'<div class="box"><div class="wave">{_WAVE}</div>'
        "<h1>LocalDub Studio</h1><p>Starting&hellip;</p></div>",
        own_frame,
    )


def error_page(message: str, log_path: Path | str, own_frame: bool = False) -> str:
    return _page(
        '<div class="wrong"><h1>LocalDub Studio could not start</h1>'
        f"<pre>{html.escape(message)}</pre>"
        f"<p>Details are in <code>{html.escape(str(log_path))}</code>.</p></div>",
        own_frame,
    )


def probe(url: str, instance: str, timeout: float = 2.0) -> Literal["ours", "other", "none"]:
    """Who answers at `url`: LocalDub with the same data folder, somebody else, or nobody.

    The window shows whatever it finds there, so "something answers" is not enough: another
    program could use the port, or another Windows user's LocalDub with that user's projects.
    """
    try:
        with urllib.request.urlopen(f"{url}/api/ping", timeout=timeout) as resp:  # noqa: S310
            data = json.loads(resp.read(4096))
    except urllib.error.HTTPError:
        return "other"
    except OSError:
        return "none"
    except (ValueError, http.client.HTTPException):
        return "other"
    same = isinstance(data, dict) and data.get("instance") == instance
    return "ours" if same else "other"


def healthy(url: str, instance: str, timeout: float = 2.0) -> bool:
    return probe(url, instance, timeout) == "ours"


def message_box(text: str, title: str = TITLE) -> None:
    if sys.platform == "win32":
        ctypes.windll.user32.MessageBoxW(None, text, title, 0x40)
    elif sys.platform == "darwin":
        script = (
            'on run argv\n'
            'display dialog (item 1 of argv) with title (item 2 of argv) '
            'buttons {"OK"} default button "OK"\n'
            "end run"
        )
        try:
            subprocess.run(  # noqa: S603
                ["osascript", "-e", script, text, title],  # noqa: S607
                timeout=600, stdin=subprocess.DEVNULL, capture_output=True, check=False,
            )  # fmt: skip
        except (OSError, subprocess.TimeoutExpired):
            log.warning("Could not show a dialog: %s", text)


def _setup_file_logging(settings: Settings) -> Path:
    """No console under pythonw: send logs and stray prints to a file."""
    log_dir = settings.data_dir / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    path = log_dir / "app.log"
    try:  # once per start: the file stays open afterwards, so it cannot be moved later
        if path.is_file() and path.stat().st_size > MAX_LOG_BYTES:
            path.replace(log_dir / "app.log.1")
    except OSError:
        pass  # another window is using it
    handler = logging.FileHandler(path, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)-7s %(name)s: %(message)s"))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(logging.INFO)
    if sys.stdout is None or sys.stderr is None:
        stream = open(path, "a", encoding="utf-8", buffering=1)  # noqa: SIM115
        sys.stdout = sys.stdout or stream
        sys.stderr = sys.stderr or stream
    return path


class EmbeddedServer:
    """uvicorn in a background thread of this process."""

    def __init__(self, settings: Settings) -> None:
        import uvicorn

        from localdub.api.app import create_app
        from localdub.api.common import instance_id

        self.app = create_app(settings)
        self.instance = instance_id(settings)
        self.url = f"http://{settings.api_host}:{settings.api_port}"
        self._server = uvicorn.Server(
            uvicorn.Config(
                self.app,
                host=settings.api_host,
                port=settings.api_port,
                log_config=None,
                access_log=False,
            )
        )
        self.error: BaseException | None = None
        self._thread = threading.Thread(target=self._run, name="uvicorn", daemon=True)

    def _run(self) -> None:
        try:
            self._server.run()
        except BaseException as exc:  # noqa: BLE001 - reported to the user in the window
            log.exception("Server stopped with an error")
            self.error = exc

    def start(self) -> None:
        self._thread.start()

    def wait_ready(self, timeout: float = 90.0) -> bool:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.error is not None or not self._thread.is_alive():
                return False
            if healthy(self.url, self.instance, 1.0):
                return True
            time.sleep(0.25)
        return False

    def has_active_jobs(self) -> bool:
        return bool(self.app.state.db.any_active())

    def stop(self) -> None:
        self._server.should_exit = True
        self._thread.join(timeout=20)


def _set_window_icon(window: Any) -> None:
    """Put the LocalDub icon in the title bar and taskbar (pywebview cannot do it on Windows)."""
    try:
        from System.Drawing import Icon

        form = window.native
        icon = Icon(str(ICON))
        form.Invoke(lambda: setattr(form, "Icon", icon))  # keep it on the UI thread
    except Exception:  # noqa: BLE001 - cosmetic only
        log.debug("Could not set the window icon", exc_info=True)


def _mac_identity() -> None:
    """A Python process shows up as "Python" with a rocket; give it LocalDub's name and icon."""
    try:
        from AppKit import NSApplication, NSImage  # type: ignore[import-not-found,unused-ignore]
        from Foundation import NSBundle  # type: ignore[import-not-found,unused-ignore]

        info = NSBundle.mainBundle().infoDictionary()
        info["CFBundleName"] = TITLE
        NSApplication.sharedApplication()
        image = NSImage.alloc().initWithContentsOfFile_(str(ICON_PNG))
        if image is not None:
            NSApplication.sharedApplication().setApplicationIconImage_(image)
    except Exception:  # noqa: BLE001 - cosmetic only
        log.debug("Could not set the Dock name and icon", exc_info=True)


def run_app(settings: Settings | None = None) -> int:
    settings = settings or Settings()
    log_path = _setup_file_logging(settings)
    if sys.platform == "win32":
        # Lets the installer notice a running app (AppMutex) and refuse to overwrite it.
        ctypes.windll.kernel32.CreateMutexW(None, False, MUTEX_NAME)
    disable_power_throttling()
    keep_awake()
    if sys.platform == "win32":
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
    elif sys.platform == "darwin":
        _mac_identity()

    url = f"http://{settings.api_host}:{settings.api_port}"
    from localdub.api.common import instance_id

    instance = instance_id(settings)
    server: EmbeddedServer | None = None
    found = probe(url, instance)
    if found == "other":
        log.error("Another program answers at %s", url)
        message_box(
            f"Another program is using port {settings.api_port} on this computer. It can also be "
            "LocalDub Studio opened by another user, or an older version that still runs.\n\n"
            "Close it and open LocalDub Studio again."
        )
        return 1
    if found == "none":
        try:
            server = EmbeddedServer(settings)
            server.start()
        except Exception as exc:  # noqa: BLE001
            log.exception("Could not start the server")
            message_box(f"LocalDub Studio could not start:\n\n{exc}\n\nLog: {log_path}")
            return 1

    try:
        import webview
    except Exception:  # noqa: BLE001 - window component missing: use the browser instead
        log.warning("pywebview is unavailable; falling back to the browser", exc_info=True)
        return _browser_fallback(server, url, log_path)

    webview.settings["ALLOW_DOWNLOADS"] = True
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True
    window = webview.create_window(
        TITLE,
        html=splash_page(own_frame=sys.platform == "win32"),
        width=1360,
        height=900,
        min_size=(1000, 700),
        background_color="#0b1016",
    )
    assert window is not None
    frame = OwnFrame(window)

    leaving: list[bool] = []

    def on_closing() -> bool | None:
        if leaving:
            return None
        if server is not None and server.has_active_jobs():
            ok = window.create_confirmation_dialog(
                TITLE,
                "A dubbing job is still running or waiting.\n\n"
                "If you close the window it is paused and continues the next time you open "
                "LocalDub Studio.\n\nClose anyway?",
            )
            return None if ok else False
        return None

    def boot() -> None:
        # runs beside the window: only once it is there is it known whose title bar it has
        window.events.shown.wait(30)
        _set_window_icon(window)
        if server is not None and not server.wait_ready():
            detail = f"{server.error}" if server.error else "The server did not respond in time."
            window.load_html(error_page(detail, log_path, frame.active))
            return
        if server is None and not healthy(url, instance):
            window.load_html(error_page("The server is not reachable.", log_path, frame.active))
            return
        # the page draws its own title bar only where the window really has none
        window.load_url(f"{url}/?window=own" if frame.active else url)
        log.info("Window loaded %s", url)

    window.events.closing += on_closing
    if server is not None:

        def quit_for_update() -> None:
            leaving.append(True)  # the user already agreed: no "close anyway?" question
            window.destroy()

        server.app.state.quit = quit_for_update
    try:
        webview.start(
            boot,
            storage_path=str(settings.data_dir / "webview"),
            icon=str(ICON) if sys.platform == "win32" else None,
        )
    except Exception:  # noqa: BLE001 - e.g. WebView2 runtime missing
        log.exception("The window could not be created; falling back to the browser")
        return _browser_fallback(server, url, log_path)
    finally:
        if server is not None:
            server.stop()
    return 0


def _browser_fallback(server: EmbeddedServer | None, url: str, log_path: Path) -> int:
    if server is not None and not server.wait_ready():
        message_box(f"LocalDub Studio could not start.\n\nLog: {log_path}")
        return 1
    webbrowser.open(url)
    component = "Microsoft Edge WebView2" if sys.platform == "win32" else "window"
    message_box(
        f"The {component} component is not available, so LocalDub Studio opened in "
        "your browser.\n\nClick OK to quit LocalDub Studio."
    )
    if server is not None:
        server.stop()
    return 0


def main() -> None:
    raise SystemExit(run_app())


if __name__ == "__main__":
    main()
