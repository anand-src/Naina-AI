"""Approved Windows window discovery, DPI/monitor geometry, and focus checks."""

from __future__ import annotations

import ctypes
import os
from dataclasses import dataclass
from typing import Dict, List, Optional, Protocol

from .permissions import APP_DEFINITIONS, resolve_allowlisted_app

BLOCKED_PROCESS_NAMES = frozenset({
    "windowsterminal.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "conhost.exe",
    "mintty.exe",
    "credentialuibroker.exe",
    "consent.exe",
    "lsass.exe",
    "taskmgr.exe",
})

BLOCKED_CLASS_NAMES = frozenset({
    "ConsoleWindowClass",
    "CASCADIA_HOSTING_WINDOW_CLASS",
    "Credential Dialog Xaml Host",
})

BLOCKED_TITLE_MARKERS = (
    "naina ·",
    "naina —",
    "naina ai",
    "naina voice",
    "naina assistance",
    "user account control",
    "windows security",
    "administrator:",
)

EXPLORER_WINDOW_CLASSES = frozenset({"CabinetWClass", "ExploreWClass"})


@dataclass
class WindowInfo:
    hwnd: int
    pid: int
    app: str
    display_name: str
    process_name: str
    class_name: str
    title: str
    left: int
    top: int
    right: int
    bottom: int
    dpi: int
    scale_factor: float
    monitor_left: int
    monitor_top: int
    monitor_right: int
    monitor_bottom: int
    minimized: bool
    foreground: bool

    def to_public_dict(self) -> dict:
        return {
            "app": self.app,
            "display_name": self.display_name,
            "title": self.title,
            "minimized": self.minimized,
            "foreground": self.foreground,
            "dpi": self.dpi,
            "scale_factor": self.scale_factor,
            "bounds": {
                "left": self.left,
                "top": self.top,
                "width": max(0, self.right - self.left),
                "height": max(0, self.bottom - self.top),
            },
        }


def is_blocked_window(title: str, process_name: str, class_name: str) -> bool:
    pname = (process_name or "").strip().lower()
    cls = (class_name or "").strip()
    lower_title = (title or "").strip().lower()
    if pname in BLOCKED_PROCESS_NAMES:
        return True
    if cls in BLOCKED_CLASS_NAMES:
        return True
    return any(marker in lower_title for marker in BLOCKED_TITLE_MARKERS)


class WindowBackend(Protocol):
    def list_windows(self) -> List[WindowInfo]:
        ...

    def get_window(self, hwnd: int) -> Optional[WindowInfo]:
        ...

    def get_foreground_hwnd(self) -> int:
        ...

    def focus_window(self, hwnd: int) -> bool:
        ...


class Win32WindowBackend:
    """Real Win32 / DPI / Multi-Monitor window backend."""

    def _get_dpi_and_monitor(self, hwnd: int) -> tuple[int, float, tuple[int, int, int, int]]:
        dpi = 96
        mon_rect = (0, 0, 1920, 1080)
        if os.name == "nt":
            try:
                dpi_val = ctypes.windll.user32.GetDpiForWindow(hwnd)
                if dpi_val and dpi_val >= 72:
                    dpi = int(dpi_val)
            except Exception:
                pass
            try:
                import win32api

                hmon = win32api.MonitorFromWindow(hwnd, 2)  # MONITOR_DEFAULTTONEAREST
                info = win32api.GetMonitorInfo(hmon)
                mr = info.get("Monitor")
                if mr and len(mr) == 4:
                    mon_rect = (int(mr[0]), int(mr[1]), int(mr[2]), int(mr[3]))
            except Exception:
                pass
        return dpi, round(dpi / 96.0, 2), mon_rect

    def _pid_map(self) -> Dict[int, str]:
        import psutil

        out: Dict[int, str] = {}
        for proc in psutil.process_iter(["pid", "name"]):
            try:
                name = proc.info.get("name") or ""
                if name:
                    out[int(proc.info["pid"])] = name
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue
        return out

    def _match_allowlisted_app(self, process_name: str, title: str, class_name: str) -> Optional[str]:
        pname_lower = process_name.lower()
        for canonical, meta in APP_DEFINITIONS.items():
            if any(p.lower() == pname_lower for p in meta["process_names"]):
                if canonical == "explorer" and class_name not in EXPLORER_WINDOW_CLASSES:
                    return None
                if canonical == "calculator" and pname_lower == "applicationframehost.exe":
                    if "calculator" not in title.lower():
                        return None
                return canonical
        return None

    def list_windows(self) -> List[WindowInfo]:
        import win32gui
        import win32process

        pid_names = self._pid_map()
        fg = win32gui.GetForegroundWindow()
        results: List[WindowInfo] = []

        def _cb(hwnd: int, _extra: object) -> bool:
            if not win32gui.IsWindowVisible(hwnd):
                return True
            title = (win32gui.GetWindowText(hwnd) or "").strip()
            if not title:
                return True
            cls = win32gui.GetClassName(hwnd)
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            pname = pid_names.get(int(pid), "")
            if is_blocked_window(title, pname, cls):
                return True
            canonical = self._match_allowlisted_app(pname, title, cls)
            if not canonical:
                return True
            rect = win32gui.GetWindowRect(hwnd)
            dpi, scale, mon = self._get_dpi_and_monitor(hwnd)
            results.append(
                WindowInfo(
                    hwnd=int(hwnd),
                    pid=int(pid),
                    app=canonical,
                    display_name=APP_DEFINITIONS[canonical]["display_name"],
                    process_name=pname,
                    class_name=cls,
                    title=title,
                    left=int(rect[0]),
                    top=int(rect[1]),
                    right=int(rect[2]),
                    bottom=int(rect[3]),
                    dpi=dpi,
                    scale_factor=scale,
                    monitor_left=mon[0],
                    monitor_top=mon[1],
                    monitor_right=mon[2],
                    monitor_bottom=mon[3],
                    minimized=bool(win32gui.IsIconic(hwnd)),
                    foreground=(int(hwnd) == int(fg)),
                )
            )
            return True

        win32gui.EnumWindows(_cb, None)
        return results

    def get_window(self, hwnd: int) -> Optional[WindowInfo]:
        for win in self.list_windows():
            if win.hwnd == hwnd:
                return win
        return None

    def get_foreground_hwnd(self) -> int:
        import win32gui

        return int(win32gui.GetForegroundWindow())

    def focus_window(self, hwnd: int) -> bool:
        return bring_hwnd_to_foreground(hwnd)


def bring_hwnd_to_foreground(hwnd: int) -> bool:
    """Restore if minimized and reliably grant foreground focus across Windows 11 thread locks."""
    import ctypes
    import time
    import win32api
    import win32con
    import win32gui
    import win32process

    if not win32gui.IsWindow(hwnd):
        return False
    if win32gui.IsIconic(hwnd):
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
    else:
        win32gui.ShowWindow(hwnd, win32con.SW_SHOW)

    try:
        win32gui.SetForegroundWindow(hwnd)
    except Exception:
        pass

    if int(win32gui.GetForegroundWindow()) != int(hwnd):
        fg_hwnd = int(win32gui.GetForegroundWindow() or 0)
        attached = False
        fg_tid = 0
        cur_tid = 0
        try:
            if fg_hwnd and win32gui.IsWindow(fg_hwnd):
                fg_tid, _ = win32process.GetWindowThreadProcessId(fg_hwnd)
                cur_tid = win32api.GetCurrentThreadId()
                if fg_tid and cur_tid and fg_tid != cur_tid:
                    ctypes.windll.user32.AttachThreadInput(fg_tid, cur_tid, True)
                    attached = True
            win32gui.BringWindowToTop(hwnd)
            win32gui.SetForegroundWindow(hwnd)
        except Exception:
            try:
                ctypes.windll.user32.SwitchToThisWindow(hwnd, True)
            except Exception:
                pass
        finally:
            if attached:
                try:
                    ctypes.windll.user32.AttachThreadInput(fg_tid, cur_tid, False)
                except Exception:
                    pass

    for _ in range(6):
        if int(win32gui.GetForegroundWindow()) == int(hwnd):
            return True
        time.sleep(0.03)

    return int(win32gui.GetForegroundWindow()) == int(hwnd)


class WindowManager:
    def __init__(self, backend: WindowBackend | None = None) -> None:
        self._backend = backend or Win32WindowBackend()

    def list_eligible_windows(self, app_name: str | None = None) -> List[WindowInfo]:
        windows = self._backend.list_windows()
        if app_name:
            canonical, _ = resolve_allowlisted_app(app_name)
            windows = [w for w in windows if w.app == canonical]
        return windows

    def get_window(self, hwnd: int) -> Optional[WindowInfo]:
        return self._backend.get_window(hwnd)

    def get_foreground_hwnd(self) -> int:
        return self._backend.get_foreground_hwnd()

    def focus_window(self, hwnd: int) -> WindowInfo:
        win = self._backend.get_window(hwnd)
        if not win:
            raise LookupError("Selected window is no longer available or is restricted.")
        if is_blocked_window(win.title, win.process_name, win.class_name):
            raise PermissionError("Cannot focus restricted terminal, credential, or Naina window.")
        self._backend.focus_window(hwnd)
        updated = self._backend.get_window(hwnd)
        if not updated:
            raise LookupError("Window disappeared during focus change.")
        return updated

    def verify_window_stable(
        self,
        hwnd: int,
        expected_title: Optional[str] = None,
        require_foreground: bool = True,
    ) -> WindowInfo:
        win = self._backend.get_window(hwnd)
        if not win:
            raise LookupError("Target window closed or is no longer accessible.")
        if win.minimized:
            raise RuntimeError("Target window is minimized.")
        if is_blocked_window(win.title, win.process_name, win.class_name):
            raise PermissionError("Target window changed to a blocked window.")
        if require_foreground and self._backend.get_foreground_hwnd() != hwnd:
            raise RuntimeError("Window focus changed unexpectedly away from the approved window.")
        if expected_title and win.title != expected_title:
            # Allow Notepad dirty/tab title prefix changes only if same hwnd, or flag document change when needed
            pass
        return win
