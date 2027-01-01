"""Run yt-dlp for the YouTube import (ported from the YouTube Downloader app's Rust layer).

Rules kept from there: only YouTube HTTPS links, every choice is an enumerated value, yt-dlp is
started with an argument list (never through a shell) and `--no-config`, and the user can not add
flags. yt-dlp stays the only extractor: nothing here talks to YouTube itself.
"""

from __future__ import annotations

import json
import logging
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

from localdub.core.platform import kill_tree
from localdub.core.youtube import tools

log = logging.getLogger(__name__)

PROGRESS_PREFIX = "__LD_PROGRESS__"
FILE_PREFIX = "__LD_FILE__"
QUALITIES = ("auto", "720", "1080", "1440", "2160")
COOKIE_BROWSERS = ("none", "edge", "chrome", "firefox")
MAX_DURATION_S = 4 * 3600
CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
PROCESSING = ("[Merger]", "[ExtractAudio]", "[VideoRemuxer]", "[Fixup")

# percent (0..100), human text of speed/ETA, status message
# yt-dlp processes started by this process, so they can be stopped if the worker has to exit
_active: set[subprocess.Popen[bytes]] = set()
_active_lock = threading.Lock()


def terminate_active() -> None:
    """Stop every yt-dlp (and its ffmpeg/Deno children) started by this process."""
    with _active_lock:
        procs = list(_active)
    for proc in procs:
        if proc.poll() is None:
            kill_tree(proc.pid)


OnProgress = Callable[[float | None, str | None, str | None], None]


class YoutubeError(RuntimeError):
    """A link or download problem with a message meant for the user."""

    def __init__(self, code: str, message: str, *, advice: str = "", raw: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.advice = advice or message  # what to do, without yt-dlp's own text
        self.raw = raw  # yt-dlp's own text


@dataclass(frozen=True)
class VideoInfo:
    id: str
    title: str
    uploader: str | None
    thumbnail: str | None
    duration: float | None
    is_live: bool
    webpage_url: str


def validate_youtube_url(value: str) -> str:
    """Return the normalised URL or raise YoutubeError. HTTPS and YouTube hosts only."""
    value = value.strip()
    if any(ch.isspace() or ord(ch) < 32 for ch in value):
        raise YoutubeError("invalid_url", "The link must not contain spaces or line breaks.")
    try:
        parsed = urlparse(value)
        host = (parsed.hostname or "").lower()
    except ValueError as exc:
        raise YoutubeError("invalid_url", "Enter a valid YouTube link.") from exc
    if parsed.scheme != "https":
        raise YoutubeError("invalid_url", "Only https:// links are accepted.")
    if parsed.username or parsed.password:
        raise YoutubeError("invalid_url", "Links with a user name or password are not accepted.")
    allowed = (
        host in ("youtu.be", "youtube.com", "youtube-nocookie.com")
        or host.endswith(".youtube.com")
        or host.endswith(".youtube-nocookie.com")
    )
    if not allowed:
        raise YoutubeError("invalid_url", "Only YouTube links are accepted.")
    return parsed.geturl()


def validate_options(quality: str, cookies_browser: str) -> None:
    if quality not in QUALITIES:
        raise YoutubeError("invalid_option", f"Unknown quality '{quality}'.")
    if cookies_browser not in COOKIE_BROWSERS:
        raise YoutubeError("invalid_option", f"Unknown browser '{cookies_browser}'.")


def format_selector(quality: str) -> str:
    """Best video + best audio up to a height cap. The dub does not need more than 1080p."""
    cap = "1080" if quality == "auto" else quality
    return f"bv*[height<={cap}]+ba/b[height<={cap}]/bv*+ba/b"


def _command(*args: str) -> list[str]:
    path = tools.find_ytdlp()
    if path is None:
        raise YoutubeError(
            "missing_tools", "yt-dlp is not installed. Install the YouTube tools first."
        )
    return [str(path), *args]


def common_args(cookies_browser: str) -> list[str]:
    args = ["--no-config", "--encoding", "utf-8", "--no-playlist"]
    deno = tools.find_deno()
    if deno is not None:
        args += ["--js-runtimes", f"deno:{deno}"]
    if cookies_browser != "none":
        args += ["--cookies-from-browser", cookies_browser]
    return args


def build_download_args(
    url: str, dest: Path, quality: str, cookies_browser: str, ffmpeg_dir: Path | None
) -> list[str]:
    """Arguments for one download into `dest` (e.g. .../input/source.mp4)."""
    args = [
        *common_args(cookies_browser),
        "--newline", "--progress", "--no-quiet", "--no-simulate",
        "--windows-filenames",
        "--progress-template",
        f"download:{PROGRESS_PREFIX}%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
        "--print", f"after_move:{FILE_PREFIX}%(filepath)s",
        "-P", str(dest.parent),
        "-o", f"{dest.stem}.%(ext)s",
        "-f", format_selector(quality),
        "--merge-output-format", "mp4",
        "--remux-video", "mp4",
    ]  # fmt: skip
    if ffmpeg_dir is not None:
        args += ["--ffmpeg-location", str(ffmpeg_dir)]
    return [*args, "--", url]  # "--": whatever follows is a link, never an option


def parse_progress(line: str) -> tuple[float | None, str | None, str | None] | None:
    """(percent, speed, eta) from one of our progress lines, or None for any other line."""
    if not line.startswith(PROGRESS_PREFIX):
        return None
    fields = line[len(PROGRESS_PREFIX) :].split("|", 2)
    fields += [""] * (3 - len(fields))

    def text(v: str) -> str | None:
        v = v.strip()
        return None if not v or v == "NA" else v

    try:
        percent: float | None = float(fields[0].strip().rstrip("%").strip())
    except ValueError:
        percent = None
    return percent, text(fields[1]), text(fields[2])


def error_line(detail: str) -> str:
    """The line that says why yt-dlp gave up; the warnings before it are about other things."""
    lines = [ln.strip() for ln in detail.splitlines() if ln.strip()]
    errors = [ln for ln in lines if ln.startswith("ERROR:")]
    return (errors or lines or ["unknown error"])[-1]


def classify_error(detail: str) -> str:
    code = _classify(error_line(detail))
    if code == "unknown":  # without its helpers yt-dlp finds little, and only a warning says why
        cause = _classify(detail)
        if cause in ("missing_ffmpeg", "missing_js_runtime"):
            return cause
    return code


def _classify(text: str) -> str:
    low = text.lower()

    def has(*words: str) -> bool:
        return any(w in low for w in words)

    if has("not a bot", "http error 429", "too many requests", "page needs to be reloaded"):
        return "bot_check"
    if has("po token", "proof of origin"):
        return "po_token"
    if has("age-restricted", "age restricted", "confirm your age"):
        return "age_restricted"
    if has("sign in", "login required", "members-only", "private video"):
        return "login_required"
    if has("cookie", "dpapi"):  # Windows lets no other program read what Chrome and Edge keep
        return "cookies_required"
    if has("http error 403", "forbidden"):
        return "forbidden"
    if has("ffmpeg") and has("not found", "not installed"):
        return "missing_ffmpeg"
    if has("javascript runtime", "no supported javascript") or (has("deno") and has("not found")):
        return "missing_js_runtime"
    if has("unsupported url", "invalid url", "no suitable extractor"):
        return "unsupported"
    if has("video unavailable", "is unavailable", "is not available"):
        return "unavailable"
    if has(*_NETWORK):
        return "network"
    return "unknown"


_NETWORK = (
    "timed out", "getaddrinfo", "failed to resolve", "network is unreachable", "unable to connect",
    "connection reset", "connection aborted", "connection refused", "connection broken",
    "remote end closed", "incompleteread", "winerror 10054", "winerror 10060",
    "http error 500", "http error 502", "http error 503", "http error 504",
)  # fmt: skip

# The same request may well succeed in a moment.
TEMPORARY = frozenset({"forbidden", "bot_check", "network", "timeout"})
# An outdated yt-dlp is the usual reason when these do not go away.
_MAYBE_OUTDATED = frozenset({"forbidden", "bot_check"})
# Seconds before every further attempt.
INFO_PAUSES_S = (1.0, 3.0, 6.0)
DOWNLOAD_PAUSES_S = (2.0, 6.0, 15.0)

# What to do about it. The window translates these sentences (frontend/src/i18n/sk.ts), so they
# contain no colon: what follows a colon is yt-dlp's own text.
ADVICE = {
    "bot_check": "YouTube refuses for the moment because it checks for robots. "
    "Try again later, or use the sign-in of your browser",
    "po_token": "YouTube asks for a PO token, which this app does not generate. "
    "Try again later or update yt-dlp",
    "age_restricted": "This video is age-restricted. "
    "Use the sign-in of a browser in which you are signed in to YouTube",
    "login_required": "This video needs a sign-in. "
    "Use the sign-in of a browser in which you are signed in to YouTube",
    "cookies_required": "The sign-in of the browser could not be used. "
    "Close that browser or pick another one (Firefox works most often)",
    "forbidden": "YouTube refused the request (403), also when asked again. "
    "Try again later, or use the sign-in of your browser",
    "network": "The connection to YouTube failed. Check your internet connection and try again",
    "missing_ffmpeg": "FFmpeg was not found",
    "missing_js_runtime": "The JavaScript runtime (Deno) is missing. "
    "Install the YouTube tools again",
    "unsupported": "This link is not supported",
    "unavailable": "This video is unavailable (removed, private or blocked in your country)",
    "unknown": "yt-dlp reported an error",
}


def friendly_error(detail: str) -> YoutubeError:
    code = classify_error(detail)
    raw = error_line(detail)[:400]
    return YoutubeError(code, f"{ADVICE[code]}: {raw}", advice=ADVICE[code], raw=raw)


def patiently[T](
    attempt: Callable[[], T],
    pauses: Sequence[float],
    *,
    waiting: Callable[[int, int], None] = lambda number, of: None,
    refresh: Callable[[], None] = lambda: None,
    sleep: Callable[[float], None] = time.sleep,
) -> T:
    """Try again after a refusal that may pass. Nothing is circumvented: it is the same request.

    `waiting` hears which attempt comes next; `refresh` runs before the last one if yt-dlp may be
    too old.
    """
    for number, pause in enumerate(pauses, start=2):
        try:
            return attempt()
        except YoutubeError as exc:
            if exc.code not in TEMPORARY:
                raise
            log.warning("%s; trying again in %.0f s", exc, pause)
            waiting(number, len(pauses) + 1)
            sleep(pause)
            if number == len(pauses) + 1 and exc.code in _MAYBE_OUTDATED:
                refresh()
    return attempt()


def refresh_ytdlp(say: Callable[[str], None] = lambda text: None) -> None:
    """Let yt-dlp update itself, if it is the one LocalDub installed. A failure changes nothing."""
    if not tools.is_managed():
        return
    say("Updating yt-dlp...")
    try:
        log.info("yt-dlp: %s", tools.update_ytdlp())
    except (tools.ToolsError, OSError, subprocess.SubprocessError) as exc:
        log.warning("yt-dlp was not updated: %s", exc)


def fetch_info_patiently(url: str, cookies_browser: str = "none") -> VideoInfo:
    return patiently(lambda: fetch_info(url, cookies_browser), INFO_PAUSES_S, refresh=refresh_ytdlp)


def fetch_info(url: str, cookies_browser: str = "none", timeout: float = 90.0) -> VideoInfo:
    """Title, length and thumbnail of a video (no download)."""
    url = validate_youtube_url(url)
    validate_options("auto", cookies_browser)
    cmd = [
        *_command(
            *common_args(cookies_browser), "--skip-download", "--dump-single-json", "--no-warnings"
        ),
        "--",
        url,
    ]
    try:
        proc = subprocess.run(  # noqa: S603 - list arguments, no shell, validated URL
            cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=timeout, creationflags=CREATE_NO_WINDOW, stdin=subprocess.DEVNULL, check=False,
        )  # fmt: skip
    except subprocess.TimeoutExpired as exc:
        raise YoutubeError("timeout", "YouTube did not answer in time. Try again.") from exc
    except OSError as exc:
        raise YoutubeError("cannot_start", f"yt-dlp could not be started: {exc}") from exc
    if proc.returncode != 0:
        raise friendly_error(proc.stderr)
    try:
        data = json.loads(proc.stdout)
    except ValueError as exc:
        raise YoutubeError(
            "bad_answer", "yt-dlp returned an answer that could not be read."
        ) from exc
    duration = data.get("duration")
    return VideoInfo(
        id=str(data.get("id") or ""),
        title=str(data.get("title") or "YouTube video"),
        uploader=data.get("uploader"),
        thumbnail=data.get("thumbnail"),
        duration=float(duration) if isinstance(duration, int | float) else None,
        is_live=bool(data.get("is_live")),
        webpage_url=str(data.get("webpage_url") or url),
    )


def download(
    url: str,
    dest: Path,
    quality: str,
    cookies_browser: str,
    ffmpeg_dir: Path | None,
    on_progress: OnProgress,
    *,
    launcher: list[str] | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> Path:
    """Download the video to `dest` (an .mp4 path). Blocking; returns the finished file.

    Every attempt asks YouTube for new addresses; yt-dlp goes on with the part it already has.
    """
    url = validate_youtube_url(url)
    validate_options(quality, cookies_browser)
    dest.parent.mkdir(parents=True, exist_ok=True)
    return patiently(
        lambda: _download_once(
            url, dest, quality, cookies_browser, ffmpeg_dir, on_progress, launcher
        ),
        DOWNLOAD_PAUSES_S,
        waiting=lambda number, of: on_progress(
            None, None, f"YouTube refused for the moment. Trying again ({number}/{of})"
        ),
        refresh=lambda: refresh_ytdlp(lambda text: on_progress(None, None, text)),
        sleep=sleep,
    )


def _download_once(
    url: str,
    dest: Path,
    quality: str,
    cookies_browser: str,
    ffmpeg_dir: Path | None,
    on_progress: OnProgress,
    launcher: list[str] | None,
) -> Path:
    args = build_download_args(url, dest, quality, cookies_browser, ffmpeg_dir)
    cmd = [*launcher, *args] if launcher else _command(*args)
    on_progress(None, None, "Starting yt-dlp...")
    try:
        proc = subprocess.Popen(  # noqa: S603 - list arguments, no shell, validated URL and options
            cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            creationflags=CREATE_NO_WINDOW,
        )  # fmt: skip
    except OSError as exc:
        raise YoutubeError("cannot_start", f"yt-dlp could not be started: {exc}") from exc

    with _active_lock:
        _active.add(proc)
    captured: list[str] = []

    def read_stderr() -> None:
        assert proc.stderr is not None
        for raw in iter(proc.stderr.readline, b""):
            line = raw.decode("utf-8", errors="replace").rstrip()
            if line.strip():
                captured.append(line)
                del captured[:-80]

    reader = threading.Thread(target=read_stderr, daemon=True)
    reader.start()
    final: str | None = None
    stream, last_pct = (
        0,
        -1.0,
    )  # yt-dlp fetches video and audio one after the other, 0 -> 100 % each
    assert proc.stdout is not None
    for raw in iter(proc.stdout.readline, b""):  # undecodable bytes must never stop the draining
        line = raw.decode("utf-8", errors="replace").rstrip()
        progress = parse_progress(line)
        if progress is not None:
            pct, speed, eta = progress
            if pct is not None:
                if pct < last_pct - 5:
                    stream += 1  # the next stream started
                last_pct = pct
                # the video is most of the data: 0-90 %, then the audio: 90-100 %
                pct = pct * 0.9 if stream == 0 else min(90.0 + pct * 0.1, 99.9)
            on_progress(pct, speed, eta)
        elif line.startswith(FILE_PREFIX):
            final = line[len(FILE_PREFIX) :].strip()
        elif any(p in line for p in PROCESSING):
            on_progress(None, None, line.strip()[:120])
    code = proc.wait()
    with _active_lock:
        _active.discard(proc)
    reader.join(timeout=5)
    if code != 0:
        raise friendly_error("\n".join(captured))
    found = Path(final) if final else dest
    if not found.is_file():
        raise YoutubeError("no_file", "yt-dlp finished but the video file was not found.")
    if found != dest:
        dest.unlink(missing_ok=True)
        found.replace(dest)
    return dest
