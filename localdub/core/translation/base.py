"""Translation provider interface."""

from __future__ import annotations

from pathlib import Path
from typing import Protocol, runtime_checkable

from localdub.core.timeline.models import DialogueSegment


class TranslationProvider(Protocol):
    #: True if the provider runs entirely on this machine.
    local_only: bool

    def translate_segments(
        self, segments: list[DialogueSegment], source_lang: str, target_lang: str
    ) -> list[str]:
        """Return one translation per segment, in order."""
        ...

    def close(self) -> None:
        """Release model memory (e.g. unload from VRAM)."""
        ...


@runtime_checkable
class Resumable(Protocol):
    """A provider that keeps what it has translated so far, for when it is interrupted."""

    def resume_from(self, path: Path) -> None: ...

    def finished(self) -> None:
        """The whole translation is stored: forget the partial one."""
        ...
