"""Comprehensive Phase 12.9 unit tests: Dynamic Windows app catalog, WhatsApp editions, named browsers & real tab control."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from agent.app_catalog import WindowsAppCatalog, is_safe_app_name_and_target
from agent.app_manager import AppManager
from agent.browser_manager import BrowserManager
from agent.browser_workspace import BrowserWorkspace
from agent.window_manager import WindowInfo, WindowManager


class FakeCatalogAdapter:
    def __init__(self, *, windows_by_app=None, launch_ok=True):
        self.windows_by_app = windows_by_app or {}
        self.launch_ok = launch_ok
        self.launched = []
        self.focused = []

    def detect_app_target(self, canonical: str):
        return f"C:\\Program Files\\Fake\\{canonical}.exe"

    def launch_app(self, canonical: str, target: str) -> dict:
        self.launched.append((canonical, target))
        if self.launch_ok:
            self.windows_by_app.setdefault(
                canonical,
                [{"hwnd": 500 + len(self.launched), "pid": 9000, "title": canonical, "class_name": "AppWin", "process": "App.exe"}],
            )
        return {"pid": 9000, "target": target}

    def list_running(self):
        out = []
        for k, wins in self.windows_by_app.items():
            if wins:
                out.append({"app": k, "display_name": k, "window_count": len(wins), "windows": [w["title"] for w in wins], "running": True})
        return out

    def _find_app_windows(self, canonical: str, process_names, title_hints=None):
        return list(self.windows_by_app.get(canonical, []))

    def focus_app(self, canonical: str, process_names, target_hwnd=None, title_hints=None) -> dict:
        self.focused.append((canonical, target_hwnd))
        wins = self.windows_by_app.get(canonical, [])
        if not wins:
            return {"ok": False, "verified": False}
        return {"ok": True, "verified": True, "action": "app_focused", "title": wins[0]["title"]}

    def close_single_window(self, canonical: str, process_names, target: dict, cancel_event=None) -> dict:
        self.windows_by_app[canonical] = []
        return {"ok": True, "verified": True, "status": "closed", "action": "app_closed", "closed_windows": 1}

    def close_app_gracefully(self, canonical: str, process_names, cancel_event=None, target_hwnd=None) -> dict:
        self.windows_by_app[canonical] = []
        return {"ok": True, "verified": True, "status": "closed", "action": "app_closed", "closed_windows": 1}


class FakeTabBackend:
    def __init__(self):
        self.windows = [
            {"hwnd": 101, "pid": 111, "browser": "chrome", "display_name": "Google Chrome", "process_name": "chrome.exe", "title": "Google Chrome", "foreground": True, "minimized": False}
        ]
        self.fg_hwnd = 101
        self.observable = True
        self.tabs_by_hwnd = {
            101: [
                {"index": 1, "title": "New Tab", "active": True},
                {"index": 2, "title": "GitHub", "active": False},
            ]
        }
        self.hotkeys = []
        self.selected_tabs = []
        self.focused = []

    def list_browser_windows(self, browser_id=None):
        if browser_id:
            return [w for w in self.windows if w["browser"] == browser_id]
        return list(self.windows)

    def get_foreground_browser(self):
        return next((w for w in self.windows if w["hwnd"] == self.fg_hwnd), None)

    def focus_window(self, hwnd: int) -> bool:
        self.focused.append(hwnd)
        self.fg_hwnd = hwnd
        for w in self.windows:
            w["foreground"] = w["hwnd"] == hwnd
        return True

    def list_observable_tabs(self, hwnd: int) -> dict:
        if not self.observable:
            return {"observable": False, "tabs": [], "reason": "uia_unavailable"}
        return {"observable": True, "tabs": list(self.tabs_by_hwnd.get(hwnd, []))}

    def select_observable_tab(self, hwnd: int, index: int) -> bool:
        self.selected_tabs.append((hwnd, index))
        tabs = self.tabs_by_hwnd.get(hwnd, [])
        if index < 1 or index > len(tabs):
            return False
        for t in tabs:
            t["active"] = t["index"] == index
        return True

    def send_hotkey(self, hwnd: int, keys) -> bool:
        self.hotkeys.append((hwnd, list(keys)))
        tabs = self.tabs_by_hwnd.setdefault(hwnd, [])
        if keys == ["ctrl", "t"]:
            tabs.append({"index": len(tabs) + 1, "title": "New Tab", "active": True})
        return True


class TestPhase129AppsAndTabs(unittest.TestCase):
    def test_catalog_security_blocks_shells_scripts_uninstallers_and_stale_targets(self):
        ok, rsn = is_safe_app_name_and_target("CMD Prompt", "exe", r"C:\Windows\System32\cmd.exe")
        self.assertFalse(ok)
        ok, _ = is_safe_app_name_and_target("Helper", "exe", r"C:\Tools\helper.ps1")
        self.assertFalse(ok)
        ok, _ = is_safe_app_name_and_target("Uninstall App", "exe", r"C:\Apps\unins000.exe")
        self.assertFalse(ok)
        ok, _ = is_safe_app_name_and_target("Arbitrary URI", "uri", "javascript:alert(1)")
        self.assertFalse(ok)

        exists_state = {"exists": True}
        cat = WindowsAppCatalog(
            detect_builtins_fn=lambda: {"chrome": r"C:\Chrome\chrome.exe"},
            discover_store_apps_fn=lambda: [
                {"name": "Command Prompt", "target_kind": "aumid", "target": "Microsoft.Cmd!App"},
                {"name": "WhatsApp Beta", "target_kind": "aumid", "target": "Synthetic.WhatsAppBeta_123!App"},
            ],
            discover_shortcuts_fn=lambda: [
                {"name": "Safe Player", "target_kind": "exe", "target": r"C:\Apps\player.exe"},
                {"name": "Bad Script", "target_kind": "exe", "target": r"C:\Apps\run.bat"},
            ],
            exists_fn=lambda p: exists_state["exists"] and str(p).lower().endswith("player.exe"),
            is_file_fn=lambda p: exists_state["exists"] and str(p).lower().endswith("player.exe"),
        )
        cat.refresh()
        names = [a["name"] for a in cat.list_public()]
        self.assertIn("WhatsApp Beta", names)
        self.assertIn("Safe Player", names)
        self.assertNotIn("Command Prompt", names)
        self.assertNotIn("Bad Script", names)

        # Target disappears before use time -> revalidate must fail closed!
        exists_state["exists"] = False
        mgr = AppManager(adapter=FakeCatalogAdapter(), catalog=cat)
        res = mgr.open_app("Safe Player")
        self.assertFalse(res["ok"])
        self.assertEqual(res["status"], "untrusted_or_missing_target")

    def test_whatsapp_editions_beta_only_stable_only_both_with_preference_and_missing_web(self):
        with tempfile.TemporaryDirectory() as td:
            pref_file = Path(td) / "prefs.json"

            # 1. Beta-only installed -> opens Beta and identifies exact app name
            cat_beta = WindowsAppCatalog(
                detect_builtins_fn=lambda: {},
                discover_store_apps_fn=lambda: [
                    {"name": "WhatsApp Beta", "target_kind": "aumid", "target": "Synth.WABeta_1!App"}
                ],
                discover_shortcuts_fn=lambda: [],
            )
            adapter_beta = FakeCatalogAdapter()
            mgr_beta = AppManager(adapter=adapter_beta, catalog=cat_beta)
            res_beta = mgr_beta.open_app("WhatsApp")
            self.assertTrue(res_beta["ok"])
            self.assertEqual(res_beta["display_name"], "WhatsApp Beta")
            self.assertEqual(adapter_beta.launched[0][1], "Synth.WABeta_1!App")

            # Focusing existing Beta window avoids duplicate launch
            res_beta_2 = mgr_beta.open_app("WhatsApp")
            self.assertTrue(res_beta_2["reused_existing"])
            self.assertEqual(len(adapter_beta.launched), 1)

            # 2. Both stable and Beta -> asks once, then remembers local preference
            cat_both = WindowsAppCatalog(
                detect_builtins_fn=lambda: {},
                discover_store_apps_fn=lambda: [
                    {"name": "WhatsApp", "target_kind": "aumid", "target": "Synth.WAStable_1!App"},
                    {"name": "WhatsApp Beta", "target_kind": "aumid", "target": "Synth.WABeta_1!App"},
                ],
                discover_shortcuts_fn=lambda: [],
                preferences_path=pref_file,
            )
            adapter_both = FakeCatalogAdapter()
            mgr_both = AppManager(adapter=adapter_both, catalog=cat_both)
            choice = mgr_both.open_app("WhatsApp")
            self.assertEqual(choice["status"], "needs_user_choice")
            self.assertEqual(len(choice["candidates"]), 2)
            beta_id = next(c["id"] for c in choice["candidates"] if "beta" in c["name"].lower())
            chosen = mgr_both.select_app_edition("whatsapp", beta_id, remember=True)
            self.assertTrue(chosen["ok"])
            self.assertEqual(chosen["display_name"], "WhatsApp Beta")

            # After reload, saved preference resolves automatically without nagging
            cat_both_reloaded = WindowsAppCatalog(
                detect_builtins_fn=lambda: {},
                discover_store_apps_fn=lambda: [
                    {"name": "WhatsApp", "target_kind": "aumid", "target": "Synth.WAStable_1!App"},
                    {"name": "WhatsApp Beta", "target_kind": "aumid", "target": "Synth.WABeta_1!App"},
                ],
                discover_shortcuts_fn=lambda: [],
                preferences_path=pref_file,
            )
            mgr_both2 = AppManager(adapter=FakeCatalogAdapter(), catalog=cat_both_reloaded)
            auto_res = mgr_both2.open_app("WhatsApp")
            self.assertTrue(auto_res["ok"])
            self.assertEqual(auto_res["display_name"], "WhatsApp Beta")

            # 3. Missing WhatsApp -> offers WhatsApp Web without installing
            cat_missing = WindowsAppCatalog(
                detect_builtins_fn=lambda: {},
                discover_store_apps_fn=lambda: [],
                discover_shortcuts_fn=lambda: [],
            )
            mgr_missing = AppManager(adapter=FakeCatalogAdapter(), catalog=cat_missing)
            miss_res = mgr_missing.open_app("WhatsApp")
            self.assertFalse(miss_res["ok"])
            self.assertEqual(miss_res["status"], "not_installed")
            self.assertEqual(miss_res["web_fallback"]["url"], "https://web.whatsapp.com/")

    def test_named_browser_launch_tab_reuse_and_foreground_tab_guards(self):
        tab_be = FakeTabBackend()
        launched = []
        default_opened = []
        bm = BrowserManager(
            url_opener=lambda u: default_opened.append(u) or True,
            detect_browsers_fn=lambda: {"chrome": r"C:\Chrome\chrome.exe", "edge": None},
            launch_browser_fn=lambda exe, url: launched.append((exe, url)) or 4242,
            tab_backend=tab_be,
        )

        # Chrome explicit URL launch -> launches Chrome cleanly (never default browser), never claims page loaded
        r1 = bm.open_website("whatsapp", browser="chrome")
        self.assertTrue(r1["ok"])
        self.assertEqual(r1["browser"], "chrome")
        self.assertFalse(r1["page_load_verified"])
        self.assertEqual(launched[0], (r"C:\Chrome\chrome.exe", "https://web.whatsapp.com/"))
        self.assertEqual(default_opened, [])

        # Edge requested when Edge is not installed -> fails honestly, NEVER silently launches Chrome!
        r_edge = bm.open_website("https://www.youtube.com", browser="edge")
        self.assertFalse(r_edge["ok"])
        self.assertEqual(r_edge["status"], "browser_not_installed")
        self.assertEqual(len(launched), 1)

        # Existing WhatsApp tab observable -> reuses tab without duplicating launch!
        tab_be.tabs_by_hwnd[101].append({"index": 3, "title": "WhatsApp Web", "active": False})
        r_reuse = bm.open_website("https://web.whatsapp.com/", browser="chrome")
        self.assertTrue(r_reuse["ok"])
        self.assertTrue(r_reuse["reused_tab"])
        self.assertEqual(len(launched), 1)

        # Foreground tab actions: new_tab, next, prev, select, reopen, unsaved close guard, two-tab clarify
        t_new = bm.browser_tab_action("new_tab")
        self.assertTrue(t_new["ok"])
        self.assertTrue(t_new["verified"])
        t_sel = bm.browser_tab_action("select_tab", tab_index=2)
        self.assertTrue(t_sel["ok"])
        self.assertEqual(t_sel["tab_title"], "GitHub")
        t_both = bm.browser_tab_action("clarify_both")
        self.assertEqual(t_both["status"], "needs_user_choice")
        self.assertEqual(t_both["choices"], ["side_by_side_windows", "switch_tabs"])

        # Unsaved tab guard blocks accidental close without confirmation!
        tab_be.tabs_by_hwnd[101][1]["title"] = "* Compose Email (Unsaved)"
        tab_be.tabs_by_hwnd[101][1]["active"] = True
        t_close_guard = bm.browser_tab_action("close_tab")
        self.assertFalse(t_close_guard["ok"])
        self.assertEqual(t_close_guard["status"], "unsaved_tab_risk")
        self.assertTrue(t_close_guard["needs_confirmation"])

        # Wrong foreground -> refuses without firing blind keys
        tab_be.fg_hwnd = 999
        t_wrong = bm.browser_tab_action("new_tab")
        self.assertFalse(t_wrong["ok"])
        self.assertEqual(t_wrong["status"], "wrong_foreground")

        # UIA unavailable on list_tabs_summary -> honest single next step
        tab_be.fg_hwnd = 101
        tab_be.observable = False
        t_uia = bm.browser_tab_action("list_tabs_summary")
        self.assertFalse(t_uia["ok"])
        self.assertEqual(t_uia["status"], "uia_unavailable")

        # Isolated workspace tabs never leak into user's Chrome tab summary
        ws = BrowserWorkspace(browser_manager=bm)
        self.assertEqual(ws.list_tabs()["tabs"], [])


if __name__ == "__main__":
    unittest.main()
