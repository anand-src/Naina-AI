"""Controlled graceful Windows restart/shutdown dispatcher (confirmation-gated upstream)."""

from __future__ import annotations

import os
import subprocess
from typing import Protocol


class PowerAdapter(Protocol):
    def trigger_restart(self, delay_seconds: int = 5) -> None:
        """Schedule a graceful Windows restart without force-closing apps."""

    def trigger_shutdown(self, delay_seconds: int = 5) -> None:
        """Schedule a graceful Windows shutdown without force-closing apps."""


class WindowsPowerAdapter:
    """Safe graceful shutdown.exe adapter (never passes /f)."""

    def _run(self, flag: str, delay_seconds: int) -> None:
        if os.name != "nt":
            raise RuntimeError("Windows power operations are supported only on Windows.")
        delay = max(2, min(60, int(delay_seconds)))
        proc = subprocess.run(
            ["shutdown.exe", flag, "/t", str(delay)],
            capture_output=True,
            text=True,
            timeout=5.0,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "").strip()
            raise RuntimeError(err or f"shutdown.exe exited with status {proc.returncode}")

    def trigger_restart(self, delay_seconds: int = 5) -> None:
        self._run("/r", delay_seconds)

    def trigger_shutdown(self, delay_seconds: int = 5) -> None:
        self._run("/s", delay_seconds)


class PowerManager:
    def __init__(self, adapter: PowerAdapter | None = None) -> None:
        self._adapter = adapter or WindowsPowerAdapter()

    def restart_computer(self, delay_seconds: int = 5) -> dict:
        delay = max(2, min(60, int(delay_seconds)))
        self._adapter.trigger_restart(delay)
        return {
            "ok": True,
            "action": "restart_scheduled",
            "delay_seconds": delay,
            "graceful": True,
        }

    def shutdown_computer(self, delay_seconds: int = 5) -> dict:
        delay = max(2, min(60, int(delay_seconds)))
        self._adapter.trigger_shutdown(delay)
        return {
            "ok": True,
            "action": "shutdown_scheduled",
            "delay_seconds": delay,
            "graceful": True,
        }
