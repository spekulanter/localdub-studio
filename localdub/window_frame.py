"""The program's window on Windows without the system title bar.

The page draws the bar with the name, the switches and the three buttons itself, in the colours of
the app (frontend/src/components/TitleBar.tsx). Underneath it stays an ordinary Windows window: its
edges, snapping, Alt+F4 and the animations keep working, only the strip with the system title is
given to the page.

If anything here fails, the window keeps the normal system frame and the page shows no buttons.
"""

from __future__ import annotations

import ctypes
import logging
import sys
from typing import Any

log = logging.getLogger("localdub.window")

GWLP_WNDPROC = -4
GWL_STYLE = -16
WS_CAPTION = 0x00C00000
WS_OVERLAPPEDWINDOW = 0x00CF0000
WM_CLOSE = 0x0010
WM_WINDOWPOSCHANGING = 0x0046
WM_WINDOWPOSCHANGED = 0x0047
WM_NCDESTROY = 0x0082
WM_NCCALCSIZE = 0x0083
WM_NCLBUTTONDOWN = 0x00A1
WM_SYSCOMMAND = 0x0112
SC_MINIMIZE = 0xF020
SC_MAXIMIZE = 0xF030
SC_RESTORE = 0xF120
HTCAPTION = 2
HTTOP = 12
SM_SWAPBUTTON = 23
SM_CYSIZEFRAME = 33
SM_CXPADDEDBORDER = 92
# keep size, position, order and focus: only work the frame out again
SWP_KEEP_PLACE = 0x0001 | 0x0002
SWP_FRAME_ONLY = 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020
SWP_FULL_SCREEN = 0x0020 | 0x0200
MONITOR_NEAREST = 2


class Rect(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_long),
        ("top", ctypes.c_long),
        ("right", ctypes.c_long),
        ("bottom", ctypes.c_long),
    ]


class Point(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]


class WindowPos(ctypes.Structure):
    _fields_ = [
        ("hwnd", ctypes.c_void_p),
        ("after", ctypes.c_void_p),
        ("x", ctypes.c_int),
        ("y", ctypes.c_int),
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("flags", ctypes.c_uint),
    ]


class MonitorInfo(ctypes.Structure):
    _fields_ = [
        ("size", ctypes.c_ulong),
        ("whole", Rect),
        ("work", Rect),
        ("flags", ctypes.c_ulong),
    ]


class Placement(ctypes.Structure):
    """Where the window is, and where it goes back to from being maximised."""

    _fields_ = [
        ("length", ctypes.c_uint),
        ("flags", ctypes.c_uint),
        ("show", ctypes.c_uint),
        ("minimised", Point),
        ("maximised", Point),
        ("normal", Rect),
    ]


def _user32() -> Any:
    """Our own copy of the library: the argument types set here do not change pywebview's calls."""
    if sys.platform != "win32":
        raise OSError("Windows only")
    lib = ctypes.WinDLL("user32", use_last_error=True)
    hwnd, uint, wparam, lparam, pointer = (
        ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t, ctypes.c_void_p,
    )  # fmt: skip
    lib.SetWindowLongPtrW.argtypes = (hwnd, ctypes.c_int, pointer)
    lib.SetWindowLongPtrW.restype = pointer
    lib.GetWindowLongPtrW.argtypes = (hwnd, ctypes.c_int)
    lib.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    lib.CallWindowProcW.argtypes = (pointer, hwnd, uint, wparam, lparam)
    lib.CallWindowProcW.restype = ctypes.c_ssize_t
    lib.PostMessageW.argtypes = (hwnd, uint, wparam, lparam)
    lib.SetWindowPos.argtypes = (hwnd, hwnd, *([ctypes.c_int] * 4), uint)
    lib.IsZoomed.argtypes = (hwnd,)
    lib.IsIconic.argtypes = (hwnd,)
    lib.GetDpiForWindow.argtypes = (hwnd,)
    lib.MonitorFromWindow.argtypes = (hwnd, ctypes.c_ulong)
    lib.MonitorFromWindow.restype = ctypes.c_void_p
    lib.GetMonitorInfoW.argtypes = (ctypes.c_void_p, ctypes.c_void_p)
    lib.GetWindowPlacement.argtypes = (hwnd, ctypes.c_void_p)
    lib.SetWindowPlacement.argtypes = (hwnd, ctypes.c_void_p)
    lib.GetAsyncKeyState.restype = ctypes.c_short
    return lib


class OwnFrame:
    """Takes the title bar off a pywebview window and does what the buttons in the page ask for."""

    def __init__(self, window: Any) -> None:
        self.active = False
        self._window = window
        self._hwnd = 0
        self._old_proc: int | None = None
        self._proc: Any = None  # Windows calls it for as long as the window lives: never let it go
        self._user32: Any = None
        self._before_full: Placement | None = None
        self._was_normal = True  # neither maximised nor minimised
        self._coming_back = False
        if sys.platform != "win32":
            return
        window.events.before_show += self._attach
        window.events.maximized += lambda: self._tell_maximized(True)
        window.events.restored += lambda: self._tell_maximized(False)
        window.state += self._on_state

    # ----- the frame ---------------------------------------------------------------------------
    def _attach(self) -> None:
        """Runs in the window's own thread, before the window is seen for the first time."""
        if sys.platform != "win32":
            return
        try:
            self._user32 = _user32()
            self._hwnd = int(self._window.native.Handle.ToInt64())
            kind = ctypes.WINFUNCTYPE(
                ctypes.c_ssize_t, ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t
            )
            self._proc = kind(self._on_message)
            self._old_proc = self._user32.GetWindowLongPtrW(self._hwnd, GWLP_WNDPROC)
            new = ctypes.cast(self._proc, ctypes.c_void_p)
            if not self._old_proc or not self._user32.SetWindowLongPtrW(
                self._hwnd, GWLP_WNDPROC, new
            ):
                raise ctypes.WinError(ctypes.get_last_error())
            self._window.native.webview.CoreWebView2InitializationCompleted += self._on_browser
            self._user32.SetWindowPos(self._hwnd, None, 0, 0, 0, 0, SWP_FRAME_ONLY)
            self.active = True
        except Exception:  # noqa: BLE001 - the system frame is always good enough
            log.warning("The window keeps the system title bar", exc_info=True)
            self._detach()

    def _detach(self) -> None:
        self.active = False
        if self._old_proc and self._hwnd:
            self._user32.SetWindowLongPtrW(self._hwnd, GWLP_WNDPROC, self._old_proc)
            self._user32.SetWindowPos(self._hwnd, None, 0, 0, 0, 0, SWP_FRAME_ONLY)

    def _on_browser(self, sender: Any, args: Any) -> None:
        try:
            if not args.IsSuccess:
                return
            sender.CoreWebView2.ContainsFullScreenElementChanged += self._on_full_screen
        except Exception:  # noqa: BLE001 - a video then fills the window only
            log.warning("No full screen in this WebView2", exc_info=True)

    def _on_full_screen(self, sender: Any, _args: Any) -> None:
        """A video in full screen covers the whole screen, not only the window."""
        try:
            self._full_screen(bool(sender.ContainsFullScreenElement))
        except Exception:  # noqa: BLE001 - then it covers the window only
            log.warning("Full screen failed", exc_info=True)

    def _full_screen(self, on: bool) -> None:
        u, hwnd = self._user32, self._hwnd
        if on == (self._before_full is not None):
            return
        style = int(u.GetWindowLongPtrW(hwnd, GWL_STYLE))
        if on:
            before = Placement(length=ctypes.sizeof(Placement))
            screen = MonitorInfo(size=ctypes.sizeof(MonitorInfo))
            monitor = u.MonitorFromWindow(hwnd, MONITOR_NEAREST)
            if not u.GetWindowPlacement(hwnd, ctypes.byref(before)) or not u.GetMonitorInfoW(
                monitor, ctypes.byref(screen)
            ):
                return
            self._before_full = before
            u.SetWindowLongPtrW(hwnd, GWL_STYLE, style & ~WS_OVERLAPPEDWINDOW)
            r = screen.whole
            size = (r.right - r.left, r.bottom - r.top)
            u.SetWindowPos(hwnd, None, r.left, r.top, *size, SWP_FULL_SCREEN)
        else:
            was = self._before_full
            assert was is not None
            self._before_full = None
            u.SetWindowLongPtrW(hwnd, GWL_STYLE, style | WS_OVERLAPPEDWINDOW)
            u.SetWindowPlacement(hwnd, ctypes.byref(was))
            u.SetWindowPos(hwnd, None, 0, 0, 0, 0, SWP_FRAME_ONLY)

    def _on_message(self, hwnd: int, message: int, wparam: int, lparam: int) -> int:
        u = self._user32
        if message == WM_NCCALCSIZE and wparam and self._has_caption():
            # Windows works out the inside of the window; then the strip of the title goes back to
            # the page
            inside = Rect.from_address(lparam)
            top = inside.top
            result = int(u.CallWindowProcW(self._old_proc, hwnd, message, wparam, lparam))
            # a maximised window reaches over the edge of the screen by its frame
            inside.top = top + (self._frame_height() if u.IsZoomed(hwnd) else 0)
            return result
        if message == WM_WINDOWPOSCHANGED:
            normal = not u.IsZoomed(hwnd) and not u.IsIconic(hwnd)
            self._coming_back = normal and not self._was_normal
            self._was_normal = normal
            try:
                return int(u.CallWindowProcW(self._old_proc, hwnd, message, wparam, lparam))
            finally:
                self._coming_back = False
        if message == WM_WINDOWPOSCHANGING and self._coming_back:
            # Windows has just put the window back where it was. Windows Forms does it once more and
            # adds the title bar that is not there: the window would grow with every restore.
            WindowPos.from_address(lparam).flags |= SWP_KEEP_PLACE
        if message == WM_NCLBUTTONDOWN and wparam in (HTCAPTION, HTTOP):
            u.ReleaseCapture()  # the page holds the mouse, but Windows needs its moves now
        if message == WM_NCDESTROY:
            u.SetWindowLongPtrW(hwnd, GWLP_WNDPROC, self._old_proc)
            self.active = False
        return int(u.CallWindowProcW(self._old_proc, hwnd, message, wparam, lparam))

    def _has_caption(self) -> bool:
        """False in full screen, where there is nothing to take off."""
        style = int(self._user32.GetWindowLongPtrW(self._hwnd, GWL_STYLE))
        return style & WS_CAPTION == WS_CAPTION

    def _frame_height(self) -> int:
        dpi = self._user32.GetDpiForWindow(self._hwnd)
        metric = self._user32.GetSystemMetricsForDpi
        return int(metric(SM_CYSIZEFRAME, dpi) + metric(SM_CXPADDEDBORDER, dpi))

    # ----- the page ----------------------------------------------------------------------------
    def _tell_maximized(self, maximized: bool) -> None:
        self._window.state.maximized = maximized

    def _on_state(self, _kind: Any, key: str, value: Any) -> None:
        if key == "window_action":
            # "close 1767225600000": the number only makes every click a new value
            self.act(str(value).partition(" ")[0])

    def act(self, action: str) -> None:
        """One of the five things the page may ask for; anything else is ignored."""
        if not self.active:
            return
        u = self._user32
        if action == "minimize":
            u.PostMessageW(self._hwnd, WM_SYSCOMMAND, SC_MINIMIZE, 0)
        elif action == "maximize":
            command = SC_RESTORE if u.IsZoomed(self._hwnd) else SC_MAXIMIZE
            u.PostMessageW(self._hwnd, WM_SYSCOMMAND, command, 0)
        elif action == "close":
            u.PostMessageW(self._hwnd, WM_CLOSE, 0, 0)  # as usual: a running job is asked about
        elif action in ("drag", "resize-top"):
            # as if the title bar or the upper edge had been pressed: Windows does the rest,
            # with snapping to the sides and pulling a maximised window down
            button = 2 if u.GetSystemMetrics(SM_SWAPBUTTON) else 1
            if not u.GetAsyncKeyState(button) & 0x8000:
                return  # already let go: the window would stick to the mouse
            at = Point()
            u.GetCursorPos(ctypes.byref(at))
            where = (at.y & 0xFFFF) << 16 | (at.x & 0xFFFF)
            part = HTCAPTION if action == "drag" else HTTOP
            u.PostMessageW(self._hwnd, WM_NCLBUTTONDOWN, part, where)
