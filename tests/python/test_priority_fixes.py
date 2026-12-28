"""Reproduction tests for native single-window close, Explorer shell safety, and Battery Saver."""

from __future__ import annotations

import unittest

from agent.app_manager import AppManager
from agent.connectivity_manager import ConnectivityManager
from agent.main import AgentDispatcher


class _MultiWindowAppAdapter:
    def __init__(self, windows: list[dict], close_removes: bool = True) -> None:
        self.windows = list(windows)
        self.close_hwnds: list[int] = []
        self.close_removes = close_removes

    def detect_app_target(self, canonical: str):
        return r"C:\Windows\System32\notepad.exe" if canonical == "notepad" else None

    def launch_app(self, canonical: str, target: str) -> dict:
        return {"pid": 999, "target": target}

    def _find_app_windows(self, canonical: str, _process_names: list[str]) -> list[dict]:
        return [w for w in self.windows if w.get("app") == canonical]

    def list_running(self) -> list[dict]:
        return []

    def focus_app(self, canonical: str, _process_names: list[str], target_hwnd=None) -> dict:
        return {"ok": True, "verified": True, "app": canonical, "title": "t"}

    def post_close_to_hwnd(self, hwnd: int) -> None:
        self.close_hwnds.append(hwnd)
        if self.close_removes:
            self.windows = [w for w in self.windows if w["hwnd"] != hwnd]

    def close_app_gracefully(
        self,
        canonical: str,
        process_names: list[str],
        cancel_event=None,
        target_hwnd=None,
    ) -> dict:
        # Fallback if AppManager calls legacy adapter method directly
        if target_hwnd is not None:
            self.post_close_to_hwnd(target_hwnd)
            return {
                "ok": True,
                "verified": True,
                "action": "app_closed",
                "app": canonical,
                "closed_windows": 1,
                "remaining_windows": len(self._find_app_windows(canonical, process_names)),
            }
        for w in list(self._find_app_windows(canonical, process_names)):
            self.post_close_to_hwnd(w["hwnd"])
        return {
            "ok": True,
            "verified": True,
            "action": "app_closed",
            "app": canonical,
            "closed_windows": len(self.close_hwnds),
            "remaining_windows": 0,
        }


class _FakeConnectivityAdapter:
    def __init__(self, energy_saver_status: str = "on", fail_open: bool = False) -> None:
        self.energy_saver_status = energy_saver_status
        self.fail_open = fail_open
        self.opened_uris: list[str] = []

    def get_status(self):
        return {"wifi": "on", "bluetooth": "off", "dark_mode": True}

    def list_audio_devices(self):
        return []

    def set_radio(self, radio: str, enabled: bool):
        return {"ok": False, "status": "settings_shortcut_required", "changed": False}

    def set_dark_mode(self, enabled: bool):
        return {"ok": False, "status": "settings_shortcut_required", "changed": False}

    def get_battery_saver_status(self) -> dict:
        return {"status": self.energy_saver_status, "active": self.energy_saver_status == "on"}

    def open_settings_uri(self, uri: str) -> None:
        if self.fail_open:
            raise RuntimeError("Settings launch failed")
        self.opened_uris.append(uri)


class TestPriorityNativeFixes(unittest.TestCase):
    def test_close_app_does_not_close_multiple_windows_without_selection(self) -> None:
        adapter = _MultiWindowAppAdapter([
            {"hwnd": 101, "pid": 11, "app": "notepad", "title": "notes1.txt - Notepad", "process": "notepad.exe", "class_name": "Notepad"},
            {"hwnd": 102, "pid": 12, "app": "notepad", "title": "notes2.txt - Notepad", "process": "notepad.exe", "class_name": "Notepad"},
        ])
        mgr = AppManager(adapter=adapter)
        res = mgr.close_app("notepad")
        self.assertTrue(res.get("needs_user_choice"), f"Expected target choice, got {res}")
        self.assertEqual(adapter.close_hwnds, [], "Must NEVER loop over and close all matching windows!")

    def test_set_battery_saver_rejects_non_boolean_through_dispatcher(self) -> None:
        cm = ConnectivityManager(adapter=_FakeConnectivityAdapter("on"))
        dispatcher = AgentDispatcher(connectivity_manager=cm)
        for bad in ("false", "true", 0, 1, None, []):
            with self.assertRaises(ValueError, msg=f"Should reject non-boolean {bad!r}"):
                dispatcher.execute("set_battery_saver", {"enabled": bad})

    def test_set_battery_saver_already_off_does_not_open_settings(self) -> None:
        adapter = _FakeConnectivityAdapter("off")
        cm = ConnectivityManager(adapter=adapter)
        res = cm.set_battery_saver(False)
        self.assertTrue(res["ok"])
        self.assertTrue(res.get("already_in_state"))
        self.assertEqual(adapter.opened_uris, [])

    def test_set_battery_saver_opens_settings_once_when_unsupported(self) -> None:
        adapter = _FakeConnectivityAdapter("on")
        cm = ConnectivityManager(adapter=adapter)
        res = cm.set_battery_saver(False)
        self.assertTrue(res["ok"])
        self.assertFalse(res["changed"])
        self.assertTrue(res["shortcut_opened"])
        self.assertEqual(adapter.opened_uris, ["ms-settings:powersleep"])
        self.assertEqual(
            res["message"],
            "Battery Saver settings khol di hain. Switch aapko manually badalna hoga.",
        )

    def test_set_battery_saver_never_claims_opened_when_uri_fails(self) -> None:
        adapter = _FakeConnectivityAdapter("on", fail_open=True)
        cm = ConnectivityManager(adapter=adapter)
        res = cm.set_battery_saver(False)
        self.assertFalse(res["ok"])
        self.assertFalse(res["shortcut_opened"])
        self.assertNotIn("khol di hain", res.get("message", ""))

    def test_explorer_excludes_shell_taskbar_desktop_and_copy_dialog(self) -> None:
        adapter = _MultiWindowAppAdapter([
            {"hwnd": 1, "pid": 10, "app": "explorer", "title": "Program Manager", "process": "explorer.exe", "class_name": "Progman"},
            {"hwnd": 2, "pid": 10, "app": "explorer", "title": "Taskbar", "process": "explorer.exe", "class_name": "Shell_TrayWnd"},
            {"hwnd": 3, "pid": 10, "app": "explorer", "title": "Copying 50 items - 42% complete", "process": "explorer.exe", "class_name": "OperationStatusWindow"},
            {"hwnd": 4, "pid": 10, "app": "explorer", "title": "Downloads - File Explorer", "process": "explorer.exe", "class_name": "CabinetWClass"},
        ])
        mgr = AppManager(adapter=adapter)
        res = mgr.close_app("explorer")
        self.assertTrue(res["ok"])
        self.assertEqual(adapter.close_hwnds, [4])

    def test_close_app_selected_candidate_closes_only_bound_hwnd(self) -> None:
        adapter = _MultiWindowAppAdapter([
            {"hwnd": 201, "pid": 21, "app": "explorer", "title": "Downloads - File Explorer", "process": "explorer.exe", "class_name": "CabinetWClass"},
            {"hwnd": 202, "pid": 22, "app": "explorer", "title": "Documents - File Explorer", "process": "explorer.exe", "class_name": "CabinetWClass"},
        ])
        mgr = AppManager(adapter=adapter)
        choice = mgr.close_app("explorer")
        self.assertTrue(choice["needs_user_choice"])
        self.assertEqual(len(choice["candidates"]), 2)
        target_id = choice["candidates"][1]["window_id"]
        closed = mgr.close_app("explorer", target_window_id=target_id)
        self.assertTrue(closed["ok"])
        self.assertTrue(closed["verified"])
        self.assertEqual(adapter.close_hwnds, [202])
        self.assertEqual(closed["remaining_windows"], 1)

    def test_close_app_protects_unsaved_multiple_tabs_transfer_and_cancel(self) -> None:
        import threading

        # Unsaved marker
        dirty_adapter = _MultiWindowAppAdapter([
            {"hwnd": 301, "pid": 31, "app": "notepad", "title": "*Draft.txt - Notepad", "process": "notepad.exe", "class_name": "Notepad"},
        ])
        res_dirty = AppManager(adapter=dirty_adapter).close_app("notepad")
        self.assertFalse(res_dirty["ok"])
        self.assertEqual(res_dirty["status"], "data_loss_risk")
        self.assertEqual(res_dirty["reason"], "unsaved_work")
        self.assertEqual(dirty_adapter.close_hwnds, [])

        # Multiple tabs
        tabs_adapter = _MultiWindowAppAdapter([
            {"hwnd": 302, "pid": 32, "app": "notepad", "title": "Notes.txt - Notepad", "process": "notepad.exe", "class_name": "Notepad", "tab_count": 3},
        ])
        res_tabs = AppManager(adapter=tabs_adapter).close_app("notepad")
        self.assertEqual(res_tabs["reason"], "multiple_tabs")
        self.assertEqual(tabs_adapter.close_hwnds, [])

        # Active transfer
        transfer_adapter = _MultiWindowAppAdapter([
            {"hwnd": 303, "pid": 33, "app": "explorer", "title": "Downloads", "process": "explorer.exe", "class_name": "CabinetWClass", "active_transfer": True},
        ])
        res_tx = AppManager(adapter=transfer_adapter).close_app("explorer")
        self.assertEqual(res_tx["reason"], "active_transfer")
        self.assertEqual(transfer_adapter.close_hwnds, [])

        # Cancel before WM_CLOSE
        cancel_ev = threading.Event()
        cancel_ev.set()
        ok_adapter = _MultiWindowAppAdapter([
            {"hwnd": 304, "pid": 34, "app": "notepad", "title": "Clean.txt - Notepad", "process": "notepad.exe", "class_name": "Notepad"},
        ])
        res_cancel = AppManager(adapter=ok_adapter).close_app("notepad", cancel_event=cancel_ev)
        self.assertTrue(res_cancel["cancelled"])
        self.assertEqual(ok_adapter.close_hwnds, [])

        # Already closed
        empty_mgr = AppManager(adapter=_MultiWindowAppAdapter([]))
        res_empty = empty_mgr.close_app("notepad")
        self.assertTrue(res_empty["ok"])
        self.assertEqual(res_empty["status"], "already_closed")

    def test_close_app_does_not_claim_closed_when_save_prompt_keeps_window_open(self) -> None:
        class _StickyAdapter(_MultiWindowAppAdapter):
            def close_single_window(self, canonical, process_names, target, cancel_event=None):
                self.post_close_to_hwnd(target["hwnd"])
                return {
                    "ok": True,
                    "verified": False,
                    "status": "close_prompt_or_pending",
                    "action": "close_requested_with_prompt",
                    "app": canonical,
                    "closed_windows": 0,
                    "remaining_windows": 1,
                    "unsaved_prompt_possible": True,
                }

        adapter = _StickyAdapter(
            [{"hwnd": 401, "pid": 41, "app": "notepad", "title": "Clean.txt - Notepad", "process": "notepad.exe", "class_name": "Notepad"}],
            close_removes=False,
        )
        res = AppManager(adapter=adapter).close_app("notepad")
        self.assertTrue(res["ok"])
        self.assertFalse(res["verified"])
        self.assertEqual(res["status"], "close_prompt_or_pending")

    def test_real_windows_battery_saver_status_probe_does_not_mutate_state(self) -> None:
        cm = ConnectivityManager()
        st = cm.get_battery_saver_status()
        self.assertTrue(st["ok"])
        self.assertIn(st["status"], {"on", "off", "disabled", "unknown"})
        self.assertFalse(st["direct_toggle_supported"])


if __name__ == "__main__":
    unittest.main()
