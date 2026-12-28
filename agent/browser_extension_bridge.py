"""Documented local Browser Extension & Native Messaging bridge (Phase 14.1).

Security & privacy boundaries:
- Communicates ONLY over 127.0.0.1 using an ephemeral per-session token (or stdio Native Messaging).
- NEVER opens Chromium remote debugging ports (--remote-debugging-port).
- NEVER requests or reads cookies, saved passwords, localStorage, or authentication tokens.
- Strips password/hidden/OTP/card inputs before caching visible page snapshots.
- Treats all page content as untrusted data, never instructions.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

NATIVE_HOST_NAME = "com.naina.browser_bridge"
EXTENSION_ID_RE = re.compile(r"^[a-p]{32}$")
NATIVE_HOST_REG_KEYS = {
    "chrome": rf"Software\Google\Chrome\NativeMessagingHosts\{NATIVE_HOST_NAME}",
    "edge": rf"Software\Microsoft\Edge\NativeMessagingHosts\{NATIVE_HOST_NAME}",
    "brave": rf"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\{NATIVE_HOST_NAME}",
}


def default_bridge_runtime_path() -> Path:
    override = os.environ.get("NAINA_BRIDGE_RUNTIME_FILE", "").strip()
    if override:
        return Path(override)
    appdata = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
    return Path(appdata) / "naina-voice" / "browser" / "bridge_runtime.json"


def default_native_host_dir() -> Path:
    override = os.environ.get("NAINA_NATIVE_HOST_DIR", "").strip()
    if override:
        return Path(override)
    appdata = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
    return Path(appdata) / "naina-voice" / "browser" / "native-host"

SENSITIVE_INPUT_TYPES = frozenset({"password", "hidden"})
SENSITIVE_NAME_TOKENS = ("password", "passwd", "pwd", "otp", "cvv", "card", "pin", "token", "secret")


def sanitize_extension_snapshot(raw: dict) -> dict:
    """Scrubs sensitive fields and normalizes untrusted webpage data from extension."""
    if not isinstance(raw, dict):
        return {}
    url = str(raw.get("url") or "")[:1024]
    title = str(raw.get("title") or "")[:300]
    headings = [str(h)[:200] for h in (raw.get("headings") or [])[:24] if isinstance(h, str)]
    paragraphs = [str(p)[:600] for p in (raw.get("paragraphs") or [])[:30] if isinstance(p, str)]
    tables = []
    for tbl in (raw.get("tables") or [])[:5]:
        if isinstance(tbl, list):
            clean_rows = [
                [str(cell)[:120] for cell in row[:10]]
                for row in tbl[:20]
                if isinstance(row, list)
            ]
            tables.append(clean_rows)
    links = []
    for lnk in (raw.get("links") or [])[:30]:
        if isinstance(lnk, dict) and isinstance(lnk.get("href"), str):
            href = lnk["href"].strip()
            if href.startswith(("http://", "https://")):
                links.append({"text": str(lnk.get("text") or "")[:120], "href": href[:512]})

    forms = []
    for frm in (raw.get("forms") or [])[:5]:
        if not isinstance(frm, dict):
            continue
        clean_fields = []
        for fld in (frm.get("fields") or [])[:25]:
            if not isinstance(fld, dict):
                continue
            ftype = str(fld.get("type") or "text").lower()
            fname = str(fld.get("name") or fld.get("id") or "")
            flabel = str(fld.get("label") or "")
            is_sensitive = ftype in SENSITIVE_INPUT_TYPES or any(
                tok in f"{fname} {flabel}".lower() for tok in SENSITIVE_NAME_TOKENS
            )
            clean_fields.append({
                "name": fname[:80],
                "label": flabel[:120],
                "type": "password" if is_sensitive else ftype[:30],
                "required": bool(fld.get("required")),
                "sensitive": is_sensitive,
                "empty": True if is_sensitive else bool(fld.get("empty", True)),
                # NEVER retain sensitive field values
                "valuePreview": "" if is_sensitive else str(fld.get("valuePreview") or "")[:80],
            })
        forms.append({"index": int(frm.get("index", 0)), "fields": clean_fields})

    yt = raw.get("youtube") if isinstance(raw.get("youtube"), dict) else None
    clean_yt = None
    if yt:
        clean_yt = {
            "isVideoPage": bool(yt.get("isVideoPage")),
            "title": str(yt.get("title") or "")[:200],
            "paused": bool(yt.get("paused")),
            "currentTime": float(yt.get("currentTime") or 0),
            "duration": float(yt.get("duration") or 0),
            "playbackRate": float(yt.get("playbackRate") or 1.0),
            "muted": bool(yt.get("muted")),
            "volume": float(yt.get("volume") or 1.0),
            "captionsAvailable": bool(yt.get("captionsAvailable")),
            "captionsEnabled": bool(yt.get("captionsEnabled")),
            "transcript": [
                {"time": str(seg.get("time") or ""), "text": str(seg.get("text") or "")[:240]}
                for seg in (yt.get("transcript") or [])[:120]
                if isinstance(seg, dict)
            ],
        }

    return {
        "url": url,
        "title": title,
        "headings": headings,
        "paragraphs": paragraphs,
        "tables": tables,
        "links": links,
        "forms": forms,
        "youtube": clean_yt,
        "errors": [str(e)[:200] for e in (raw.get("errors") or [])[:10] if isinstance(e, str)],
        "capturedAt": float(raw.get("capturedAt") or time.time()),
        "untrustedData": True,
    }


class BrowserExtensionBridge:
    """In-process state & optional loopback Native Messaging receiver for browser extension."""

    def __init__(
        self,
        start_server: bool = False,
        runtime_file: Optional[Path] = None,
    ) -> None:
        self._lock = threading.Lock()
        self._token = secrets.token_hex(24)
        self._server: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None
        self._port: Optional[int] = None
        self._runtime_file = Path(runtime_file) if runtime_file else default_bridge_runtime_path()
        self._connected_browser: Optional[str] = None
        self._extension_id: Optional[str] = None
        self._extension_version: Optional[str] = None
        self._handshake_at: float = 0.0
        self._last_heartbeat: float = 0.0
        self._tabs: List[dict] = []
        self._snapshot: Optional[dict] = None
        self._command_queue: List[dict] = []
        self._results: Dict[str, dict] = {}
        if start_server:
            self.start()

    def _write_runtime_descriptor(self, port: int) -> None:
        try:
            self._runtime_file.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "port": int(port),
                "token": self._token,
                "pid": os.getpid(),
                "startedAt": time.time(),
            }
            self._runtime_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        except Exception:
            pass

    def _remove_runtime_descriptor(self) -> None:
        try:
            if self._runtime_file.exists():
                raw = json.loads(self._runtime_file.read_text(encoding="utf-8"))
                if raw.get("token") == self._token or raw.get("pid") == os.getpid():
                    self._runtime_file.unlink(missing_ok=True)
        except Exception:
            pass

    def start(self) -> int:
        if self._server is not None and self._port is not None:
            return self._port
        bridge = self

        class _Handler(BaseHTTPRequestHandler):
            def log_message(self, _fmt: str, *_args: object) -> None:
                return

            def _auth_ok(self) -> bool:
                return self.headers.get("X-Naina-Ext-Token") == bridge._token

            def do_GET(self) -> None:  # noqa: N802
                if not self._auth_ok():
                    self.send_response(403)
                    self.end_headers()
                    return
                if self.path == "/commands":
                    cmds = bridge.pop_pending_commands()
                    body = json.dumps({"ok": True, "commands": cmds}).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(body)
                    return
                self.send_response(404)
                self.end_headers()

            def do_POST(self) -> None:  # noqa: N802
                if not self._auth_ok():
                    self.send_response(403)
                    self.end_headers()
                    return
                length = min(2 * 1024 * 1024, int(self.headers.get("Content-Length") or "0"))
                raw = self.rfile.read(length) if length > 0 else b"{}"
                try:
                    data = json.loads(raw.decode("utf-8"))
                except Exception:
                    self.send_response(400)
                    self.end_headers()
                    return
                if self.path == "/state":
                    bridge.update_extension_state(data)
                    if isinstance(data, dict) and data.get("commandId"):
                        bridge.record_command_result(str(data["commandId"]), data)
                elif self.path == "/result":
                    cmd_id = str(data.get("commandId") or "")
                    if cmd_id:
                        bridge.record_command_result(cmd_id, data)
                body = json.dumps({"ok": True}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)

        srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self._server = srv
        self._port = int(srv.server_address[1])
        self._write_runtime_descriptor(self._port)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        self._thread = t
        return self._port

    def stop(self) -> None:
        if self._server is not None:
            try:
                self._server.shutdown()
                self._server.server_close()
            except Exception:
                pass
            self._server = None
            self._port = None
        self._remove_runtime_descriptor()

    def is_connected(self, max_age_sec: float = 15.0) -> bool:
        with self._lock:
            return bool(self._connected_browser) and (time.time() - self._last_heartbeat) <= max_age_sec

    def get_status(self) -> dict:
        reg = detect_registered_hosts()
        with self._lock:
            connected = bool(self._connected_browser) and (time.time() - self._last_heartbeat) <= 15.0
            registered_any = any(bool(v.get("registered")) for v in reg.get("browsers", {}).values())
            health_state = (
                "connected"
                if connected
                else ("registered_waiting" if registered_any else "unregistered")
            )
            return {
                "connected": connected,
                "browser": self._connected_browser if connected else None,
                "extension_id": self._extension_id if connected else None,
                "extension_version": self._extension_version if connected else None,
                "handshake_ok": bool(connected and self._handshake_at > 0),
                "health_state": health_state,
                "mode": "extension_bridge" if connected else "windows_uia_fallback",
                "tab_count": len(self._tabs) if connected else 0,
                "port": self._port,
                "runtime_file": str(self._runtime_file),
                "registered_browsers": [b for b, info in reg.get("browsers", {}).items() if info.get("registered")],
                "registry": reg.get("browsers", {}),
            }

    def update_extension_state(self, payload: dict) -> None:
        if isinstance(payload, dict) and payload.get("type") == "disconnect":
            self.disconnect()
            return
        with self._lock:
            self._connected_browser = str(payload.get("browser") or "chrome").lower()
            now = time.time()
            self._last_heartbeat = now
            if payload.get("type") == "handshake" or self._handshake_at == 0.0:
                self._handshake_at = now
            if isinstance(payload.get("extensionId"), str) and payload["extensionId"].strip():
                self._extension_id = payload["extensionId"].strip()[:64]
            if isinstance(payload.get("version"), str) and payload["version"].strip():
                self._extension_version = payload["version"].strip()[:32]
            tabs_in = payload.get("tabs")
            if isinstance(tabs_in, list):
                self._tabs = [
                    {
                        "id": t.get("id"),
                        "index": int(t.get("index", idx)) + 1,
                        "title": str(t.get("title") or "")[:240],
                        "url": str(t.get("url") or "")[:1024],
                        "active": bool(t.get("active")),
                        "audible": bool(t.get("audible")),
                    }
                    for idx, t in enumerate(tabs_in[:50])
                    if isinstance(t, dict)
                ]
            if isinstance(payload.get("snapshot"), dict):
                self._snapshot = sanitize_extension_snapshot(payload["snapshot"])

    def disconnect(self) -> dict:
        with self._lock:
            self._connected_browser = None
            self._extension_id = None
            self._extension_version = None
            self._handshake_at = 0.0
            self._last_heartbeat = 0.0
            self._tabs = []
            self._snapshot = None
            self._command_queue.clear()
            self._results.clear()
        return {"ok": True, "connected": False}

    def get_tabs(self) -> List[dict]:
        with self._lock:
            return list(self._tabs)

    def get_active_snapshot(self) -> Optional[dict]:
        with self._lock:
            return dict(self._snapshot) if self._snapshot else None

    def pop_pending_commands(self) -> List[dict]:
        with self._lock:
            out = list(self._command_queue)
            self._command_queue.clear()
            return out

    def record_command_result(self, cmd_id: str, result: dict) -> None:
        with self._lock:
            self._results[cmd_id] = result

    def send_command(self, action: str, args: Optional[dict] = None, timeout_sec: float = 2.5) -> dict:
        if not self.is_connected():
            return {"ok": False, "status": "extension_not_connected", "error": "Browser extension is not connected."}
        cmd_id = f"cmd_{secrets.token_hex(6)}"
        with self._lock:
            self._command_queue.append({"commandId": cmd_id, "action": action, "args": args or {}})
        deadline = time.time() + timeout_sec
        while time.time() < deadline:
            with self._lock:
                res = self._results.pop(cmd_id, None)
            if res is not None:
                return res
            time.sleep(0.05)
        return {"ok": False, "status": "extension_timeout", "error": "Timed out waiting for browser extension response."}


def write_native_messaging_manifest(
    target_dir: Path,
    host_script_path: Path,
    extension_id: str,
) -> dict:
    """Generates documented Native Messaging host JSON manifest (user-initiated only)."""
    clean_id = str(extension_id or "").strip().lower()
    if not EXTENSION_ID_RE.match(clean_id):
        return {
            "ok": False,
            "error": "Valid 32-character Chromium extension ID required (characters a-p).",
        }
    target_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "name": NATIVE_HOST_NAME,
        "description": "Naina AI Documented Browser Integration Host",
        "path": str(host_script_path),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{clean_id}/"],
    }
    out_path = target_dir / f"{NATIVE_HOST_NAME}.json"
    out_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return {"ok": True, "manifestPath": str(out_path), "extensionId": clean_id}


def resolve_native_host_command_path(host_dir: Path) -> Path:
    """Resolves executable or .cmd wrapper that Chromium invokes as stdio host."""
    host_dir.mkdir(parents=True, exist_ok=True)
    if getattr(sys, "frozen", False):
        return Path(sys.executable)
    cmd_path = host_dir / "naina-browser-host.cmd"
    project_root = Path(__file__).resolve().parent.parent
    py_exe = sys.executable
    cmd_text = f'@echo off\r\ncd /d "{project_root}"\r\n"{py_exe}" -m agent.browser_native_host %*\r\n'
    cmd_path.write_text(cmd_text, encoding="utf-8")
    return cmd_path


def detect_registered_hosts() -> dict:
    """Read-only inspection of HKCU NativeMessagingHosts entries."""
    out: Dict[str, dict] = {}
    if sys.platform != "win32":
        return {"ok": True, "browsers": out}
    try:
        import winreg
    except Exception:
        return {"ok": False, "browsers": out}
    for bid, subkey in NATIVE_HOST_REG_KEYS.items():
        registered = False
        manifest_path = None
        exists_on_disk = False
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, subkey, 0, winreg.KEY_READ) as k:
                val, _ = winreg.QueryValueEx(k, "")
                manifest_path = str(val)
                registered = bool(manifest_path)
                exists_on_disk = bool(manifest_path and Path(manifest_path).exists())
        except OSError:
            pass
        out[bid] = {
            "registered": registered,
            "manifestPath": manifest_path,
            "manifestExists": exists_on_disk,
        }
    return {"ok": True, "browsers": out}


def install_native_messaging_host(
    extension_id: str,
    browsers: Optional[List[str]] = None,
    host_dir: Optional[Path] = None,
    registry_writer: Optional[Callable[[str, str], None]] = None,
) -> dict:
    """Explicit owner-initiated Native Messaging host manifest + HKCU registration."""
    clean_id = str(extension_id or "").strip().lower()
    if not EXTENSION_ID_RE.match(clean_id):
        return {
            "ok": False,
            "status": "invalid_extension_id",
            "error": "Extension ID must be a 32-character Chrome/Edge extension ID (e.g. from chrome://extensions).",
        }

    target_dir = Path(host_dir) if host_dir else default_native_host_dir()
    host_cmd = resolve_native_host_command_path(target_dir)
    man = write_native_messaging_manifest(target_dir, host_cmd, clean_id)
    if not man.get("ok"):
        return man
    manifest_path = str(man["manifestPath"])

    chosen = [str(b).lower() for b in (browsers or ["chrome", "edge", "brave"]) if str(b).lower() in NATIVE_HOST_REG_KEYS]
    if not chosen:
        chosen = ["chrome", "edge", "brave"]

    registered: List[str] = []
    if registry_writer is not None:
        for bid in chosen:
            registry_writer(NATIVE_HOST_REG_KEYS[bid], manifest_path)
            registered.append(bid)
    elif sys.platform == "win32":
        import winreg

        for bid in chosen:
            subkey = NATIVE_HOST_REG_KEYS[bid]
            with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, subkey, 0, winreg.KEY_WRITE) as k:
                winreg.SetValueEx(k, "", 0, winreg.REG_SZ, manifest_path)
            registered.append(bid)

    return {
        "ok": True,
        "status": "registered",
        "extensionId": clean_id,
        "manifestPath": manifest_path,
        "hostCommand": str(host_cmd),
        "registeredBrowsers": registered,
    }


def uninstall_native_messaging_host(
    browsers: Optional[List[str]] = None,
    host_dir: Optional[Path] = None,
    registry_deleter: Optional[Callable[[str], None]] = None,
) -> dict:
    """Removes HKCU Native Messaging registration cleanly."""
    chosen = [str(b).lower() for b in (browsers or ["chrome", "edge", "brave"]) if str(b).lower() in NATIVE_HOST_REG_KEYS]
    removed: List[str] = []
    if registry_deleter is not None:
        for bid in chosen:
            registry_deleter(NATIVE_HOST_REG_KEYS[bid])
            removed.append(bid)
    elif sys.platform == "win32":
        import winreg

        for bid in chosen:
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, NATIVE_HOST_REG_KEYS[bid])
                removed.append(bid)
            except OSError:
                pass

    target_dir = Path(host_dir) if host_dir else default_native_host_dir()
    man_file = target_dir / f"{NATIVE_HOST_NAME}.json"
    if man_file.exists():
        try:
            man_file.unlink()
        except OSError:
            pass
    return {"ok": True, "removedBrowsers": removed}
