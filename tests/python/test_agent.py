import os
import tempfile
import unittest
from pathlib import Path

from agent.app_manager import AppManager
from agent.browser_manager import BrowserManager
from agent.file_manager import FileManager
from agent.main import AgentDispatcher
from agent.volume_manager import VolumeManager


class FakeAppAdapter:
    def __init__(self) -> None:
        self.launched: list[tuple[str, str]] = []
        self.closed: list[str] = []
        self.focused: list[str] = []
        self.running = [
            {
                "app": "notepad",
                "display_name": "Notepad",
                "window_count": 1,
                "windows": ["Untitled - Notepad"],
                "running": True,
            }
        ]

    def detect_app_target(self, canonical: str):
        mapping = {
            "chrome": r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            "notepad": r"C:\Windows\System32\notepad.exe",
            "explorer": r"C:\Windows\explorer.exe",
            "vscode": r"C:\Users\Alex\AppData\Local\Programs\Microsoft VS Code\Code.exe",
            "settings": "ms-settings:",
        }
        return mapping.get(canonical)

    def launch_app(self, canonical: str, target: str) -> dict:
        self.launched.append((canonical, target))
        if not any(item.get("app") == canonical for item in self.running):
            self.running.append({
                "app": canonical,
                "display_name": canonical.title(),
                "window_count": 1,
                "windows": [f"{canonical.title()} Window"],
                "running": True,
            })
        return {"pid": 4321, "target": target}

    def list_running(self) -> list[dict]:
        return list(self.running)

    def focus_app(self, canonical: str, _process_names: list[str]) -> dict:
        self.focused.append(canonical)
        return {"ok": True, "action": "app_focused", "app": canonical, "title": "Notepad"}

    def close_app_gracefully(self, canonical: str, _process_names: list[str]) -> dict:
        self.closed.append(canonical)
        return {
            "ok": True,
            "action": "app_closed",
            "app": canonical,
            "closed_windows": 1,
            "remaining_windows": 0,
        }


class FakeVolumeAdapter:
    def __init__(self, initial_level: int = 40, initial_muted: bool = False) -> None:
        self.level = initial_level
        self.muted = initial_muted

    def get_state(self) -> tuple[int, bool]:
        return self.level, self.muted

    def set_level(self, level: int) -> None:
        self.level = level

    def set_mute(self, muted: bool) -> None:
        self.muted = muted


class TestPhase3AAgent(unittest.TestCase):
    def test_app_manager_allowlist_aliases_and_rejections(self) -> None:
        adapter = FakeAppAdapter()
        mgr = AppManager(adapter=adapter)

        res = mgr.open_app("VS Code")
        self.assertTrue(res["ok"])
        self.assertEqual(res["app"], "vscode")

        res2 = mgr.open_app("File Explorer")
        self.assertEqual(res2["app"], "explorer")

        focused = mgr.focus_app("Notepad")
        self.assertEqual(focused["action"], "app_focused")

        closed = mgr.close_app("Notepad")
        self.assertEqual(closed["action"], "app_closed")

        running = mgr.list_running_apps()
        self.assertEqual(running["count"], 3)
        self.assertTrue({item["app"] for item in running["apps"]} >= {"notepad", "vscode", "explorer"})

        with self.assertRaises(PermissionError):
            mgr.open_app("powershell")
        with self.assertRaises(PermissionError):
            mgr.close_app("cmd")

    def test_chrome_profile_picker_and_existing_window_reuse(self) -> None:
        picker_adapter = FakeAppAdapter()
        picker_adapter.running = [
            {
                "app": "chrome",
                "display_name": "Google Chrome",
                "window_count": 1,
                "windows": ["Who's using Chrome?"],
                "running": True,
            }
        ]
        mgr_picker = AppManager(adapter=picker_adapter)
        res = mgr_picker.open_app("Chrome")
        self.assertTrue(res["ok"])
        self.assertTrue(res["needs_user_choice"])
        self.assertEqual(res["status"], "needs_user_choice")
        self.assertEqual(len(picker_adapter.launched), 0)

        usable_adapter = FakeAppAdapter()
        usable_adapter.running = [
            {
                "app": "chrome",
                "display_name": "Google Chrome",
                "window_count": 1,
                "windows": ["New Tab - Google Chrome"],
                "running": True,
            }
        ]
        mgr_usable = AppManager(adapter=usable_adapter)
        res2 = mgr_usable.open_app("Google Chrome")
        self.assertTrue(res2["ok"])
        self.assertEqual(res2["status"], "ready")
        self.assertTrue(res2["reused_existing"])
        self.assertEqual(len(usable_adapter.launched), 0)

    def test_volume_manager_bounds_and_readback(self) -> None:
        vol = VolumeManager(adapter=FakeVolumeAdapter(35, False))

        self.assertEqual(vol.get_volume()["volume"], 35)
        self.assertEqual(vol.set_volume(50)["volume"], 50)
        self.assertEqual(vol.increase_volume(20)["volume"], 70)
        self.assertEqual(vol.decrease_volume(15)["volume"], 55)
        self.assertTrue(vol.mute_volume()["muted"])
        self.assertFalse(vol.unmute_volume()["muted"])

        for bad in (-1, 101, 50.5, True, "50"):
            with self.assertRaises(ValueError):
                vol.set_volume(bad)  # type: ignore[arg-type]

    def test_file_manager_containment_onedrive_paths_and_protections(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            onedrive_desktop = base / "OneDrive" / "Desktop"
            onedrive_docs = base / "OneDrive" / "Documents"
            downloads = base / "Downloads"
            workspace = onedrive_docs / "Naina Workspace"
            outside = base / "OutsideSecret"

            for d in (onedrive_desktop, onedrive_docs, downloads, outside):
                d.mkdir(parents=True, exist_ok=True)

            opened_folders: list[str] = []
            fm = FileManager(
                approved_roots={
                    "desktop": onedrive_desktop,
                    "documents": onedrive_docs,
                    "downloads": downloads,
                    "naina_workspace": workspace,
                },
                folder_opener=lambda p: opened_folders.append(p),
            )

            # Create file on OneDrive-redirected Desktop
            created = fm.create_file("Desktop", "notes.txt", "BCA Timetable")
            self.assertTrue(created["ok"])
            self.assertEqual(Path(created["path"]).read_text(encoding="utf-8"), "BCA Timetable")

            # Overwriting existing file must fail
            with self.assertRaises(FileExistsError):
                fm.create_file("Desktop", "notes.txt", "Overwrite attempt")

            # Create folder inside Documents, then create file inside it
            folder_res = fm.create_folder("Documents", "BCA Notes")
            self.assertTrue(Path(folder_res["path"]).is_dir())
            nested = fm.create_file("Documents/BCA Notes", "unit1.txt", "Algebra")
            self.assertTrue(Path(nested["path"]).exists())

            # List & open folder
            listed = fm.list_files("Documents/BCA Notes")
            self.assertEqual(listed["count"], 1)
            fm.open_folder("Downloads")
            self.assertEqual(Path(opened_folders[0]), Path(os.path.realpath(downloads)))

            # Security rejections: traversal, unauthorized dir, executables, hidden files
            with self.assertRaises(PermissionError):
                fm.create_file("Desktop", "../escape.txt", "x")
            with self.assertRaises(PermissionError):
                fm.create_file(str(outside), "evil.txt", "x")
            with self.assertRaises(PermissionError):
                fm.create_file("Desktop", "payload.bat", "echo hi")
            with self.assertRaises(PermissionError):
                fm.create_file("Desktop", "runner.ps1", "Write-Host 1")
            with self.assertRaises(PermissionError):
                fm.create_file("Desktop", ".hidden", "secret")

    def test_browser_manager_url_validation_and_query_encoding(self) -> None:
        opened: list[str] = []
        bm = BrowserManager(url_opener=lambda u: opened.append(u) or True)

        gh = bm.open_website("github")
        self.assertEqual(gh["url"], "https://github.com")

        yt = bm.search_youtube("BCA semester 1 mathematics")
        self.assertEqual(
            yt["url"], "https://www.youtube.com/results?search_query=BCA+semester+1+mathematics"
        )

        gg = bm.search_google("Python tutorial")
        self.assertEqual(gg["url"], "https://www.google.com/search?q=Python+tutorial")

        for unsafe in (
            "file:///C:/Windows/System32/drivers/etc/hosts",
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "ms-msdt:/id",
        ):
            with self.assertRaises(PermissionError):
                bm.open_website(unsafe)

    def test_single_app_status_and_chrome_focus_verification(self) -> None:
        class FocusInspectAdapter(FakeAppAdapter):
            def __init__(self) -> None:
                super().__init__()
                self.windows_by_app: dict[str, list[dict]] = {
                    "chrome": [
                        {"hwnd": 11, "title": "Who's using Chrome?", "process": "chrome.exe", "minimized": False},
                        {"hwnd": 12, "title": "Docs - Google Chrome", "process": "chrome.exe", "minimized": True},
                        {"hwnd": 13, "title": "Naina AI Assistant - Google Chrome", "process": "chrome.exe", "minimized": False},
                    ],
                }
                self.fail_focus = False
                self.raise_inspect = False

            def _find_app_windows(self, canonical: str, _process_names: list[str]) -> list[dict]:
                if self.raise_inspect:
                    raise RuntimeError("win32 failed")
                return list(self.windows_by_app.get(canonical, []))

            def list_running(self) -> list[dict]:
                if self.raise_inspect:
                    raise RuntimeError("win32 failed")
                return []

            def focus_app(self, canonical: str, _process_names: list[str], target_hwnd=None) -> dict:
                if self.fail_focus:
                    return {
                        "ok": False,
                        "verified": False,
                        "action": "focus_failed",
                        "app": canonical,
                        "title": "Docs - Google Chrome",
                        "error": "Foreground window verification failed.",
                    }
                self.focused.append(f"{canonical}:{target_hwnd}")
                return {
                    "ok": True,
                    "verified": True,
                    "action": "app_focused",
                    "app": canonical,
                    "hwnd": target_hwnd,
                    "title": "Docs - Google Chrome",
                }

        adapter = FocusInspectAdapter()
        mgr = AppManager(adapter)

        # Narrow single-app status returns running / not_running / unknown with zero titles or handles
        st_chrome = mgr.check_app_status("Chrome")
        self.assertEqual(st_chrome, {"ok": True, "app": "chrome", "status": "running"})
        st_calc = mgr.check_app_status("Calculator")
        self.assertEqual(st_calc, {"ok": True, "app": "calculator", "status": "not_running"})
        adapter.raise_inspect = True
        st_err = mgr.check_app_status("Chrome")
        self.assertEqual(st_err, {"ok": True, "app": "chrome", "status": "unknown"})
        adapter.raise_inspect = False

        # Chrome with picker + usable focuses usable hwnd (12), skips picker (11) and Naina UI (13)
        res_ok = mgr.open_app("Chrome")
        self.assertTrue(res_ok["ok"])
        self.assertTrue(res_ok["verified"])
        self.assertTrue(res_ok["reused_existing"])
        self.assertEqual(adapter.focused[-1], "chrome:12")

        # Focus failure MUST return ok=False, status=focus_failed, verified=False (never lie)
        adapter.fail_focus = True
        res_fail = mgr.open_app("Chrome")
        self.assertFalse(res_fail["ok"])
        self.assertFalse(res_fail["verified"])
        self.assertEqual(res_fail["status"], "focus_failed")
        adapter.fail_focus = False

        # Picker only (plus blocked Naina host window) returns needs_user_choice without selecting profile
        adapter.windows_by_app["chrome"] = [
            {"hwnd": 11, "title": "Who's using Chrome?", "process": "chrome.exe", "minimized": False},
            {"hwnd": 13, "title": "Naina AI Assistant - Google Chrome", "process": "chrome.exe", "minimized": False},
        ]
        res_picker = mgr.open_app("Chrome")
        self.assertTrue(res_picker["needs_user_choice"])
        self.assertFalse(res_picker["verified"])

    def test_calculator_not_running_when_only_application_frame_host_process_exists(self) -> None:
        from agent.app_manager import _is_generic_uwp_host_process
        self.assertTrue(_is_generic_uwp_host_process("ApplicationFrameHost.exe"))
        self.assertFalse(_is_generic_uwp_host_process("CalculatorApp.exe"))

    def test_dispatcher_blocks_arbitrary_shell_and_deletion(self) -> None:
        dispatcher = AgentDispatcher(
            app_manager=AppManager(FakeAppAdapter()),
            volume_manager=VolumeManager(FakeVolumeAdapter()),
            file_manager=FileManager({}),
            browser_manager=BrowserManager(lambda _u: True),
        )
        for forbidden in ("run_powershell", "exec_cmd", "delete_file", "shutdown_pc"):
            with self.assertRaises(ValueError):
                dispatcher.execute(forbidden, {})

    def test_worker_cooperative_queue_cancellation(self) -> None:
        import json
        import subprocess
        import sys
        import time

        proc = subprocess.Popen(
            [sys.executable, "-u", "-m", "agent.main"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            ready_line = proc.stdout.readline()
            ready_msg = json.loads(ready_line)
            self.assertEqual(ready_msg["type"], "ready")

            # Ping succeeds immediately
            proc.stdin.write(json.dumps({"id": 1, "type": "ping"}) + "\n")
            proc.stdin.flush()
            ping_resp = json.loads(proc.stdout.readline())
            self.assertTrue(ping_resp["ok"])

            # Send two queued requests and cancel the second immediately
            proc.stdin.write(json.dumps({"id": 2, "type": "execute", "tool": "get_volume", "args": {}}) + "\n")
            proc.stdin.write(json.dumps({"id": 3, "type": "execute", "tool": "open_app", "args": {"app_name": "Notepad"}}) + "\n")
            proc.stdin.write(json.dumps({"id": 4, "type": "cancel", "target_id": 3}) + "\n")
            proc.stdin.flush()

            responses = {}
            deadline = time.monotonic() + 5.0
            while len(responses) < 3 and time.monotonic() < deadline:
                line = proc.stdout.readline()
                if not line:
                    break
                msg = json.loads(line)
                if "id" in msg:
                    responses[msg["id"]] = msg

            self.assertIn(4, responses)
            self.assertTrue(responses[4]["ok"])
            self.assertIn(2, responses)
            self.assertIn(3, responses)
            # If job 3 was still queued when cancel arrived, it returned cancelled_in_queue.
            if not responses[3]["ok"]:
                self.assertIn(
                    responses[3]["error"]["code"],
                    {"cancelled_in_queue", "invalid_request", "execution_error"},
                )

            proc.stdin.write(json.dumps({"id": 99, "type": "shutdown"}) + "\n")
            proc.stdin.flush()
            proc.wait(timeout=3)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=2)
            for stream in (proc.stdin, proc.stdout, proc.stderr):
                if stream is not None:
                    stream.close()


if __name__ == "__main__":
    unittest.main()
