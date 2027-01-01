"""The user's Claude and ChatGPT accounts: state, sign-in, models and the chosen one."""

from __future__ import annotations

import asyncio
from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from localdub.api.common import AppContext
from localdub.core.translation.cli import CliError, split_id


class Selected(BaseModel):
    model: str | None


class Effort(BaseModel):
    effort: Literal["low", "medium", "high", "xhigh", "max"]


def build(ctx: AppContext) -> APIRouter:
    router = APIRouter()
    accounts = ctx.accounts

    def picked() -> str | None:
        model = ctx.mgr.state.selected("translation")
        return model if accounts.usable(model) else None

    @router.get("/api/accounts")
    async def list_accounts(refresh: bool = False) -> dict[str, Any]:
        """Asks the installed programs about themselves (no model, no cost); a few seconds."""
        rows: list[dict[str, Any]] = []
        if accounts.enabled:
            rows = list(
                await asyncio.gather(
                    *(asyncio.to_thread(accounts.view, k, refresh) for k in accounts.helpers)
                )
            )
        return {"enabled": accounts.enabled, "accounts": rows, "selected": picked()}

    @router.get("/api/accounts/{key}")
    async def one_account(key: str, refresh: bool = False) -> dict[str, Any]:
        """The page asks for this while the sign-in window is open."""
        try:
            return await asyncio.to_thread(accounts.view, key, refresh)
        except CliError as exc:
            raise HTTPException(404, str(exc)) from exc

    @router.put("/api/accounts/selected")
    def select(body: Selected) -> dict[str, Any]:
        """The translation model new dubs start with; null goes back to the local one."""
        if body.model is not None:
            try:
                split_id(body.model)
            except CliError as exc:
                raise HTTPException(422, str(exc)) from exc
            problem = accounts.problem(body.model)
            if problem:
                raise HTTPException(409, problem)
        ctx.mgr.state.set_selected("translation", body.model)
        return {"selected": picked()}

    @router.put("/api/accounts/{key}/effort")
    def set_effort(key: str, body: Effort) -> dict[str, Any]:
        """How much the models of this account think; also for dubs that start later."""
        try:
            accounts.helper(key)
        except CliError as exc:
            raise HTTPException(404, str(exc)) from exc
        ctx.change_user_settings({"cloud_effort": {**ctx.settings.cloud_effort, key: body.effort}})
        return {"effort": body.effort}

    @router.get("/api/accounts/{key}/limits")
    async def limits(key: str) -> dict[str, Any]:
        """What is used of the plan. Slow (up to a minute), so the page asks for it separately."""
        try:
            found = await asyncio.to_thread(accounts.limits, key)
        except CliError as exc:
            raise HTTPException(404, str(exc)) from exc
        return {
            "limits": [
                {"minutes": x.minutes, "used_percent": x.used_percent, "resets_at": x.resets_at}
                for x in found
            ]
        }

    @router.post("/api/accounts/{key}/sign-in")
    async def sign_in(key: str) -> dict[str, bool]:
        try:
            await asyncio.to_thread(accounts.sign_in, key)
        except CliError as exc:
            raise HTTPException(409, str(exc)) from exc
        return {"opened": True}

    return router
