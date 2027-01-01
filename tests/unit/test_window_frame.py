"""The window without the system title bar, without opening one: Windows itself is played by a stand-in."""

from __future__ import annotations

import ctypes
import sys
from typing import Any

import pytest

from localdub import window_frame as wf
from localdub.desktop import error_page, splash_page


class Event(list[Any]):
    def __iadd__(self, fn: Any) -> Event:  # type: ignore[misc]
        self.append(fn)
        return self


class State(dict[str, Any]):
    def __init__(self) -> None:
        self.__dict__["handlers"] = []

    def __iadd__(self, fn: Any) -> State:
        self.__dict__["handlers"].append(fn)
        return self

    def __setattr__(self, key: str, value: Any) -> None:
        self[key] = value


class Window:
    def __init__(self) -> None:
        self.events = type("E", (), {n: Event() for n in ("before_show", "maximized", "restored")})()
        self.state = State()


class User32:
    """Answers like Windows and writes down what it was told to do."""

    def __init__(self) -> None:
        self.posted: list[tuple[int, int]] = []
        self.zoomed = self.iconic = False
        self.button_down = True
        self.style = wf.WS_OVERLAPPEDWINDOW
        self.inside_proc: Any = lambda message, lparam: 0

    def PostMessageW(self, hwnd: int, message: int, wparam: int, lparam: int) -> None:
        self.posted.append((message, wparam))

    def CallWindowProcW(self, proc: int, hwnd: int, message: int, wparam: int, lparam: int) -> int:
        return int(self.inside_proc(message, lparam) or 0)

    def IsZoomed(self, hwnd: int) -> bool:
        return self.zoomed

    def IsIconic(self, hwnd: int) -> bool:
        return self.iconic

    def GetWindowLongPtrW(self, hwnd: int, index: int) -> int:
        return self.style

    def GetDpiForWindow(self, hwnd: int) -> int:
        return 96

    def GetSystemMetricsForDpi(self, which: int, dpi: int) -> int:
        return 4

    def GetSystemMetrics(self, which: int) -> int:
        return 0

    def GetAsyncKeyState(self, key: int) -> int:
        return -32768 if self.button_down else 0

    def GetCursorPos(self, at: Any) -> None: ...

    def ReleaseCapture(self) -> None: ...


@pytest.fixture
def frame(monkeypatch) -> wf.OwnFrame:
    monkeypatch.setattr(sys, "platform", "win32")
    made = wf.OwnFrame(Window())
    made._user32, made._hwnd, made._old_proc, made.active = User32(), 1, 2, True
    return made


def click(frame: wf.OwnFrame, value: str) -> list[tuple[int, int]]:
    for handler in frame._window.state.__dict__["handlers"]:
        handler("change", "window_action", value)
    return frame._user32.posted


def test_the_buttons_of_the_page_work_like_those_of_windows(frame):
    assert click(frame, "minimize 1") == [(wf.WM_SYSCOMMAND, wf.SC_MINIMIZE)]
    assert click(frame, "maximize 2")[-1] == (wf.WM_SYSCOMMAND, wf.SC_MAXIMIZE)
    frame._user32.zoomed = True
    assert click(frame, "maximize 3")[-1] == (wf.WM_SYSCOMMAND, wf.SC_RESTORE)
    # not destroyed at once: the program still asks when a dub is running
    assert click(frame, "close 4")[-1] == (wf.WM_CLOSE, 0)


def test_anything_else_from_the_page_is_ignored(frame):
    for value in ("", "format c:", "closee 1", "None"):
        assert click(frame, value) == []
    frame.active = False
    assert click(frame, "close 1") == []


def test_the_window_is_only_taken_hold_of_while_the_button_is_down(frame):
    frame._user32.button_down = False
    assert click(frame, "resize-top 1") == []  # the window would stick to the mouse
    assert click(frame, "drag 2") == []
    frame._user32.button_down = True
    assert click(frame, "resize-top 3") == [(wf.WM_NCLBUTTONDOWN, wf.HTTOP)]
    assert click(frame, "drag 4")[-1] == (wf.WM_NCLBUTTONDOWN, wf.HTCAPTION)


def inside_of(frame: wf.OwnFrame, top: int) -> wf.Rect:
    """What is left for the page of a window of 800 x 600 whose top is at `top`."""
    rect = wf.Rect(0, top, 800, top + 600)

    def windows(message: int, lparam: int) -> int:
        given = wf.Rect.from_address(lparam)
        given.left, given.top, given.right, given.bottom = 8, top + 31, 792, top + 592
        return 0

    frame._user32.inside_proc = windows
    frame._on_message(1, wf.WM_NCCALCSIZE, 1, ctypes.addressof(rect))
    return rect


def test_the_title_strip_goes_to_the_page_and_the_other_edges_stay(frame):
    r = inside_of(frame, 100)
    assert (r.left, r.top, r.right, r.bottom) == (8, 100, 792, 692)
    frame._user32.zoomed = True
    assert inside_of(frame, -8).top == 0  # a maximised window begins above the screen
    frame._user32.zoomed = False
    frame._user32.style = 0
    assert inside_of(frame, 0).top == 31  # no caption (full screen): left as Windows says


def test_the_window_does_not_grow_when_it_comes_back(frame):
    """Windows Forms sets the size once more after a restore, with the title bar it thinks is there."""
    seen: list[int] = []

    def forms(message: int, _lparam: int) -> int:
        if message == wf.WM_WINDOWPOSCHANGED:
            pos = wf.WindowPos(width=1360, height=931)
            frame._on_message(1, wf.WM_WINDOWPOSCHANGING, 0, ctypes.addressof(pos))
            seen.append(pos.flags & wf.SWP_KEEP_PLACE)
        return 0

    u = frame._user32
    u.inside_proc = forms
    frame._on_message(1, wf.WM_WINDOWPOSCHANGED, 0, 0)  # an ordinary move: nothing is held back
    u.zoomed = True
    frame._on_message(1, wf.WM_WINDOWPOSCHANGED, 0, 0)
    u.zoomed = False
    frame._on_message(1, wf.WM_WINDOWPOSCHANGED, 0, 0)
    frame._on_message(1, wf.WM_WINDOWPOSCHANGED, 0, 0)
    assert seen == [0, 0, wf.SWP_KEEP_PLACE, 0]


def test_the_page_hears_about_being_maximised(frame):
    for fn in frame._window.events.maximized:
        fn()
    assert frame._window.state["maximized"] is True
    for fn in frame._window.events.restored:
        fn()
    assert frame._window.state["maximized"] is False


def test_other_systems_keep_their_own_frame(monkeypatch):
    monkeypatch.setattr(sys, "platform", "darwin")
    window = Window()
    frame = wf.OwnFrame(window)
    assert not frame.active
    assert not window.events.before_show and not window.state.__dict__["handlers"]


def test_a_failure_leaves_the_system_frame(monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(wf, "_user32", lambda: 1 / 0)
    window = Window()
    frame = wf.OwnFrame(window)
    for fn in window.events.before_show:
        fn()  # must not raise: the window is opened anyway
    assert frame.active is False


def test_the_pages_without_the_server_have_a_bar_only_when_it_is_needed():
    assert "data-do" not in splash_page() and "data-do" not in error_page("x", "y")
    for page in (splash_page(own_frame=True), error_page("x", "y", own_frame=True)):
        assert 'data-do="close"' in page and '"drag"' in page
    bad = error_page("<script>boom</script>", "C:\\x\\app.log")
    assert "<script>" not in bad and "boom" in bad and "app.log" in bad
