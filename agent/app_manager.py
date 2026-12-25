"""Allowlisted Windows application lifecycle operations."""

from __future__ import annotations

import os
import shutil
import subprocess
import time
from pathlib import Path
from typing import Dict, List, Optional, Protocol

from .permissions import APP_DEFINITIONS, resolve_allowlisted_app
from .window_manager import bring_hwnd_to_foreground, is_blocked_window

EXPLORER_WINDOW_CLASSES = frozenset({"CabinetWClass", "ExploreWClass"})
GENERIC_UWP_HOST_PROCESSES = frozenset({"applicationframehost.exe"})


def _is_generic_uwp_host_process(process_name: str) -> bool:
    return (process_name or "").strip().lower() in GENERIC_UWP_HOST_PROCESSES


class AppAdapter(Protocol):
    def detect_app_target(self, canonical: str) -> Optional[str]:
        """Return executable path or URI scheme for an allowlisted app."""

    def launch_app(self, canonical: str, target: str) -> dict:
        """Launch the allowlisted app without shell=True."""

    def list_running(self) -> List[dict]:
        """Return running allowlisted apps with visible windows or processes."""

    def focus_app(self, canonical: str, process_names: List[str]) -> dict:
        """Bring a running allowlisted app's window to the foreground."""

    def close_app_gracefully(
        self, canonical: str, process_names: List[str], cancel_event: object | None = None
    ) -> dict:
        """Send WM_CLOSE cleanly to allowlisted app windows; never force kill."""


class WindowsAppAdapter:
    """Real Windows 11 app detection, launch, focus, and graceful WM_CLOSE adapter."""

    def detect_app_target(self, canonical: str) -> Optional[str]:
        system_root = Path(os.environ.get("SystemRoot", r"C:\Windows"))
        local_app = Path(os.environ.get("LOCALAPPDATA", ""))
        prog_files = Path(os.environ.get("ProgramFiles", r"C:\Program Files"))
        prog_x86 = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))

        candidates: Dict[str, List[Path]] = {
            "chrome": [
                prog_files / "Google/Chrome/Application/chrome.exe",
                prog_x86 / "Google/Chrome/Application/chrome.exe",
                local_app / "Google/Chrome/Application/chrome.exe",
            ],
            "edge": [
                prog_x86 / "Microsoft/Edge/Application/msedge.exe",
                prog_files / "Microsoft/Edge/Application/msedge.exe",
            ],
            "notepad": [
                system_root / "System32/notepad.exe",
                system_root / "notepad.exe",
            ],
            "calculator": [
                system_root / "System32/calc.exe",
            ],
            "explorer": [
                system_root / "explorer.exe",
            ],
            "vscode": [
                local_app / "Programs/Microsoft VS Code/Code.exe",
                prog_files / "Microsoft VS Code/Code.exe",
                prog_x86 / "Microsoft VS Code/Code.exe",
            ],
            "antigravity": [
                local_app / "Programs/Antigravity/Antigravity.exe",
                prog_files / "Antigravity/Antigravity.exe",
            ],
            "paint": [
                system_root / "System32/mspaint.exe",
            ],
        }

        if canonical == "settings":
            return "ms-settings:"

        which_names = {
            "chrome": ["chrome.exe"],
            "edge": ["msedge.exe"],
            "notepad": ["notepad.exe"],
            "calculator": ["calc.exe"],
            "explorer": ["explorer.exe"],
            "vscode": ["Code.exe", "code.cmd"],
            "antigravity": ["Antigravity.exe", "antigravity.exe"],
            "paint": ["mspaint.exe"],
        }

        for path in candidates.get(canonical, []):
            if path.exists() and path.is_file():
                return str(path)

        for name in which_names.get(canonical, []):
            found = shutil.which(name)
            if found:
                return found

        if os.name == "nt":
            try:
                import winreg

                for exe_name in which_names.get(canonical, []):
                    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
                        try:
                            reg_path = rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}"
                            with winreg.OpenKey(hive, reg_path) as key:
                                val, _ = winreg.QueryValueEx(key, "")
                                if isinstance(val, str) and Path(val.strip('"')).exists():
                                    return val.strip('"')
                        except OSError:
                            continue
            except Exception:
                pass

        return None

    def launch_app(self, canonical: str, target: str) -> dict:
        if target == "ms-settings:":
            os.startfile("ms-settings:")
            return {"pid": None, "target": target}
        proc = subprocess.Popen([target], close_fds=True)
        return {"pid": proc.pid, "target": target}

    def _find_app_windows(self, canonical: str, process_names: List[str]) -> List[dict]:
        import psutil
        import win32gui
        import win32process

        proc_names_lower = {name.lower() for name in process_names}
        pid_to_name: Dict[int, str] = {}
        for proc in psutil.process_iter(["pid", "name"]):
            try:
                pname = proc.info.get("name") or ""
                if pname.lower() in proc_names_lower:
                    pid_to_name[proc.info["pid"]] = pname
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue

        windows: List[dict] = []

        def _enum_cb(hwnd: int, _extra: object) -> bool:
            if not win32gui.IsWindowVisible(hwnd):
                return True
            title = (win32gui.GetWindowText(hwnd) or "").strip()
            if not title:
                return True
            cls_name = win32gui.GetClassName(hwnd)
            if canonical == "explorer" and cls_name not in EXPLORER_WINDOW_CLASSES:
                return True
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            if pid in pid_to_name:
                if is_blocked_window(title, pid_to_name[pid], cls_name):
                    return True
                # Special filter for UWP Calculator hosted under ApplicationFrameHost.exe
                if canonical == "calculator" and pid_to_name[pid].lower() == "applicationframehost.exe":
                    if "calculator" not in title.lower():
                        return True
                windows.append({
                    "hwnd": hwnd,
                    "pid": pid,
                    "title": title,
                    "class_name": cls_name,
                    "process": pid_to_name[pid],
                })
            return True

        win32gui.EnumWindows(_enum_cb, None)
        return windows

    def list_running(self) -> List[dict]:
        import psutil

        running_procs: Dict[str, int] = {}
        for proc in psutil.process_iter(["pid", "name"]):
            try:
                pname = (proc.info.get("name") or "").lower()
                if pname:
                    running_procs[pname] = running_procs.get(pname, 0) + 1
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue

        results = []
        for canonical, meta in APP_DEFINITIONS.items():
            matched_count = sum(
                running_procs.get(pname.lower(), 0)
                for pname in meta["process_names"]
                if not _is_generic_uwp_host_process(pname)
            )
            windows = self._find_app_windows(canonical, meta["process_names"])
            if matched_count > 0 or len(windows) > 0:
                results.append({
                    "app": canonical,
                    "display_name": meta["display_name"],
                    "window_count": len(windows),
                    "windows": [w["title"] for w in windows[:5]],
                    "running": True,
                })
        return results

    def focus_app(
        self, canonical: str, process_names: List[str], target_hwnd: Optional[int] = None
    ) -> dict:
        windows = self._find_app_windows(canonical, process_names)
        if not windows:
            raise LookupError(f"No visible window found for {APP_DEFINITIONS[canonical]['display_name']}.")

        target = None
        if target_hwnd is not None:
            for win in windows:
                if win.get("hwnd") == target_hwnd:
                    target = win
                    break
            if target is None:
                raise LookupError(
                    f"Target {APP_DEFINITIONS[canonical]['display_name']} window is no longer available."
                )
        else:
            target = windows[0]

        hwnd = int(target["hwnd"])
        if is_blocked_window(
            str(target.get("title") or ""),
            str(target.get("process") or ""),
            str(target.get("class_name") or ""),
        ):
            raise PermissionError("Cannot focus protected Naina host, terminal, or credential window.")

        is_fg = bring_hwnd_to_foreground(hwnd)
        if not is_fg:
            return {
                "ok": False,
                "verified": False,
                "action": "focus_failed",
                "app": canonical,
                "title": target["title"],
                "error": (
                    f"{APP_DEFINITIONS[canonical]['display_name']} is open, but Windows did not grant "
                    "foreground focus. Click its window once on the taskbar."
                ),
            }

        return {
            "ok": True,
            "verified": True,
            "action": "app_focused",
            "app": canonical,
            "title": target["title"],
        }

    def close_app_gracefully(
        self, canonical: str, process_names: List[str], cancel_event: object | None = None
    ) -> dict:
        import win32con
        import win32gui

        windows = self._find_app_windows(canonical, process_names)
        if not windows:
            return {
                "ok": True,
                "action": "already_closed",
                "app": canonical,
                "closed_windows": 0,
                "remaining_windows": 0,
            }

        for win in windows:
            win32gui.PostMessage(win["hwnd"], win32con.WM_CLOSE, 0, 0)

        # Wait briefly for graceful shutdown; exit polling early if cooperative cancel requested.
        deadline = time.monotonic() + 1.2
        remaining = windows
        while time.monotonic() < deadline:
            if cancel_event is not None and getattr(cancel_event, "is_set", lambda: False)():
                break
            time.sleep(0.15)
            remaining = self._find_app_windows(canonical, process_names)
            if not remaining:
                break

        return {
            "ok": True,
            "action": "app_closed" if not remaining else "close_requested_with_prompt",
            "app": canonical,
            "closed_windows": max(0, len(windows) - len(remaining)),
            "remaining_windows": len(remaining),
            "unsaved_prompt_possible": len(remaining) > 0,
        }


CHROME_PICKER_MARKERS = (
    "who's using chrome",
    "choose who's using chrome",
    "select a profile",
    "profile picker",
)


def is_chrome_profile_picker_title(title: str) -> bool:
    lower = (title or "").strip().lower()
    if not lower:
        return False
    return any(marker in lower for marker in CHROME_PICKER_MARKERS)


class AppManager:
    def __init__(self, adapter: AppAdapter | None = None) -> None:
        self._adapter = adapter or WindowsAppAdapter()

    def _inspect_windows(
        self, canonical: str, meta: dict, *, raise_on_error: bool = False
    ) -> list[dict]:
        finder = getattr(self._adapter, "_find_app_windows", None)
        if callable(finder):
            try:
                return finder(canonical, meta["process_names"])
            except Exception:
                if raise_on_error:
                    raise
                return []
        running = self._adapter.list_running()
        out = []
        for item in running:
            if item.get("app") == canonical:
                for title in item.get("windows") or []:
                    if not is_blocked_window(str(title), "", ""):
                        out.append({"title": title, "app": canonical})
        return out

    def _focus_specific_window(
        self, canonical: str, meta: dict, win: dict
    ) -> dict:
        target_hwnd = win.get("hwnd")
        try:
            res = self._adapter.focus_app(canonical, meta["process_names"], target_hwnd=target_hwnd)
        except TypeError:
            res = self._adapter.focus_app(canonical, meta["process_names"])
        if not isinstance(res, dict):
            return {"ok": False, "verified": False, "error": "Focus adapter returned invalid response."}
        verified = res.get("verified")
        if verified is None:
            verified = bool(res.get("ok", False))
        return {
            **res,
            "ok": bool(res.get("ok", False)) and bool(verified),
            "verified": bool(verified),
        }

    def _classify_chrome_windows(self, windows: list[dict]) -> tuple[list[dict], list[dict]]:
        usable = []
        pickers = []
        for win in windows:
            title = str(win.get("title") or "")
            if is_blocked_window(title, str(win.get("process") or ""), str(win.get("class_name") or "")):
                continue
            if is_chrome_profile_picker_title(title):
                pickers.append(win)
            else:
                usable.append(win)
        return usable, pickers

    def open_app(self, app_name: str, cancel_event: object | None = None) -> dict:
        canonical, meta = resolve_allowlisted_app(app_name)

        # Prefer focusing an existing verified usable window instead of launching duplicates.
        existing = self._inspect_windows(canonical, meta)
        if existing:
            if canonical == "chrome":
                usable, pickers = self._classify_chrome_windows(existing)
                if usable:
                    try:
                        focus_res = self._focus_specific_window(canonical, meta, usable[0])
                    except LookupError:
                        focus_res = None
                    except Exception as exc:
                        return {
                            "ok": False,
                            "status": "focus_failed",
                            "verified": False,
                            "action": "focus_failed",
                            "app": canonical,
                            "display_name": meta["display_name"],
                            "title": usable[0].get("title", "Google Chrome"),
                            "error": str(exc) or "Could not focus existing Chrome window.",
                        }
                    if focus_res is not None:
                        if not focus_res["verified"]:
                            return {
                                "ok": False,
                                "status": "focus_failed",
                                "verified": False,
                                "action": "focus_failed",
                                "app": canonical,
                                "display_name": meta["display_name"],
                                "title": focus_res.get("title") or usable[0].get("title", "Google Chrome"),
                                "error": focus_res.get("error")
                                or "Chrome window is open, but focus could not be verified.",
                            }
                        return {
                            "ok": True,
                            "status": "ready",
                            "launch_status": "focused_existing",
                            "verified": True,
                            "foreground_verified": True,
                            "reused_existing": True,
                            "action": "app_focused_existing",
                            "app": canonical,
                            "display_name": meta["display_name"],
                            "title": focus_res.get("title") or usable[0].get("title", "Google Chrome"),
                        }
                if pickers:
                    try:
                        self._focus_specific_window(canonical, meta, pickers[0])
                    except Exception:
                        pass
                    return {
                        "ok": True,
                        "status": "needs_user_choice",
                        "needs_user_choice": True,
                        "verified": False,
                        "action": "needs_user_choice",
                        "app": canonical,
                        "display_name": meta["display_name"],
                        "title": pickers[0].get("title", "Who's using Chrome?"),
                        "message": "Chrome profile select karna baaki hai.",
                    }
            else:
                try:
                    focus_res = self._focus_specific_window(canonical, meta, existing[0])
                except LookupError:
                    focus_res = None
                except Exception as exc:
                    return {
                        "ok": False,
                        "status": "focus_failed",
                        "verified": False,
                        "action": "focus_failed",
                        "app": canonical,
                        "display_name": meta["display_name"],
                        "title": existing[0].get("title", meta["display_name"]),
                        "error": str(exc) or f"Could not focus existing {meta['display_name']} window.",
                    }
                if focus_res is not None:
                    if not focus_res["verified"]:
                        return {
                            "ok": False,
                            "status": "focus_failed",
                            "verified": False,
                            "action": "focus_failed",
                            "app": canonical,
                            "display_name": meta["display_name"],
                            "title": focus_res.get("title") or existing[0].get("title", meta["display_name"]),
                            "error": focus_res.get("error")
                            or f"{meta['display_name']} window is open, but focus could not be verified.",
                        }
                    return {
                        "ok": True,
                        "status": "ready",
                        "launch_status": "focused_existing",
                        "verified": True,
                        "foreground_verified": True,
                        "reused_existing": True,
                        "action": "app_focused_existing",
                        "app": canonical,
                        "display_name": meta["display_name"],
                        "title": focus_res.get("title") or existing[0].get("title", meta["display_name"]),
                    }

        target = self._adapter.detect_app_target(canonical)
        if not target:
            return {
                "ok": False,
                "status": "app_not_installed",
                "launch_status": "app_not_installed",
                "verified": False,
                "foreground_verified": False,
                "action": "app_not_installed",
                "app": canonical,
                "display_name": meta["display_name"],
                "error": f"{meta['display_name']} executable was not found on this Windows machine.",
            }
        try:
            launched = self._adapter.launch_app(canonical, target)
        except Exception as exc:
            return {
                "ok": False,
                "status": "launch_failed",
                "launch_status": "launch_failed",
                "verified": False,
                "foreground_verified": False,
                "action": "launch_failed",
                "app": canonical,
                "display_name": meta["display_name"],
                "error": str(exc) or f"Failed to launch {meta['display_name']}.",
            }

        # Bounded, cancellable post-launch verification before announcing completion.
        deadline = time.monotonic() + 6.0
        while time.monotonic() < deadline:
            if cancel_event is not None and getattr(cancel_event, "is_set", lambda: False)():
                return {
                    "ok": False,
                    "status": "cancelled",
                    "verified": False,
                    "action": "launch_cancelled",
                    "app": canonical,
                    "display_name": meta["display_name"],
                    **launched,
                }
            windows = self._inspect_windows(canonical, meta, raise_on_error=True)
            if windows:
                if canonical == "chrome":
                    usable, pickers = self._classify_chrome_windows(windows)
                    if usable:
                        return {
                            "ok": True,
                            "status": "ready",
                            "launch_status": "launched",
                            "verified": True,
                            "action": "app_opened",
                            "app": canonical,
                            "display_name": meta["display_name"],
                            "title": usable[0].get("title", "Google Chrome"),
                            **launched,
                        }
                    if pickers:
                        return {
                            "ok": True,
                            "status": "needs_user_choice",
                            "launch_status": "needs_user_choice",
                            "needs_user_choice": True,
                            "verified": False,
                            "action": "needs_user_choice",
                            "app": canonical,
                            "display_name": meta["display_name"],
                            "title": pickers[0].get("title", "Who's using Chrome?"),
                            "message": "Chrome profile select karna baaki hai.",
                            **launched,
                        }
                else:
                    return {
                        "ok": True,
                        "status": "ready",
                        "launch_status": "launched",
                        "verified": True,
                        "action": "app_opened",
                        "app": canonical,
                        "display_name": meta["display_name"],
                        "title": windows[0].get("title", meta["display_name"]),
                        **launched,
                    }
            time.sleep(0.15)

        return {
            "ok": False,
            "status": "verification_timeout",
            "launch_status": "verification_timeout",
            "verified": False,
            "foreground_verified": False,
            "action": "launch_requested_unverified",
            "app": canonical,
            "display_name": meta["display_name"],
            "error": f"{meta['display_name']} launch was requested, but no ready window appeared within timeout.",
            **launched,
        }

    def close_app(self, app_name: str, cancel_event: object | None = None) -> dict:
        canonical, meta = resolve_allowlisted_app(app_name)
        try:
            res = self._adapter.close_app_gracefully(
                canonical, meta["process_names"], cancel_event=cancel_event
            )
        except TypeError:
            res = self._adapter.close_app_gracefully(canonical, meta["process_names"])
        return {
            **res,
            "display_name": meta["display_name"],
        }

    def list_running_apps(self) -> dict:
        apps = self._adapter.list_running()
        return {
            "ok": True,
            "count": len(apps),
            "apps": apps,
        }

    def check_app_status(self, app_name: str) -> dict:
        """Read-only single-app status check returning ONLY running | not_running | unknown."""
        canonical, meta = resolve_allowlisted_app(app_name)
        try:
            running_list = self._adapter.list_running()
            if isinstance(running_list, list):
                for item in running_list:
                    if item.get("app") == canonical and item.get("running"):
                        return {"ok": True, "app": canonical, "status": "running"}
            windows = self._inspect_windows(canonical, meta, raise_on_error=True)
            if windows:
                return {"ok": True, "app": canonical, "status": "running"}
            return {"ok": True, "app": canonical, "status": "not_running"}
        except Exception:
            return {"ok": True, "app": canonical, "status": "unknown"}

    def focus_app(self, app_name: str) -> dict:
        canonical, meta = resolve_allowlisted_app(app_name)
        res = self._adapter.focus_app(canonical, meta["process_names"])
        return {
            **res,
            "display_name": meta["display_name"],
        }
