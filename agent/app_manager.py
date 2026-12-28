"""Allowlisted Windows application lifecycle operations for Phase 3A."""

from __future__ import annotations

import os
import secrets
import shutil
import subprocess
import time
from pathlib import Path
from typing import Dict, List, Optional, Protocol

from .app_catalog import STORE_AUMID_RE, WindowsAppCatalog
from .permissions import APP_DEFINITIONS, resolve_allowlisted_app
from .window_manager import bring_hwnd_to_foreground, is_blocked_window

EXPLORER_WINDOW_CLASSES = frozenset({"CabinetWClass", "ExploreWClass"})
EXPLORER_FORBIDDEN_CLASSES = frozenset({
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "Progman",
    "WorkerW",
    "DV2ControlHost",
    "OperationStatusWindow",
    "#32770",
    "Shell_LightDismissOverlay",
    "XamlExplorerHostIslandWindow",
})
EXPLORER_TRANSFER_MARKERS = (
    "copying",
    "moving",
    "deleting",
    "replacing",
    "recycling",
    "extracting",
    "compressing",
    "% complete",
    "items remaining",
)
UNSAVED_TITLE_MARKERS = ("(unsaved)", "unsaved changes")
GENERIC_UWP_HOST_PROCESSES = frozenset({"applicationframehost.exe"})
CLOSE_CANDIDATE_TTL_S = 90.0
MAX_CLOSE_CANDIDATES = 48


def _is_generic_uwp_host_process(process_name: str) -> bool:
    return (process_name or "").strip().lower() in GENERIC_UWP_HOST_PROCESSES


def _is_explorer_transfer_dialog(title: str, class_name: str) -> bool:
    cls = (class_name or "").strip()
    lower_title = (title or "").strip().lower()
    if cls == "OperationStatusWindow":
        return True
    if cls == "#32770" and any(m in lower_title for m in EXPLORER_TRANSFER_MARKERS):
        return True
    return False


def _is_eligible_close_window(canonical: str, win: dict) -> bool:
    title = str(win.get("title") or "")
    process = str(win.get("process") or "")
    class_name = str(win.get("class_name") or "")
    if is_blocked_window(title, process, class_name):
        return False
    if canonical == "explorer":
        if class_name in EXPLORER_FORBIDDEN_CLASSES:
            return False
        if _is_explorer_transfer_dialog(title, class_name):
            return False
        # Require explicit Explorer folder window class when class_name metadata is present.
        if class_name and class_name not in EXPLORER_WINDOW_CLASSES:
            return False
    return True


def _has_unsaved_title_marker(title: str) -> bool:
    stripped = (title or "").strip()
    if not stripped:
        return False
    if stripped.startswith(("*", "●", "• ")):
        return True
    lower = stripped.lower()
    return any(m in lower for m in UNSAVED_TITLE_MARKERS)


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
        self,
        canonical: str,
        process_names: List[str],
        cancel_event: object | None = None,
        target_hwnd: Optional[int] = None,
    ) -> dict:
        """Send WM_CLOSE cleanly to one bound allowlisted app window; never force kill."""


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
        if STORE_AUMID_RE.match(str(target or "").strip()):
            proc = subprocess.Popen(
                ["explorer.exe", f"shell:AppsFolder\\{target}"],
                close_fds=True,
            )
            return {"pid": proc.pid, "target": f"shell:AppsFolder\\{target}"}
        proc = subprocess.Popen([target], close_fds=True)
        return {"pid": proc.pid, "target": target}

    def _find_app_windows(
        self, canonical: str, process_names: List[str], title_hints: Optional[List[str]] = None
    ) -> List[dict]:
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
        hints_lower = [h.lower() for h in (title_hints or []) if h]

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
                # UWP / MSIX apps hosted under ApplicationFrameHost.exe require explicit title hints
                if pid_to_name[pid].lower() == "applicationframehost.exe":
                    expected_hints = hints_lower or ([canonical] if canonical != "calculator" else ["calculator"])
                    if not any(h in title.lower() for h in expected_hints):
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
            windows = self._find_app_windows(canonical, meta["process_names"])
            if len(windows) > 0:
                results.append({
                    "app": canonical,
                    "display_name": meta["display_name"],
                    "window_count": len(windows),
                    "windows": [w["title"] for w in windows[:5]],
                    "running": True,
                })
        return results

    def focus_app(
        self, canonical: str, process_names: List[str], target_hwnd: Optional[int] = None, title_hints: Optional[List[str]] = None
    ) -> dict:
        display_name = APP_DEFINITIONS.get(canonical, {}).get("display_name") or (title_hints[0] if title_hints else canonical)
        try:
            windows = self._find_app_windows(canonical, process_names, title_hints=title_hints)
        except TypeError:
            windows = self._find_app_windows(canonical, process_names)
        if not windows:
            raise LookupError(f"No visible window found for {display_name}.")

        target = None
        if target_hwnd is not None:
            for win in windows:
                if win.get("hwnd") == target_hwnd:
                    target = win
                    break
            if target is None:
                raise LookupError(
                    f"Target {display_name} window is no longer available."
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
                    f"{display_name} is open, but Windows did not grant "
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

    def has_active_explorer_transfer(self) -> bool:
        import win32gui
        import win32process
        import psutil

        found = False
        explorer_pids = set()
        for proc in psutil.process_iter(["pid", "name"]):
            try:
                if (proc.info.get("name") or "").lower() == "explorer.exe":
                    explorer_pids.add(int(proc.info["pid"]))
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue

        def _enum_cb(hwnd: int, _extra: object) -> bool:
            nonlocal found
            if found or not win32gui.IsWindowVisible(hwnd):
                return True
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            if int(pid) not in explorer_pids:
                return True
            cls_name = win32gui.GetClassName(hwnd) or ""
            title = (win32gui.GetWindowText(hwnd) or "").strip()
            if _is_explorer_transfer_dialog(title, cls_name):
                found = True
                return False
            return True

        try:
            win32gui.EnumWindows(_enum_cb, None)
        except Exception:
            return False
        return found

    def count_window_tabs(self, win: dict, canonical: str) -> Optional[int]:
        if canonical not in {"notepad", "chrome", "edge", "explorer"}:
            return None
        hwnd = win.get("hwnd")
        if not hwnd:
            return None
        try:
            import ctypes
            import comtypes
            import comtypes.client

            comtypes.CoInitialize()
            try:
                ui_auto = comtypes.client.CreateObject(
                    "{ff48dba4-60ef-4201-aa87-54103eef594e}",
                    interface=None,
                )
                # Fast bounded tab-item check; if UIA interface unavailable fail cleanly to None.
                if not hasattr(ui_auto, "ElementFromHandle"):
                    return None
                el = ui_auto.ElementFromHandle(int(hwnd))
                # UIA_TabItemControlTypeId = 50019, UIA_ControlTypePropertyId = 30003
                cond = ui_auto.CreatePropertyCondition(30003, 50019)
                arr = el.FindAll(4, cond)  # TreeScope_Descendants = 4
                return int(arr.Length) if arr is not None else None
            finally:
                try:
                    comtypes.CoUninitialize()
                except Exception:
                    pass
        except Exception:
            return None

    def _revalidate_single_hwnd(self, canonical: str, target: dict) -> bool:
        import psutil
        import win32gui
        import win32process

        hwnd = int(target["hwnd"])
        if not win32gui.IsWindow(hwnd) or not win32gui.IsWindowVisible(hwnd):
            return False
        cls_name = win32gui.GetClassName(hwnd) or ""
        title = (win32gui.GetWindowText(hwnd) or "").strip()
        _, pid = win32process.GetWindowThreadProcessId(hwnd)
        expected_pid = target.get("pid")
        if expected_pid is not None and int(pid) != int(expected_pid):
            return False
        if target.get("class_name") and cls_name != str(target["class_name"]):
            return False
        try:
            pname = psutil.Process(int(pid)).name() or ""
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            return False
        expected_proc = str(target.get("process") or "").lower()
        if expected_proc and pname.lower() != expected_proc:
            return False
        rechecked = {
            "hwnd": hwnd,
            "pid": int(pid),
            "process": pname,
            "class_name": cls_name,
            "title": title,
        }
        return _is_eligible_close_window(canonical, rechecked)

    def close_single_window(
        self,
        canonical: str,
        process_names: List[str],
        target: dict,
        cancel_event: object | None = None,
    ) -> dict:
        import win32con
        import win32gui

        hwnd = int(target["hwnd"])
        if cancel_event is not None and getattr(cancel_event, "is_set", lambda: False)():
            return {
                "ok": False,
                "verified": False,
                "cancelled": True,
                "status": "cancelled",
                "action": "close_cancelled",
                "app": canonical,
                "closed_windows": 0,
            }

        if not self._revalidate_single_hwnd(canonical, target):
            return {
                "ok": False,
                "verified": False,
                "status": "target_changed_or_closed",
                "action": "target_changed_or_closed",
                "app": canonical,
                "closed_windows": 0,
                "error": "Target window changed or closed before WM_CLOSE could be sent.",
            }

        if cancel_event is not None and getattr(cancel_event, "is_set", lambda: False)():
            return {
                "ok": False,
                "verified": False,
                "cancelled": True,
                "status": "cancelled",
                "action": "close_cancelled",
                "app": canonical,
                "closed_windows": 0,
            }

        win32gui.PostMessage(hwnd, win32con.WM_CLOSE, 0, 0)

        # Wait briefly for this specific HWND to disappear; leave save/discard dialogs to the user.
        deadline = time.monotonic() + 2.0
        still_open = True
        while time.monotonic() < deadline:
            if cancel_event is not None and getattr(cancel_event, "is_set", lambda: False)():
                break
            time.sleep(0.12)
            if not win32gui.IsWindow(hwnd) or not win32gui.IsWindowVisible(hwnd):
                still_open = False
                break

        remaining_windows = [
            w for w in self._find_app_windows(canonical, process_names)
            if _is_eligible_close_window(canonical, w)
        ]
        if not still_open:
            app_label = (
                (APP_DEFINITIONS.get(canonical) or {}).get("display_name")
                or target.get("display_name")
                or str(canonical).replace("_", " ").title()
            )
            msg = (
                "File Explorer folder window band ho gayi."
                if canonical == "explorer"
                else f"{app_label} band ho gaya."
            )
            return {
                "ok": True,
                "verified": True,
                "status": "closed",
                "action": "app_closed",
                "app": canonical,
                "title": target.get("title", ""),
                "closed_windows": 1,
                "remaining_windows": len(remaining_windows),
                "message": msg,
            }

        return {
            "ok": True,
            "verified": False,
            "status": "close_prompt_or_pending",
            "action": "close_requested_with_prompt",
            "app": canonical,
            "title": target.get("title", ""),
            "closed_windows": 0,
            "remaining_windows": len(remaining_windows),
            "unsaved_prompt_possible": True,
            "message": "Window abhi band nahi hui — save ya confirm dialog aa sakta hai, usse aap khud handle kijiye.",
        }

    def close_app_gracefully(
        self,
        canonical: str,
        process_names: List[str],
        cancel_event: object | None = None,
        target_hwnd: Optional[int] = None,
    ) -> dict:
        windows = [
            w for w in self._find_app_windows(canonical, process_names)
            if _is_eligible_close_window(canonical, w)
        ]
        if not windows:
            return {
                "ok": True,
                "verified": True,
                "status": "already_closed",
                "action": "already_closed",
                "app": canonical,
                "closed_windows": 0,
                "remaining_windows": 0,
            }

        if target_hwnd is not None:
            match = next((w for w in windows if int(w.get("hwnd", -1)) == int(target_hwnd)), None)
            if match is None:
                return {
                    "ok": False,
                    "verified": False,
                    "status": "target_changed_or_closed",
                    "action": "target_changed_or_closed",
                    "app": canonical,
                    "closed_windows": 0,
                }
            return self.close_single_window(canonical, process_names, match, cancel_event=cancel_event)

        if len(windows) > 1:
            return {
                "ok": True,
                "verified": False,
                "needs_user_choice": True,
                "status": "needs_user_choice",
                "action": "choose_window_to_close",
                "app": canonical,
                "closed_windows": 0,
                "remaining_windows": len(windows),
            }

        return self.close_single_window(canonical, process_names, windows[0], cancel_event=cancel_event)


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
    def __init__(
        self,
        adapter: AppAdapter | None = None,
        catalog: WindowsAppCatalog | None = None,
    ) -> None:
        self._adapter = adapter or WindowsAppAdapter()
        self._catalog = catalog or WindowsAppCatalog()
        self._close_candidates: Dict[str, dict] = {}

    def list_installed_apps(self, *, refresh: bool = False) -> dict:
        apps = self._catalog.refresh() if refresh else self._catalog.list_public()
        return {
            "ok": True,
            "count": len(apps),
            "apps": apps,
        }

    def select_app_edition(self, family: str, app_id: str, remember: bool = True) -> dict:
        entry = self._catalog.get_entry(app_id)
        if not entry or not entry.installed:
            return {
                "ok": False,
                "status": "not_installed",
                "error": "Selected app edition is not currently installed.",
            }
        if remember and family:
            self._catalog.set_preferred_app(family, app_id)
        return self.open_app(app_id)

    def _resolve_target_app(self, app_name: str) -> dict:
        try:
            canonical, meta = resolve_allowlisted_app(app_name)
            return {
                "status": "resolved",
                "canonical": canonical,
                "meta": meta,
                "is_builtin": True,
                "entry": self._catalog.get_entry(canonical),
            }
        except PermissionError:
            res = self._catalog.resolve_query(app_name)
            if res.get("status") == "resolved":
                entry = res["entry"]
                return {
                    "status": "resolved",
                    "canonical": entry.id,
                    "meta": {
                        "display_name": entry.name,
                        "process_names": list(entry.process_names),
                        "title_hints": list(entry.title_hints),
                    },
                    "is_builtin": False,
                    "entry": entry,
                }
            return res

    def _register_close_candidate(self, canonical: str, win: dict) -> str:
        now = time.monotonic()
        expired = [k for k, v in self._close_candidates.items() if now - v["created_at"] > CLOSE_CANDIDATE_TTL_S]
        for k in expired:
            self._close_candidates.pop(k, None)
        while len(self._close_candidates) >= MAX_CLOSE_CANDIDATES:
            oldest = next(iter(self._close_candidates))
            self._close_candidates.pop(oldest, None)
        token = f"win_{secrets.token_hex(8)}"
        self._close_candidates[token] = {
            "app": canonical,
            "hwnd": win.get("hwnd"),
            "pid": win.get("pid"),
            "process": str(win.get("process") or ""),
            "class_name": str(win.get("class_name") or ""),
            "title": str(win.get("title") or ""),
            "created_at": now,
        }
        return token

    def _check_close_data_loss(self, canonical: str, target: dict) -> Optional[str]:
        if target.get("unsaved") is True or _has_unsaved_title_marker(str(target.get("title") or "")):
            return "unsaved_work"
        tab_count = target.get("tab_count")
        if tab_count is None:
            counter = getattr(self._adapter, "count_window_tabs", None)
            if callable(counter):
                try:
                    tab_count = counter(target, canonical)
                except Exception:
                    tab_count = None
        if isinstance(tab_count, int) and tab_count > 1:
            return "multiple_tabs"
        if canonical == "explorer":
            if target.get("active_transfer") is True:
                return "active_transfer"
            transfer_check = getattr(self._adapter, "has_active_explorer_transfer", None)
            if callable(transfer_check):
                try:
                    if transfer_check():
                        return "active_transfer"
                except Exception:
                    pass
        return None

    def _inspect_windows(
        self, canonical: str, meta: dict, *, raise_on_error: bool = False
    ) -> list[dict]:
        finder = getattr(self._adapter, "_find_app_windows", None)
        if callable(finder):
            try:
                try:
                    return finder(canonical, meta["process_names"], title_hints=meta.get("title_hints"))
                except TypeError:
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
            res = self._adapter.focus_app(
                canonical,
                meta["process_names"],
                target_hwnd=target_hwnd,
                title_hints=meta.get("title_hints"),
            )
        except TypeError:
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
        resolved = self._resolve_target_app(app_name)
        if resolved.get("status") != "resolved":
            st = resolved.get("status")
            if st == "needs_user_choice":
                return {
                    "ok": True,
                    "status": "needs_user_choice",
                    "needs_user_choice": True,
                    "verified": False,
                    "action": "needs_user_choice",
                    "family": resolved.get("family"),
                    "candidates": resolved.get("candidates", []),
                    "message": resolved.get("message", "Multiple matching apps found."),
                }
            if st == "not_installed":
                return {
                    "ok": False,
                    "status": "not_installed",
                    "launch_status": "not_installed",
                    "verified": False,
                    "action": "app_not_installed",
                    "app": resolved.get("app", app_name),
                    "display_name": resolved.get("display_name", app_name),
                    "web_fallback": resolved.get("web_fallback"),
                    "error": resolved.get("message", f"'{app_name}' is not installed."),
                }
            raise PermissionError(resolved.get("error") or f"'{app_name}' is not an eligible Windows app.")

        canonical = resolved["canonical"]
        meta = resolved["meta"]
        catalog_entry = resolved.get("entry")
        if catalog_entry is not None and not resolved.get("is_builtin"):
            valid, reason = self._catalog.revalidate_entry(catalog_entry)
            if not valid:
                return {
                    "ok": False,
                    "status": "untrusted_or_missing_target",
                    "launch_status": "untrusted_or_missing_target",
                    "verified": False,
                    "action": "target_validation_failed",
                    "app": canonical,
                    "display_name": meta["display_name"],
                    "error": f"{meta['display_name']} shortcut or target invalid ({reason}).",
                }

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

        target = self._adapter.detect_app_target(canonical) if resolved.get("is_builtin") else (catalog_entry.target if catalog_entry else None)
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

    def close_app(
        self,
        app_name: str,
        cancel_event: object | None = None,
        target_window_id: Optional[str] = None,
        confirmed_data_loss: bool = False,
    ) -> dict:
        if not isinstance(confirmed_data_loss, bool):
            raise ValueError("confirmed_data_loss must be a boolean.")
        resolved = self._resolve_target_app(app_name)
        if resolved.get("status") != "resolved":
            raise PermissionError(resolved.get("message") or f"'{app_name}' is not an eligible Windows app.")
        canonical = resolved["canonical"]
        meta = resolved["meta"]
        if cancel_event is not None and getattr(cancel_event, "is_set", lambda: False)():
            return {
                "ok": False,
                "verified": False,
                "cancelled": True,
                "status": "cancelled",
                "action": "close_cancelled",
                "app": canonical,
                "display_name": meta["display_name"],
                "closed_windows": 0,
            }

        windows = [
            w for w in self._inspect_windows(canonical, meta)
            if _is_eligible_close_window(canonical, w)
        ]

        if not windows:
            return {
                "ok": True,
                "verified": True,
                "status": "already_closed",
                "action": "already_closed",
                "app": canonical,
                "display_name": meta["display_name"],
                "closed_windows": 0,
                "remaining_windows": 0,
                "message": f"{meta['display_name']} pehle se band hai.",
            }

        selected: Optional[dict] = None
        if target_window_id:
            bound = self._close_candidates.pop(str(target_window_id), None)
            if (
                not bound
                or time.monotonic() - bound["created_at"] > CLOSE_CANDIDATE_TTL_S
                or bound["app"] != canonical
            ):
                return {
                    "ok": False,
                    "verified": False,
                    "status": "target_expired_or_invalid",
                    "action": "target_expired_or_invalid",
                    "app": canonical,
                    "display_name": meta["display_name"],
                    "closed_windows": 0,
                    "error": "Selected window choice expired or is invalid. Please try again.",
                }
            for w in windows:
                if (
                    w.get("hwnd") == bound["hwnd"]
                    and w.get("pid") == bound["pid"]
                    and str(w.get("process") or "") == bound["process"]
                    and str(w.get("class_name") or "") == bound["class_name"]
                ):
                    selected = w
                    break
            if selected is None:
                return {
                    "ok": False,
                    "verified": False,
                    "status": "target_changed_or_closed",
                    "action": "target_changed_or_closed",
                    "app": canonical,
                    "display_name": meta["display_name"],
                    "closed_windows": 0,
                    "error": "Selected window changed or closed before action ran.",
                }
        elif len(windows) > 1:
            candidates = []
            for w in windows[:6]:
                wid = self._register_close_candidate(canonical, w)
                candidates.append({
                    "window_id": wid,
                    "app": canonical,
                    "display_name": meta["display_name"],
                    "title": str(w.get("title") or meta["display_name"])[:120],
                })
            return {
                "ok": True,
                "verified": False,
                "needs_user_choice": True,
                "status": "needs_user_choice",
                "action": "choose_window_to_close",
                "app": canonical,
                "display_name": meta["display_name"],
                "candidates": candidates,
                "closed_windows": 0,
                "remaining_windows": len(windows),
                "message": f"{meta['display_name']} ki {len(windows)} windows khuli hain. Kaunsi band karni hai?",
            }
        else:
            selected = windows[0]

        if not confirmed_data_loss:
            risk = self._check_close_data_loss(canonical, selected)
            if risk:
                risk_wid = self._register_close_candidate(canonical, selected)
                risk_messages = {
                    "unsaved_work": f"{meta['display_name']} mein unsaved kaam lag raha hai. Band karne se pehle confirm kijiye.",
                    "multiple_tabs": f"{meta['display_name']} mein multiple tabs khule hain. Band karne se pehle confirm kijiye.",
                    "active_transfer": "File transfer ya copy operation chal raha hai. Abhi Explorer band nahi kiya.",
                }
                return {
                    "ok": False,
                    "verified": False,
                    "needs_confirmation": True,
                    "status": "data_loss_risk",
                    "reason": risk,
                    "app": canonical,
                    "display_name": meta["display_name"],
                    "target_window_id": risk_wid,
                    "title": str(selected.get("title") or meta["display_name"])[:120],
                    "closed_windows": 0,
                    "message": risk_messages.get(risk, "Band karne se pehle confirm kijiye."),
                }

        if cancel_event is not None and getattr(cancel_event, "is_set", lambda: False)():
            return {
                "ok": False,
                "verified": False,
                "cancelled": True,
                "status": "cancelled",
                "action": "close_cancelled",
                "app": canonical,
                "display_name": meta["display_name"],
                "closed_windows": 0,
            }

        single_closer = getattr(self._adapter, "close_single_window", None)
        if callable(single_closer) and selected.get("hwnd") is not None:
            selected_with_name = {**selected, "display_name": meta["display_name"]}
            res = single_closer(canonical, meta["process_names"], selected_with_name, cancel_event=cancel_event)
        else:
            try:
                res = self._adapter.close_app_gracefully(
                    canonical,
                    meta["process_names"],
                    cancel_event=cancel_event,
                    target_hwnd=selected.get("hwnd"),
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
        resolved = self._resolve_target_app(app_name)
        if resolved.get("status") != "resolved":
            if resolved.get("status") == "not_installed":
                return {
                    "ok": True,
                    "app": resolved.get("app", app_name),
                    "display_name": resolved.get("display_name", app_name),
                    "status": "not_installed",
                    "web_fallback": resolved.get("web_fallback"),
                }
            if resolved.get("status") == "needs_user_choice":
                return {
                    "ok": True,
                    "app": resolved.get("family", app_name),
                    "status": "needs_user_choice",
                    "candidates": resolved.get("candidates", []),
                    "message": resolved.get("message"),
                }
            raise PermissionError(resolved.get("error") or f"'{app_name}' is not allowed.")
        canonical = resolved["canonical"]
        meta = resolved["meta"]
        try:
            running_list = self._adapter.list_running()
            if isinstance(running_list, list):
                for item in running_list:
                    if item.get("app") == canonical and item.get("running"):
                        return (
                            {"ok": True, "app": canonical, "status": "running"}
                            if resolved.get("is_builtin")
                            else {"ok": True, "app": canonical, "display_name": meta["display_name"], "status": "running"}
                        )
            windows = self._inspect_windows(canonical, meta, raise_on_error=True)
            if windows:
                return (
                    {"ok": True, "app": canonical, "status": "running"}
                    if resolved.get("is_builtin")
                    else {"ok": True, "app": canonical, "display_name": meta["display_name"], "status": "running"}
                )
            return (
                {"ok": True, "app": canonical, "status": "not_running"}
                if resolved.get("is_builtin")
                else {"ok": True, "app": canonical, "display_name": meta["display_name"], "status": "not_running"}
            )
        except Exception:
            return (
                {"ok": True, "app": canonical, "status": "unknown"}
                if resolved.get("is_builtin")
                else {"ok": True, "app": canonical, "display_name": meta["display_name"], "status": "unknown"}
            )

    def focus_app(self, app_name: str) -> dict:
        resolved = self._resolve_target_app(app_name)
        if resolved.get("status") != "resolved":
            if resolved.get("status") == "not_installed":
                return {
                    "ok": False,
                    "status": "not_installed",
                    "display_name": resolved.get("display_name", app_name),
                    "web_fallback": resolved.get("web_fallback"),
                    "error": resolved.get("message"),
                }
            raise PermissionError(resolved.get("error") or f"'{app_name}' is not allowed.")
        canonical = resolved["canonical"]
        meta = resolved["meta"]
        try:
            res = self._adapter.focus_app(
                canonical, meta["process_names"], title_hints=meta.get("title_hints")
            )
        except TypeError:
            res = self._adapter.focus_app(canonical, meta["process_names"])
        return {
            **res,
            "display_name": meta["display_name"],
        }
