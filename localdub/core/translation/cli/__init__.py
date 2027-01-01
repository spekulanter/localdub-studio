"""Translation with the user's own Claude or ChatGPT subscription (opt-in, not local).

LocalDub talks to the official programs, Claude Code and Codex, that the user installed and signed
in to. It never sees, reads or stores a password or a token: signing in happens in the program's own
window. Only the text of the dialogue is sent, never video or sound.

A model is stored as `@claude/<model>` or `@gpt/<model>`; `@` cannot occur in an Ollama name.
"""

from __future__ import annotations

from localdub.core.translation.cli.base import (
    About,
    CliError,
    LimitReached,
    NotInstalled,
    SignedOut,
    is_cloud,
    split_id,
)

__all__ = [
    "About", "CliError", "LimitReached", "NotInstalled", "SignedOut", "is_cloud", "split_id",
]  # fmt: skip
