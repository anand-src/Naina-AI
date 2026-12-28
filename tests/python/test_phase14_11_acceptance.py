"""Phase 14.11 Python Acceptance & Benchmark Suite (ONNX, Native Messaging Restart, Vosk Offline Commands, AppCatalog Cache)."""

from __future__ import annotations

import io
import json
import os
import tempfile
import threading
import time
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np

from agent.app_catalog import WindowsAppCatalog
from agent.browser_extension_bridge import BrowserExtensionBridge
from agent.browser_native_host import NativeHostRelay, read_native_message, write_native_message
from agent.wake_detector import OfflineCommandRecognizer, resolve_vosk_models_root


class Phase1411PythonAcceptanceTests(unittest.TestCase):
    def test_56_worker_restart_and_native_messaging_recovery(self) -> None:
        """Case #65: Native Messaging host seamlessly recovers when desktop worker restarts with new port/token."""
        with tempfile.TemporaryDirectory() as tmp:
            runtime_file = Path(tmp) / "bridge_runtime.json"
            bridge1 = BrowserExtensionBridge(start_server=True, runtime_file=runtime_file)

            c_to_h_r, c_to_h_w = os.pipe()
            h_to_c_r, h_to_c_w = os.pipe()
            stdin_s = os.fdopen(c_to_h_r, "rb", buffering=0)
            chrome_tx = os.fdopen(c_to_h_w, "wb", buffering=0)
            stdout_s = os.fdopen(h_to_c_w, "wb", buffering=0)
            chrome_rx = os.fdopen(h_to_c_r, "rb", buffering=0)

            relay = NativeHostRelay(
                stdin_stream=stdin_s,
                stdout_stream=stdout_s,
                runtime_file=runtime_file,
                poll_interval_sec=0.02,
            )
            host_t = threading.Thread(target=relay.run, daemon=True)
            host_t.start()

            bridge2 = None
            try:
                write_native_message(chrome_tx, {"type": "handshake", "browser": "edge", "extensionId": "a" * 32, "tabs": []})
                ack = read_native_message(chrome_rx)
                self.assertEqual(ack["type"], "handshake_ack")
                deadline = time.time() + 2.0
                while time.time() < deadline and not bridge1.is_connected():
                    time.sleep(0.02)
                self.assertTrue(bridge1.is_connected())

                # Simulate desktop worker crash/restart: bridge1 stops, bridge2 writes new port/token
                bridge1.stop()
                bridge2 = BrowserExtensionBridge(start_server=True, runtime_file=runtime_file)
                self.assertFalse(bridge2.is_connected())

                # Extension heartbeat automatically reconnects to new bridge2 without browser restart!
                write_native_message(
                    chrome_tx,
                    {"type": "heartbeat", "browser": "edge", "extensionId": "a" * 32, "tabs": [{"id": 2, "title": "Recovered Tab", "url": "https://example.org", "active": True}]},
                )
                deadline = time.time() + 2.0
                while time.time() < deadline and not bridge2.is_connected():
                    time.sleep(0.02)
                self.assertTrue(bridge2.is_connected())
                self.assertEqual(bridge2.get_tabs()[0]["title"], "Recovered Tab")
            finally:
                chrome_tx.close()
                host_t.join(timeout=2.0)
                chrome_rx.close()
                stdin_s.close()
                stdout_s.close()
                bridge1.stop()
                if bridge2 is not None:
                    bridge2.stop()

    def test_71_app_catalog_disk_cache_cold_vs_warm_speedup(self) -> None:
        """Measures WindowsAppCatalog cold cache write vs warm load speedup."""
        with tempfile.TemporaryDirectory() as tmp:
            cache_path = Path(tmp) / "app_catalog_cache.json"
            with patch.dict(os.environ, {"NAINA_APP_CATALOG_CACHE": str(cache_path)}):
                sample_shortcuts = [
                    {"id": "chrome", "name": "Google Chrome", "kind": "exe", "target_kind": "exe", "target": "C:\\Chrome\\chrome.exe", "aliases": ["chrome"]},
                    {"id": "notepad", "name": "Notepad", "kind": "exe", "target_kind": "exe", "target": "notepad.exe", "aliases": ["notepad"]},
                ]
                cat1 = WindowsAppCatalog(
                    discover_shortcuts_fn=lambda: sample_shortcuts,
                    discover_store_apps_fn=lambda: [],
                    detect_builtins_fn=lambda: {},
                )
                cat1._disk_cache_enabled = True
                t0 = time.perf_counter()
                cat1.refresh()
                cold_ms = (time.perf_counter() - t0) * 1000.0
                self.assertTrue(cache_path.is_file())

                t1 = time.perf_counter()
                cat2 = WindowsAppCatalog(
                    discover_shortcuts_fn=lambda: (_ for _ in ()).throw(AssertionError("Should hit warm disk cache!")),
                    discover_store_apps_fn=lambda: [],
                    detect_builtins_fn=lambda: {},
                )
                cat2._disk_cache_enabled = True
                cat2.ensure_loaded()
                warm_ms = (time.perf_counter() - t1) * 1000.0
                print(f"[BENCHMARK AppCatalog] synthetic cold={cold_ms:.2f}ms warm_disk_cache={warm_ms:.2f}ms")
                self.assertLess(warm_ms, 50.0)
                self.assertIsNotNone(cat2.get_entry("chrome"))

    def test_offline_command_recognizer_evaluation(self) -> None:
        """Evaluates bundled Vosk OfflineCommandRecognizer on clean silence + model loading (no silent download)."""
        models_root = resolve_vosk_models_root()
        rec = OfflineCommandRecognizer(models_root=models_root)
        status = rec.get_status()
        self.assertIsInstance(status, dict)
        # Verify silence PCM produces NO false-positive command!
        silence_pcm = bytes(32000)
        res = rec.recognize_pcm(silence_pcm)
        self.assertFalse(res.get("matched"))
        print(f"[OFFLINE COMMAND RECOGNIZER] status={status} silence_matched={res.get('matched')}")


if __name__ == "__main__":
    unittest.main()
