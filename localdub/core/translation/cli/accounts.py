"""The user's Claude and ChatGPT accounts as the app shows them. Remembers answers for a while,
because asking the programs starts them each time."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Mapping
from typing import Any

from localdub.core.translation.cli.base import (
    EFFORTS,
    About,
    CliError,
    Helper,
    Limit,
    NotInstalled,
    effort_for,
    is_cloud,
    open_sign_in,
    split_id,
)
from localdub.core.translation.cli.translator import HELPERS

log = logging.getLogger(__name__)

ABOUT_TTL_S = 60.0
LIMITS_TTL_S = 300.0
SWITCHED_OFF = (
    "Translation with Claude and ChatGPT is switched off. Turn it on in the app settings, "
    "or choose a local translation model."
)


class Accounts:
    def __init__(
        self,
        enabled: bool,
        helpers: Mapping[str, Helper] | None = None,
        efforts: Mapping[str, str] | None = None,
    ) -> None:
        self.enabled = enabled
        self.efforts = efforts or {}  # level of thinking by account, where the user chose one
        self.helpers = helpers if helpers is not None else HELPERS
        self._about: dict[str, tuple[float, About]] = {}
        self._limits: dict[str, tuple[float, tuple[Limit, ...]]] = {}
        # One lock per program: the two are asked at the same time, each only once.
        self._locks = {k: threading.Lock() for k in self.helpers}

    def helper(self, key: str) -> Helper:
        if not self.enabled:
            raise CliError(SWITCHED_OFF)
        if key not in self.helpers:
            raise CliError("Translation with Claude and ChatGPT is not available here.")
        return self.helpers[key]

    def about(self, key: str, refresh: bool = False) -> About:
        helper = self.helper(key)
        asked = time.monotonic()
        with self._locks[key]:
            hit = self._about.get(key)
            # an answer that arrived while we waited for the lock is fresh enough in any case
            if hit is not None and (
                hit[0] > asked or (not refresh and asked - hit[0] < ABOUT_TTL_S)
            ):
                return hit[1]
            try:
                found = helper.about()
            except Exception:  # noqa: BLE001 - the page must open whatever the program does
                log.exception("Could not ask %s about itself", helper.program_title)
                found = About(installed=True)
            self._about[key] = (time.monotonic(), found)
            return found

    def limits(self, key: str) -> tuple[Limit, ...]:
        helper = self.helper(key)
        hit = self._limits.get(key)
        if hit is not None and time.monotonic() - hit[0] < LIMITS_TTL_S:
            return hit[1]
        found = helper.limits() if self.about(key).signed_in else ()
        self._limits[key] = (time.monotonic(), found)
        return found

    def view(self, key: str, refresh: bool = False) -> dict[str, Any]:
        helper, a = self.helper(key), self.about(key, refresh)
        return {
            "key": key,
            "title": helper.title,
            "program": helper.program_title,
            "install_url": helper.install_url,
            "installed": a.installed,
            "signed_in": a.signed_in,
            "plan": a.plan,
            "pays_per_use": a.pays_per_use,
            "effort": effort_for(self.efforts, f"@{key}/any"),
            "models": [
                {
                    "id": f"@{key}/{m.id}",
                    "name": m.name,
                    "default": m.is_default,
                    "efforts": [e for e in EFFORTS if e in m.efforts],
                }
                for m in a.models
            ],
        }

    def sign_in(self, key: str) -> None:
        """Open the program's own sign-in window."""
        helper = self.helper(key)
        program = helper.program()
        if program is None:
            raise NotInstalled(f"{helper.program_title} is not installed on this computer.")
        try:
            open_sign_in(program, helper.sign_in_arguments())
        except OSError as exc:
            raise CliError(f"The sign-in window could not be opened: {exc}") from exc
        self._about.pop(key, None)
        self._limits.pop(key, None)

    def problem(self, model_id: str) -> str | None:
        """Why a dub with this model cannot start, or None."""
        try:
            key, _ = split_id(model_id)
            helper = self.helper(key)
        except CliError as exc:
            return str(exc)
        a = self.about(key)
        if not a.signed_in:  # the remembered answer may be from before the user signed in
            a = self.about(key, refresh=True)
        if not a.installed:
            return (
                f"{helper.program_title} is not installed. This translation model needs it; "
                "see the AI models page."
            )
        if not a.signed_in:
            return f"Sign in to {helper.program_title} on the AI models page first."
        return None

    def usable(self, model_id: str | None) -> bool:
        """The stored choice is one of these models and the feature is switched on."""
        return self.enabled and is_cloud(model_id)
