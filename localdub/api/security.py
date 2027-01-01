"""Only LocalDub's own window (or a program the user runs) may talk to the local server.

The server has no login: it listens on this computer only. But every web page the user opens can
also send requests to 127.0.0.1. Two checks keep such pages out:

* `Host` must name this computer. A page that points its own name at 127.0.0.1 (DNS rebinding)
  would otherwise count as the same origin and could read and delete projects.
* A browser says where a request comes from (`Origin`, `Sec-Fetch-Site`). Requests made by another
  page are refused. Programs without a browser (curl, scripts) send neither and are served.

It also limits the size of a request before its body is stored, and adds the headers that stop
other pages from framing or embedding the app.
"""

from __future__ import annotations

import ipaddress
import json
from collections.abc import Callable
from urllib.parse import urlsplit

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from localdub.config import Settings

LOOPBACK = frozenset({"127.0.0.1", "localhost", "::1"})
WILDCARD = frozenset({"0.0.0.0", "::", ""})  # noqa: S104 - compared with, never bound
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
UPLOAD_PATH = "/api/projects"
JSON_LIMIT = 1024 * 1024  # no other request of the app comes near this
FORM_OVERHEAD = 1024 * 1024  # the form fields around an uploaded video

CSP = "; ".join(
    (
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https://*.ytimg.com",  # previews of YouTube videos
        "media-src 'self' blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    )
)
HEADERS = {
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
}


def host_name(netloc: str) -> str | None:
    """The name in a `Host` header without the port; None if it is not a plain host."""
    if not netloc or any(c in netloc for c in "@/\\?# \t,"):
        return None
    try:
        parts = urlsplit(f"//{netloc}")
        _ = parts.port  # raises for a port that is not a number
    except ValueError:
        return None
    return parts.hostname


def host_checker(settings: Settings) -> Callable[[str], bool]:
    """Which `Host` names count as this computer.

    Bound to every address on purpose (LOCALDUB_API_HOST=0.0.0.0), numeric addresses are accepted
    too: a rebinding page always arrives under a name. Names go to LOCALDUB_ALLOWED_HOSTS.
    """
    bound = settings.api_host.strip("[]").lower()
    names = LOOPBACK | {h.lower() for h in settings.allowed_hosts}
    if bound not in WILDCARD:
        names |= {bound}

    def allowed(netloc: str) -> bool:
        name = host_name(netloc)
        if name is None:
            return False
        if name in names:
            return True
        if bound in WILDCARD:
            try:
                ipaddress.ip_address(name)
            except ValueError:
                return False
            return True
        return False

    return allowed


def cross_page(method: str, path: str, headers: Headers) -> bool:
    """True if a browser says that another page (another port counts) makes this request."""
    origin = headers.get("origin")
    if origin is not None and method not in SAFE_METHODS:
        parts = urlsplit(origin)
        if parts.scheme not in ("http", "https") or parts.netloc != headers.get("host"):
            return True
    site = headers.get("sec-fetch-site")
    return site in ("cross-site", "same-site") and (
        method not in SAFE_METHODS or path.startswith("/api/")
    )


class SecurityMiddleware:
    """Plain ASGI, so progress events and videos are still streamed."""

    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.settings = settings
        self.host_allowed = host_checker(settings)

    def _too_big(self, scope: Scope, headers: Headers) -> tuple[int, str] | None:
        if scope["method"] in SAFE_METHODS:
            return None
        upload = scope["path"] == UPLOAD_PATH
        raw = headers.get("content-length")
        if raw is None:
            if "transfer-encoding" in headers:  # its size would only be known once it is stored
                return 411, "The size of the request is missing"
            return None
        limit_mb = self.settings.max_upload_mb  # the user can change it while the program runs
        limit = limit_mb * 1024 * 1024 + FORM_OVERHEAD if upload else JSON_LIMIT
        if not raw.isdigit() or int(raw) > limit:
            return 413, f"File exceeds {limit_mb} MB" if upload else "The request is too large"
        return None

    def _refusal(self, scope: Scope, headers: Headers) -> tuple[int, str] | None:
        if not self.host_allowed(headers.get("host", "")):
            return 421, "This address is not LocalDub Studio"
        if cross_page(scope["method"], scope["path"], headers):
            return 403, "Requests from other web pages are not allowed"
        return self._too_big(scope, headers)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path: str = scope["path"]

        async def with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                h = MutableHeaders(scope=message)
                for k, v in HEADERS.items():
                    h[k] = v
                if path.startswith("/assets/"):  # the name changes with the content
                    if message["status"] in (200, 304):
                        h["Cache-Control"] = "public, max-age=31536000, immutable"
                elif not path.startswith("/api/"):
                    # An old page kept after an update would ask for files that no longer exist.
                    h["Cache-Control"] = "no-cache"
            await send(message)

        refusal = self._refusal(scope, Headers(scope=scope))
        if refusal is None:
            await self.app(scope, receive, with_headers)
            return
        status, detail = refusal
        body = json.dumps({"detail": detail}).encode()
        await with_headers(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                    (b"connection", b"close"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})
