"""Validated real desktop browser integration, Smart Website Launcher, and bounded tab/page/window controls."""

from __future__ import annotations

import os
import subprocess
import time
import webbrowser
from typing import Callable, Dict, List, Optional, Protocol
from urllib.parse import quote_plus, urlparse

from .app_catalog import _detect_builtin_targets
from .browser_catalog import WebsiteCatalog
from .browser_extension_bridge import BrowserExtensionBridge
from .permissions import validate_safe_url
from .window_manager import WindowManager, bring_hwnd_to_foreground, is_blocked_window

BROWSER_PRIORITY = ("chrome", "edge", "brave", "firefox")

BROWSER_DEFINITIONS: Dict[str, dict] = {
    "chrome": {
        "display_name": "Google Chrome",
        "process_names": ["chrome.exe"],
        "aliases": ["chrome", "google chrome", "google-chrome", "क्रोम"],
    },
    "edge": {
        "display_name": "Microsoft Edge",
        "process_names": ["msedge.exe"],
        "aliases": ["edge", "microsoft edge", "msedge", "एज"],
    },
    "brave": {
        "display_name": "Brave",
        "process_names": ["brave.exe"],
        "aliases": ["brave", "brave browser", "ब्रेव"],
    },
    "firefox": {
        "display_name": "Mozilla Firefox",
        "process_names": ["firefox.exe"],
        "aliases": ["firefox", "mozilla firefox", "फायरफॉक्स"],
    },
}

UNSAVED_TAB_MARKERS = ("*", "●", "unsaved", "draft", "compose", "editing")


class BrowserTabBackend(Protocol):
    def list_browser_windows(self, browser_id: Optional[str] = None) -> List[dict]:
        ...

    def get_foreground_browser(self) -> Optional[dict]:
        ...

    def focus_window(self, hwnd: int) -> bool:
        ...

    def list_observable_tabs(self, hwnd: int) -> dict:
        ...

    def select_observable_tab(self, hwnd: int, index: int) -> bool:
        ...

    def send_hotkey(self, hwnd: int, keys: List[str]) -> bool:
        ...


class Win32BrowserTabBackend:
    """Real Windows browser window & UIA TabItem inspector (read-only UIA, no profile/cookie scraping)."""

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

    def list_browser_windows(self, browser_id: Optional[str] = None) -> List[dict]:
        if os.name != "nt":
            return []
        import win32gui
        import win32process

        pid_names = self._pid_map()
        fg = int(win32gui.GetForegroundWindow() or 0)
        targets = (
            {browser_id: BROWSER_DEFINITIONS[browser_id]}
            if browser_id and browser_id in BROWSER_DEFINITIONS
            else BROWSER_DEFINITIONS
        )
        proc_to_browser: Dict[str, str] = {}
        for bid, meta in targets.items():
            for pname in meta["process_names"]:
                proc_to_browser[pname.lower()] = bid

        wins: List[dict] = []

        def _cb(hwnd: int, _extra: object) -> bool:
            if not win32gui.IsWindowVisible(hwnd):
                return True
            title = (win32gui.GetWindowText(hwnd) or "").strip()
            if not title:
                return True
            cls = win32gui.GetClassName(hwnd) or ""
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            pname = pid_names.get(int(pid), "")
            if is_blocked_window(title, pname, cls):
                return True
            bid = proc_to_browser.get(pname.lower())
            if not bid:
                return True
            wins.append({
                "hwnd": int(hwnd),
                "pid": int(pid),
                "browser": bid,
                "display_name": BROWSER_DEFINITIONS[bid]["display_name"],
                "process_name": pname,
                "title": title,
                "foreground": int(hwnd) == fg,
                "minimized": bool(win32gui.IsIconic(hwnd)),
            })
            return True

        win32gui.EnumWindows(_cb, None)
        wins.sort(key=lambda w: (not w["foreground"], w["minimized"]))
        return wins

    def get_foreground_browser(self) -> Optional[dict]:
        wins = self.list_browser_windows()
        return next((w for w in wins if w.get("foreground")), None)

    def focus_window(self, hwnd: int) -> bool:
        return bring_hwnd_to_foreground(hwnd)

    def close_window_gracefully(self, hwnd: int) -> bool:
        if os.name != "nt":
            return False
        try:
            import win32con
            import win32gui

            if not win32gui.IsWindow(int(hwnd)):
                return False
            win32gui.PostMessage(int(hwnd), win32con.WM_CLOSE, 0, 0)
            return True
        except Exception:
            return False

    def set_window_state(self, hwnd: int, state: str) -> bool:
        if os.name != "nt":
            return False
        try:
            import win32con
            import win32gui

            if not win32gui.IsWindow(int(hwnd)):
                return False
            if state == "minimize":
                win32gui.ShowWindow(int(hwnd), win32con.SW_MINIMIZE)
                return bool(win32gui.IsIconic(int(hwnd)))
            if state == "maximize":
                win32gui.ShowWindow(int(hwnd), win32con.SW_MAXIMIZE)
                return True
            if state == "restore":
                win32gui.ShowWindow(int(hwnd), win32con.SW_RESTORE)
                return True
            return False
        except Exception:
            return False

    def move_window(self, hwnd: int, x: int, y: int, width: int, height: int) -> bool:
        if os.name != "nt":
            return False
        try:
            import win32con
            import win32gui

            if not win32gui.IsWindow(int(hwnd)):
                return False
            win32gui.ShowWindow(int(hwnd), win32con.SW_RESTORE)
            win32gui.MoveWindow(int(hwnd), int(x), int(y), int(width), int(height), True)
            return True
        except Exception:
            return False

    def get_work_area(self, hwnd: int) -> tuple[int, int, int, int]:
        if os.name == "nt":
            try:
                import win32api

                hmon = win32api.MonitorFromWindow(int(hwnd), 2)
                info = win32api.GetMonitorInfo(hmon)
                wa = info.get("Work")
                if wa and len(wa) == 4:
                    return (int(wa[0]), int(wa[1]), int(wa[2]), int(wa[3]))
            except Exception:
                pass
        return (0, 0, 1920, 1032)

    def list_observable_tabs(self, hwnd: int) -> dict:
        if os.name != "nt":
            return {"observable": False, "tabs": [], "reason": "non_windows"}
        try:
            from pywinauto import Desktop  # type: ignore

            win = Desktop(backend="uia").window(handle=int(hwnd))
            tab_items = win.descendants(control_type="TabItem")
            tabs = []
            for idx, item in enumerate(tab_items[:32], start=1):
                name = str(item.window_text() or "").strip()
                selected = False
                try:
                    selected = bool(item.is_selected())
                except Exception:
                    pass
                tabs.append({"index": idx, "title": name or f"Tab {idx}", "active": selected})
            return {"observable": len(tabs) > 0, "tabs": tabs}
        except Exception:
            return {"observable": False, "tabs": [], "reason": "uia_unavailable"}

    def select_observable_tab(self, hwnd: int, index: int) -> bool:
        if os.name != "nt":
            return False
        try:
            from pywinauto import Desktop  # type: ignore

            win = Desktop(backend="uia").window(handle=int(hwnd))
            tab_items = win.descendants(control_type="TabItem")
            if index < 1 or index > len(tab_items):
                return False
            tab_items[index - 1].select()
            return True
        except Exception:
            return False

    def send_hotkey(self, hwnd: int, keys: List[str]) -> bool:
        if os.name != "nt":
            return False
        try:
            import ctypes
            import win32gui

            if int(win32gui.GetForegroundWindow() or 0) != int(hwnd):
                if not bring_hwnd_to_foreground(int(hwnd)):
                    return False
                time.sleep(0.05)

            VK_MAP = {
                "ctrl": 0x11,
                "shift": 0x10,
                "alt": 0x12,
                "tab": 0x09,
                "enter": 0x0D,
                "esc": 0x1B,
                "left": 0x25,
                "right": 0x27,
                "home": 0x24,
                "end": 0x23,
                "page_up": 0x21,
                "page_down": 0x22,
                "f5": 0x74,
                "f11": 0x7A,
                "plus": 0xBB,
                "minus": 0xBD,
                "r": 0x52,
                "f": 0x46,
                "t": 0x54,
                "w": 0x57,
                "0": 0x30,
                **{str(i): 0x30 + i for i in range(1, 9)},
            }
            codes = [VK_MAP[k.lower()] for k in keys if k.lower() in VK_MAP]
            if len(codes) != len(keys):
                return False
            user32 = ctypes.windll.user32
            for code in codes:
                user32.keybd_event(code, 0, 0, 0)
            for code in reversed(codes):
                user32.keybd_event(code, 0, 2, 0)
            return True
        except Exception:
            return False

    def send_find_text(self, hwnd: int, query: str) -> bool:
        if os.name != "nt":
            return False
        clean = " ".join(str(query or "").split())[:80]
        if not clean:
            return False
        if not self.send_hotkey(hwnd, ["ctrl", "f"]):
            return False
        time.sleep(0.08)
        try:
            from .keyboard_controller import send_unicode_text

            send_unicode_text(clean)
            return True
        except Exception:
            return False


def normalize_browser_id(raw_browser: Optional[str]) -> Optional[str]:
    if not raw_browser or not isinstance(raw_browser, str):
        return None
    cleaned = " ".join(raw_browser.strip().lower().split())
    if cleaned in BROWSER_DEFINITIONS:
        return cleaned
    for bid, meta in BROWSER_DEFINITIONS.items():
        if cleaned in meta["aliases"] or cleaned == meta["display_name"].lower():
            return bid
    return None


class BrowserManager:
    def __init__(
        self,
        url_opener: Optional[Callable[[str], bool]] = None,
        detect_browsers_fn: Optional[Callable[[], Dict[str, Optional[str]]]] = None,
        launch_browser_fn: Optional[Callable[[str, str], Optional[int]]] = None,
        tab_backend: Optional[BrowserTabBackend] = None,
        catalog: Optional[WebsiteCatalog] = None,
        extension_bridge: Optional[BrowserExtensionBridge] = None,
        window_manager: Optional[WindowManager] = None,
    ) -> None:
        self._open_url = url_opener or webbrowser.open
        self._detect_browsers_fn = detect_browsers_fn or (
            lambda: {
                k: v
                for k, v in _detect_builtin_targets().items()
                if k in BROWSER_DEFINITIONS
            }
        )
        self._launch_browser_fn = launch_browser_fn or self._default_launch_browser
        self._tab_backend: BrowserTabBackend = tab_backend or Win32BrowserTabBackend()
        self._catalog = catalog or WebsiteCatalog()
        self._ext = extension_bridge or BrowserExtensionBridge(start_server=False)
        self._window_manager = window_manager

    @staticmethod
    def _default_launch_browser(exe_path: str, url: Optional[str] = None) -> Optional[int]:
        cmd = [exe_path, url] if url else [exe_path]
        proc = subprocess.Popen(cmd, close_fds=True)
        return proc.pid

    def detect_installed_browsers(self) -> dict:
        detected = self._detect_browsers_fn()
        default_bid = self._catalog.get_default_browser()
        ext_status = self._ext.get_status()
        running_wins = self._tab_backend.list_browser_windows()
        running_bids = {w["browser"] for w in running_wins}
        browsers = []
        for bid in BROWSER_PRIORITY:
            meta = BROWSER_DEFINITIONS[bid]
            exe = detected.get(bid)
            browsers.append({
                "id": bid,
                "name": meta["display_name"],
                "installed": bool(exe),
                "default": default_bid == bid,
                "running": bid in running_bids,
                "extensionConnected": bool(ext_status["connected"] and ext_status["browser"] == bid),
                "capability": (
                    "extension_and_uia"
                    if exe and ext_status["connected"] and ext_status["browser"] == bid
                    else ("launch_and_uia_tabs" if exe else "not_installed")
                ),
            })
        return {
            "ok": True,
            "default_browser": default_bid,
            "integration_mode": ext_status["mode"],
            "extension_connected": ext_status["connected"],
            "browsers": browsers,
        }

    def set_default_browser(self, browser_id: Optional[str]) -> dict:
        if browser_id is None or str(browser_id).strip().lower() in {"", "auto", "none"}:
            return self._catalog.set_default_browser(None)
        bid = normalize_browser_id(browser_id)
        if not bid:
            raise ValueError(f"Unsupported browser '{browser_id}'.")
        return self._catalog.set_default_browser(bid)

    def _pick_target_browser_id(self, requested: Optional[str] = None) -> tuple[Optional[str], Optional[dict]]:
        if requested:
            bid = normalize_browser_id(requested)
            if not bid:
                raise PermissionError(f"Unsupported or unknown browser '{requested}'.")
            return bid, None
        installed_map = self._detect_browsers_fn()
        default_bid = self._catalog.get_default_browser()
        if default_bid and installed_map.get(default_bid):
            return default_bid, None
        for bid in BROWSER_PRIORITY:
            if installed_map.get(bid):
                return bid, None
        return None, {
            "ok": False,
            "status": "no_browser_installed",
            "verified": False,
            "error": "Chrome, Edge, Brave ya Firefox mein se koi supported browser installed nahi mila.",
        }

    def open_browser(self, browser: Optional[str] = None) -> dict:
        bid, err = self._pick_target_browser_id(browser)
        if err:
            return err
        assert bid is not None
        display_name = BROWSER_DEFINITIONS[bid]["display_name"]
        installed_map = self._detect_browsers_fn()
        exe_path = installed_map.get(bid)
        if not exe_path:
            return {
                "ok": False,
                "status": "browser_not_installed",
                "verified": False,
                "browser": bid,
                "display_name": display_name,
                "error": f"{display_name} is device par installed nahi hai.",
            }

        existing = self._tab_backend.list_browser_windows(bid)
        if existing:
            focused = bool(self._tab_backend.focus_window(int(existing[0]["hwnd"])))
            return {
                "ok": focused,
                "status": "focused" if focused else "focus_failed",
                "action": "browser_focused",
                "browser": bid,
                "display_name": display_name,
                "verified": focused,
                "message": (
                    f"{display_name} pehle se khula tha — window saamne la di hai."
                    if focused
                    else f"{display_name} window ko focus nahi mil paaya."
                ),
            }

        pid = self._launch_browser_fn(exe_path, None)
        return {
            "ok": True,
            "status": "launch_requested",
            "action": "browser_launched",
            "browser": bid,
            "display_name": display_name,
            "launched": True,
            "pid": pid,
            "verified": False,
            "message": f"{display_name} kholne ki request bhej di hai.",
        }

    def close_browser_window(
        self,
        browser: Optional[str] = None,
        *,
        confirmed_unsaved: bool = False,
    ) -> dict:
        bid = normalize_browser_id(browser) if browser else None
        if browser and not bid:
            raise PermissionError(f"Unsupported browser '{browser}'.")

        wins = self._tab_backend.list_browser_windows(bid) if bid else self._tab_backend.list_browser_windows()
        if not wins:
            label = BROWSER_DEFINITIONS[bid]["display_name"] if bid else "Browser"
            return {
                "ok": True,
                "status": "already_closed",
                "verified": True,
                "browser": bid,
                "message": f"{label} ki koi open window nahi mili.",
            }

        target_win = wins[0]
        hwnd = int(target_win["hwnd"])
        wbid = target_win["browser"]
        dname = target_win.get("display_name") or BROWSER_DEFINITIONS[wbid]["display_name"]
        tabs_info = self._tab_backend.list_observable_tabs(hwnd)
        tabs = tabs_info.get("tabs", [])
        dirty = any(
            any(m in str(t.get("title") or "").lower() for m in UNSAVED_TAB_MARKERS)
            for t in tabs
        ) or any(m in str(target_win.get("title") or "").lower() for m in UNSAVED_TAB_MARKERS)

        if not confirmed_unsaved and (dirty or len(tabs) > 1):
            return {
                "ok": False,
                "needs_confirmation": True,
                "status": "unsaved_or_multitab_risk",
                "verified": False,
                "browser": wbid,
                "display_name": dname,
                "tab_count": len(tabs),
                "message": (
                    f"{dname} mein unsaved kaam ya {len(tabs)} tabs khule hain — poori window band karne se pehle confirm kijiye."
                    if len(tabs) > 1
                    else f"{dname} mein unsaved kaam lag raha hai — band karne se pehle confirm kijiye."
                ),
            }

        closed = False
        if hasattr(self._tab_backend, "close_window_gracefully"):
            closed = bool(self._tab_backend.close_window_gracefully(hwnd))
        else:
            closed = bool(self._tab_backend.send_hotkey(hwnd, ["ctrl", "shift", "w"]))

        return {
            "ok": closed,
            "action": "close_browser_window",
            "status": "requested" if closed else "failed",
            "verified": False,
            "browser": wbid,
            "display_name": dname,
            "message": f"{dname} window band karne ki request bhej di hai." if closed else f"{dname} band nahi ho paaya.",
        }

    def open_website(self, url: str, browser: Optional[str] = None) -> dict:
        resolved = self._catalog.resolve_destination(url)
        if not resolved.get("ok"):
            return {
                "ok": False,
                "status": resolved.get("status", "unfamiliar_domain"),
                "verified": False,
                "error": resolved.get("error", "Website verified catalog mein nahi mili."),
            }

        safe_url = validate_safe_url(str(resolved["url"]))
        site_name = str(resolved.get("name") or safe_url)
        if browser == "default":
            # Use Windows' URL association; ignore Naina's preferred browser and open tabs in other browsers.
            opened = bool(self._open_url(safe_url))
            return {
                "ok": opened, "status": "launch_requested" if opened else "failed",
                "browser": "default", "url": safe_url, "launched": opened, "page_load_verified": False,
                "message": "Windows ke default browser ko request bhej di hai." if opened else
                           "Default browser ko request nahi bhej paayi.",
            }
        default_bid = self._catalog.get_default_browser()

        if not browser and not default_bid:
            # Check running browsers for an existing matching tab first to avoid duplicates!
            reused = self._try_reuse_existing_tab(safe_url, browser_id=None)
            if reused is not None:
                return reused
            opened = bool(self._open_url(safe_url))
            return {
                "ok": opened,
                "status": "launch_requested" if opened else "failed",
                "action": "website_opened",
                "site_name": site_name,
                "official_verified": bool(resolved.get("official_verified")),
                "url": safe_url,
                "launched": opened,
                "page_load_verified": False,
            }

        bid = normalize_browser_id(browser) if browser else default_bid
        if browser and not bid:
            raise PermissionError(f"Unsupported or unknown browser '{browser}'.")
        assert bid is not None

        display_name = BROWSER_DEFINITIONS[bid]["display_name"]
        installed_map = self._detect_browsers_fn()
        exe_path = installed_map.get(bid)
        if not exe_path:
            # NEVER silently launch default browser when user explicitly asked for Chrome/Edge/Brave/Firefox!
            return {
                "ok": False,
                "status": "browser_not_installed",
                "verified": False,
                "browser": bid,
                "display_name": display_name,
                "url": safe_url,
                "error": f"{display_name} is device par installed nahi hai.",
            }

        reused = self._try_reuse_existing_tab(safe_url, browser_id=bid)
        if reused is not None:
            return reused

        pid = self._launch_browser_fn(exe_path, safe_url)
        return {
            "ok": True,
            "status": "launch_requested",
            "action": "website_opened_in_browser",
            "browser": bid,
            "display_name": display_name,
            "site_name": site_name,
            "official_verified": bool(resolved.get("official_verified")),
            "url": safe_url,
            "launched": True,
            "pid": pid,
            "reused_tab": False,
            "page_load_verified": False,
            "message": f"{display_name} mein {site_name} kholne ki request bhej di hai.",
        }

    def _try_reuse_existing_tab(self, safe_url: str, browser_id: Optional[str]) -> Optional[dict]:
        host = (urlparse(safe_url).hostname or "").lower().replace("www.", "")
        keyword = host.split(".")[0] if host else ""
        if "whatsapp" in safe_url.lower():
            keyword = "whatsapp"
        if not keyword:
            return None

        # 1. Check extension tabs if connected
        if self._ext.is_connected():
            ext_st = self._ext.get_status()
            if not browser_id or ext_st.get("browser") == browser_id:
                for tab in self._ext.get_tabs():
                    t_url = str(tab.get("url") or "").lower()
                    t_title = str(tab.get("title") or "").lower()
                    if host in t_url or keyword in t_title:
                        res = self._ext.send_command("select_tab", {"tabId": tab.get("id")})
                        if res.get("ok"):
                            ebid = ext_st.get("browser") or "chrome"
                            dname = BROWSER_DEFINITIONS.get(ebid, {}).get("display_name", ebid)
                            return {
                                "ok": True,
                                "status": "tab_reused",
                                "action": "browser_tab_reused",
                                "browser": ebid,
                                "display_name": dname,
                                "url": safe_url,
                                "reused_tab": True,
                                "tab_index": tab.get("index"),
                                "tab_title": tab.get("title"),
                                "page_load_verified": True,
                                "verified": True,
                                "message": f"{dname} mein pehle se khula {tab.get('title') or keyword} tab active kiya gaya hai.",
                            }

        # 2. Fall back to UIA TabItem scan
        existing_wins = self._tab_backend.list_browser_windows(browser_id)
        for win in existing_wins:
            hwnd = int(win["hwnd"])
            bid = win["browser"]
            dname = win.get("display_name") or BROWSER_DEFINITIONS[bid]["display_name"]
            tabs_info = self._tab_backend.list_observable_tabs(hwnd)
            if tabs_info.get("observable"):
                for tab in tabs_info.get("tabs", []):
                    t_title = str(tab.get("title") or "").lower()
                    if keyword in t_title:
                        focused = bool(self._tab_backend.focus_window(hwnd))
                        selected = bool(self._tab_backend.select_observable_tab(hwnd, int(tab["index"])))
                        return {
                            "ok": bool(focused or selected),
                            "status": "tab_reused",
                            "action": "browser_tab_reused",
                            "browser": bid,
                            "display_name": dname,
                            "url": safe_url,
                            "reused_tab": True,
                            "tab_index": int(tab["index"]),
                            "tab_title": tab.get("title"),
                            "page_load_verified": False,
                            "verified": bool(focused and selected),
                            "message": f"{dname} mein pehle se khula {tab.get('title') or keyword} tab active kiya gaya hai.",
                        }
        return None

    def _resolve_target_browser_window(self, browser: Optional[str] = None) -> tuple[Optional[dict], Optional[dict]]:
        requested_bid = normalize_browser_id(browser) if browser else None
        if browser and not requested_bid:
            raise PermissionError(f"Unsupported browser '{browser}'.")

        fg = self._tab_backend.get_foreground_browser()
        target_win = fg

        if requested_bid:
            if not fg or fg.get("browser") != requested_bid:
                candidates = self._tab_backend.list_browser_windows(requested_bid)
                if not candidates:
                    dname = BROWSER_DEFINITIONS[requested_bid]["display_name"]
                    return None, {
                        "ok": False,
                        "status": "browser_not_running",
                        "verified": False,
                        "browser": requested_bid,
                        "display_name": dname,
                        "error": f"{dname} window abhi khuli nahi hai. Pehle {dname} kholne ke liye bolein.",
                    }
                if not self._tab_backend.focus_window(int(candidates[0]["hwnd"])):
                    return None, {
                        "ok": False,
                        "status": "wrong_foreground",
                        "verified": False,
                        "browser": requested_bid,
                        "error": f"{candidates[0]['display_name']} window ko foreground focus nahi mil paaya — uspe click karke dobara bolein.",
                    }
                target_win = candidates[0]

        if not target_win:
            return None, {
                "ok": False,
                "status": "wrong_foreground",
                "verified": False,
                "error": "Abhi koi supported browser (Chrome, Edge, Brave, Firefox) foreground mein nahi hai. Pehle browser window samne laayein.",
            }
        return target_win, None

    def browser_tab_action(
        self,
        action: str,
        *,
        browser: Optional[str] = None,
        tab_index: Optional[int] = None,
        target_title: Optional[str] = None,
        confirmed_unsaved: bool = False,
    ) -> dict:
        valid_actions = {
            "new_tab",
            "next_tab",
            "prev_tab",
            "select_tab",
            "select_tab_by_title",
            "focus_matching_tab",
            "close_tab",
            "reopen_closed_tab",
            "list_tabs_summary",
            "detect_duplicate_tabs",
            "clarify_both",
        }
        if action not in valid_actions:
            raise ValueError(f"Unsupported browser tab action: '{action}'.")

        target_win, err = self._resolve_target_browser_window(browser)
        if err:
            return err
        assert target_win is not None

        hwnd = int(target_win["hwnd"])
        bid = target_win["browser"]
        dname = target_win.get("display_name") or BROWSER_DEFINITIONS[bid]["display_name"]
        tabs_info = self._tab_backend.list_observable_tabs(hwnd)
        tabs = tabs_info.get("tabs", [])

        if action == "list_tabs_summary":
            if not tabs_info.get("observable"):
                return {
                    "ok": False,
                    "status": "uia_unavailable",
                    "verified": False,
                    "browser": bid,
                    "display_name": dname,
                    "error": f"{dname} ke tabs abhi read nahi ho paaye. Browser window ko active/visible rakhein.",
                }
            return {
                "ok": True,
                "action": "list_tabs_summary",
                "status": "ok",
                "verified": True,
                "browser": bid,
                "display_name": dname,
                "count": len(tabs),
                "tabs": [{"index": t["index"], "title": t["title"], "active": bool(t.get("active"))} for t in tabs],
            }

        if action == "detect_duplicate_tabs":
            if not tabs_info.get("observable"):
                return {
                    "ok": False,
                    "status": "uia_unavailable",
                    "verified": False,
                    "browser": bid,
                    "display_name": dname,
                    "error": f"{dname} ke tabs readable nahi hain isliye duplicate tabs check nahi ho paaye.",
                }
            seen: Dict[str, List[dict]] = {}
            for t in tabs:
                norm = " ".join(str(t.get("title") or "").strip().lower().split())
                if norm:
                    seen.setdefault(norm, []).append(t)
            duplicates = [
                {"title": grp[0]["title"], "count": len(grp), "indices": [g["index"] for g in grp]}
                for grp in seen.values()
                if len(grp) > 1
            ]
            return {
                "ok": True,
                "action": "detect_duplicate_tabs",
                "status": "completed",
                "verified": True,
                "browser": bid,
                "display_name": dname,
                "duplicate_groups": duplicates,
                "duplicate_count": sum(d["count"] - 1 for d in duplicates),
                "message": (
                    f"{dname} mein {len(duplicates)} duplicate tab group mile."
                    if duplicates
                    else f"{dname} mein koi duplicate tab nahi mila."
                ),
            }

        if action in {"select_tab_by_title", "focus_matching_tab"}:
            needle = " ".join(str(target_title or "").strip().lower().split())
            if not needle:
                raise ValueError("target_title is required.")
            if not tabs_info.get("observable"):
                return {
                    "ok": False,
                    "status": "uia_unavailable",
                    "verified": False,
                    "browser": bid,
                    "display_name": dname,
                    "error": f"{dname} ke tab titles abhi read nahi ho rahe.",
                }
            matches = [t for t in tabs if needle in str(t.get("title") or "").lower()]
            if not matches:
                return {
                    "ok": False,
                    "status": "tab_not_found",
                    "verified": False,
                    "browser": bid,
                    "display_name": dname,
                    "error": f"'{target_title}' naam ka koi tab {dname} mein nahi mila.",
                }
            if len(matches) > 1 and action == "select_tab_by_title":
                return {
                    "ok": True,
                    "status": "needs_user_choice",
                    "needs_user_choice": True,
                    "verified": False,
                    "browser": bid,
                    "display_name": dname,
                    "candidates": matches,
                    "message": f"'{target_title}' se match karte {len(matches)} tabs khule hain — kaunsa select karun?",
                }
            chosen = matches[0]
            focused = bool(self._tab_backend.focus_window(hwnd))
            selected = bool(self._tab_backend.select_observable_tab(hwnd, int(chosen["index"])))
            return {
                "ok": bool(selected),
                "action": action,
                "status": "completed" if selected else "failed",
                "verified": bool(focused and selected),
                "browser": bid,
                "display_name": dname,
                "tab_index": int(chosen["index"]),
                "tab_title": chosen["title"],
                "message": f"{dname} mein '{chosen['title']}' tab active kar diya gaya hai." if selected else "Tab select nahi ho paaya.",
            }

        if action == "clarify_both":
            return {
                "ok": True,
                "status": "needs_user_choice",
                "needs_user_choice": True,
                "verified": False,
                "action": "choose_two_tab_layout",
                "browser": bid,
                "display_name": dname,
                "tab_count": len(tabs),
                "choices": ["side_by_side_windows", "switch_tabs"],
                "message": "Kya aap dono tabs ko alag side-by-side windows mein kholna chahte ho ya tabs ke beech switch karun?",
            }

        if action == "new_tab":
            sent = bool(self._tab_backend.send_hotkey(hwnd, ["ctrl", "t"]))
            after = self._tab_backend.list_observable_tabs(hwnd)
            verified_count = (
                len(after.get("tabs", [])) > len(tabs)
                if tabs_info.get("observable") and after.get("observable")
                else False
            )
            return {
                "ok": sent,
                "action": "new_tab",
                "status": "completed" if verified_count else ("requested" if sent else "failed"),
                "verified": verified_count,
                "browser": bid,
                "display_name": dname,
                "message": (
                    f"{dname} mein naya tab khul gaya."
                    if verified_count
                    else f"{dname} ko naya tab kholne ki command bhej di hai."
                ),
            }

        if action == "next_tab":
            sent = bool(self._tab_backend.send_hotkey(hwnd, ["ctrl", "tab"]))
            return {
                "ok": sent,
                "action": "next_tab",
                "status": "requested" if sent else "failed",
                "verified": False,
                "browser": bid,
                "display_name": dname,
                "message": f"{dname} mein agle tab par switch kiya." if sent else f"{dname} tab switch nahi hua.",
            }

        if action == "prev_tab":
            sent = bool(self._tab_backend.send_hotkey(hwnd, ["ctrl", "shift", "tab"]))
            return {
                "ok": sent,
                "action": "prev_tab",
                "status": "requested" if sent else "failed",
                "verified": False,
                "browser": bid,
                "display_name": dname,
                "message": f"{dname} mein pichhle tab par switch kiya." if sent else f"{dname} tab switch nahi hua.",
            }

        if action == "reopen_closed_tab":
            sent = bool(self._tab_backend.send_hotkey(hwnd, ["ctrl", "shift", "t"]))
            return {
                "ok": sent,
                "action": "reopen_closed_tab",
                "status": "requested" if sent else "failed",
                "verified": False,
                "browser": bid,
                "display_name": dname,
                "message": f"{dname} mein aakhri band tab wapas kholne ki koshish ki." if sent else f"{dname} command failed.",
            }

        if action == "select_tab":
            idx = int(tab_index or 0)
            if idx < 1 or idx > 9:
                raise ValueError("Tab index must be between 1 and 9.")
            if tabs_info.get("observable"):
                if idx > len(tabs):
                    return {
                        "ok": False,
                        "status": "tab_index_out_of_range",
                        "verified": False,
                        "browser": bid,
                        "error": f"{dname} mein abhi sirf {len(tabs)} tabs visible hain.",
                    }
                if self._tab_backend.select_observable_tab(hwnd, idx):
                    return {
                        "ok": True,
                        "action": "select_tab",
                        "status": "completed",
                        "verified": True,
                        "browser": bid,
                        "display_name": dname,
                        "tab_index": idx,
                        "tab_title": tabs[idx - 1]["title"],
                    }
            if idx <= 8:
                sent = bool(self._tab_backend.send_hotkey(hwnd, ["ctrl", str(idx)]))
                return {
                    "ok": sent,
                    "action": "select_tab",
                    "status": "requested" if sent else "failed",
                    "verified": False,
                    "browser": bid,
                    "display_name": dname,
                    "tab_index": idx,
                }
            return {
                "ok": False,
                "status": "uia_unavailable",
                "verified": False,
                "browser": bid,
                "error": f"{dname} tab #{idx} verify nahi ho sakta jab tak tabs accessible na hon.",
            }

        if action == "close_tab":
            active_tab = next((t for t in tabs if t.get("active")), None)
            if target_title and tabs_info.get("observable"):
                matches = [t for t in tabs if target_title.lower() in str(t.get("title") or "").lower()]
                if not matches:
                    return {
                        "ok": False,
                        "status": "tab_not_found",
                        "verified": False,
                        "browser": bid,
                        "error": f"'{target_title}' naam ka tab {dname} mein nahi mila.",
                    }
                if len(matches) > 1:
                    return {
                        "ok": True,
                        "status": "needs_user_choice",
                        "needs_user_choice": True,
                        "verified": False,
                        "browser": bid,
                        "candidates": matches,
                        "message": f"'{target_title}' ke {len(matches)} tabs khule hain — kaunsa band karna hai?",
                    }
                active_tab = matches[0]

            tab_title_check = str((active_tab or {}).get("title") or target_win.get("title") or "").lower()
            if not confirmed_unsaved and any(m in tab_title_check for m in UNSAVED_TAB_MARKERS):
                return {
                    "ok": False,
                    "needs_confirmation": True,
                    "status": "unsaved_tab_risk",
                    "verified": False,
                    "browser": bid,
                    "display_name": dname,
                    "tab_title": (active_tab or {}).get("title") or target_win.get("title"),
                    "message": "Is tab mein unsaved kaam lag raha hai. Close karne se pehle confirm kijiye.",
                }

            if active_tab and tabs_info.get("observable") and not active_tab.get("active"):
                self._tab_backend.select_observable_tab(hwnd, int(active_tab["index"]))
                time.sleep(0.05)

            sent = bool(self._tab_backend.send_hotkey(hwnd, ["ctrl", "w"]))
            return {
                "ok": sent,
                "action": "close_tab",
                "status": "requested" if sent else "failed",
                "verified": False,
                "browser": bid,
                "display_name": dname,
                "tab_title": (active_tab or {}).get("title") or "",
            }

        raise ValueError(f"Unhandled tab action '{action}'.")

    def browser_page_action(
        self,
        action: str,
        *,
        query: Optional[str] = None,
        browser: Optional[str] = None,
    ) -> dict:
        hotkey_map = {
            "refresh": ["ctrl", "r"],
            "back": ["alt", "left"],
            "forward": ["alt", "right"],
            "scroll_up": ["page_up"],
            "scroll_down": ["page_down"],
            "scroll_top": ["ctrl", "home"],
            "scroll_bottom": ["ctrl", "end"],
            "zoom_in": ["ctrl", "plus"],
            "zoom_out": ["ctrl", "minus"],
            "zoom_reset": ["ctrl", "0"],
            "fullscreen": ["f11"],
        }
        if action != "find_text" and action not in hotkey_map:
            raise ValueError(f"Unsupported browser page action: '{action}'.")

        target_win, err = self._resolve_target_browser_window(browser)
        if err:
            return err
        assert target_win is not None

        hwnd = int(target_win["hwnd"])
        bid = target_win["browser"]
        dname = target_win.get("display_name") or BROWSER_DEFINITIONS[bid]["display_name"]

        if action == "find_text":
            clean_q = " ".join(str(query or "").split())[:80]
            if not clean_q:
                raise ValueError("Search text is required for find_text.")
            ok = bool(
                hasattr(self._tab_backend, "send_find_text")
                and self._tab_backend.send_find_text(hwnd, clean_q)
            )
            return {
                "ok": ok,
                "action": "find_text",
                "status": "requested" if ok else "failed",
                "verified": False,
                "browser": bid,
                "display_name": dname,
                "query": clean_q,
                "message": f"{dname} page par '{clean_q}' search box open kiya." if ok else f"{dname} find failed.",
            }

        sent = bool(self._tab_backend.send_hotkey(hwnd, hotkey_map[action]))
        return {
            "ok": sent,
            "action": action,
            "status": "requested" if sent else "failed",
            "verified": False,
            "browser": bid,
            "display_name": dname,
            "message": f"{dname} mein {action.replace('_', ' ')} command bhej di hai." if sent else f"{dname} action failed.",
        }

    def browser_window_action(
        self,
        action: str,
        *,
        browser: Optional[str] = None,
        other_app: Optional[str] = None,
    ) -> dict:
        valid = {"minimize", "maximize", "restore", "move_left", "move_right", "move_center", "side_by_side"}
        if action not in valid:
            raise ValueError(f"Unsupported browser window action: '{action}'.")

        if action == "side_by_side":
            left_win, err = self._resolve_target_browser_window(browser)
            if err:
                return err
            assert left_win is not None
            left_hwnd = int(left_win["hwnd"])
            wa_l, wa_t, wa_r, wa_b = self._tab_backend.get_work_area(left_hwnd)  # type: ignore[attr-defined]
            total_w = max(600, wa_r - wa_l)
            total_h = max(400, wa_b - wa_t)
            half_w = total_w // 2

            right_hwnd: Optional[int] = None
            right_label = other_app or "second window"
            if other_app:
                other_bid = normalize_browser_id(other_app)
                if other_bid:
                    cands = [w for w in self._tab_backend.list_browser_windows(other_bid) if int(w["hwnd"]) != left_hwnd]
                    if cands:
                        right_hwnd = int(cands[0]["hwnd"])
                        right_label = cands[0]["display_name"]
                elif self._window_manager is not None:
                    try:
                        matched = self._window_manager.list_eligible_windows(other_app)
                        if matched:
                            right_hwnd = int(matched[0].hwnd)
                            right_label = matched[0].display_name
                    except Exception:
                        pass
            else:
                all_b = [w for w in self._tab_backend.list_browser_windows() if int(w["hwnd"]) != left_hwnd]
                if all_b:
                    right_hwnd = int(all_b[0]["hwnd"])
                    right_label = all_b[0]["display_name"]

            if right_hwnd is None:
                return {
                    "ok": False,
                    "status": "second_window_missing",
                    "verified": False,
                    "error": f"Side-by-side rakhne ke liye {right_label} ki open window nahi mili.",
                }

            ok_l = bool(self._tab_backend.move_window(left_hwnd, wa_l, wa_t, half_w, total_h))  # type: ignore[attr-defined]
            ok_r = bool(self._tab_backend.move_window(right_hwnd, wa_l + half_w, wa_t, total_w - half_w, total_h))  # type: ignore[attr-defined]
            return {
                "ok": bool(ok_l and ok_r),
                "action": "side_by_side",
                "status": "completed" if (ok_l and ok_r) else "failed",
                "verified": bool(ok_l and ok_r),
                "left": left_win["display_name"],
                "right": right_label,
                "message": f"{left_win['display_name']} aur {right_label} side-by-side arrange kar diye gaye hain." if (ok_l and ok_r) else "Side-by-side arrangement fail hua.",
            }

        target_win, err = self._resolve_target_browser_window(browser)
        if err:
            return err
        assert target_win is not None
        hwnd = int(target_win["hwnd"])
        bid = target_win["browser"]
        dname = target_win.get("display_name") or BROWSER_DEFINITIONS[bid]["display_name"]

        if action in {"minimize", "maximize", "restore"}:
            ok = bool(self._tab_backend.set_window_state(hwnd, action))  # type: ignore[attr-defined]
            return {
                "ok": ok,
                "action": action,
                "status": "completed" if ok else "failed",
                "verified": ok,
                "browser": bid,
                "display_name": dname,
            }

        wa_l, wa_t, wa_r, wa_b = self._tab_backend.get_work_area(hwnd)  # type: ignore[attr-defined]
        total_w = max(600, wa_r - wa_l)
        total_h = max(400, wa_b - wa_t)
        half_w = total_w // 2
        if action == "move_left":
            ok = bool(self._tab_backend.move_window(hwnd, wa_l, wa_t, half_w, total_h))  # type: ignore[attr-defined]
        elif action == "move_right":
            ok = bool(self._tab_backend.move_window(hwnd, wa_l + half_w, wa_t, total_w - half_w, total_h))  # type: ignore[attr-defined]
        else:
            w_cen = int(total_w * 0.78)
            h_cen = int(total_h * 0.84)
            ok = bool(self._tab_backend.move_window(hwnd, wa_l + (total_w - w_cen) // 2, wa_t + (total_h - h_cen) // 2, w_cen, h_cen))  # type: ignore[attr-defined]
        return {
            "ok": ok,
            "action": action,
            "status": "completed" if ok else "failed",
            "verified": ok,
            "browser": bid,
            "display_name": dname,
        }

    def search_google(self, query: str) -> dict:
        if not isinstance(query, str) or not query.strip():
            raise ValueError("Search query cannot be empty.")
        clean_query = " ".join(query.strip().split())
        url = f"https://www.google.com/search?q={quote_plus(clean_query)}"
        opened = bool(self._open_url(url))
        return {
            "ok": True,
            "action": "google_search_opened",
            "status": "search_page_opened_in_browser" if opened else "failed",
            "research_completed": False,
            "page_load_verified": False,
            "query": clean_query,
            "url": url,
            "launched": opened,
        }

    def search_youtube(self, query: str) -> dict:
        if not isinstance(query, str) or not query.strip():
            raise ValueError("Search query cannot be empty.")
        clean_query = " ".join(query.strip().split())
        url = f"https://www.youtube.com/results?search_query={quote_plus(clean_query)}"
        opened = bool(self._open_url(url))
        return {
            "ok": True,
            "action": "youtube_search_opened",
            "status": "search_page_opened_in_browser" if opened else "failed",
            "research_completed": False,
            "page_load_verified": False,
            "query": clean_query,
            "url": url,
            "launched": opened,
        }
