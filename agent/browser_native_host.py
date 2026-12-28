"""Chrome/Edge/Brave stdio Native Messaging Host for Naina AI Browser Bridge.

Speaks the Chromium Native Messaging protocol (4-byte uint32 little-endian length prefix + UTF-8 JSON)
over binary stdin/stdout and relays authenticated state/commands over loopback HTTP (`127.0.0.1`) to the
running `BrowserExtensionBridge` inside `naina-agent`.

Zero remote debugging ports, zero cookies/password collection.
"""

from __future__ import annotations

import json
import os
import struct
import sys
import threading
import time
from pathlib import Path
from typing import Any, BinaryIO, Callable, Dict, Optional

import requests

MAX_NATIVE_MSG_BYTES = 1024 * 1024  # 1 MiB Chrome Native Messaging read limit
HOST_VERSION = "0.1.21"


def default_runtime_state_path() -> Path:
    override = os.environ.get("NAINA_BRIDGE_RUNTIME_FILE", "").strip()
    if override:
        return Path(override)
    appdata = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
    return Path(appdata) / "naina-voice" / "browser" / "bridge_runtime.json"


def _ensure_binary_stdio() -> None:
    if sys.platform == "win32":
        import msvcrt

        for stream in (sys.stdin, sys.stdout):
            try:
                msvcrt.setmode(stream.fileno(), os.O_BINARY)
            except Exception:
                pass


def read_native_message(stream: BinaryIO) -> Optional[dict]:
    """Reads one length-prefixed JSON message from Chromium stdin; returns None cleanly on EOF."""
    raw_len = stream.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    if msg_len == 0:
        return {}
    if msg_len > MAX_NATIVE_MSG_BYTES:
        raise ValueError(f"Native message size {msg_len} exceeds 1 MiB cap.")
    payload = b""
    while len(payload) < msg_len:
        chunk = stream.read(msg_len - len(payload))
        if not chunk:
            return None
        payload += chunk
    data = json.loads(payload.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Native message JSON root must be an object.")
    return data


def write_native_message(
    stream: BinaryIO,
    payload: dict,
    write_lock: Optional[threading.Lock] = None,
) -> None:
    """Writes one 4-byte little-endian uint32 framed UTF-8 JSON message to stdout."""
    encoded = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if len(encoded) > MAX_NATIVE_MSG_BYTES:
        raise ValueError("Outbound native message exceeds 1 MiB limit.")
    frame = struct.pack("<I", len(encoded)) + encoded
    if write_lock is not None:
        with write_lock:
            stream.write(frame)
            stream.flush()
    else:
        stream.write(frame)
        stream.flush()


class NativeHostRelay:
    """Relays bidirectional Native Messaging frames between Chromium stdio and local BrowserExtensionBridge."""

    def __init__(
        self,
        *,
        stdin_stream: Optional[BinaryIO] = None,
        stdout_stream: Optional[BinaryIO] = None,
        runtime_file: Optional[Path] = None,
        http_get: Optional[Callable[..., Any]] = None,
        http_post: Optional[Callable[..., Any]] = None,
        poll_interval_sec: float = 0.05,
    ) -> None:
        self._stdin = stdin_stream or getattr(sys.stdin, "buffer", sys.stdin)
        self._stdout = stdout_stream or getattr(sys.stdout, "buffer", sys.stdout)
        self._runtime_file = Path(runtime_file) if runtime_file else default_runtime_state_path()
        self._http_get = http_get or requests.get
        self._http_post = http_post or requests.post
        self._poll_interval = max(0.02, float(poll_interval_sec))
        self._write_lock = threading.Lock()
        self._stop_event = threading.Event()
        self._endpoint_cache: Optional[Dict[str, Any]] = None

    def _load_endpoint(self, force_reload: bool = False) -> Optional[Dict[str, Any]]:
        if self._endpoint_cache is not None and not force_reload:
            return self._endpoint_cache
        try:
            if not self._runtime_file.exists():
                self._endpoint_cache = None
                return None
            raw = json.loads(self._runtime_file.read_text(encoding="utf-8"))
            port = int(raw.get("port") or 0)
            token = str(raw.get("token") or "")
            if port <= 0 or not token:
                return None
            self._endpoint_cache = {"port": port, "token": token}
            return self._endpoint_cache
        except Exception:
            self._endpoint_cache = None
            return None

    def _post_state(self, data: dict) -> bool:
        for attempt in range(2):
            ep = self._load_endpoint(force_reload=(attempt > 0))
            if not ep:
                return False
            try:
                resp = self._http_post(
                    f"http://127.0.0.1:{ep['port']}/state",
                    headers={"X-Naina-Ext-Token": ep["token"], "Content-Type": "application/json"},
                    json=data,
                    timeout=1.5,
                )
                if getattr(resp, "status_code", 0) == 200:
                    return True
            except Exception:
                self._endpoint_cache = None
        return False

    def _poll_commands_loop(self) -> None:
        reload_next = False
        while not self._stop_event.is_set():
            ep = self._load_endpoint(force_reload=reload_next)
            reload_next = False
            if ep:
                try:
                    resp = self._http_get(
                        f"http://127.0.0.1:{ep['port']}/commands",
                        headers={"X-Naina-Ext-Token": ep["token"]},
                        timeout=1.5,
                    )
                    if getattr(resp, "status_code", 0) == 200:
                        body = resp.json() if hasattr(resp, "json") else json.loads(resp.text)
                        cmds = body.get("commands") if isinstance(body, dict) else []
                        for cmd in cmds or []:
                            write_native_message(self._stdout, cmd, self._write_lock)
                    else:
                        reload_next = True
                except Exception:
                    self._endpoint_cache = None
                    reload_next = True
            else:
                reload_next = True
            self._stop_event.wait(self._poll_interval)

    def _send_ack(self, msg: dict) -> None:
        msg_type = str(msg.get("type") or "")
        if msg_type == "handshake":
            write_native_message(
                self._stdout,
                {
                    "type": "handshake_ack",
                    "ok": True,
                    "hostVersion": HOST_VERSION,
                    "timestamp": time.time(),
                },
                self._write_lock,
            )
        elif msg_type == "ping":
            write_native_message(
                self._stdout,
                {
                    "type": "pong",
                    "ok": True,
                    "hostVersion": HOST_VERSION,
                    "commandId": msg.get("commandId"),
                },
                self._write_lock,
            )

    def run(self) -> int:
        self._stop_event.clear()
        poller = threading.Thread(target=self._poll_commands_loop, daemon=True)
        poller.start()
        try:
            while not self._stop_event.is_set():
                msg = read_native_message(self._stdin)
                if msg is None:
                    break
                if msg:
                    self._send_ack(msg)
                    self._post_state(msg)
        except Exception:
            pass
        finally:
            self._stop_event.set()
            try:
                self._post_state({"type": "disconnect", "reason": "native_host_eof"})
            except Exception:
                pass
            poller.join(timeout=0.5)
        return 0


def run_native_messaging_host(
    runtime_file: Optional[Path] = None,
) -> int:
    _ensure_binary_stdio()
    relay = NativeHostRelay(runtime_file=runtime_file)
    return relay.run()


if __name__ == "__main__":
    raise SystemExit(run_native_messaging_host())
