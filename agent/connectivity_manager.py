"""Safe Windows connectivity, theme, audio-device & Settings-shortcut manager (Phase 9).

Design principles:
- Strictly non-credential: never reads Wi-Fi passwords, SSID keys, tokens, or private titles.
- Explicit capability honesty: distinguishes read_only, direct, approval_required,
  settings_shortcut, and unsupported states.
- Safe allowlisted ms-settings:* shortcuts never claim they changed the setting.
- Disruptive toggles (Wi-Fi, Bluetooth, airplane mode, dark mode, battery saver) go through
  an injectable adapter so automated tests NEVER touch real hardware or connectivity.
"""

from __future__ import annotations

import os
import subprocess
from typing import Dict, List, Optional, Protocol

ALLOWED_SETTINGS_PAGES: Dict[str, str] = {
    "wifi": "ms-settings:network-wifi",
    "bluetooth": "ms-settings:bluetooth",
    "airplane": "ms-settings:network-airplanemode",
    "nightlight": "ms-settings:nightlight",
    "display": "ms-settings:display",
    "sound": "ms-settings:sound",
    "batterysaver": "ms-settings:powersleep",
    "colors": "ms-settings:colors",
    "windowsupdate": "ms-settings:windowsupdate",
    "startupapps": "ms-settings:startupapps",
}


class ConnectivityAdapter(Protocol):
    def get_status(self) -> dict:
        """Return safe non-credential connectivity & theme status."""

    def get_battery_saver_status(self) -> dict:
        """Return documented read-only Windows Energy/Battery Saver status."""

    def list_audio_devices(self) -> List[dict]:
        """Return safe list of audio playback devices."""

    def set_radio(self, radio: str, enabled: bool) -> dict:
        """Toggle wifi or bluetooth when supported by Windows WinRT radio API."""

    def set_dark_mode(self, enabled: bool) -> dict:
        """Toggle Windows app/system dark mode when supported."""

    def open_settings_uri(self, uri: str) -> None:
        """Open an allowlisted ms-settings:* URI."""


class WindowsConnectivityAdapter:
    """Real Windows read-only/allowlisted connectivity backend (no credential reads)."""

    def _run_ps_json(self, script: str, timeout: float = 4.0) -> Optional[object]:
        if os.name != "nt":
            return None
        try:
            proc = subprocess.run(
                ["powershell.exe", "-NoProfile", "-Command", script],
                capture_output=True,
                text=True,
                timeout=timeout,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode != 0 or not (proc.stdout or "").strip():
                return None
            import json

            return json.loads(proc.stdout.strip())
        except Exception:
            return None

    def get_battery_saver_status(self) -> dict:
        """Read actual Energy/Battery Saver state via documented non-elevated Windows APIs."""
        if os.name != "nt":
            return {
                "status": "unknown",
                "active": None,
                "source": "unsupported_os",
                "direct_toggle_supported": False,
            }

        win32_active: Optional[bool] = None
        try:
            import ctypes

            class _SYSTEM_POWER_STATUS(ctypes.Structure):
                _fields_ = [
                    ("ACLineStatus", ctypes.c_ubyte),
                    ("BatteryFlag", ctypes.c_ubyte),
                    ("BatteryLifePercent", ctypes.c_ubyte),
                    ("SystemStatusFlag", ctypes.c_ubyte),
                    ("BatteryLifeTime", ctypes.c_ulong),
                    ("BatteryFullLifeTime", ctypes.c_ulong),
                ]

            sps = _SYSTEM_POWER_STATUS()
            if ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(sps)):
                win32_active = bool(sps.SystemStatusFlag & 1)
                if win32_active:
                    return {
                        "status": "on",
                        "active": True,
                        "source": "get_system_power_status",
                        "direct_toggle_supported": False,
                    }
        except Exception:
            win32_active = None

        try:
            proc = subprocess.run(
                [
                    "powershell.exe",
                    "-NoProfile",
                    "-Command",
                    "Add-Type -AssemblyName System.Runtime.WindowsRuntime; "
                    "[Windows.System.Power.PowerManager, Windows.System.Power, ContentType=WindowsRuntime] | Out-Null; "
                    "[string][Windows.System.Power.PowerManager]::EnergySaverStatus",
                ],
                capture_output=True,
                text=True,
                timeout=3.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            raw = (proc.stdout or "").strip().lower()
            if proc.returncode == 0 and raw in {"on", "off", "disabled"}:
                return {
                    "status": raw,
                    "active": raw == "on",
                    "source": "winrt_power_manager",
                    "direct_toggle_supported": False,
                }
        except Exception:
            pass

        if win32_active is False:
            return {
                "status": "off",
                "active": False,
                "source": "get_system_power_status",
                "direct_toggle_supported": False,
            }

        return {
            "status": "unknown",
            "active": None,
            "source": "unavailable",
            "direct_toggle_supported": False,
        }

    def get_status(self) -> dict:
        wifi_state = "unknown"
        bt_state = "unknown"
        dark_mode: Optional[bool] = None

        if os.name == "nt":
            adapters = self._run_ps_json(
                "Get-NetAdapter -ErrorAction SilentlyContinue | "
                "Select-Object Name,InterfaceDescription,Status,PhysicalMediaType | "
                "ConvertTo-Json -Compress",
                timeout=4.0,
            )
            rows = adapters if isinstance(adapters, list) else ([adapters] if isinstance(adapters, dict) else [])
            wifi_rows = [
                r for r in rows
                if "802.11" in str(r.get("PhysicalMediaType") or "")
                or "wi-fi" in str(r.get("Name") or "").lower()
                or "wireless" in str(r.get("InterfaceDescription") or "").lower()
            ]
            if wifi_rows:
                wifi_state = "on" if any(str(r.get("Status") or "").lower() == "up" for r in wifi_rows) else "off"
            else:
                wifi_state = "unavailable"

            bt_rows = [
                r for r in rows
                if "bluetooth" in str(r.get("Name") or "").lower()
                or "bluetooth" in str(r.get("InterfaceDescription") or "").lower()
            ]
            if bt_rows:
                bt_state = "on" if any(str(r.get("Status") or "").lower() == "up" for r in bt_rows) else "off"
            else:
                bt_state = "unavailable"

            try:
                import winreg

                with winreg.OpenKey(
                    winreg.HKEY_CURRENT_USER,
                    r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                ) as key:
                    val, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
                    dark_mode = (int(val) == 0)
            except Exception:
                dark_mode = None

        battery_saver = self.get_battery_saver_status()
        return {
            "wifi": wifi_state,
            "bluetooth": bt_state,
            "dark_mode": dark_mode,
            "night_light": "settings_shortcut",
            "airplane_mode": "settings_shortcut",
            "battery_saver": battery_saver.get("status", "unknown"),
        }

    def list_audio_devices(self) -> List[dict]:
        if os.name != "nt":
            return []
        raw = self._run_ps_json(
            "Get-CimInstance Win32_SoundDevice -ErrorAction SilentlyContinue | "
            "Select-Object Name,Status | ConvertTo-Json -Compress",
            timeout=3.5,
        )
        rows = raw if isinstance(raw, list) else ([raw] if isinstance(raw, dict) else [])
        out: List[dict] = []
        for r in rows[:12]:
            name = str(r.get("Name") or "").strip()
            if name:
                out.append({
                    "name": name[:96],
                    "status": str(r.get("Status") or "unknown").lower(),
                    "is_headphone_hint": any(
                        tok in name.lower() for tok in ("headphone", "headset", "earbud", "buds", "airpod")
                    ),
                })
        return out

    def set_radio(self, radio: str, enabled: bool) -> dict:
        if os.name != "nt":
            return {
                "ok": False,
                "status": "unsupported",
                "reason": "Radio controls are only available on Windows.",
                "settings_page": radio,
            }
        # Never perform hidden elevation or registry hacks. Provide honest WinRT/Settings fallback.
        return {
            "ok": False,
            "status": "settings_shortcut_required",
            "changed": False,
            "radio": radio,
            "requested_enabled": bool(enabled),
            "reason": f"Direct {radio.upper()} toggle requires Windows Settings permission on this configuration.",
            "settings_page": radio,
            "settings_uri": ALLOWED_SETTINGS_PAGES.get(radio, "ms-settings:network-wifi"),
        }

    def set_dark_mode(self, enabled: bool) -> dict:
        if os.name != "nt":
            return {
                "ok": False,
                "status": "unsupported",
                "reason": "Windows theme control is only available on Windows.",
                "settings_page": "colors",
            }
        current_dark = None
        try:
            import winreg
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            ) as key:
                val, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
                current_dark = (int(val) == 0)
        except Exception:
            current_dark = None

        if current_dark is not None and current_dark == bool(enabled):
            mode_label = "Dark" if enabled else "Light"
            return {
                "ok": True,
                "verified": True,
                "changed": False,
                "already_in_state": True,
                "shortcut_opened": False,
                "manual_required": False,
                "status": "already_dark" if enabled else "already_light",
                "requested_dark_mode": bool(enabled),
                "settings_page": "colors",
                "message": f"Windows pehle se {mode_label} mode mein hai.",
            }

        uri = ALLOWED_SETTINGS_PAGES["colors"]
        try:
            self.open_settings_uri(uri)
        except Exception as exc:
            return {
                "ok": False,
                "verified": False,
                "changed": False,
                "manual_required": True,
                "shortcut_opened": False,
                "status": "settings_open_failed",
                "requested_dark_mode": bool(enabled),
                "settings_page": "colors",
                "error": str(exc) or "Could not open Windows Colors settings.",
                "message": "Windows Colors settings open nahi ho paayi.",
            }
        return {
            "ok": True,
            "verified": False,
            "changed": False,
            "manual_required": True,
            "shortcut_opened": True,
            "status": "settings_opened_manual_required",
            "requested_dark_mode": bool(enabled),
            "settings_page": "colors",
            "uri": uri,
            "message": "Windows Colors settings khol di hain. Dark/Light theme aapko manually select karni hogi.",
        }

    def open_settings_uri(self, uri: str) -> None:
        if os.name != "nt":
            raise RuntimeError("Windows Settings shortcuts are only available on Windows.")
        os.startfile(uri)  # type: ignore[attr-defined]


class ConnectivityManager:
    def __init__(self, adapter: ConnectivityAdapter | None = None) -> None:
        self._adapter = adapter or WindowsConnectivityAdapter()

    def get_connectivity_status(self) -> dict:
        data = self._adapter.get_status()
        return {
            "ok": True,
            "action": "connectivity_status",
            **data,
            "capabilities": {
                "wifi": "settings_shortcut",
                "bluetooth": "settings_shortcut",
                "airplane_mode": "settings_shortcut",
                "battery_saver": "settings_shortcut",
                "night_light": "settings_shortcut",
                "dark_mode": "settings_shortcut",
            },
        }

    def get_audio_devices(self) -> dict:
        devices = self._adapter.list_audio_devices()
        return {
            "ok": True,
            "action": "audio_devices",
            "devices": devices,
            "count": len(devices),
            "headphones_detected": any(bool(d.get("is_headphone_hint")) for d in devices),
        }

    def set_wifi(self, enabled: bool) -> dict:
        if type(enabled) is not bool:
            raise ValueError("enabled must be a boolean.")
        return self._adapter.set_radio("wifi", enabled)

    def set_bluetooth(self, enabled: bool) -> dict:
        if type(enabled) is not bool:
            raise ValueError("enabled must be a boolean.")
        return self._adapter.set_radio("bluetooth", enabled)

    def set_airplane_mode(self, enabled: bool) -> dict:
        if type(enabled) is not bool:
            raise ValueError("enabled must be a boolean.")
        return {
            "ok": False,
            "status": "settings_shortcut_required",
            "changed": False,
            "requested_enabled": enabled,
            "reason": "Airplane mode is disruptive and managed safely via Windows Settings.",
            "settings_page": "airplane",
            "settings_uri": ALLOWED_SETTINGS_PAGES["airplane"],
        }

    def get_battery_saver_status(self) -> dict:
        getter = getattr(self._adapter, "get_battery_saver_status", None)
        if callable(getter):
            try:
                res = getter()
                if isinstance(res, dict):
                    return {
                        "ok": True,
                        "status": str(res.get("status") or "unknown").lower(),
                        "active": res.get("active"),
                        "source": str(res.get("source") or "adapter"),
                        "direct_toggle_supported": bool(res.get("direct_toggle_supported", False)),
                    }
            except Exception:
                pass
        return {
            "ok": True,
            "status": "unknown",
            "active": None,
            "source": "unavailable",
            "direct_toggle_supported": False,
        }

    def set_battery_saver(self, enabled: bool) -> dict:
        if type(enabled) is not bool:
            raise ValueError("enabled must be a boolean.")

        current = self.get_battery_saver_status()
        cur_status = str(current.get("status") or "unknown").lower()
        cur_active = current.get("active")

        if enabled is False and (cur_active is False or cur_status in {"off", "disabled"}):
            return {
                "ok": True,
                "verified": True,
                "changed": False,
                "already_in_state": True,
                "shortcut_opened": False,
                "manual_required": False,
                "status": "already_off",
                "requested_enabled": False,
                "battery_saver": cur_status if cur_status in {"off", "disabled"} else "off",
                "message": "Battery saver pehle se off hai.",
            }
        if enabled is True and (cur_active is True or cur_status == "on"):
            return {
                "ok": True,
                "verified": True,
                "changed": False,
                "already_in_state": True,
                "shortcut_opened": False,
                "manual_required": False,
                "status": "already_on",
                "requested_enabled": True,
                "battery_saver": "on",
                "message": "Battery saver pehle se on hai.",
            }

        uri = ALLOWED_SETTINGS_PAGES["batterysaver"]
        try:
            self._adapter.open_settings_uri(uri)
        except Exception as exc:
            return {
                "ok": False,
                "verified": False,
                "changed": False,
                "manual_required": True,
                "shortcut_opened": False,
                "status": "settings_open_failed",
                "requested_enabled": enabled,
                "battery_saver": cur_status,
                "settings_page": "batterysaver",
                "error": str(exc) or "Could not open Windows Battery Saver settings.",
                "message": "Battery Saver settings open nahi ho paayi.",
            }

        return {
            "ok": True,
            "verified": False,
            "changed": False,
            "manual_required": True,
            "shortcut_opened": True,
            "status": "settings_opened_manual_required",
            "requested_enabled": enabled,
            "battery_saver": cur_status,
            "settings_page": "batterysaver",
            "uri": uri,
            "message": "Battery Saver settings khol di hain. Switch aapko manually badalna hoga.",
        }

    def set_dark_mode(self, enabled: bool) -> dict:
        if type(enabled) is not bool:
            raise ValueError("enabled must be a boolean.")
        return self._adapter.set_dark_mode(enabled)

    def open_settings_page(self, page: str) -> dict:
        key = str(page or "").strip().lower().replace("-", "").replace("_", "").replace(" ", "")
        if key not in ALLOWED_SETTINGS_PAGES:
            allowed = ", ".join(sorted(ALLOWED_SETTINGS_PAGES.keys()))
            raise ValueError(f"Unsupported Settings page '{page}'. Allowed: {allowed}.")
        uri = ALLOWED_SETTINGS_PAGES[key]
        self._adapter.open_settings_uri(uri)
        return {
            "ok": True,
            "action": "settings_shortcut_opened",
            "page": key,
            "uri": uri,
            "changed": False,
            "shortcut_opened": True,
            "message": f"Opened Windows Settings ({key}); no setting was changed automatically.",
        }
