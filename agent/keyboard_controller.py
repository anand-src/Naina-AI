"""Bounded Unicode keyboard typing and safe navigation shortcuts (Phase 3B)."""

from __future__ import annotations

import ctypes
import threading
import time
from ctypes import wintypes
from typing import Callable, Dict, Protocol

from .ui_targets import RegisteredTarget, UIElementSnapshot
from .window_manager import WindowInfo, is_blocked_window

MAX_TYPE_TEXT_LENGTH = 2000
TYPE_CHUNK_SIZE = 16

INPUT_KEYBOARD = 1
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004

VK_RETURN = 0x0D
VK_CONTROL = 0x11
VK_PRIOR = 0x21  # PageUp
VK_NEXT = 0x22   # PageDown
VK_END = 0x23
VK_HOME = 0x24

ALLOWED_SHORTCUTS: Dict[str, tuple[int, ...]] = {
    "Home": (VK_HOME,),
    "End": (VK_END,),
    "PageUp": (VK_PRIOR,),
    "PageDown": (VK_NEXT,),
    "Ctrl+Home": (VK_CONTROL, VK_HOME),
    "Ctrl+End": (VK_CONTROL, VK_END),
}


class _KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("ki", _KEYBDINPUT)]


class _INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("union", _INPUT_UNION)]


class KeyboardDriver(Protocol):
    def send_unicode_chunk(self, text_chunk: str) -> None:
        ...

    def send_shortcut(self, vk_codes: tuple[int, ...]) -> None:
        ...

    def release_modifiers(self) -> None:
        ...


class Win32KeyboardDriver:
    @staticmethod
    def _send_inputs(inputs: list[_INPUT]) -> None:
        if not inputs:
            return
        arr = (_INPUT * len(inputs))(*inputs)
        ctypes.windll.user32.SendInput(len(inputs), arr, ctypes.sizeof(_INPUT))

    def send_unicode_chunk(self, text_chunk: str) -> None:
        events: list[_INPUT] = []
        for ch in text_chunk:
            if ch == "\r":
                continue
            if ch == "\n":
                events.append(
                    _INPUT(
                        type=INPUT_KEYBOARD,
                        union=_INPUT_UNION(
                            ki=_KEYBDINPUT(wVk=VK_RETURN, wScan=0, dwFlags=0, time=0, dwExtraInfo=0)
                        ),
                    )
                )
                events.append(
                    _INPUT(
                        type=INPUT_KEYBOARD,
                        union=_INPUT_UNION(
                            ki=_KEYBDINPUT(
                                wVk=VK_RETURN, wScan=0, dwFlags=KEYEVENTF_KEYUP, time=0, dwExtraInfo=0
                            )
                        ),
                    )
                )
                continue

            # Handle UTF-16 code units (BMP + surrogate pairs for full Unicode safety)
            encoded = ch.encode("utf-16-le")
            for i in range(0, len(encoded), 2):
                code_unit = int.from_bytes(encoded[i : i + 2], "little")
                events.append(
                    _INPUT(
                        type=INPUT_KEYBOARD,
                        union=_INPUT_UNION(
                            ki=_KEYBDINPUT(
                                wVk=0,
                                wScan=code_unit,
                                dwFlags=KEYEVENTF_UNICODE,
                                time=0,
                                dwExtraInfo=0,
                            )
                        ),
                    )
                )
                events.append(
                    _INPUT(
                        type=INPUT_KEYBOARD,
                        union=_INPUT_UNION(
                            ki=_KEYBDINPUT(
                                wVk=0,
                                wScan=code_unit,
                                dwFlags=KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                                time=0,
                                dwExtraInfo=0,
                            )
                        ),
                    )
                )
        self._send_inputs(events)

    def send_shortcut(self, vk_codes: tuple[int, ...]) -> None:
        downs = [
            _INPUT(
                type=INPUT_KEYBOARD,
                union=_INPUT_UNION(ki=_KEYBDINPUT(wVk=vk, wScan=0, dwFlags=0, time=0, dwExtraInfo=0)),
            )
            for vk in vk_codes
        ]
        ups = [
            _INPUT(
                type=INPUT_KEYBOARD,
                union=_INPUT_UNION(
                    ki=_KEYBDINPUT(
                        wVk=vk, wScan=0, dwFlags=KEYEVENTF_KEYUP, time=0, dwExtraInfo=0
                    )
                ),
            )
            for vk in reversed(vk_codes)
        ]
        try:
            self._send_inputs(downs + ups)
        finally:
            self.release_modifiers()

    def release_modifiers(self) -> None:
        # Always ensure Shift/Ctrl/Alt are released cleanly in finally blocks
        modifiers = (0x10, 0x11, 0x12, 0xA0, 0xA1, 0xA2, 0xA3)
        ups = [
            _INPUT(
                type=INPUT_KEYBOARD,
                union=_INPUT_UNION(
                    ki=_KEYBDINPUT(
                        wVk=vk, wScan=0, dwFlags=KEYEVENTF_KEYUP, time=0, dwExtraInfo=0
                    )
                ),
            )
            for vk in modifiers
        ]
        self._send_inputs(ups)


class KeyboardController:
    def __init__(self, driver: KeyboardDriver | None = None) -> None:
        self._driver = driver or Win32KeyboardDriver()

    @staticmethod
    def validate_typing_target(
        target: RegisteredTarget,
        snap: UIElementSnapshot,
        win: WindowInfo,
        text: str,
        require_blank: bool = False,
    ) -> str:
        if not isinstance(text, str) or len(text) == 0:
            raise ValueError("Text to type must be a non-empty string.")
        if len(text) > MAX_TYPE_TEXT_LENGTH:
            raise ValueError(f"Text exceeds {MAX_TYPE_TEXT_LENGTH} character safety limit.")
        if is_blocked_window(win.title, win.process_name, win.class_name):
            raise PermissionError("Refusing to type into terminal, security, or Naina window.")
        if target.is_password or snap.is_password:
            raise PermissionError("Typing into password fields is strictly blocked.")
        if target.is_address_bar or snap.is_address_bar:
            raise PermissionError("Typing into browser address bars is blocked.")
        if snap.offscreen or not snap.enabled:
            raise RuntimeError("Target text control is offscreen or disabled.")
        if snap.control_type not in {"Edit", "Document"} and not snap.supports_text and not snap.supports_value:
            raise PermissionError(f"Control type '{snap.control_type}' is not an editable text field.")
        if snap.has_selection:
            raise RuntimeError(
                "Target editor has an active text selection; refusing to overwrite existing text."
            )
        if require_blank and snap.current_value.strip():
            raise RuntimeError(
                "Existing unsaved text detected in document; refusing to overwrite or mix with a blank document request."
            )
        return text

    def type_text(
        self,
        target: RegisteredTarget,
        snap: UIElementSnapshot,
        win: WindowInfo,
        text: str,
        require_blank: bool = False,
        cancel_event: threading.Event | None = None,
        verify_still_focused: Callable[[], bool] | None = None,
    ) -> dict:
        clean_text = self.validate_typing_target(
            target, snap, win, text, require_blank=require_blank
        )

        inserted = 0
        total = len(clean_text)

        try:
            for idx in range(0, total, TYPE_CHUNK_SIZE):
                if cancel_event and cancel_event.is_set():
                    return {
                        "ok": False,
                        "status": "partial" if inserted > 0 else "cancelled",
                        "inserted_chars": inserted,
                        "total_chars": total,
                        "reason": "cancelled_during_typing",
                    }
                if verify_still_focused and not verify_still_focused():
                    return {
                        "ok": False,
                        "status": "partial" if inserted > 0 else "failed",
                        "inserted_chars": inserted,
                        "total_chars": total,
                        "reason": "focus_lost_during_typing",
                    }

                chunk = clean_text[idx : idx + TYPE_CHUNK_SIZE]
                self._driver.send_unicode_chunk(chunk)
                inserted += len(chunk)
                if idx + TYPE_CHUNK_SIZE < total:
                    time.sleep(0.015)
        finally:
            self._driver.release_modifiers()

        return {
            "ok": True,
            "status": "typed",
            "inserted_chars": inserted,
            "total_chars": total,
        }

    def press_shortcut(
        self,
        target: RegisteredTarget,
        snap: UIElementSnapshot,
        win: WindowInfo,
        shortcut: str,
        cancel_event: threading.Event | None = None,
    ) -> dict:
        if shortcut not in ALLOWED_SHORTCUTS:
            allowed = ", ".join(ALLOWED_SHORTCUTS.keys())
            raise PermissionError(
                f"Shortcut '{shortcut}' is not in the approved navigation allowlist ({allowed})."
            )
        if is_blocked_window(win.title, win.process_name, win.class_name):
            raise PermissionError("Blocked target window.")
        if target.is_password or snap.is_password:
            raise PermissionError("Shortcuts blocked on password fields.")
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("Shortcut cancelled before execution.")

        try:
            self._driver.send_shortcut(ALLOWED_SHORTCUTS[shortcut])
        finally:
            self._driver.release_modifiers()

        return {
            "ok": True,
            "status": "shortcut_sent",
            "shortcut": shortcut,
        }
