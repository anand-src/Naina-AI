"""Native Windows display brightness control (WMI internal + DDC/CI external)."""

from __future__ import annotations

import ctypes
from dataclasses import dataclass
from typing import List, Optional, Protocol

MIN_SAFE_BRIGHTNESS = 10


class BrightnessUnsupportedError(RuntimeError):
    """Raised when no controllable hardware display brightness interface exists."""


@dataclass
class DisplayBrightnessInfo:
    display_id: str
    name: str
    backend: str  # 'wmi' | 'ddcci'
    current: int
    levels: List[int]
    primary: bool = False


class BrightnessAdapter(Protocol):
    def list_displays(self) -> List[DisplayBrightnessInfo]:
        """Return controllable displays with current brightness and supported levels."""

    def get_brightness(self, display_id: Optional[str] = None) -> DisplayBrightnessInfo:
        """Read current brightness for the selected or default display."""

    def set_brightness(self, level: int, display_id: Optional[str] = None) -> DisplayBrightnessInfo:
        """Set hardware brightness and return verified readback state."""


def _snap_to_supported_level(target: int, levels: List[int]) -> int:
    if not levels:
        return max(0, min(100, int(target)))
    return min(levels, key=lambda lv: (abs(lv - target), lv))


class WindowsBrightnessAdapter:
    """Real Windows brightness backend: WMI for internal panels, dxva2 DDC/CI for external."""

    def _list_wmi_displays(self) -> List[DisplayBrightnessInfo]:
        displays: List[DisplayBrightnessInfo] = []
        try:
            import pythoncom
            import win32com.client

            pythoncom.CoInitialize()
            svc = win32com.client.GetObject(r"winmgmts:\\.\root\WMI")
            rows = svc.InstancesOf("WmiMonitorBrightness")
            idx = 0
            for row in rows:
                try:
                    raw_levels = list(getattr(row, "Level", []) or [])
                    levels = sorted({int(x) for x in raw_levels if 0 <= int(x) <= 100})
                    cur = int(getattr(row, "CurrentBrightness", 50))
                    inst = str(getattr(row, "InstanceName", f"internal_{idx}"))
                    displays.append(
                        DisplayBrightnessInfo(
                            display_id=f"wmi:{idx}",
                            name=f"Internal Display ({inst.split('\\')[1] if '\\' in inst else inst})",
                            backend="wmi",
                            current=cur,
                            levels=levels or list(range(0, 101)),
                            primary=(idx == 0),
                        )
                    )
                    idx += 1
                except Exception:
                    continue
        except Exception:
            return []
        return displays

    def _set_wmi_brightness(self, index: int, level: int) -> None:
        import pythoncom
        import win32com.client

        pythoncom.CoInitialize()
        svc = win32com.client.GetObject(r"winmgmts:\\.\root\WMI")
        methods = list(svc.InstancesOf("WmiMonitorBrightnessMethods"))
        if index < 0 or index >= len(methods):
            raise BrightnessUnsupportedError("Internal WMI brightness device is no longer available.")
        target_obj = methods[index]
        in_params = target_obj.Methods_("WmiSetBrightness").InParameters.SpawnInstance_()
        in_params.Timeout = 1
        in_params.Brightness = max(0, min(100, int(level)))
        target_obj.ExecMethod_("WmiSetBrightness", in_params)

    def _list_ddcci_displays(self) -> List[DisplayBrightnessInfo]:
        if not hasattr(ctypes, "windll"):
            return []
        try:
            dxva2 = ctypes.windll.dxva2
            user32 = ctypes.windll.user32
        except Exception:
            return []

        class PHYSICAL_MONITOR(ctypes.Structure):
            _fields_ = [
                ("hPhysicalMonitor", ctypes.c_void_p),
                ("szPhysicalMonitorDescription", ctypes.c_wchar * 128),
            ]

        displays: List[DisplayBrightnessInfo] = []
        monitors: List[int] = []
        MONITORENUMPROC = ctypes.WINFUNCTYPE(
            ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_longlong
        )

        def _cb(hmon, _hdc, _lprect, _data):
            monitors.append(hmon)
            return 1

        try:
            user32.EnumDisplayMonitors(0, 0, MONITORENUMPROC(_cb), 0)
        except Exception:
            return []

        ddcci_idx = 0
        for hmon in monitors:
            count = ctypes.c_ulong(0)
            if not dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR(ctypes.c_void_p(hmon), ctypes.byref(count)):
                continue
            if count.value == 0:
                continue
            arr = (PHYSICAL_MONITOR * count.value)()
            if not dxva2.GetPhysicalMonitorsFromHMONITOR(ctypes.c_void_p(hmon), count.value, arr):
                continue
            try:
                for item in arr:
                    min_b = ctypes.c_ulong(0)
                    cur_b = ctypes.c_ulong(0)
                    max_b = ctypes.c_ulong(0)
                    ok = dxva2.GetMonitorBrightness(
                        item.hPhysicalMonitor,
                        ctypes.byref(min_b),
                        ctypes.byref(cur_b),
                        ctypes.byref(max_b),
                    )
                    if ok and max_b.value > min_b.value:
                        span = max_b.value - min_b.value
                        pct = round(((cur_b.value - min_b.value) / span) * 100)
                        displays.append(
                            DisplayBrightnessInfo(
                                display_id=f"ddcci:{ddcci_idx}",
                                name=item.szPhysicalMonitorDescription.strip() or f"External Monitor {ddcci_idx + 1}",
                                backend="ddcci",
                                current=max(0, min(100, pct)),
                                levels=list(range(0, 101)),
                                primary=False,
                            )
                        )
                        ddcci_idx += 1
            finally:
                dxva2.DestroyPhysicalMonitors(count.value, arr)

        return displays

    def _set_ddcci_brightness(self, target_idx: int, level: int) -> None:
        dxva2 = ctypes.windll.dxva2
        user32 = ctypes.windll.user32

        class PHYSICAL_MONITOR(ctypes.Structure):
            _fields_ = [
                ("hPhysicalMonitor", ctypes.c_void_p),
                ("szPhysicalMonitorDescription", ctypes.c_wchar * 128),
            ]

        monitors: List[int] = []
        MONITORENUMPROC = ctypes.WINFUNCTYPE(
            ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_longlong
        )
        user32.EnumDisplayMonitors(0, 0, MONITORENUMPROC(lambda h, *_: monitors.append(h) or 1), 0)

        ddcci_idx = 0
        for hmon in monitors:
            count = ctypes.c_ulong(0)
            if not dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR(ctypes.c_void_p(hmon), ctypes.byref(count)) or count.value == 0:
                continue
            arr = (PHYSICAL_MONITOR * count.value)()
            if not dxva2.GetPhysicalMonitorsFromHMONITOR(ctypes.c_void_p(hmon), count.value, arr):
                continue
            try:
                for item in arr:
                    min_b = ctypes.c_ulong(0)
                    cur_b = ctypes.c_ulong(0)
                    max_b = ctypes.c_ulong(0)
                    if not dxva2.GetMonitorBrightness(
                        item.hPhysicalMonitor,
                        ctypes.byref(min_b),
                        ctypes.byref(cur_b),
                        ctypes.byref(max_b),
                    ) or max_b.value <= min_b.value:
                        continue
                    if ddcci_idx == target_idx:
                        raw_val = round(min_b.value + ((max_b.value - min_b.value) * (level / 100.0)))
                        if not dxva2.SetMonitorBrightness(item.hPhysicalMonitor, ctypes.c_ulong(raw_val)):
                            raise BrightnessUnsupportedError("External monitor rejected DDC/CI brightness update.")
                        return
                    ddcci_idx += 1
            finally:
                dxva2.DestroyPhysicalMonitors(count.value, arr)

        raise BrightnessUnsupportedError("Target DDC/CI display was not found.")

    def list_displays(self) -> List[DisplayBrightnessInfo]:
        wmi_list = self._list_wmi_displays()
        ddcci_list = self._list_ddcci_displays()
        combined = wmi_list + ddcci_list
        if not combined:
            raise BrightnessUnsupportedError(
                "Hardware display brightness control is not supported on this monitor."
            )
        return combined

    def _select_display(self, display_id: Optional[str]) -> DisplayBrightnessInfo:
        displays = self.list_displays()
        if not display_id:
            return next((d for d in displays if d.primary), displays[0])
        needle = str(display_id).strip().lower()
        for d in displays:
            if d.display_id.lower() == needle or needle in d.name.lower():
                return d
        if needle.isdigit():
            idx = int(needle)
            if 0 <= idx < len(displays):
                return displays[idx]
        raise ValueError(f"Display '{display_id}' was not found.")

    def get_brightness(self, display_id: Optional[str] = None) -> DisplayBrightnessInfo:
        return self._select_display(display_id)

    def set_brightness(self, level: int, display_id: Optional[str] = None) -> DisplayBrightnessInfo:
        chosen = self._select_display(display_id)
        snapped = _snap_to_supported_level(level, chosen.levels)
        backend, _, raw_idx = chosen.display_id.partition(":")
        idx = int(raw_idx) if raw_idx.isdigit() else 0
        if backend == "wmi":
            self._set_wmi_brightness(idx, snapped)
        elif backend == "ddcci":
            self._set_ddcci_brightness(idx, snapped)
        else:
            raise BrightnessUnsupportedError("Unsupported display brightness backend.")
        return self._select_display(chosen.display_id)


def _validate_int_range(value: object, name: str, min_val: int, max_val: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{name} must be an integer between {min_val} and {max_val}.")
    if isinstance(value, float) and not value.is_integer():
        raise ValueError(f"{name} must be a whole integer between {min_val} and {max_val}.")
    iv = int(value)
    if iv < min_val or iv > max_val:
        raise ValueError(f"{name} must be between {min_val} and {max_val} (got {iv}).")
    return iv


class BrightnessManager:
    def __init__(
        self,
        adapter: BrightnessAdapter | None = None,
        min_safe_floor: int = MIN_SAFE_BRIGHTNESS,
        readback_retries: int = 3,
        readback_tolerance: int = 5,
    ) -> None:
        self._adapter = adapter or WindowsBrightnessAdapter()
        self._floor = max(1, min(30, int(min_safe_floor)))
        self._readback_retries = max(1, min(5, int(readback_retries)))
        self._readback_tolerance = max(1, min(15, int(readback_tolerance)))

    def list_displays(self) -> dict:
        displays = self._adapter.list_displays()
        return {
            "ok": True,
            "action": "list_displays",
            "monitor_count": len(displays),
            "displays": [
                {
                    "display_id": d.display_id,
                    "name": d.name,
                    "backend": d.backend,
                    "current": d.current,
                    "primary": d.primary,
                    "level_count": len(d.levels),
                }
                for d in displays
            ],
        }

    def _verify_readback(self, target: int, display_id: str, fallback: DisplayBrightnessInfo) -> tuple[DisplayBrightnessInfo, bool, bool]:
        """Re-read brightness with bounded retries; detect hardware rounding or ignored writes."""
        last = fallback
        for _ in range(self._readback_retries):
            try:
                cur = self._adapter.get_brightness(display_id)
                last = cur
                if abs(int(cur.current) - int(target)) <= self._readback_tolerance:
                    return cur, True, int(cur.current) != int(target)
            except Exception:
                return last, False, False
        return last, False, int(last.current) != int(target)

    def get_brightness(self, display: Optional[str] = None) -> dict:
        displays = self._adapter.list_displays()
        info = self._adapter.get_brightness(display)
        return {
            "ok": True,
            "brightness": info.current,
            "display": info.display_id,
            "display_name": info.name,
            "backend": info.backend,
            "monitor_count": len(displays),
        }

    def set_brightness(self, level: int, display: Optional[str] = None) -> dict:
        requested = _validate_int_range(level, "Brightness level", 0, 100)
        bounded = max(self._floor, requested)
        before_info = self._adapter.get_brightness(display)
        previous = before_info.current
        # Bind write + readback strictly to the SAME display_id
        after_write = self._adapter.set_brightness(bounded, before_info.display_id)
        actual, verified, hardware_rounded = self._verify_readback(
            bounded, before_info.display_id, after_write
        )
        return {
            "ok": True,
            "action": "brightness_set",
            "verified": verified,
            "hardware_rounded": hardware_rounded,
            "requested_level": requested,
            "target_level": bounded,
            "applied_floor": bounded > requested,
            "safe_floor": self._floor,
            "previous_brightness": previous,
            "brightness": actual.current,
            "display": actual.display_id,
            "display_name": actual.name,
            "backend": actual.backend,
            **({} if verified else {"unverified_reason": "display_readback_mismatch"}),
        }

    def increase_brightness(self, amount: int = 10, display: Optional[str] = None) -> dict:
        step = _validate_int_range(amount, "Increase amount", 1, 100)
        current_info = self._adapter.get_brightness(display)
        previous = int(current_info.current)
        target = min(100, previous + step)
        after_write = self._adapter.set_brightness(target, current_info.display_id)
        actual, verified, hardware_rounded = self._verify_readback(
            target, current_info.display_id, after_write
        )
        return {
            "ok": True,
            "action": "brightness_increased",
            "verified": verified,
            "hardware_rounded": hardware_rounded,
            "target_level": target,
            "previous_brightness": previous,
            "brightness": actual.current,
            "display": actual.display_id,
            "display_name": actual.name,
            "backend": actual.backend,
            **({} if verified else {"unverified_reason": "display_readback_mismatch"}),
        }

    def decrease_brightness(self, amount: int = 10, display: Optional[str] = None) -> dict:
        step = _validate_int_range(amount, "Decrease amount", 1, 100)
        current_info = self._adapter.get_brightness(display)
        previous = int(current_info.current)
        target = max(self._floor, previous - step)
        after_write = self._adapter.set_brightness(target, current_info.display_id)
        actual, verified, hardware_rounded = self._verify_readback(
            target, current_info.display_id, after_write
        )
        return {
            "ok": True,
            "action": "brightness_decreased",
            "verified": verified,
            "hardware_rounded": hardware_rounded,
            "target_level": target,
            "safe_floor": self._floor,
            "previous_brightness": previous,
            "brightness": actual.current,
            "display": actual.display_id,
            "display_name": actual.name,
            "backend": actual.backend,
            **({} if verified else {"unverified_reason": "display_readback_mismatch"}),
        }
