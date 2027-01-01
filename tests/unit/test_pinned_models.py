"""Downloaded model files are the ones this program was tested with."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

import pytest

from localdub.config import Settings
from localdub.core.asr.faster_whisper_provider import FasterWhisperProvider
from localdub.core.modelmgr import handlers as H
from localdub.core.modelmgr.catalog import load_catalog
from localdub.core.modelmgr.resolve import resolve_asr
from localdub.core.models import ModelDownloadError, local_hf_snapshot
from localdub.core.separation import demucs_separator as D

PIN, OLD = "a" * 40, "b" * 40


def cached(cache: Path, repo: str, revision: str, files: dict[str, bytes], main: bool) -> Path:
    """A repository in the Hugging Face cache, as a download leaves it."""
    base = cache / ("models--" + repo.replace("/", "--"))
    snap = base / "snapshots" / revision
    snap.mkdir(parents=True)
    for name, data in files.items():
        (snap / name).write_bytes(data)
    (base / "refs").mkdir(exist_ok=True)
    if main:
        (base / "refs" / "main").write_text(revision, encoding="utf-8")
    return snap


@pytest.mark.parametrize("platform", ["win32", "darwin"])
def test_every_hugging_face_model_is_pinned(platform: str):
    for e in load_catalog(platform).entries:
        if "repo" in e.source:
            assert re.fullmatch(r"[0-9a-f]{40}", e.source.get("revision", "")), e.id
            assert e.pinned and e.source["revision"][:8] in e.pinned, e.id
            assert not e.check_updates, f"{e.id}: a pinned model only changes with the program"


def test_the_pinned_revision_reaches_the_speech_model(tmp_path: Path, monkeypatch):
    choice = resolve_asr(Settings(models_dir=tmp_path), "whisper-large-v3-turbo")
    assert choice.revision == "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf"


def test_an_older_copy_still_works_but_the_pinned_one_wins(tmp_path: Path):
    files = {"model.bin": b"old", "config.json": b"{}"}
    assert local_hf_snapshot("o/r", PIN, tmp_path, ["model.bin"]) is None
    old = cached(tmp_path, "o/r", OLD, files, main=True)
    assert local_hf_snapshot("o/r", PIN, tmp_path, ["model.bin"], ["model.bin"]) == old
    new = cached(tmp_path, "o/r", PIN, {"config.json": b"{}"}, main=False)
    # cancelled half way: the complete older copy is used
    assert local_hf_snapshot("o/r", PIN, tmp_path, ["model.bin"], ["model.bin"]) == old
    (new / "model.bin").write_bytes(b"new")
    assert local_hf_snapshot("o/r", PIN, tmp_path, ["model.bin"], ["model.bin"]) == new
    provider = FasterWhisperProvider("x", download_root=tmp_path, repo="o/r", revision=PIN)
    assert Path(provider._local_snapshot(str(tmp_path))) == new


def test_an_older_copy_is_offered_an_update_without_asking_the_network(tmp_path: Path):
    entry = load_catalog("win32").entry("whisper-small-en")
    assert entry is not None
    ctx = H.Ctx(Settings(models_dir=tmp_path))
    handler = H.HANDLERS["whisper"]
    cached(tmp_path / "whisper", entry.source["repo"], OLD, {"model.bin": b"x"}, main=True)
    assert handler.installed(entry, ctx) and handler.outdated(entry, ctx)
    cached(tmp_path / "whisper", entry.source["repo"], entry.source["revision"],
           {"model.bin": b"y"}, main=False)  # fmt: skip
    assert handler.installed(entry, ctx) and not handler.outdated(entry, ctx)
    assert H.prune_old_revisions(
        tmp_path / "whisper", entry.source["repo"], entry.source["revision"]
    ) == 1  # fmt: skip
    assert handler.installed(entry, ctx)


def test_demucs_weights_are_checked_before_they_are_loaded(tmp_path: Path, monkeypatch):
    """The file names the Python class it is loaded with, so a changed one could run code."""
    good = b"good weights"
    monkeypatch.setattr(D, "WEIGHTS_SHA256", hashlib.sha256(good).hexdigest())
    snap = cached(tmp_path / "huggingface", D.REPO, D.REVISION, {D.WEIGHTS: good}, main=False)
    assert D.fetch_weights(tmp_path) == snap / D.WEIGHTS
    (snap / D.WEIGHTS).write_bytes(b"bad weights")
    with pytest.raises(ModelDownloadError, match="checksum"):
        D.fetch_weights(tmp_path)


def test_demucs_own_loader_is_not_used():
    source = Path(D.__file__).read_text(encoding="utf-8")
    assert "get_model(" not in source and "demucs.pretrained" not in source
    entry = load_catalog("win32").entry("separation")
    assert entry is not None
    assert (entry.source["repo"], entry.source["revision"]) == (D.REPO, D.REVISION)
    assert D.WEIGHTS in entry.source["files"]
