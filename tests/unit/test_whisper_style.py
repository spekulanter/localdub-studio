"""Whisper gets an example of written speech before every window, in the language of the video."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import numpy as np
import pytest
import soundfile as sf

from localdub.api.common import SOURCE_LANGS
from localdub.core.asr.faster_whisper_provider import FasterWhisperProvider
from localdub.core.asr.style import EXAMPLES, example


class FakeWhisper:
    def __init__(self, language: str = "de", multilingual: bool = True, speech: bool = True):
        self.language, self.speech = language, speech
        self.model = SimpleNamespace(is_multilingual=multilingual)
        self.asked: dict[str, Any] = {}

    def detect_language(self, audio: Any, **kw: Any) -> tuple[str, float, list[Any]]:
        assert kw == {"vad_filter": True, "language_detection_segments": 4}
        if not self.speech:
            raise ValueError("max() arg is an empty sequence")
        return self.language, 0.83, []

    def transcribe(self, audio: Any, **kw: Any) -> tuple[list[Any], Any]:
        self.asked = kw
        word = SimpleNamespace(start=0.0, end=0.5, word=" Hallo.", probability=0.9)
        info = SimpleNamespace(
            language=kw["language"] or "en", language_probability=1, duration=1.0
        )
        return [SimpleNamespace(end=0.5, words=[word])], info


@pytest.fixture
def clip(tmp_path: Path) -> Path:
    path = tmp_path / "a.wav"
    sf.write(path, np.zeros(16000, dtype="float32"), 16000)
    return path


def run(model: FakeWhisper, clip: Path, language: str | None):
    provider = FasterWhisperProvider()
    provider._model = model
    return provider.transcribe(clip, language)


def test_every_window_starts_with_an_example_in_the_chosen_language(clip: Path):
    model = FakeWhisper()
    run(model, clip, "it")
    # `initial_prompt` would reach only the first half a minute
    assert model.asked["hotwords"] == EXAMPLES["it"] and "initial_prompt" not in model.asked
    assert model.asked["condition_on_previous_text"] is False


def test_the_language_is_found_first_when_it_is_not_chosen(clip: Path):
    model = FakeWhisper("de")
    result = run(model, clip, None)
    assert model.asked["language"] == "de" and model.asked["hotwords"] == EXAMPLES["de"]
    assert (result.language, result.language_probability) == ("de", 0.83)


def test_a_language_without_an_example_gets_none(clip: Path):
    model = FakeWhisper("fi")
    run(model, clip, None)
    assert model.asked["language"] == "fi" and model.asked["hotwords"] is None


def test_a_video_without_speech_and_an_english_only_model_still_work(clip: Path):
    silent = FakeWhisper(speech=False)
    run(silent, clip, None)
    assert silent.asked["language"] is None and silent.asked["hotwords"] is None
    small = FakeWhisper(multilingual=False, speech=False)
    run(small, clip, None)
    assert small.asked["language"] == "en" and small.asked["hotwords"] == EXAMPLES["en"]


def test_every_language_of_the_form_has_an_example_with_punctuation():
    for code in set(SOURCE_LANGS) - {"auto"}:
        text = example(code) or ""
        assert any(c in text for c in ",，、") and any(c in text for c in ".。"), code
        assert any(c in text for c in "?？"), code
    assert all(len(t) < 120 for t in EXAMPLES.values())  # it takes room from every window
