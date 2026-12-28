"""Unit & protocol tests for Browser Extension Native Messaging Host (Stage 8)."""

from __future__ import annotations

import io
import json
import os
import struct
import tempfile
import threading
import time
import unittest
from pathlib import Path

from agent.browser_extension_bridge import (
    BrowserExtensionBridge,
    install_native_messaging_host,
    sanitize_extension_snapshot,
    uninstall_native_messaging_host,
)
from agent.browser_native_host import (
    NativeHostRelay,
    read_native_message,
    write_native_message,
)
from agent.browser_research import BrowserResearchAssistant


def _pack_frame(payload: dict) -> bytes:
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return struct.pack("<I", len(raw)) + raw


def _unpack_frames(buf: bytes) -> list[dict]:
    out = []
    pos = 0
    while pos + 4 <= len(buf):
        ln = struct.unpack("<I", buf[pos : pos + 4])[0]
        pos += 4
        if pos + ln > len(buf):
            break
        out.append(json.loads(buf[pos : pos + ln].decode("utf-8")))
        pos += ln
    return out


class BrowserNativeHostTests(unittest.TestCase):
    def test_native_framing_roundtrip_unicode(self) -> None:
        msg = {"type": "handshake", "title": "हिंदी पेज", "tabs": [{"id": 1, "title": "YouTube"}]}
        packed = _pack_frame(msg)
        decoded = read_native_message(io.BytesIO(packed))
        self.assertEqual(decoded, msg)
        self.assertIsNone(read_native_message(io.BytesIO(b"")))

    def test_explicit_host_registration_and_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad = install_native_messaging_host("not_valid_id", host_dir=Path(tmp))
            self.assertFalse(bad["ok"])

            writes: list[tuple[str, str]] = []
            valid_id = "abcdefghijklmnopabcdefghijklmnop"
            ok = install_native_messaging_host(
                valid_id,
                browsers=["chrome", "edge"],
                host_dir=Path(tmp),
                registry_writer=lambda key, val: writes.append((key, val)),
            )
            self.assertTrue(ok["ok"])
            self.assertEqual(ok["registeredBrowsers"], ["chrome", "edge"])
            self.assertEqual(len(writes), 2)
            manifest = json.loads(Path(ok["manifestPath"]).read_text(encoding="utf-8"))
            self.assertEqual(manifest["allowed_origins"], [f"chrome-extension://{valid_id}/"])

            deleted: list[str] = []
            un = uninstall_native_messaging_host(
                browsers=["chrome", "edge"],
                host_dir=Path(tmp),
                registry_deleter=lambda key: deleted.append(key),
            )
            self.assertTrue(un["ok"])
            self.assertEqual(len(deleted), 2)
            self.assertFalse(Path(ok["manifestPath"]).exists())

    def test_real_stdio_pipe_relay_handshake_command_and_disconnect(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            runtime_file = Path(tmp) / "bridge_runtime.json"
            bridge = BrowserExtensionBridge(start_server=True, runtime_file=runtime_file)
            try:
                self.assertTrue(runtime_file.exists())
                # OS pipes simulating Chrome launching Native Messaging Host over stdin/stdout
                c_to_h_r, c_to_h_w = os.pipe()
                h_to_c_r, h_to_c_w = os.pipe()

                stdin_stream = os.fdopen(c_to_h_r, "rb", buffering=0)
                chrome_tx = os.fdopen(c_to_h_w, "wb", buffering=0)
                stdout_stream = os.fdopen(h_to_c_w, "wb", buffering=0)
                chrome_rx = os.fdopen(h_to_c_r, "rb", buffering=0)

                relay = NativeHostRelay(
                    stdin_stream=stdin_stream,
                    stdout_stream=stdout_stream,
                    runtime_file=runtime_file,
                    poll_interval_sec=0.02,
                )
                host_thread = threading.Thread(target=relay.run, daemon=True)
                host_thread.start()

                # 1. Chrome sends extension handshake
                write_native_message(
                    chrome_tx,
                    {
                        "type": "handshake",
                        "extensionId": "abcdefghijklmnopabcdefghijklmnop",
                        "browser": "chrome",
                        "version": "0.1.21",
                        "tabs": [
                            {"id": 10, "index": 0, "title": "Python Docs", "url": "https://docs.python.org/", "active": True},
                            {"id": 11, "index": 1, "title": "YouTube Tutorial", "url": "https://www.youtube.com/watch?v=1", "active": False},
                        ],
                    },
                )
                ack = read_native_message(chrome_rx)
                self.assertIsNotNone(ack)
                self.assertEqual(ack["type"], "handshake_ack")
                self.assertTrue(ack["ok"])

                deadline = time.time() + 2.0
                while time.time() < deadline and not bridge.is_connected():
                    time.sleep(0.02)
                self.assertTrue(bridge.is_connected())
                self.assertEqual(len(bridge.get_tabs()), 2)

                # 2. Simulate Chrome answering 2 outbound commands cleanly (no dangling blocked reader)
                handled_cmds = {"count": 0}

                def _chrome_responder() -> None:
                    while handled_cmds["count"] < 2:
                        cmd = read_native_message(chrome_rx)
                        if cmd is None:
                            break
                        handled_cmds["count"] += 1
                        cid = cmd.get("commandId")
                        act = cmd.get("action")
                        if act == "read_active_page":
                            write_native_message(
                                chrome_tx,
                                {
                                    "commandId": cid,
                                    "ok": True,
                                    "snapshot": {
                                        "url": "https://docs.python.org/3/",
                                        "title": "Python 3 Docs",
                                        "headings": ["The Python Tutorial"],
                                        "paragraphs": ["Python is an easy to learn, powerful programming language."],
                                        "forms": [
                                            {
                                                "index": 0,
                                                "fields": [
                                                    {"name": "full_name", "label": "Full Name", "type": "text", "required": True, "sensitive": False, "empty": True},
                                                    {"name": "password", "label": "Password", "type": "password", "required": True, "sensitive": True, "empty": True},
                                                ],
                                            }
                                        ],
                                    },
                                },
                            )
                        elif act == "fill_form_fields":
                            write_native_message(chrome_tx, {"commandId": cid, "ok": True, "filledCount": 1, "submitted": False})

                resp_t = threading.Thread(target=_chrome_responder, daemon=True)
                resp_t.start()

                res_read = bridge.send_command("read_active_page")
                self.assertTrue(res_read["ok"])
                snap = sanitize_extension_snapshot(res_read["snapshot"])
                self.assertEqual(snap["title"], "Python 3 Docs")

                # Sensitive field stripped in form preview
                form = snap["forms"][0]
                self.assertTrue(form["fields"][1]["sensitive"])

                res_fill = bridge.send_command("fill_form_fields", {"values": {"full_name": "Alex"}})
                self.assertTrue(res_fill["ok"])
                self.assertFalse(res_fill["submitted"])

                # 3. Clean disconnect when Chrome closes stdio pipe (EOF)
                resp_t.join(timeout=2.0)
                chrome_tx.close()
                host_thread.join(timeout=2.0)
                chrome_rx.close()
                stdin_stream.close()
                stdout_stream.close()
                self.assertFalse(bridge.is_connected())
            finally:
                bridge.stop()
                self.assertFalse(runtime_file.exists())


if __name__ == "__main__":
    unittest.main()
