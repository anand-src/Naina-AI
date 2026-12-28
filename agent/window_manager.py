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
    "floating naina",
    "naina floating",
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

    def __init__(self, catalog: object | None = None) -> None:
        self._catalog = catalog

    def set_catalog(self, catalog: object | None) -> None:
        self._catalog = catalog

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

    def _match_allowlisted_app(self, process_name: str, title: str, class_name: str) -> Optional[tuple[str, str]]:
        pname_lower = process_name.lower()
        for canonical, meta in APP_DEFINITIONS.items():
            if any(p.lower() == pname_lower for p in meta["process_names"]):
                if canonical == "explorer" and class_name not in EXPLORER_WINDOW_CLASSES:
                    return None
                if canonical == "calculator" and pname_lower == "applicationframehost.exe":
                    if "calculator" not in title.lower():
                        return None
                return canonical, meta["display_name"]
        if self._catalog is not None:
            for entry in getattr(self._catalog, "_entries", {}).values():
                if entry.id in APP_DEFINITIONS or not entry.installed:
                    continue
                procs = [p.lower() for p in entry.process_names]
                if pname_lower == "applicationframehost.exe":
                    if any(h.lower() in title.lower() for h in entry.title_hints):
                        return entry.id, entry.name
                elif pname_lower in procs:
                    return entry.id, entry.name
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
            matched_app = self._match_allowlisted_app(pname, title, cls)
            if not matched_app:
                return True
            canonical, display_name = matched_app
            rect = win32gui.GetWindowRect(hwnd)
            dpi, scale, mon = self._get_dpi_and_monitor(hwnd)
            results.append(
                WindowInfo(
                    hwnd=int(hwnd),
                    pid=int(pid),
                    app=canonical,
                    display_name=display_name,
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

    def set_window_state(self, hwnd: int, state: str) -> bool:
        import win32con
        import win32gui

        if not win32gui.IsWindow(hwnd):
            return False
        if state == "minimize":
            win32gui.ShowWindow(hwnd, win32con.SW_MINIMIZE)
            return bool(win32gui.IsIconic(hwnd))
        if state == "maximize":
            win32gui.ShowWindow(hwnd, win32con.SW_MAXIMIZE)
            return True
        if state == "restore":
            win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
            return True
        return False

    def move_window(self, hwnd: int, x: int, y: int, width: int, height: int) -> bool:
        import win32con
        import win32gui

        if not win32gui.IsWindow(hwnd):
            return False
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
        win32gui.MoveWindow(hwnd, int(x), int(y), int(width), int(height), True)
        return True

    def get_work_area(self, hwnd: int) -> tuple[int, int, int, int]:
        try:
            import win32api

            hmon = win32api.MonitorFromWindow(hwnd, 2)
            info = win32api.GetMonitorInfo(hmon)
            wa = info.get("Work")
            if wa and len(wa) == 4:
                return (int(wa[0]), int(wa[1]), int(wa[2]), int(wa[3]))
        except Exception:
            pass
        return (0, 0, 1920, 1032)

    def is_hung(self, hwnd: int) -> bool:
        try:
            return bool(ctypes.windll.user32.IsHungAppWindow(hwnd))
        except Exception:
            return False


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
    def __init__(self, backend: WindowBackend | None = None, catalog: object | None = None) -> None:
        self._backend = backend or Win32WindowBackend(catalog=catalog)
        self._catalog = catalog
        if hasattr(self._backend, "set_catalog"):
            self._backend.set_catalog(catalog)

    def _resolve_app(self, app_name: str) -> tuple[str, dict]:
        try:
            return resolve_allowlisted_app(app_name)
        except PermissionError:
            if self._catalog is not None:
                res = self._catalog.resolve_query(app_name)
                if res.get("status") == "resolved":
                    e = res["entry"]
                    return e.id, {
                        "display_name": e.name,
                        "process_names": list(e.process_names),
                        "title_hints": list(e.title_hints),
                    }
            raise

    def list_eligible_windows(self, app_name: str | None = None) -> List[WindowInfo]:
        windows = self._backend.list_windows()
        if app_name:
            canonical, meta = self._resolve_app(app_name)
            proc_lowers = {p.lower() for p in meta.get("process_names", []) if p.lower() != "applicationframehost.exe"}
            title_hints = [h.lower() for h in meta.get("title_hints", [])]
            matched = []
            for w in windows:
                if w.app == canonical:
                    matched.append(w)
                    continue
                if w.process_name.lower() in proc_lowers:
                    matched.append(w)
                    continue
                if w.process_name.lower() == "applicationframehost.exe" and any(
                    h in w.title.lower() for h in title_hints
                ):
                    matched.append(w)
            return matched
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

    def _pick_single_window(self, app_name: str) -> WindowInfo:
        canonical, meta = self._resolve_app(app_name)
        display_name = meta["display_name"] if isinstance(meta, dict) else str(meta)
        matches = [
            w for w in self.list_eligible_windows(canonical)
            if not is_blocked_window(w.title, w.process_name, w.class_name)
        ]
        if not matches:
            raise LookupError(f"No open eligible window found for {display_name}.")
        if len(matches) > 1:
            fg = next((w for w in matches if w.foreground), None)
            if fg:
                return fg
            raise ValueError(
                f"Multiple {display_name} windows are open ({len(matches)}). Please focus the one you want first."
            )
        return matches[0]

    def set_app_window_state(self, app_name: str, state: str) -> dict:
        if state not in {"minimize", "maximize", "restore"}:
            raise ValueError(f"Unsupported window state: '{state}'.")
        win = self._pick_single_window(app_name)
        if is_blocked_window(win.title, win.process_name, win.class_name):
            raise PermissionError("Cannot modify restricted terminal, credential, or Naina window.")
        ok = False
        if hasattr(self._backend, "set_window_state"):
            ok = bool(self._backend.set_window_state(win.hwnd, state))
        else:
            raise RuntimeError("Window state control is unavailable on this backend.")
        after = self._backend.get_window(win.hwnd)
        verified = bool(after) and (
            (state == "minimize" and after.minimized)
            or (state in {"maximize", "restore"} and not after.minimized)
        )
        return {
            "ok": bool(ok and verified),
            "action": f"window_{state}",
            "app": win.app,
            "display_name": win.display_name,
            "verified": verified,
            "minimized": bool(after.minimized) if after else None,
            "bounds": after.to_public_dict()["bounds"] if after else None,
        }

    def arrange_split_screen(self, left_app: str, right_app: str) -> dict:
        left_win = self._pick_single_window(left_app)
        right_win = self._pick_single_window(right_app)
        if left_win.hwnd == right_win.hwnd:
            raise ValueError("Left and right split-screen apps must be different windows.")
        for w in (left_win, right_win):
            if is_blocked_window(w.title, w.process_name, w.class_name):
                raise PermissionError("Cannot arrange restricted or Naina window.")
        if not hasattr(self._backend, "move_window") or not hasattr(self._backend, "get_work_area"):
            raise RuntimeError("Split-screen window placement is unavailable on this backend.")

        wa_left, wa_top, wa_right, wa_bottom = self._backend.get_work_area(left_win.hwnd)
        total_w = max(400, wa_right - wa_left)
        total_h = max(300, wa_bottom - wa_top)
        half_w = total_w // 2

        self._backend.move_window(left_win.hwnd, wa_left, wa_top, half_w, total_h)
        self._backend.move_window(right_win.hwnd, wa_left + half_w, wa_top, total_w - half_w, total_h)

        after_l = self._backend.get_window(left_win.hwnd)
        after_r = self._backend.get_window(right_win.hwnd)
        tol = 32
        left_ok = bool(after_l) and abs(after_l.left - wa_left) <= tol and abs((after_l.right - after_l.left) - half_w) <= tol
        right_ok = bool(after_r) and abs(after_r.left - (wa_left + half_w)) <= tol and abs((after_r.right - after_r.left) - (total_w - half_w)) <= tol
        return {
            "ok": bool(left_ok and right_ok),
            "action": "arrange_split_screen",
            "verified": bool(left_ok and right_ok),
            "left": {
                "app": left_win.app,
                "display_name": left_win.display_name,
                "verified": left_ok,
                "bounds": after_l.to_public_dict()["bounds"] if after_l else None,
            },
            "right": {
                "app": right_win.app,
                "display_name": right_win.display_name,
                "verified": right_ok,
                "bounds": after_r.to_public_dict()["bounds"] if after_r else None,
            },
        }

    def list_unresponsive_apps(self) -> dict:
        hung = []
        for w in self.list_eligible_windows():
            if hasattr(self._backend, "is_hung") and self._backend.is_hung(w.hwnd):
                hung.append({"app": w.app, "display_name": w.display_name})
        return {
            "ok": True,
            "action": "list_unresponsive_apps",
            "count": len(hung),
            "apps": hung,
        }
