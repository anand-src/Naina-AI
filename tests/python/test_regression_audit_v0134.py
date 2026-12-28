import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import MagicMock

from agent.app_catalog import WindowsAppCatalog
from agent.app_manager import WindowsAppAdapter
from agent.brightness_manager import WindowsBrightnessAdapter


class TestAuditRegressionsV0134(unittest.TestCase):
    def test_whatsapp_beta_store_catalog_includes_whatsapp_root_exe(self) -> None:
        cat = WindowsAppCatalog(
            detect_builtins_fn=lambda: {"chrome": None, "edge": None, "notepad": None, "calculator": None, "paint": None, "settings": None},
            discover_shortcuts_fn=lambda: [],
            discover_store_apps_fn=lambda: [
                {"name": "WhatsApp Beta", "target_kind": "aumid", "target": "5319275A.51895FA4EA97F_cv1g1gvanyjgm!App"}
            ],
        )
        cat.refresh()
        res = cat.resolve_query("whatsapp")
        self.assertEqual(res["status"], "resolved")
        procs = res["entry"].process_names
        self.assertIn("WhatsApp.Root.exe", procs)
        self.assertIn("WhatsApp.exe", procs)
        self.assertIn("ApplicationFrameHost.exe", procs)

    def test_disk_cache_rejects_v1_schema_without_version_2(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_file = Path(tmp) / "app_catalog_cache.json"
            cache_file.write_text(
                json.dumps({
                    "refreshed_at": time.time(),
                    "entries": [
                        {
                            "id": "store_whatsapp_beta",
                            "name": "WhatsApp Beta",
                            "kind": "store",
                            "target_kind": "aumid",
                            "target": "5319275A.51895FA4EA97F_cv1g1gvanyjgm!App",
                            "process_names": ["ApplicationFrameHost.exe", "WhatsApp.exe"],
                        }
                    ],
                }),
                encoding="utf-8",
            )
            old_env = os.environ.get("NAINA_APP_CATALOG_CACHE")
            os.environ["NAINA_APP_CATALOG_CACHE"] = str(cache_file)
            try:
                cat = WindowsAppCatalog()
                self.assertFalse(cat._try_load_disk_cache())
            finally:
                if old_env is None:
                    os.environ.pop("NAINA_APP_CATALOG_CACHE", None)
                else:
                    os.environ["NAINA_APP_CATALOG_CACHE"] = old_env

    def test_windows_list_running_requires_visible_windows(self) -> None:
        adapter = WindowsAppAdapter()
        adapter._find_app_windows = lambda _canonical, _procs: []  # type: ignore[method-assign]
        running = adapter.list_running()
        self.assertEqual(running, [])

    def test_close_single_window_handles_non_builtin_catalog_app_without_keyerror(self) -> None:
        import win32gui

        adapter = WindowsAppAdapter()
        adapter._find_app_windows = lambda _c, _p: []  # type: ignore[method-assign]
        adapter._revalidate_single_hwnd = lambda _c, _t: True  # type: ignore[method-assign]
        state = {"open": True}
        orig_is_win = win32gui.IsWindow
        orig_vis = win32gui.IsWindowVisible
        orig_post = win32gui.PostMessage
        win32gui.IsWindow = lambda _h: state["open"]  # type: ignore[assignment]
        win32gui.IsWindowVisible = lambda _h: state["open"]  # type: ignore[assignment]
        def _fake_post(*_a):
            state["open"] = False
            return 1
        win32gui.PostMessage = _fake_post  # type: ignore[assignment]
        try:
            res = adapter.close_single_window(
                "win32_brave_custom",
                ["brave.exe"],
                {"hwnd": 12345, "title": "Brave", "display_name": "Brave"},
            )
            self.assertTrue(res["ok"])
            self.assertTrue(res["verified"])
            self.assertEqual(res["message"], "Brave band ho gaya.")
        finally:
            win32gui.IsWindow = orig_is_win  # type: ignore[assignment]
            win32gui.IsWindowVisible = orig_vis  # type: ignore[assignment]
            win32gui.PostMessage = orig_post  # type: ignore[assignment]

    def test_wmi_brightness_uses_named_exec_method_parameters(self) -> None:
        import sys
        import types

        fake_in_params = types.SimpleNamespace(Timeout=0, Brightness=0)
        fake_method_desc = MagicMock()
        fake_method_desc.InParameters.SpawnInstance_.return_value = fake_in_params
        fake_target = MagicMock()
        fake_target.Methods_.return_value = fake_method_desc
        fake_svc = MagicMock()
        fake_svc.InstancesOf.return_value = [fake_target]

        fake_pythoncom = types.SimpleNamespace(CoInitialize=lambda: None)
        fake_win32com_client = types.SimpleNamespace(GetObject=lambda _moniker: fake_svc)
        fake_win32com = types.SimpleNamespace(client=fake_win32com_client)

        prev_pycom = sys.modules.get("pythoncom")
        prev_w32 = sys.modules.get("win32com")
        prev_w32c = sys.modules.get("win32com.client")
        sys.modules["pythoncom"] = fake_pythoncom  # type: ignore[assignment]
        sys.modules["win32com"] = fake_win32com  # type: ignore[assignment]
        sys.modules["win32com.client"] = fake_win32com_client  # type: ignore[assignment]
        try:
            adapter = WindowsBrightnessAdapter()
            adapter._set_wmi_brightness(0, 42)
            self.assertEqual(fake_in_params.Timeout, 1)
            self.assertEqual(fake_in_params.Brightness, 42)
            fake_target.ExecMethod_.assert_called_once_with("WmiSetBrightness", fake_in_params)
        finally:
            for mod_name, prev in [("pythoncom", prev_pycom), ("win32com", prev_w32), ("win32com.client", prev_w32c)]:
                if prev is None:
                    sys.modules.pop(mod_name, None)
                else:
                    sys.modules[mod_name] = prev


if __name__ == "__main__":
    unittest.main()
