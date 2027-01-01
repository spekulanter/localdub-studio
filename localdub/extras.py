"""Optional PyTorch packages (speech removal, voice cloning), installed from inside the app.

Why a separate folder: the program lives in `Program Files`, which a normal user cannot write to,
and an elevated installer must not download 3 GB of optional packages the user may never use. So
the app installs them, as the user, into `%LOCALAPPDATA%\\LocalDub Studio\\extras` (macOS:
`~/Library/Application Support/LocalDub Studio/extras`) and adds that folder to the *end* of
`sys.path` (packages already in the main environment always win).

What gets installed is exactly what `uv.lock` pins, minus what the base install already has. The
wheels are downloaded here (visible byte-level progress, resumable, SHA-256 checked against the
lock) and then unpacked with `uv pip install --no-deps --no-index --target`.

This module is imported by `localdub/__init__.py`, so everything at module level must stay cheap.
"""

from __future__ import annotations

import importlib
import json
import logging
import os
import re
import shutil
import site
import subprocess
import sys
import threading
import time
import tomllib
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

from localdub.paths import REPO_ROOT, user_dir

log = logging.getLogger(__name__)

EXTRAS_ENV = "LOCALDUB_EXTRAS_DIR"
COMPLETE = ".complete"
MODULES = ("torch", "demucs")
# Used only for the size shown before a download starts (the lock has no size for the PyTorch
# wheel); the real size is read from the server before downloading.
SIZE_ESTIMATES = {"torch": 2_753_189_216}
DEFAULT_ESTIMATE = 5_000_000
CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0

Progress = Callable[[int, int, str], None]  # (bytes done, bytes total, message)


class ExtrasError(RuntimeError):
    """The optional packages could not be installed (the message is shown to the user)."""


def extras_dir() -> Path:
    override = os.environ.get(EXTRAS_ENV)
    return Path(override) if override else user_dir("extras")


_activate_lock = threading.Lock()
_activated: tuple[str, int] | None = None  # folder and time of the installation last made visible


def activate() -> bool:
    """Make installed optional packages importable. Cheap, idempotent, safe to call often."""
    global _activated
    folder = extras_dir()
    try:
        installed = (folder / COMPLETE).stat().st_mtime_ns
    except OSError:
        return False
    path = str(folder)
    # Requests call this from several threads, and importlib.invalidate_caches() fails with a
    # KeyError when two of them run it together: one at a time, and only after a new installation.
    with _activate_lock:
        if path not in sys.path:
            site.addsitedir(path)  # appends: never shadows the main environment
        if _activated != (path, installed):
            importlib.invalidate_caches()
            _activated = (path, installed)
    return True


def packages_available() -> bool:
    """True if torch and demucs can be imported (from the main environment or the extras folder)."""
    import importlib.util

    activate()
    return all(importlib.util.find_spec(m) is not None for m in MODULES)


def installed_versions() -> dict[str, str]:
    """{name: version} of what the app installed into the extras folder (empty: nothing)."""
    try:
        data = json.loads((extras_dir() / COMPLETE).read_text(encoding="utf-8"))
        pins = (str(w).partition("==") for w in data["wheels"])
        return {normalize(name): version for name, _, version in pins if version}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


_outdated_cache: dict[tuple[float, float], list[str]] = {}


def outdated(root: Path = REPO_ROOT) -> list[str]:
    """Installed optional packages whose version the lock file no longer lists.

    The packages stay when the program itself is updated, so without this check a fixed PyTorch
    would only ever reach new installations. Needs no network and does not start uv.
    """
    lock_path, marker = root / "uv.lock", extras_dir() / COMPLETE
    try:
        key = (lock_path.stat().st_mtime, marker.stat().st_mtime)
    except OSError:
        return []  # nothing installed by the app, or no lock to compare with
    if key not in _outdated_cache:
        try:
            lock = tomllib.loads(lock_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        wanted: dict[str, set[str]] = {}
        for p in lock.get("package", []):
            wanted.setdefault(normalize(str(p["name"])), set()).add(str(p.get("version", "")))
        _outdated_cache.clear()
        _outdated_cache[key] = sorted(
            name
            for name, version in installed_versions().items()
            if name in wanted and version not in wanted[name]
        )
    return _outdated_cache[key]


# ----- the plan: which wheels, from the lock -------------------------------------------------


@dataclass(frozen=True)
class Wheel:
    name: str
    version: str
    url: str
    sha256: str
    size: int | None  # None: the lock does not know (PyTorch index)

    @property
    def filename(self) -> str:
        return unquote(Path(urlparse(self.url).path).name)

    @property
    def estimate(self) -> int:
        return self.size or SIZE_ESTIMATES.get(self.name, DEFAULT_ESTIMATE)


def find_uv() -> Path | None:
    bundled = REPO_ROOT / "tools" / ("uv.exe" if sys.platform == "win32" else "uv")
    if bundled.is_file():
        return bundled
    found = shutil.which("uv")
    return Path(found) if found else None


def _run(
    cmd: list[str | Path], *, cwd: Path | None = None, env: dict[str, str] | None = None
) -> str:
    proc = subprocess.run(  # noqa: S603 - fixed program, list arguments, no shell
        [str(c) for c in cmd],
        cwd=cwd,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=CREATE_NO_WINDOW,
        check=False,
    )
    if proc.returncode != 0:
        tail = "\n".join((proc.stderr or proc.stdout).strip().splitlines()[-8:])
        raise ExtrasError(f"{Path(str(cmd[0])).name} failed (exit code {proc.returncode}):\n{tail}")
    return proc.stdout


# The environment the markers of `uv export` lines are evaluated in; None = this computer (tests
# set it to pretend to be another one).
MARKER_ENV: dict[str, str] | None = None
_PIN = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s;]+)(?:\s*;\s*(.+?))?\s*\\?$")


def normalize(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def parse_pins(requirements: str) -> dict[str, str]:
    """{normalised name: version} from `uv export` output (hash/comment lines are skipped)."""
    from packaging.markers import (
        InvalidMarker,
        Marker,
        UndefinedComparison,
        UndefinedEnvironmentName,
    )

    pins: dict[str, str] = {}
    for line in requirements.splitlines():
        m = _PIN.match(line)
        if not m:
            continue
        marker = m.group(3)
        if marker:  # the lock covers Windows and macOS: keep only what applies to this computer
            try:
                if not Marker(marker).evaluate(MARKER_ENV):
                    continue
            except (InvalidMarker, UndefinedComparison, UndefinedEnvironmentName):
                continue
        pins[normalize(m.group(1))] = m.group(2)
    return pins


def extra_only(base: dict[str, str], full: dict[str, str]) -> dict[str, str]:
    """Pins that the optional extra adds (or changes) compared with the base install."""
    return {k: v for k, v in full.items() if base.get(k) != v}


def pick_wheel(package: dict[str, Any], tags: list[Any] | None = None) -> Wheel:
    """The best wheel of a lock entry for this Python/platform; never an sdist."""
    from packaging.tags import sys_tags
    from packaging.utils import InvalidWheelFilename, parse_wheel_filename

    ranking = {t: i for i, t in enumerate(tags if tags is not None else sys_tags())}
    best: tuple[int, dict[str, Any]] | None = None
    for w in package.get("wheels", []):
        try:
            _, _, _, wtags = parse_wheel_filename(unquote(Path(urlparse(w["url"]).path).name))
        except InvalidWheelFilename:
            continue
        score = min((ranking[t] for t in wtags if t in ranking), default=None)
        if score is not None and (best is None or score < best[0]):
            best = (score, w)
    if best is None:
        raise ExtrasError(
            f"No prebuilt wheel of {package['name']} {package['version']} fits this computer "
            "(64-bit Windows, or a Mac with an M-series chip, with Python 3.12 is required)."
        )
    w = best[1]
    digest = str(w.get("hash", ""))
    if not digest.startswith("sha256:"):
        raise ExtrasError(
            f"The lock file has no SHA-256 for {package['name']}; refusing to install"
        )
    return Wheel(
        name=normalize(package["name"]),
        version=package["version"],
        url=w["url"],
        sha256=digest.removeprefix("sha256:"),
        size=w.get("size"),
    )


def build_plan(root: Path = REPO_ROOT, uv: Path | None = None) -> list[Wheel]:
    uv = uv or find_uv()
    if uv is None:
        raise ExtrasError("uv was not found. Reinstall LocalDub Studio.")
    lock_path = root / "uv.lock"
    if not lock_path.is_file():
        raise ExtrasError(f"{lock_path} is missing; the optional packages cannot be installed.")
    common = ["export", "--frozen", "--no-dev", "--no-emit-project", "--no-header"]
    base = parse_pins(_run([uv, *common], cwd=root))
    full = parse_pins(_run([uv, *common, "--extra", "experimental"], cwd=root))
    wanted = extra_only(base, full)
    if not wanted:
        raise ExtrasError("The lock file lists no optional packages.")
    lock = tomllib.loads(lock_path.read_text(encoding="utf-8"))
    by_key = {(normalize(p["name"]), p["version"]): p for p in lock.get("package", [])}
    wheels = []
    for name, version in sorted(wanted.items()):
        package = by_key.get((name, version))
        if package is None:
            raise ExtrasError(f"{name} {version} is not in the lock file")
        wheels.append(pick_wheel(package))
    return wheels


_plan_cache: dict[tuple[Path, float], list[Wheel]] = {}


def cached_plan(root: Path = REPO_ROOT) -> list[Wheel]:
    key = (root, (root / "uv.lock").stat().st_mtime)
    if key not in _plan_cache:
        _plan_cache.clear()
        _plan_cache[key] = build_plan(root)
    return _plan_cache[key]


def estimated_total_bytes() -> int | None:
    """Download size for the UI, or None if it cannot be determined."""
    try:
        return sum(w.estimate for w in cached_plan())
    except (ExtrasError, OSError):
        return None


# ----- download and install ------------------------------------------------------------------


def _sha256_file(path: Path) -> str:
    import hashlib

    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def resolve_sizes(wheels: list[Wheel], client: Any) -> dict[str, int]:
    """Exact size of every wheel (a HEAD request for those the lock has no size for)."""
    sizes: dict[str, int] = {}
    for w in wheels:
        if w.size:
            sizes[w.filename] = w.size
            continue
        head = client.head(w.url, follow_redirects=True)
        head.raise_for_status()
        length = int(head.headers.get("content-length") or 0)
        sizes[w.filename] = length or w.estimate
    return sizes


def _fetch_into(
    w: Wheel, part: Path, have: int, client: Any, on_bytes: Callable[[int], None]
) -> None:
    """Stream the wheel into `part`, continuing at `have` bytes when the server allows it."""
    for _ in range(2):
        headers = {"Range": f"bytes={have}-"} if have else {}
        with client.stream("GET", w.url, headers=headers, follow_redirects=True) as resp:
            if resp.status_code == 416:  # the partial file is longer than the real one
                part.unlink(missing_ok=True)
                have = 0
                continue
            resp.raise_for_status()
            if have and resp.status_code != 206:  # the server ignored the range: start over
                have = 0
            with part.open("ab" if have else "wb") as fh:
                done = have
                on_bytes(done)
                for chunk in resp.iter_bytes(1 << 20):
                    fh.write(chunk)
                    done += len(chunk)
                    on_bytes(done)
        return
    raise ExtrasError(f"Could not download {w.filename}")


def download_wheel(
    w: Wheel, size: int, dest: Path, client: Any, on_bytes: Callable[[int], None]
) -> Path:
    """Download one wheel (resuming a partial file), verify its SHA-256, return its path."""
    final = dest / w.filename
    part = dest / (w.filename + ".part")
    if final.is_file() and _sha256_file(final) == w.sha256:
        on_bytes(final.stat().st_size)
        return final
    final.unlink(missing_ok=True)
    have = part.stat().st_size if part.is_file() else 0
    if part.is_file() and have == size:
        on_bytes(have)  # it was written completely but never renamed: just verify it below
    else:
        _fetch_into(w, part, have, client, on_bytes)
    digest = _sha256_file(part)
    if digest != w.sha256:
        part.unlink(missing_ok=True)
        raise ExtrasError(
            f"{w.filename}: checksum mismatch (expected {w.sha256[:12]}..., got {digest[:12]}...). "
            "The file was discarded; try again."
        )
    part.replace(final)
    return final


def _dir_size(path: Path) -> int:
    total = 0
    if path.exists():
        for p in path.rglob("*"):
            try:
                if p.is_file():
                    total += p.stat().st_size
            except OSError:
                continue
    return total


# Unpacked packages are about this much larger than the wheels (torch: 2.9 GB -> 4.3 GB).
UNPACK_FACTOR = 1.6


def _gb(n: int) -> str:
    return f"{n / 1e9:.1f} GB" if n >= 1e9 else f"{n / 1e6:.0f} MB"


def _free_bytes(path: Path) -> int:
    probe = path
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return shutil.disk_usage(probe).free


def install(progress: Progress, *, client: Any | None = None, uv: Path | None = None) -> None:
    """Download and install the optional packages. Blocking; raises ExtrasError on failure."""
    import httpx

    uv = uv or find_uv()
    if uv is None:
        raise ExtrasError("uv was not found. Reinstall LocalDub Studio.")
    folder = extras_dir()
    staging = folder.parent / (folder.name + "-download")
    fresh = folder.parent / (folder.name + "-new")
    staging.mkdir(parents=True, exist_ok=True)

    best = [0]  # a restarted download must not pull the bar back

    def steady(done: int, total: int, message: str) -> None:
        best[0] = max(best[0], done)
        progress(best[0], total, message)

    progress(0, 0, "Preparing...")
    wheels = build_plan(uv=uv)
    own = client is None
    client = client or httpx.Client(timeout=httpx.Timeout(30.0, read=120.0))
    try:
        sizes = resolve_sizes(wheels, client)
        total = sum(sizes.values())
        grand_total = total + int(total * UNPACK_FACTOR)
        need = total * 3
        free = _free_bytes(staging)
        if free < need:
            raise ExtrasError(
                f"Not enough free disk space: about {need / 1e9:.0f} GB are needed on "
                f"{staging.drive or staging}, {free / 1e9:.1f} GB are free."
            )
        done_before = 0
        files: list[Path] = []
        for w in wheels:
            base = done_before

            def on_bytes(n: int, base: int = base, name: str = w.name) -> None:
                steady(
                    base + n, grand_total, f"Downloading {name} ({_gb(base + n)} of {_gb(total)})"
                )

            files.append(download_wheel(w, sizes[w.filename], staging, client, on_bytes))
            done_before += sizes[w.filename]
    except httpx.HTTPError as exc:
        raise ExtrasError(
            f"Download failed: {exc}. Check your internet connection and try again."
        ) from exc
    finally:
        if own:
            client.close()

    unpack = int(total * UNPACK_FACTOR)
    grand = total + unpack
    progress(total, grand, "Unpacking and installing (a few minutes)...")
    shutil.rmtree(fresh, ignore_errors=True)
    cache = staging / "uv-cache"
    stop = threading.Event()

    def watch() -> None:
        # uv gives no progress: follow the growth of its cache and of the target folder instead.
        while not stop.wait(1.0):
            grown = max(_dir_size(cache), _dir_size(fresh))
            steady(
                total + min(grown, int(unpack * 0.99)),
                grand,
                "Unpacking and installing (a few minutes)...",
            )

    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    try:
        _run(
            [uv, "pip", "install", "--python", sys.executable, "--target", fresh, "--no-deps",
             "--no-index", "--no-progress", *files],
            env={**os.environ, "UV_CACHE_DIR": str(cache)},
        )  # fmt: skip
    except BaseException:
        shutil.rmtree(
            fresh, ignore_errors=True
        )  # keep the downloaded wheels, drop the half-unpacked
        raise
    finally:
        stop.set()
        watcher.join(timeout=3)
    (fresh / COMPLETE).write_text(
        json.dumps(
            {
                "installed": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "wheels": [f"{w.name}=={w.version}" for w in wheels],
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    old = folder.parent / (folder.name + "-old")
    shutil.rmtree(old, ignore_errors=True)
    try:
        if folder.exists():
            folder.replace(old)  # one rename: it fails cleanly if a program still uses its files
        fresh.replace(folder)
    except OSError as exc:
        if old.exists() and not folder.exists():
            old.replace(folder)  # put the previous installation back
        raise ExtrasError(
            "The old optional packages are still in use. Close running dubbing jobs and try "
            f"again ({exc})."
        ) from exc
    shutil.rmtree(old, ignore_errors=True)
    shutil.rmtree(staging, ignore_errors=True)
    activate()
    steady(grand, grand, "Done")
