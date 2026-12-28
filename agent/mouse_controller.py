"""Bounded, DPI-aware mouse click and scroll controller (Phase 3B)."""

from __future__ import annotations

import ctypes
import threading
import time
from ctypes import wintypes
from typing import Protocol

from .ui_targets import RegisteredTarget, UIAutomationBackend, UIElementSnapshot
from .window_manager import WindowInfo

MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_ABSOLUTE = 0x8000
MOUSEEVENTF_VIRTUALDESK = 0x4000
INPUT_MOUSE = 0
WHEEL_DELTA = 120


class _MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", _MOUSEINPUT)]


class _INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("union", _INPUT_UNION)]


def to_virtual_desktop_coords(
    x: int,
    y: int,
    v_left: int,
    v_top: int,
    v_width: int,
    v_height: int,
) -> tuple[int, int]:
    """Convert physical screen coordinates to 0..65535 normalized virtual desktop space."""
    if v_width <= 1 or v_height <= 1:
        return 0, 0
    nx = round(((x - v_left) * 65535) / (v_width - 1))
    ny = round(((y - v_top) * 65535) / (v_height - 1))
    return max(0, min(65535, nx)), max(0, min(65535, ny))


class MouseDriver(Protocol):
    def click_at(self, x: int, y: int, click_count: int) -> None:
        ...

    def scroll_at(self, x: int, y: int, direction: str, steps: int) -> None:
        ...


class Win32MouseDriver:
    def _send_mouse(self, flags: int, dx: int = 0, dy: int = 0, mouse_data: int = 0) -> None:
        inp = _INPUT(
            type=INPUT_MOUSE,
            union=_INPUT_UNION(
                mi=_MOUSEINPUT(
                    dx=dx,
                    dy=dy,
                    mouseData=mouse_data,
                    dwFlags=flags,
                    time=0,
                    dwExtraInfo=0,
                )
            ),
        )
        ctypes.windll.user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(_INPUT))

    def _move_to(self, x: int, y: int) -> None:
        user32 = ctypes.windll.user32
        v_left = int(user32.GetSystemMetrics(76))   # SM_XVIRTUALSCREEN
        v_top = int(user32.GetSystemMetrics(77))    # SM_YVIRTUALSCREEN
        v_width = int(user32.GetSystemMetrics(78))  # SM_CXVIRTUALSCREEN
        v_height = int(user32.GetSystemMetrics(79)) # SM_CYVIRTUALSCREEN
        nx, ny = to_virtual_desktop_coords(x, y, v_left, v_top, v_width, v_height)
        self._send_mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, nx, ny)

    def click_at(self, x: int, y: int, click_count: int) -> None:
        self._move_to(x, y)
        time.sleep(0.02)
        for idx in range(click_count):
            pressed = False
            try:
                self._send_mouse(MOUSEEVENTF_LEFTDOWN)
                pressed = True
                time.sleep(0.025)
            finally:
                if pressed:
                    self._send_mouse(MOUSEEVENTF_LEFTUP)
            if idx + 1 < click_count:
                time.sleep(0.06)

    def scroll_at(self, x: int, y: int, direction: str, steps: int) -> None:
        self._move_to(x, y)
        time.sleep(0.02)
        delta = WHEEL_DELTA if direction == "up" else -WHEEL_DELTA
        for _ in range(steps):
            self._send_mouse(MOUSEEVENTF_WHEEL, mouse_data=delta & 0xFFFFFFFF)
            time.sleep(0.04)


class MouseController:
    def __init__(self, driver: MouseDriver | None = None) -> None:
        self._driver = driver or Win32MouseDriver()

    @staticmethod
    def verified_center(snap: UIElementSnapshot, win: WindowInfo) -> tuple[int, int]:
        if snap.offscreen or not snap.enabled:
            raise RuntimeError("Target control is offscreen or disabled.")
        if snap.is_password:
            raise PermissionError("Cannot click password controls.")

        cx = (snap.left + snap.right) // 2
        cy = (snap.top + snap.bottom) // 2
        if not (win.left <= cx <= win.right and win.top <= cy <= win.bottom):
            raise RuntimeError(
                "Target element center falls outside the approved window bounds."
            )
        return cx, cy

    def click_element(
        self,
        target: RegisteredTarget,
        snap: UIElementSnapshot,
        win: WindowInfo,
        uia: UIAutomationBackend,
        click_count: int = 1,
        cancel_event: threading.Event | None = None,
    ) -> dict:
        if click_count not in (1, 2):
            raise ValueError("click_count must be 1 or 2.")
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("Click cancelled before execution.")

        cx, cy = self.verified_center(snap, win)

        # Prefer semantic UIA InvokePattern for single clicks on supported buttons
        if click_count == 1 and target.supports_invoke and snap.supports_invoke:
            if uia.invoke_element(snap):
                return {
                    "ok": True,
                    "method": "uia_invoke",
                    "click_count": 1,
                    "x": cx,
                    "y": cy,
                }

        self._driver.click_at(cx, cy, click_count)
        return {
            "ok": True,
            "method": "bounded_mouse_click",
            "click_count": click_count,
            "x": cx,
            "y": cy,
        }

    def scroll_view(
        self,
        snap: UIElementSnapshot,
        win: WindowInfo,
        uia: UIAutomationBackend,
        direction: str,
        steps: int,
        cancel_event: threading.Event | None = None,
    ) -> dict:
        if direction not in ("up", "down"):
            raise ValueError("Scroll direction must be 'up' or 'down'.")
        if not isinstance(steps, int) or isinstance(steps, bool) or steps < 1 or steps > 5:
            raise ValueError("Scroll steps must be an integer between 1 and 5.")
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("Scroll cancelled before execution.")

        cx, cy = self.verified_center(snap, win)
        if snap.supports_scroll and uia.scroll_element(snap, direction, steps):
            return {
                "ok": True,
                "method": "uia_scroll_pattern",
                "direction": direction,
                "steps": steps,
            }

        self._driver.scroll_at(cx, cy, direction, steps)
        return {
            "ok": True,
            "method": "bounded_mouse_wheel",
            "direction": direction,
            "steps": steps,
        }
