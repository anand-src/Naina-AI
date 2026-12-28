"""Phase 3D Python tests for brightness, battery/media/system info, and mocked power actions."""

from __future__ import annotations

import unittest

from agent.brightness_manager import (
    MIN_SAFE_BRIGHTNESS,
    BrightnessManager,
    BrightnessUnsupportedError,
    DisplayBrightnessInfo,
)
from agent.main import AgentDispatcher
from agent.power_manager import PowerManager
from agent.system_manager import SystemManager


class FakeBrightnessAdapter:
    def __init__(self, displays=None, unsupported=False) -> None:
        self.unsupported = unsupported
        self.displays = displays or [
            DisplayBrightnessInfo(
                display_id="wmi:0",
                name="Internal Display (CMN1521)",
                backend="wmi",
                current=40,
                levels=[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
                primary=True,
            ),
            DisplayBrightnessInfo(
                display_id="ddcci:0",
                name="External Monitor 1",
                backend="ddcci",
                current=65,
                levels=list(range(0, 101)),
                primary=False,
            ),
        ]

    def list_displays(self):
        if self.unsupported or not self.displays:
            raise BrightnessUnsupportedError("No controllable monitor hardware detected.")
        return list(self.displays)

    def _find(self, display_id=None):
        displays = self.list_displays()
        if not display_id:
            return next((d for d in displays if d.primary), displays[0])
        for d in displays:
            if d.display_id == display_id or display_id.lower() in d.name.lower():
                return d
        raise ValueError(f"Unknown display {display_id}")

    def get_brightness(self, display_id=None):
        return self._find(display_id)

    def set_brightness(self, level: int, display_id=None):
        target = self._find(display_id)
        snapped = min(target.levels, key=lambda lv: abs(lv - level))
        target.current = snapped
        return target


class FakeBatteryAdapter:
    def __init__(self, has_battery=True, percent=76, plugged=True) -> None:
        self.has_battery = has_battery
        self.percent = percent
        self.plugged = plugged

    def read_battery(self) -> dict:
        if not self.has_battery:
            return {"has_battery": False, "percent": None, "power_plugged": None, "secs_left": None}
        return {
            "has_battery": True,
            "percent": self.percent,
            "power_plugged": self.plugged,
            "secs_left": 3600 if not self.plugged else None,
        }


class FakeSystemInfoAdapter:
    def read_summary(self) -> dict:
        return {
            "date": "2026-12-25",
            "day": "Friday",
            "time_24h": "16:15",
            "time_12h": "4:15 PM",
            "cpu_percent": 18.5,
            "ram_percent": 64.0,
        }


class FakeMediaAdapter:
    def __init__(self, status="playing") -> None:
        self.status = status
        self.calls: list[str] = []

    def get_status(self) -> dict:
        return {"ok": True, "session_active": True, "status": self.status}

    def control(self, action: str) -> dict:
        self.calls.append(action)
        if action == "play" and self.status == "playing":
            return {"ok": True, "action": "media_already_playing", "status": "playing", "changed": False}
        if action == "pause" and self.status == "paused":
            return {"ok": True, "action": "media_already_paused", "status": "paused", "changed": False}
        if action == "play":
            self.status = "playing"
        elif action == "pause":
            self.status = "paused"
        return {"ok": True, "action": f"media_{action}", "status": self.status, "changed": True}


class FakePowerAdapter:
    def __init__(self) -> None:
        self.events: list[tuple[str, int]] = []

    def trigger_restart(self, delay_seconds: int = 5) -> None:
        self.events.append(("restart", delay_seconds))

    def trigger_shutdown(self, delay_seconds: int = 5) -> None:
        self.events.append(("shutdown", delay_seconds))


class TestPhase3DControls(unittest.TestCase):
    def test_brightness_bounds_discrete_snapping_floor_and_unsupported(self) -> None:
        bm = BrightnessManager(adapter=FakeBrightnessAdapter(), min_safe_floor=MIN_SAFE_BRIGHTNESS)
        cur = bm.get_brightness()
        self.assertEqual(cur["brightness"], 40)
        self.assertEqual(cur["display"], "wmi:0")

        inc = bm.increase_brightness(14)  # 40 + 14 = 54 -> snaps to discrete 50
        self.assertEqual(inc["brightness"], 50)
        self.assertEqual(inc["previous_brightness"], 40)

        dec = bm.decrease_brightness(10)
        self.assertEqual(dec["brightness"], 40)

        floor_clamp = bm.set_brightness(0)
        self.assertEqual(floor_clamp["brightness"], MIN_SAFE_BRIGHTNESS)
        self.assertTrue(floor_clamp["applied_floor"])

        ext = bm.set_brightness(82, display="ddcci:0")
        self.assertEqual(ext["brightness"], 82)
        self.assertEqual(ext["backend"], "ddcci")

        with self.assertRaises(ValueError):
            bm.set_brightness(105)

        unsupported_bm = BrightnessManager(adapter=FakeBrightnessAdapter(unsupported=True))
        with self.assertRaises(BrightnessUnsupportedError):
            unsupported_bm.get_brightness()

    def test_system_manager_battery_missing_and_media_state_guard(self) -> None:
        laptop_sys = SystemManager(
            battery_adapter=FakeBatteryAdapter(has_battery=True, percent=80, plugged=True),
            system_adapter=FakeSystemInfoAdapter(),
            media_adapter=FakeMediaAdapter(status="playing"),
        )
        batt = laptop_sys.get_battery_status()
        self.assertTrue(batt["has_battery"])
        self.assertTrue(batt["charging"])
        self.assertEqual(batt["percent"], 80)

        # Play when already playing must NOT accidentally toggle pause!
        play_noop = laptop_sys.media_play()
        self.assertEqual(play_noop["action"], "media_already_playing")
        self.assertFalse(play_noop["changed"])

        paused = laptop_sys.media_pause()
        self.assertEqual(paused["status"], "paused")
        self.assertTrue(paused["changed"])

        pause_noop = laptop_sys.media_pause()
        self.assertEqual(pause_noop["action"], "media_already_paused")
        self.assertFalse(pause_noop["changed"])

        desktop_sys = SystemManager(
            battery_adapter=FakeBatteryAdapter(has_battery=False),
            system_adapter=FakeSystemInfoAdapter(),
            media_adapter=FakeMediaAdapter(),
        )
        no_batt = desktop_sys.get_battery_status()
        self.assertFalse(no_batt["has_battery"])
        self.assertEqual(no_batt["status"], "no_battery")

        info = desktop_sys.get_system_info()
        self.assertNotIn("username", info)
        self.assertEqual(info["date"], "2026-12-25")

    def test_dispatcher_routes_new_tools_with_mocked_power(self) -> None:
        power_adapter = FakePowerAdapter()
        dispatcher = AgentDispatcher(
            brightness_manager=BrightnessManager(adapter=FakeBrightnessAdapter()),
            system_manager=SystemManager(
                battery_adapter=FakeBatteryAdapter(has_battery=False),
                system_adapter=FakeSystemInfoAdapter(),
                media_adapter=FakeMediaAdapter(),
            ),
            power_manager=PowerManager(adapter=power_adapter),
        )
        self.assertEqual(dispatcher.execute("set_brightness", {"level": 70})["brightness"], 70)
        self.assertEqual(dispatcher.execute("get_charging_status")["status"], "no_battery")
        r = dispatcher.execute("restart_computer", {"delay_seconds": 5})
        self.assertTrue(r["ok"])
        self.assertTrue(r["graceful"])
        self.assertEqual(power_adapter.events, [("restart", 5)])


if __name__ == "__main__":
    unittest.main()
