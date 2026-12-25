"""Global Windows emergency stop hotkey using RegisterHotKey (no general keylogging)."""

from __future__ import annotations

import ctypes
import os
import threading
from ctypes import wintypes
from typing import Callable, Optional

MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_NOREPEAT = 0x4000
VK_X = 0x58
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
HOTKEY_ID = 0x4E41  # "NA"


class EmergencyHotkeyListener:
    """Registers Ctrl+Alt+Shift+X via Win32 RegisterHotKey on a dedicated thread."""

    def __init__(self, on_trigger: Callable[[], None], combo_label: str = "Ctrl+Alt+Shift+X") -> None:
        self._on_trigger = on_trigger
        self.combo_label = combo_label
        self.registered = False
        self.error_reason: Optional[str] = None
        self._thread: Optional[threading.Thread] = None
        self._thread_id: Optional[int] = None
        self._ready_event = threading.Event()
        self._stop_requested = False

    def start(self, timeout_sec: float = 1.5) -> dict:
        if os.name != "nt":
            self.registered = False
            self.error_reason = "RegisterHotKey is only available on Windows."
            return {"registered": False, "combo": self.combo_label, "reason": self.error_reason}

        self._stop_requested = False
        self._ready_event.clear()
        self._thread = threading.Thread(target=self._run_loop, daemon=True)
        self._thread.start()
        self._ready_event.wait(timeout=timeout_sec)
        return {
            "registered": self.registered,
            "combo": self.combo_label,
            **({"reason": self.error_reason} if self.error_reason else {}),
        }

    def _run_loop(self) -> None:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        self._thread_id = int(kernel32.GetCurrentThreadId())

        mods = MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_NOREPEAT
        ok = bool(user32.RegisterHotKey(None, HOTKEY_ID, mods, VK_X))
        if not ok:
            err_code = int(kernel32.GetLastError())
            self.registered = False
            self.error_reason = f"RegisterHotKey failed (Win32 error {err_code})."
            self._ready_event.set()
            return

        self.registered = True
        self.error_reason = None
        self._ready_event.set()

        msg = wintypes.MSG()
        try:
            while not self._stop_requested:
                res = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
                if res <= 0:
                    break
                if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
                    try:
                        self._on_trigger()
                    except Exception:
                        pass
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
        finally:
            try:
                user32.UnregisterHotKey(None, HOTKEY_ID)
            except Exception:
                pass
            self.registered = False

    def stop(self) -> None:
        self._stop_requested = True
        if os.name == "nt" and self._thread_id is not None:
            try:
                ctypes.windll.user32.PostThreadMessageW(self._thread_id, WM_QUIT, 0, 0)
            except Exception:
                pass
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=1.0)
        self._thread = None
        self._thread_id = None
