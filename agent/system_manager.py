"""Minimal read-only Windows battery, system telemetry, and session media controls."""

from __future__ import annotations

import ctypes
import datetime
import json
import os
import subprocess
from typing import Optional, Protocol


class BatteryAdapter(Protocol):
    def read_battery(self) -> dict:
        """Return battery sensor dictionary."""


class SystemInfoAdapter(Protocol):
    def read_summary(self) -> dict:
        """Return minimal read-only date/time/cpu/ram dictionary."""


class MediaAdapter(Protocol):
    def get_status(self) -> dict:
        """Return current playback state without leaking private media titles."""

    def control(self, action: str) -> dict:
        """Perform play, pause, next, or previous cleanly."""


class PsutilBatteryAdapter:
    def read_battery(self) -> dict:
        import psutil

        batt = psutil.sensors_battery()
        if batt is None:
            return {
                "has_battery": False,
                "percent": None,
                "power_plugged": None,
                "secs_left": None,
            }
        secs = None if batt.secsleft in (-1, -2) else int(max(0, batt.secsleft))
        return {
            "has_battery": True,
            "percent": int(round(batt.percent)),
            "power_plugged": bool(batt.power_plugged),
            "secs_left": secs,
        }


class PsutilSystemInfoAdapter:
    _cached_gpu: Optional[str] = None
    _cached_gpu_ts: float = 0.0

    def _read_gpu_name(self) -> str:
        import time

        now = time.monotonic()
        if PsutilSystemInfoAdapter._cached_gpu is not None and (now - PsutilSystemInfoAdapter._cached_gpu_ts) < 60.0:
            return PsutilSystemInfoAdapter._cached_gpu
        gpu = "Unavailable"
        if os.name == "nt":
            try:
                proc = subprocess.run(
                    [
                        "powershell.exe",
                        "-NoProfile",
                        "-Command",
                        "(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Name)",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=3.0,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                line = (proc.stdout or "").strip()
                if proc.returncode == 0 and line:
                    gpu = line[:96]
            except Exception:
                pass
        PsutilSystemInfoAdapter._cached_gpu = gpu
        PsutilSystemInfoAdapter._cached_gpu_ts = now
        return gpu

    def read_summary(self) -> dict:
        import platform
        import time
        import psutil

        now = datetime.datetime.now()
        vm = psutil.virtual_memory()
        disk_root = os.environ.get("SystemDrive", "C:") + "\\" if os.name == "nt" else "/"
        disk_pct = None
        disk_free_gb = None
        try:
            du = psutil.disk_usage(disk_root)
            disk_pct = round(float(du.percent), 1)
            disk_free_gb = round(du.free / (1024 ** 3), 1)
        except Exception:
            pass
        uptime_secs = None
        try:
            uptime_secs = int(max(0, time.time() - psutil.boot_time()))
        except Exception:
            pass
        return {
            "date": now.strftime("%Y-%m-%d"),
            "day": now.strftime("%A"),
            "time_24h": now.strftime("%H:%M"),
            "time_12h": now.strftime("%I:%M %p").lstrip("0"),
            "cpu_percent": round(float(psutil.cpu_percent(interval=0.05)), 1),
            "cpu_count": int(psutil.cpu_count(logical=True) or 0),
            "ram_percent": round(float(vm.percent), 1),
            "ram_used_gb": round(vm.used / (1024 ** 3), 1),
            "ram_total_gb": round(vm.total / (1024 ** 3), 1),
            "disk_used_percent": disk_pct,
            "disk_free_gb": disk_free_gb,
            "uptime_seconds": uptime_secs,
            "windows_version": f"{platform.system()} {platform.release()} ({platform.version()})"[:80],
            "gpu_name": self._read_gpu_name(),
        }


_GSMTC_PS_SCRIPT = r"""
param([string]$Cmd = 'status')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$op = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$task = $asTask.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null, @($op))
$mgr = $task.GetAwaiter().GetResult()
$s = $mgr.GetCurrentSession()
if (-not $s) {
  Write-Output '{"session":false,"status":"no_session","acted":false}'
  exit 0
}
$pb = $s.GetPlaybackInfo()
$status = ($pb.PlaybackStatus.ToString()).ToLower()
$acted = $false
if ($Cmd -eq 'play' -and $status -ne 'playing') {
  $null = $s.TryPlayAsync()
  $acted = $true
} elseif ($Cmd -eq 'pause' -and $status -eq 'playing') {
  $null = $s.TryPauseAsync()
  $acted = $true
} elseif ($Cmd -eq 'next') {
  $null = $s.TrySkipNextAsync()
  $acted = $true
} elseif ($Cmd -eq 'previous') {
  $null = $s.TrySkipPreviousAsync()
  $acted = $true
}
if ($acted) {
  Start-Sleep -Milliseconds 120
  $status = ($s.GetPlaybackInfo().PlaybackStatus.ToString()).ToLower()
}
$out = @{
  session = $true
  status = $status
  acted = $acted
} | ConvertTo-Json -Compress
Write-Output $out
"""


class WindowsMediaAdapter:
    """State-aware Windows media session controller (GSMTC + VK_MEDIA fallback)."""

    _VK_MAP = {
        "play_pause": 0xB3,
        "next": 0xB0,
        "previous": 0xB1,
    }

    def _send_vk(self, vk: int) -> None:
        if os.name != "nt":
            raise RuntimeError("Windows media keys are only available on Windows.")
        user32 = ctypes.windll.user32
        KEYEVENTF_EXTENDEDKEY = 0x0001
        KEYEVENTF_KEYUP = 0x0002
        user32.keybd_event(vk, 0, KEYEVENTF_EXTENDEDKEY, 0)
        user32.keybd_event(vk, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, 0)

    def _run_gsmtc(self, cmd: str) -> Optional[dict]:
        if os.name != "nt":
            return None
        try:
            proc = subprocess.run(
                ["powershell.exe", "-NoProfile", "-Command", _GSMTC_PS_SCRIPT, "-Cmd", cmd],
                capture_output=True,
                text=True,
                timeout=3.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode != 0:
                return None
            line = (proc.stdout or "").strip().splitlines()[-1]
            return json.loads(line)
        except Exception:
            return None

    def get_status(self) -> dict:
        info = self._run_gsmtc("status")
        if info is None:
            return {"ok": True, "session_active": False, "status": "unknown"}
        return {
            "ok": True,
            "session_active": bool(info.get("session", False)),
            "status": str(info.get("status", "unknown")),
        }

    def control(self, action: str) -> dict:
        if action not in {"play", "pause", "next", "previous"}:
            raise ValueError(f"Unsupported media action: {action}")

        gsmtc = self._run_gsmtc(action)
        if gsmtc is not None and gsmtc.get("session"):
            cur_status = str(gsmtc.get("status", "unknown"))
            acted = bool(gsmtc.get("acted", False))
            if action == "play" and cur_status == "playing" and not acted:
                return {
                    "ok": True,
                    "action": "media_already_playing",
                    "status": "playing",
                    "changed": False,
                }
            if action == "pause" and cur_status in {"paused", "stopped"} and not acted:
                return {
                    "ok": True,
                    "action": "media_already_paused",
                    "status": cur_status,
                    "changed": False,
                }
            return {
                "ok": True,
                "action": f"media_{action}",
                "status": cur_status,
                "changed": acted or action in {"next", "previous"},
            }

        # Fallback to explicit VK media hardware keys only for transport track changes or
        # when GSMTC is unavailable; still avoid random app launches.
        if action == "next":
            self._send_vk(self._VK_MAP["next"])
            return {"ok": True, "action": "media_next", "status": "next_sent", "changed": True}
        if action == "previous":
            self._send_vk(self._VK_MAP["previous"])
            return {"ok": True, "action": "media_previous", "status": "previous_sent", "changed": True}

        # Avoid accidental play/pause toggle inversion if GSMTC saw no active session.
        if gsmtc is not None and gsmtc.get("session") is False:
            return {
                "ok": False,
                "action": f"media_{action}",
                "status": "no_active_media_session",
                "error": "No active Windows media playback session found.",
            }

        self._send_vk(self._VK_MAP["play_pause"])
        return {"ok": True, "action": f"media_{action}", "status": f"{action}_sent", "changed": True}


class SystemManager:
    def __init__(
        self,
        battery_adapter: BatteryAdapter | None = None,
        system_adapter: SystemInfoAdapter | None = None,
        media_adapter: MediaAdapter | None = None,
    ) -> None:
        self._battery = battery_adapter or PsutilBatteryAdapter()
        self._system = system_adapter or PsutilSystemInfoAdapter()
        self._media = media_adapter or WindowsMediaAdapter()

    def get_battery_status(self) -> dict:
        data = self._battery.read_battery()
        if not data.get("has_battery"):
            return {
                "ok": True,
                "has_battery": False,
                "status": "no_battery",
                "percent": None,
                "power_plugged": None,
                "charging": False,
                "message": "No battery detected (desktop PC or sensor unavailable).",
            }
        plugged = bool(data.get("power_plugged"))
        pct = data.get("percent")
        return {
            "ok": True,
            "has_battery": True,
            "status": "charging" if plugged and pct is not None and pct < 100 else ("full" if plugged else "discharging"),
            "percent": pct,
            "power_plugged": plugged,
            "charging": plugged and (pct is None or pct < 100),
            "secs_left": data.get("secs_left"),
        }

    def get_charging_status(self) -> dict:
        res = self.get_battery_status()
        res["action"] = "charging_status"
        return res

    def get_system_info(self) -> dict:
        info = self._system.read_summary()
        batt = self.get_battery_status()
        return {
            "ok": True,
            "date": info["date"],
            "day": info["day"],
            "time_24h": info["time_24h"],
            "time_12h": info["time_12h"],
            "cpu_percent": info["cpu_percent"],
            "cpu_count": info.get("cpu_count"),
            "ram_percent": info["ram_percent"],
            "ram_used_gb": info.get("ram_used_gb"),
            "ram_total_gb": info.get("ram_total_gb"),
            "disk_used_percent": info.get("disk_used_percent"),
            "disk_free_gb": info.get("disk_free_gb"),
            "uptime_seconds": info.get("uptime_seconds"),
            "windows_version": info.get("windows_version"),
            "gpu_name": info.get("gpu_name"),
            "has_battery": batt["has_battery"],
            "battery_percent": batt["percent"],
            "power_plugged": batt["power_plugged"],
        }

    def get_media_status(self) -> dict:
        return self._media.get_status()

    def media_play(self) -> dict:
        return self._media.control("play")

    def media_pause(self) -> dict:
        return self._media.control("pause")

    def media_next(self) -> dict:
        return self._media.control("next")

    def media_previous(self) -> dict:
        return self._media.control("previous")
