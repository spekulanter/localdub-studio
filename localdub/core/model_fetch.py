"""Download the model weights the app needs, ahead of the first job.

Sources (all listed in docs/LICENSES.md): Hugging Face (speech recognition, the Slovak voice,
Demucs and OpenVoice, each at a pinned revision) and the sherpa-onnx GitHub release (speaker
detection, sha256-pinned). Only data files are downloaded, never programs.
"""

from __future__ import annotations

import logging
import sys
from collections.abc import Callable
from pathlib import Path

from localdub.config import Settings

log = logging.getLogger(__name__)
Say = Callable[[str], None]


def fetch_whisper(settings: Settings, say: Say) -> Path:
    """The speech model of the settings, exactly as the models page downloads it (pinned)."""
    from localdub.core.modelmgr.catalog import load_catalog
    from localdub.core.modelmgr.handlers import HANDLERS, Ctx

    entry = load_catalog().entry(settings.asr_id)
    if entry is None or entry.role != "asr":
        raise SystemExit(f"'{settings.asr_id}' is not a speech model for this computer")
    say(f"Speech recognition model '{entry.title}' (about {entry.size_bytes / 1e9:.1f} GB)...")
    handler, ctx = HANDLERS[entry.source["type"]], Ctx(settings)
    handler.download(entry, ctx, lambda *_: None)
    path = next(iter(handler.locations(entry, ctx)), settings.models_dir)
    say(f"  ready: {path}")
    return path


def fetch_supertonic(settings: Settings, say: Say) -> None:
    from localdub.core.tts.supertonic_provider import SupertonicProvider

    say("Slovak voice model Supertonic 3 (about 400 MB)...")
    tts = SupertonicProvider(
        model_dir=settings.models_dir / settings.tts_model.replace("-", ""),
        threads=settings.tts_threads,
    )
    say(f"  ready ({len(tts.list_voices())} voices)")
    tts.close()


def fetch_diarization(settings: Settings, say: Say) -> None:
    from localdub.core.diarize.sherpa_diarizer import EMBEDDING, SEGMENTATION
    from localdub.core.models import ensure_model

    say("Speaker detection models (about 46 MB, checksum-verified)...")
    for model in (SEGMENTATION, EMBEDDING):
        ensure_model(model, settings.models_dir)
    say("  ready")


def fetch_separation(settings: Settings, say: Say) -> None:
    from localdub.core.separation.demucs_separator import DemucsSeparator

    say("Speech/music separation model htdemucs (about 80 MB)...")
    DemucsSeparator(settings.models_dir, device="cpu").close()
    say("  ready")


def fetch_voice_cloning(settings: Settings, say: Say) -> None:
    from localdub.core.voice.openvoice_converter import OpenVoiceConverter

    say("Voice cloning model OpenVoice V2 converter (about 130 MB)...")
    OpenVoiceConverter(settings.models_dir, device="cpu").close()
    say("  ready")


def fetch_models(
    settings: Settings, *, diarization: bool = False, experimental: bool = False, say: Say = print
) -> None:
    fetch_whisper(settings, say)
    fetch_supertonic(settings, say)
    if diarization:
        fetch_diarization(settings, say)
    if experimental:
        fetch_separation(settings, say)
        fetch_voice_cloning(settings, say)


if __name__ == "__main__":
    # `python -m localdub.core.model_fetch separation|cloning`: used by the app to download the
    # PyTorch-based models in a child process.
    jobs = {
        "separation": fetch_separation,
        "cloning": fetch_voice_cloning,
        "supertonic": fetch_supertonic,
    }
    if len(sys.argv) != 2 or sys.argv[1] not in jobs:
        raise SystemExit(f"usage: model_fetch {'|'.join(jobs)}")
    jobs[sys.argv[1]](Settings(), print)
