"""Private NDJSON stdio worker for Naina Windows control & UI automation."""

from __future__ import annotations

import importlib.util
import json
import queue
import sys
import threading
from typing import Any, Callable, Dict

from .app_manager import AppManager
from .brightness_manager import BrightnessManager, BrightnessUnsupportedError
from .browser_manager import BrowserManager
from .file_manager import FileManager
from .hotkey_listener import EmergencyHotkeyListener
from .power_manager import PowerManager
from .system_manager import SystemManager
from .ui_actions import UIActionCoordinator
from .volume_manager import VolumeManager


def check_dependencies() -> Dict[str, bool]:
    return {
        "pycaw": importlib.util.find_spec("pycaw") is not None,
        "pywin32": importlib.util.find_spec("win32gui") is not None,
        "psutil": importlib.util.find_spec("psutil") is not None,
        "uiautomation": importlib.util.find_spec("comtypes") is not None,
    }


class AgentDispatcher:
    def __init__(
        self,
        app_manager: AppManager | None = None,
        volume_manager: VolumeManager | None = None,
        brightness_manager: BrightnessManager | None = None,
        system_manager: SystemManager | None = None,
        power_manager: PowerManager | None = None,
        file_manager: FileManager | None = None,
        browser_manager: BrowserManager | None = None,
        ui_actions: UIActionCoordinator | None = None,
    ) -> None:
        self.app_manager = app_manager or AppManager()
        self.volume_manager = volume_manager or VolumeManager()
        self.brightness_manager = brightness_manager or BrightnessManager()
        self.system_manager = system_manager or SystemManager()
        self.power_manager = power_manager or PowerManager()
        self.file_manager = file_manager or FileManager()
        self.browser_manager = browser_manager or BrowserManager()
        self.ui_actions = ui_actions or UIActionCoordinator()

        self._handlers: Dict[str, Callable[[Dict[str, Any], threading.Event | None], dict]] = {
            "open_app": lambda a, c: self.app_manager.open_app(a.get("app_name", ""), cancel_event=c),
            "close_app": lambda a, c: self.app_manager.close_app(a.get("app_name", ""), cancel_event=c),
            "list_running_apps": lambda _a, _c: self.app_manager.list_running_apps(),
            "check_app_status": lambda a, _c: self.app_manager.check_app_status(a.get("app_name", "")),
            "focus_app": lambda a, _c: self.app_manager.focus_app(a.get("app_name", "")),
            "get_volume": lambda _a, _c: self.volume_manager.get_volume(),
            "set_volume": lambda a, _c: self.volume_manager.set_volume(a.get("level")),
            "increase_volume": lambda a, _c: self.volume_manager.increase_volume(a.get("amount", 10)),
            "decrease_volume": lambda a, _c: self.volume_manager.decrease_volume(a.get("amount", 10)),
            "mute_volume": lambda _a, _c: self.volume_manager.mute_volume(),
            "unmute_volume": lambda _a, _c: self.volume_manager.unmute_volume(),
            # brightness, battery, media, system info & power actions
            "get_brightness": lambda a, _c: self.brightness_manager.get_brightness(a.get("display")),
            "set_brightness": lambda a, _c: self.brightness_manager.set_brightness(
                a.get("level"), display=a.get("display")
            ),
            "increase_brightness": lambda a, _c: self.brightness_manager.increase_brightness(
                a.get("amount", 10), display=a.get("display")
            ),
            "decrease_brightness": lambda a, _c: self.brightness_manager.decrease_brightness(
                a.get("amount", 10), display=a.get("display")
            ),
            "get_battery_status": lambda _a, _c: self.system_manager.get_battery_status(),
            "get_charging_status": lambda _a, _c: self.system_manager.get_charging_status(),
            "get_system_info": lambda _a, _c: self.system_manager.get_system_info(),
            "get_media_status": lambda _a, _c: self.system_manager.get_media_status(),
            "media_play": lambda _a, _c: self.system_manager.media_play(),
            "media_pause": lambda _a, _c: self.system_manager.media_pause(),
            "media_next": lambda _a, _c: self.system_manager.media_next(),
            "media_previous": lambda _a, _c: self.system_manager.media_previous(),
            "restart_computer": lambda a, _c: self.power_manager.restart_computer(
                a.get("delay_seconds", 5)
            ),
            "shutdown_computer": lambda a, _c: self.power_manager.shutdown_computer(
                a.get("delay_seconds", 5)
            ),
            "create_file": lambda a, _c: self.file_manager.create_file(
                a.get("directory", ""), a.get("filename", ""), a.get("content", "")
            ),
            "create_folder": lambda a, _c: self.file_manager.create_folder(
                a.get("directory", ""), a.get("folder_name", "")
            ),
            "open_folder": lambda a, _c: self.file_manager.open_folder(a.get("directory", "")),
            "list_files": lambda a, _c: self.file_manager.list_files(a.get("directory", "")),
            "open_website": lambda a, _c: self.browser_manager.open_website(a.get("url", "")),
            "search_google": lambda a, _c: self.browser_manager.search_google(a.get("query", "")),
            "search_youtube": lambda a, _c: self.browser_manager.search_youtube(a.get("query", "")),
            # UI discovery & bounded actions
            "list_eligible_windows": lambda a, _c: self.ui_actions.list_eligible_windows(
                a.get("app_name")
            ),
            "select_window": lambda a, _c: self.ui_actions.select_window(
                a.get("app_name"), a.get("window_title"), window_id=a.get("window_id")
            ),
            "list_window_targets": lambda a, _c: self.ui_actions.list_window_targets(
                a.get("app_name"), a.get("window_title")
            ),
            "click_element": lambda a, c: self.ui_actions.click_element(
                a.get("target_id", ""),
                a.get("click_count", 1),
                cancel_event=c,
                expected_selection_id=a.get("selection_id"),
            ),
            "type_text": lambda a, c: self.ui_actions.type_text(
                a.get("target_id", ""),
                a.get("text", ""),
                require_blank=bool(a.get("require_blank", False)),
                cancel_event=c,
                expected_selection_id=a.get("selection_id"),
            ),
            "scroll_view": lambda a, c: self.ui_actions.scroll_view(
                a.get("target_id", ""),
                a.get("direction", "down"),
                a.get("steps", 2),
                cancel_event=c,
                expected_selection_id=a.get("selection_id"),
            ),
            "press_shortcut": lambda a, c: self.ui_actions.press_shortcut(
                a.get("target_id", ""),
                a.get("shortcut", ""),
                cancel_event=c,
                expected_selection_id=a.get("selection_id"),
            ),
            "prepare_calculator_plan": lambda a, _c: self.ui_actions.prepare_calculator_plan(
                a.get("expression", ""),
                expected_selection_id=a.get("selection_id"),
            ),
            "calculate_in_calculator": lambda a, c: self.ui_actions.calculate_in_calculator(
                a.get("expression", ""),
                a.get("buttons"),
                expected_result=a.get("expected_result"),
                cancel_event=c,
                expected_selection_id=a.get("selection_id"),
            ),
            "invalidate_ui_session": lambda _a, _c: (
                self.ui_actions.invalidate_session() or {"ok": True}
            ),
        }

    def execute(
        self,
        tool_name: str,
        args: Dict[str, Any] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> dict:
        handler = self._handlers.get(tool_name)
        if handler is None:
            raise ValueError(f"Unsupported or disallowed tool: '{tool_name}'.")
        return handler(args if isinstance(args, dict) else {}, cancel_event)


_WRITE_LOCK = threading.Lock()


def _write_line(payload: dict) -> None:
    with _WRITE_LOCK:
        sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def main() -> int:
    dispatcher = AgentDispatcher()
    deps = check_dependencies()
    missing = [name for name, ok in deps.items() if not ok]

    work_queue: queue.Queue[tuple[Any, str, dict, threading.Event] | None] = queue.Queue()
    cancel_events: Dict[Any, threading.Event] = {}
    cancel_lock = threading.Lock()

    def _on_emergency_hotkey() -> None:
        with cancel_lock:
            for ev in cancel_events.values():
                ev.set()
        _write_line({"type": "emergency_hotkey", "combo": "Ctrl+Alt+Shift+X"})

    hotkey_listener = EmergencyHotkeyListener(on_trigger=_on_emergency_hotkey)
    hotkey_status = hotkey_listener.start()
    dispatcher.ui_actions.set_physical_safety_ready(bool(hotkey_status.get("registered", False)))
    # Physical automation fails closed if no reliable emergency hotkey or UI stop is registered?
    # Note: In tests / headless contexts RegisterHotKey may return False; keep UI Emergency Stop active
    # and report hotkey registration explicitly so UI can warn if hotkey unavailable.

    def _worker_loop() -> None:
        while True:
            item = work_queue.get()
            if item is None:
                work_queue.task_done()
                break

            req_id, tool_name, args, cancel_event = item
            try:
                if cancel_event.is_set():
                    _write_line({
                        "id": req_id,
                        "ok": False,
                        "error": {
                            "code": "cancelled_in_queue",
                            "message": "Cancelled in worker queue before execution.",
                        },
                    })
                    continue

                result = dispatcher.execute(tool_name, args, cancel_event=cancel_event)
                _write_line({"id": req_id, "ok": True, "result": result})
            except BrightnessUnsupportedError as exc:
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": {
                        "ok": False,
                        "status": "brightness_unsupported",
                        "error": str(exc),
                    },
                })
            except PermissionError as exc:
                _write_line({
                    "id": req_id,
                    "ok": False,
                    "error": {"code": "permission_denied", "message": str(exc)},
                })
            except FileExistsError as exc:
                _write_line({
                    "id": req_id,
                    "ok": False,
                    "error": {"code": "already_exists", "message": str(exc)},
                })
            except (ValueError, FileNotFoundError, LookupError) as exc:
                _write_line({
                    "id": req_id,
                    "ok": False,
                    "error": {"code": "invalid_request", "message": str(exc)},
                })
            except Exception as exc:
                _write_line({
                    "id": req_id,
                    "ok": False,
                    "error": {"code": "execution_error", "message": str(exc)},
                })
            finally:
                with cancel_lock:
                    cancel_events.pop(req_id, None)
                work_queue.task_done()

    worker = threading.Thread(target=_worker_loop, daemon=True)
    worker.start()

    _write_line({
        "type": "ready",
        "ok": len(missing) == 0,
        "deps": deps,
        "missing": missing,
        "approved_locations": dispatcher.file_manager.get_approved_locations(),
        "hotkey": hotkey_status,
    })

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue

        req_id = None
        try:
            msg = json.loads(line)
            req_id = msg.get("id")
            cmd = msg.get("type")

            if cmd == "shutdown":
                hotkey_listener.stop()
                with cancel_lock:
                    for ev in cancel_events.values():
                        ev.set()
                work_queue.put(None)
                worker.join(timeout=1.5)
                _write_line({"id": req_id, "ok": True, "result": {"status": "shutting_down"}})
                return 0

            if cmd == "ping":
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": {
                        "status": "alive",
                        "deps": check_dependencies(),
                        "hotkey": {"registered": hotkey_listener.registered, "combo": hotkey_listener.combo_label},
                    },
                })
                continue

            if cmd == "cancel":
                target_id = msg.get("target_id")
                found = False
                with cancel_lock:
                    ev = cancel_events.get(target_id)
                    if ev is not None:
                        ev.set()
                        found = True
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": {"cancelled": found, "target_id": target_id},
                })
                continue

            if cmd == "execute":
                tool_name = str(msg.get("tool") or "")
                args = msg.get("args") if isinstance(msg.get("args"), dict) else {}
                ev = threading.Event()
                with cancel_lock:
                    cancel_events[req_id] = ev
                work_queue.put((req_id, tool_name, args, ev))
                continue

            _write_line({
                "id": req_id,
                "ok": False,
                "error": {"code": "unknown_command", "message": f"Unknown command '{cmd}'."},
            })
        except Exception as exc:
            _write_line({
                "id": req_id,
                "ok": False,
                "error": {"code": "invalid_request", "message": str(exc)},
            })

    hotkey_listener.stop()
    work_queue.put(None)
    worker.join(timeout=1.0)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
