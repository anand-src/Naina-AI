"""Unit tests for Phase 9 verified readback, window management, and safe connectivity."""

from __future__ import annotations

import unittest

from agent.brightness_manager import BrightnessManager, DisplayBrightnessInfo
from agent.connectivity_manager import ConnectivityManager
from agent.volume_manager import VolumeManager
from agent.window_manager import WindowInfo, WindowManager


class _FakeBrightnessAdapter:
    def __init__(self, initial: int = 50, ignore_writes: bool = False, snap_step: int = 1) -> None:
        self.val = initial
        self.ignore_writes = ignore_writes
        self.snap_step = snap_step

    def list_displays(self):
        return [DisplayBrightnessInfo("wmi:0", "Internal Panel", "wmi", self.val, list(range(0, 101)), True)]

    def get_brightness(self, display_id=None):
        return DisplayBrightnessInfo("wmi:0", "Internal Panel", "wmi", self.val, list(range(0, 101)), True)

    def set_brightness(self, level: int, display_id=None):
        if not self.ignore_writes:
            self.val = round(level / self.snap_step) * self.snap_step
        return self.get_brightness(display_id)


class _FakeVolumeAdapter:
    def __init__(self, initial: int = 50, ignore_writes: bool = False) -> None:
        self.val = initial
        self.muted = False
        self.ignore_writes = ignore_writes

    def get_state(self):
        return (self.val, self.muted)

    def set_level(self, level: int):
        if not self.ignore_writes:
            self.val = level

    def set_mute(self, muted: bool):
        if not self.ignore_writes:
            self.muted = muted


class _FakeWindowBackend:
    def __init__(self) -> None:
        self.windows = {
            1: WindowInfo(1, 100, "vscode", "VS Code", "Code.exe", "Chrome_WidgetWin_1", "app.py - VS Code", 10, 10, 900, 700, 96, 1.0, 0, 0, 1920, 1080, False, True),
            2: WindowInfo(2, 200, "chrome", "Google Chrome", "chrome.exe", "Chrome_WidgetWin_1", "Docs - Google Chrome", 50, 50, 1000, 800, 96, 1.0, 0, 0, 1920, 1080, False, False),
            3: WindowInfo(3, 300, "chrome", "Naina", "Naina AI.exe", "Chrome_WidgetWin_1", "Naina — Voice Assistant", 0, 0, 1200, 800, 96, 1.0, 0, 0, 1920, 1080, False, False),
        }
        self.fg = 1

    def list_windows(self):
        return list(self.windows.values())

    def get_window(self, hwnd: int):
        return self.windows.get(hwnd)

    def get_foreground_hwnd(self):
        return self.fg

    def focus_window(self, hwnd: int):
        self.fg = hwnd
        return True

    def set_window_state(self, hwnd: int, state: str):
        w = self.windows.get(hwnd)
        if not w:
            return False
        w.minimized = (state == "minimize")
        return True

    def move_window(self, hwnd: int, x: int, y: int, width: int, height: int):
        w = self.windows.get(hwnd)
        if not w:
            return False
        w.left, w.top, w.right, w.bottom = x, y, x + width, y + height
        w.minimized = False
        return True

    def get_work_area(self, hwnd: int):
        return (0, 0, 1920, 1032)

    def is_hung(self, hwnd: int):
        return hwnd == 2


class _FakeConnectivityAdapter:
    def __init__(self) -> None:
        self.opened_uris = []

    def get_status(self):
        return {"wifi": "on", "bluetooth": "off", "dark_mode": True}

    def list_audio_devices(self):
        return [
            {"name": "Speakers (Realtek)", "status": "ok", "is_headphone_hint": False},
            {"name": "Sony WH-1000XM5 Headphones", "status": "ok", "is_headphone_hint": True},
        ]

    def set_radio(self, radio: str, enabled: bool):
        return {"ok": False, "status": "settings_shortcut_required", "changed": False, "radio": radio}

    def set_dark_mode(self, enabled: bool):
        return {"ok": False, "status": "settings_shortcut_required", "changed": False}

    def open_settings_uri(self, uri: str):
        self.opened_uris.append(uri)


class TestPhase9Controls(unittest.TestCase):
    def test_brightness_and_volume_readback_verification_detects_ignored_writes(self) -> None:
        bm_ok = BrightnessManager(_FakeBrightnessAdapter(50, snap_step=5))
        res_ok = bm_ok.set_brightness(42)
        self.assertTrue(res_ok["verified"])
        self.assertTrue(res_ok["hardware_rounded"])
        self.assertEqual(res_ok["brightness"], 40)

        bm_bad = BrightnessManager(_FakeBrightnessAdapter(50, ignore_writes=True))
        res_bad = bm_bad.set_brightness(80)
        self.assertFalse(res_bad["verified"])
        self.assertEqual(res_bad["unverified_reason"], "display_readback_mismatch")

        vm_bad = VolumeManager(_FakeVolumeAdapter(30, ignore_writes=True))
        vres = vm_bad.set_volume(70)
        self.assertFalse(vres["verified"])
        self.assertEqual(vres["unverified_reason"], "audio_readback_mismatch")

    def test_window_minimize_split_screen_and_unresponsive_detection(self) -> None:
        backend = _FakeWindowBackend()
        wm = WindowManager(backend)

        min_res = wm.set_app_window_state("vscode", "minimize")
        self.assertTrue(min_res["ok"])
        self.assertTrue(min_res["minimized"])

        split_res = wm.arrange_split_screen("vscode", "chrome")
        self.assertTrue(split_res["ok"])
        self.assertTrue(split_res["verified"])
        self.assertEqual(split_res["left"]["bounds"]["left"], 0)
        self.assertEqual(split_res["left"]["bounds"]["width"], 960)
        self.assertEqual(split_res["right"]["bounds"]["left"], 960)
        self.assertEqual(split_res["right"]["bounds"]["width"], 960)

        hung = wm.list_unresponsive_apps()
        self.assertEqual(hung["count"], 1)
        self.assertEqual(hung["apps"][0]["app"], "chrome")

    def test_connectivity_headphone_hint_and_allowlisted_settings_uri(self) -> None:
        adapter = _FakeConnectivityAdapter()
        cm = ConnectivityManager(adapter)

        status = cm.get_connectivity_status()
        self.assertEqual(status["wifi"], "on")
        self.assertEqual(status["bluetooth"], "off")

        audio = cm.get_audio_devices()
        self.assertTrue(audio["headphones_detected"])
        self.assertEqual(audio["count"], 2)

        sc = cm.open_settings_page("nightlight")
        self.assertTrue(sc["shortcut_opened"])
        self.assertFalse(sc["changed"])
        self.assertEqual(adapter.opened_uris, ["ms-settings:nightlight"])

        with self.assertRaises(ValueError):
            cm.open_settings_page("powershell")


if __name__ == "__main__":
    unittest.main()
