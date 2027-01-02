"""faster-whisper (CTranslate2) ASR provider with an explicit, logged fallback chain."""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

import soundfile as sf

from localdub.core import progress
from localdub.core.asr.base import AsrResult
from localdub.core.asr.style import example
from localdub.core.gpu import register_cuda_dlls, release_memory
from localdub.core.timeline.models import Word

log = logging.getLogger(__name__)
WHISPER_FILES = [
    "config.json",
    "preprocessor_config.json",
    "model.bin",
    "tokenizer.json",
    "vocabulary.*",
]


class FasterWhisperProvider:
    def __init__(
        self,
        model: str = "large-v3",
        device: str = "cuda",
        compute_type: str = "float16",
        download_root: Path | None = None,
        beam_size: int = 5,
        allow_fallback: bool = True,
        repo: str | None = None,
        revision: str | None = None,
    ) -> None:
        self.model_name = model
        self.repo = repo
        self.revision = revision
        self.device = device
        self.compute_type = compute_type
        self.download_root = download_root
        self.beam_size = beam_size
        self.allow_fallback = allow_fallback
        self._model: Any = None
        self.engine = ""
        self.attempt_errors: list[str] = []

    def _local_snapshot(self, cache_dir: str | None) -> str:
        from localdub.core.models import local_hf_snapshot

        found = local_hf_snapshot(
            str(self.repo), self.revision, cache_dir, WHISPER_FILES, ["model.bin"]
        )
        if found is None:
            raise FileNotFoundError(
                f"The speech recognition model {self.repo} is not downloaded. "
                "Download it on the AI models page."
            )
        return str(found)

    def _candidates(self) -> list[tuple[str, str]]:
        first = (self.device, self.compute_type)
        if not self.allow_fallback:
            return [first]
        chain = [first]
        if self.device == "cuda":
            chain += [("cuda", "int8_float16"), ("cpu", "int8")]
        return list(dict.fromkeys(chain))

    def _load(self) -> Any:
        if self._model is not None:
            return self._model
        register_cuda_dlls()
        from faster_whisper import WhisperModel

        root = str(self.download_root) if self.download_root else None
        model_ref = self.model_name
        if self.repo:  # a model chosen in the catalogue: use exactly its downloaded files
            model_ref = self._local_snapshot(root)
        for device, ctype in self._candidates():
            try:
                t0 = time.perf_counter()
                model = WhisperModel(
                    model_ref, device=device, compute_type=ctype, download_root=root
                )
                self.engine = f"faster-whisper:{self.model_name}:{device}:{ctype}"
                log.info("Loaded %s in %.1fs", self.engine, time.perf_counter() - t0)
                self._model = model
                return model
            except Exception as exc:  # noqa: BLE001 - every failure is recorded and retried
                msg = f"{device}/{ctype}: {type(exc).__name__}: {exc}"
                self.attempt_errors.append(msg)
                log.warning("faster-whisper load failed (%s); trying next fallback", msg)
        raise RuntimeError("Could not load faster-whisper: " + " | ".join(self.attempt_errors))

    @staticmethod
    def _detect_language(model: Any, audio: Any) -> tuple[str | None, float | None]:
        """30 s of speech are enough if the language is clear; else up to two minutes."""
        if not model.model.is_multilingual:
            return "en", None
        try:
            language, probability, _ = model.detect_language(
                audio, vad_filter=True, language_detection_segments=4
            )
        except ValueError:  # no speech at all: there is nothing to look at
            return None, None
        return str(language), float(probability)

    def transcribe(self, audio_path: Path, language: str | None = None) -> AsrResult:
        model = self._load()
        # Decode ourselves: the pipeline already extracted 16 kHz mono PCM, and this avoids
        # faster-whisper's PyAV decoder (PyAV 17 dropped an argument faster-whisper 1.2.1 uses).
        audio, sr = sf.read(str(audio_path), dtype="float32", always_2d=True)
        if sr != 16000:
            raise ValueError(f"ASR input must be 16 kHz, got {sr} Hz: {audio_path}")
        t0 = time.perf_counter()
        failure: str | None = None
        words: list[Word] = []
        mono = audio.mean(axis=1)
        spoken, sure = language, None
        try:
            if spoken is None:
                spoken, sure = self._detect_language(model, mono)
            segments, info = model.transcribe(
                mono,
                language=spoken,
                beam_size=self.beam_size,
                vad_filter=True,
                word_timestamps=True,
                # The previous text as the example would spread a mistake over the whole video.
                condition_on_previous_text=False,
                # Despite the name: text put in front of every window (`initial_prompt` reaches
                # only the first one).
                hotwords=example(spoken),
            )
            # segments is a generator: the model works while it is consumed, segment by segment
            for seg in segments:
                words += [
                    Word(start=w.start, end=w.end, text=w.word, probability=w.probability)
                    for w in (seg.words or [])
                ]
                progress.report(seg.end, info.duration)
        except RuntimeError as exc:
            # CUDA kernel errors only surface at inference time; fall back to CPU once.
            if not self.allow_fallback or "cpu" in self.engine:
                raise
            failure = f"{self.engine} inference: {exc}"
        if failure is not None:
            # Retry outside the except block so the traceback no longer pins the GPU model.
            self.attempt_errors.append(failure)
            log.warning("GPU inference failed (%s); retrying on CPU int8", failure)
            model = None
            self.close()
            self.device, self.compute_type, self.allow_fallback = "cpu", "int8", False
            return self.transcribe(audio_path, language)
        elapsed = time.perf_counter() - t0
        log.info(
            "Transcribed %.1fs audio in %.1fs (RTF %.3f) with %s",
            info.duration, elapsed, elapsed / max(info.duration, 1e-6), self.engine,
        )  # fmt: skip
        return AsrResult(
            language=info.language,
            language_probability=info.language_probability if sure is None else sure,
            duration=info.duration,
            words=words,
            engine=self.engine,
        )

    def close(self) -> None:
        self._model = None
        release_memory()
