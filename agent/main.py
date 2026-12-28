"""Private NDJSON stdio worker for Naina Phase 3A + 3B Windows control & UI automation."""

from __future__ import annotations

import base64
import importlib.util
import json
import os
import queue
import sys
import threading
from typing import Any, Callable, Dict

from .app_manager import AppManager
from .brightness_manager import BrightnessManager, BrightnessUnsupportedError
from .browser_extension_bridge import (
    install_native_messaging_host,
    uninstall_native_messaging_host,
)
from .browser_manager import BrowserManager
from .browser_research import BrowserResearchAssistant
from .browser_workspace import BrowserWorkspace
from .clipboard_image_tools import ClipboardTextTools, ImageTools
from .connectivity_manager import ConnectivityManager
from .file_manager import FileManager
from .file_ops_engine import FileOpsEngine
from .hotkey_listener import EmergencyHotkeyListener
from .power_manager import PowerManager
from .semantic_embedder import SemanticEmbedderManager
from .system_manager import SystemManager
from .ui_actions import UIActionCoordinator
from .volume_manager import VolumeManager
from .wake_detector import OfflineCommandRecognizer, OfflineWakeDetector
from .window_manager import WindowManager


def check_dependencies() -> Dict[str, bool]:
    return {
        "pycaw": importlib.util.find_spec("pycaw") is not None,
        "pywin32": importlib.util.find_spec("win32gui") is not None,
        "psutil": importlib.util.find_spec("psutil") is not None,
        "uiautomation": importlib.util.find_spec("comtypes") is not None,
        "vosk": importlib.util.find_spec("vosk") is not None,
        "onnxruntime": importlib.util.find_spec("onnxruntime") is not None,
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
        connectivity_manager: ConnectivityManager | None = None,
        window_manager: WindowManager | None = None,
        file_ops_engine: FileOpsEngine | None = None,
        clipboard_tools: ClipboardTextTools | None = None,
        image_tools: ImageTools | None = None,
        browser_workspace: BrowserWorkspace | None = None,
        ui_actions: UIActionCoordinator | None = None,
    ) -> None:
        self.app_manager = app_manager or AppManager()
        self.volume_manager = volume_manager or VolumeManager()
        self.brightness_manager = brightness_manager or BrightnessManager()
        self.system_manager = system_manager or SystemManager()
        self.power_manager = power_manager or PowerManager()
        self.file_manager = file_manager or FileManager()
        self.connectivity_manager = connectivity_manager or ConnectivityManager()
        self.window_manager = window_manager or WindowManager(catalog=self.app_manager._catalog)
        self.browser_manager = browser_manager or BrowserManager(window_manager=self.window_manager)
        self.file_ops = file_ops_engine or FileOpsEngine()
        self.clipboard_tools = clipboard_tools or ClipboardTextTools()
        self.image_tools = image_tools or ImageTools(self.file_ops)
        self.browser_ws = browser_workspace or BrowserWorkspace(
            file_ops=self.file_ops, browser_manager=self.browser_manager
        )
        self.browser_research = BrowserResearchAssistant(
            browser_manager=self.browser_manager,
            browser_workspace=self.browser_ws,
            file_ops=self.file_ops,
        )
        self.ui_actions = ui_actions or UIActionCoordinator()

        self._handlers: Dict[str, Callable[[Dict[str, Any], threading.Event | None], dict]] = {
            "list_installed_apps": lambda a, _c: self.app_manager.list_installed_apps(
                refresh=bool(a.get("refresh", False))
            ),
            "select_app_edition": lambda a, _c: self.app_manager.select_app_edition(
                str(a.get("family", "")),
                str(a.get("app_id", "")),
                remember=bool(a.get("remember", True)),
            ),
            "list_installed_browsers": lambda _a, _c: self.browser_manager.detect_installed_browsers(),
            "open_app": lambda a, c: self.app_manager.open_app(a.get("app_name", ""), cancel_event=c),
            "close_app": lambda a, c: self.app_manager.close_app(
                a.get("app_name", ""),
                cancel_event=c,
                target_window_id=a.get("window_id"),
                confirmed_data_loss=a.get("confirmed_data_loss", False),
            ),
            "close_selected_window": lambda a, c: self.app_manager.close_app(
                a.get("app_name", ""),
                cancel_event=c,
                target_window_id=a.get("window_id") or "__missing__",
                confirmed_data_loss=a.get("confirmed_data_loss", False),
            ),
            "list_running_apps": lambda _a, _c: self.app_manager.list_running_apps(),
            "check_app_status": lambda a, _c: self.app_manager.check_app_status(a.get("app_name", "")),
            "focus_app": lambda a, _c: self.app_manager.focus_app(a.get("app_name", "")),
            "get_volume": lambda _a, _c: self.volume_manager.get_volume(),
            "set_volume": lambda a, _c: self.volume_manager.set_volume(a.get("level")),
            "increase_volume": lambda a, _c: self.volume_manager.increase_volume(a.get("amount", 10)),
            "decrease_volume": lambda a, _c: self.volume_manager.decrease_volume(a.get("amount", 10)),
            "mute_volume": lambda _a, _c: self.volume_manager.mute_volume(),
            "unmute_volume": lambda _a, _c: self.volume_manager.unmute_volume(),
            # Phase 3D brightness, battery, media, system info & power actions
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
            "list_displays": lambda _a, _c: self.brightness_manager.list_displays(),
            # Phase 9 connectivity, audio devices, Settings shortcuts & window arrangement
            "get_connectivity_status": lambda _a, _c: self.connectivity_manager.get_connectivity_status(),
            "get_audio_devices": lambda _a, _c: self.connectivity_manager.get_audio_devices(),
            "get_battery_saver_status": lambda _a, _c: self.connectivity_manager.get_battery_saver_status(),
            "set_wifi": lambda a, _c: self.connectivity_manager.set_wifi(a.get("enabled")),
            "set_bluetooth": lambda a, _c: self.connectivity_manager.set_bluetooth(a.get("enabled")),
            "set_airplane_mode": lambda a, _c: self.connectivity_manager.set_airplane_mode(a.get("enabled")),
            "set_battery_saver": lambda a, _c: self.connectivity_manager.set_battery_saver(a.get("enabled")),
            "set_dark_mode": lambda a, _c: self.connectivity_manager.set_dark_mode(a.get("enabled")),
            "open_settings_page": lambda a, _c: self.connectivity_manager.open_settings_page(a.get("page", "")),
            "minimize_window": lambda a, _c: self.window_manager.set_app_window_state(
                a.get("app_name", ""), "minimize"
            ),
            "maximize_window": lambda a, _c: self.window_manager.set_app_window_state(
                a.get("app_name", ""), "maximize"
            ),
            "restore_window": lambda a, _c: self.window_manager.set_app_window_state(
                a.get("app_name", ""), "restore"
            ),
            "arrange_split_screen": lambda a, _c: self.window_manager.arrange_split_screen(
                a.get("left_app", ""), a.get("right_app", "")
            ),
            "list_unresponsive_apps": lambda _a, _c: self.window_manager.list_unresponsive_apps(),
            # Phase 10 / 10.1 scoped intelligent file manager, smart clipboard, image tools & offline OCR
            "p10_authorize_root": lambda a, _c: self.file_ops.authorize_root(
                a.get("path", ""), explicit_handle=a.get("root_handle")
            ),
            "p10_revoke_root": lambda a, _c: self.file_ops.revoke_root(a.get("root_handle", "")),
            "p10_search_files": lambda a, c: self.file_ops.search_files(
                a.get("root_handle", ""),
                query=a.get("query"),
                extension=a.get("extension"),
                days_back=a.get("days_back"),
                min_size_bytes=a.get("min_size_bytes"),
                max_size_bytes=a.get("max_size_bytes"),
                search_content=bool(a.get("search_content", False)),
                cancel_event=c,
                grant_id=a.get("grant_id"),
            ),
            "p10_find_duplicates": lambda a, c: self.file_ops.find_duplicates(
                a.get("root_handle", ""), cancel_event=c, grant_id=a.get("grant_id")
            ),
            "p10_preview_organize": lambda a, c: self.file_ops.preview_organize_subjects(
                a.get("root_handle", ""),
                extension=a.get("extension", ".pdf"),
                cancel_event=c,
                grant_id=a.get("grant_id"),
            ),
            "p10_preview_batch": lambda a, _c: self.file_ops.preview_batch(
                a.get("root_handle", ""),
                a.get("operations", []),
                grant_id=a.get("grant_id"),
            ),
            "p10_apply_plan": lambda a, c: self.file_ops.apply_plan(
                a.get("plan_id", ""),
                a.get("root_handle", ""),
                selected_op_ids=a.get("selected_op_ids"),
                cancel_event=c,
                grant_id=a.get("grant_id"),
            ),
            "p10_undo": lambda a, c: self.file_ops.undo_operation(
                a.get("undo_id", ""),
                a.get("root_handle", ""),
                cancel_event=c,
                grant_id=a.get("grant_id"),
            ),
            "p10_clipboard_action": lambda a, _c: self.clipboard_tools.run_action(
                a.get("text", ""), a.get("action", "")
            ),
            "p10_ocr_status": lambda _a, _c: self.image_tools.get_ocr_status(),
            "p10_list_images": lambda a, _c: self.image_tools.list_images(
                a.get("root_handle", ""), grant_id=a.get("grant_id")
            ),
            "p10_image_action": lambda a, c: self.image_tools.process_image(
                a.get("root_handle", ""),
                a.get("src_rel", ""),
                a.get("action", ""),
                out_rel=a.get("out_rel"),
                options=a.get("options"),
                cancel_event=c,
                grant_id=a.get("grant_id"),
            ),
            "p10_images_to_pdf": lambda a, c: self.image_tools.images_to_pdf(
                a.get("root_handle", ""),
                a.get("src_rels", []),
                a.get("out_rel", ""),
                cancel_event=c,
                grant_id=a.get("grant_id"),
            ),
            # Phase 11 isolated browser workspace, verified research & monitoring
            "p11_open_external": lambda a, _c: self.browser_ws.open_external(
                a.get("kind", "website"), a.get("target", "")
            ),
            "p11_open_tab": lambda a, c: self.browser_ws.open_tab(a.get("url", ""), cancel_event=c),
            "p11_list_tabs": lambda _a, _c: self.browser_ws.list_tabs(),
            "p11_select_tab": lambda a, _c: self.browser_ws.select_tab(a.get("tab_id", "")),
            "p11_close_tab": lambda a, _c: self.browser_ws.close_tab(a.get("tab_id", "")),
            "p11_disconnect_all": lambda _a, _c: self.browser_ws.disconnect_all(),
            "p11_summarize_tab": lambda a, _c: self.browser_ws.summarize_tab(
                a.get("tab_id"),
                language=a.get("language", "hinglish"),
                query=str(a.get("query") or ""),
            ),
            "p11_compare_tabs": lambda a, _c: self.browser_ws.compare_tabs(a.get("tab_ids")),
            "p11_research_sources": lambda a, c: self.browser_ws.research_sources(
                a.get("query", ""),
                category=a.get("category", "exam_notice"),
                university=a.get("university"),
                urls=a.get("urls"),
                mode=str(a.get("mode") or "check_links"),
                follow_same_origin_links=bool(a.get("follow_same_origin_links", False)),
                cancel_event=c,
            ),
            "p11_monitor_run_due": lambda _a, _c: self.browser_ws.run_due_monitors(),
            "p11_preview_download": lambda a, _c: self.browser_ws.preview_download(
                a.get("tab_id", ""),
                a.get("download_url", ""),
                a.get("dest_rel", ""),
                root_handle=a.get("root_handle"),
            ),
            "p11_preview_form_fill": lambda a, _c: self.browser_ws.preview_form_fill(
                a.get("tab_id", ""),
                int(a.get("form_index", 0)),
                a.get("values", {}),
                confirm_external_submit=bool(a.get("confirm_external_submit", False)),
            ),
            "p11_bookmark_add": lambda a, _c: self.browser_ws.add_bookmark(a.get("tab_id", "")),
            "p11_bookmark_list": lambda _a, _c: self.browser_ws.list_bookmarks(),
            "p11_bookmark_remove": lambda a, _c: self.browser_ws.remove_bookmark(a.get("id", "")),
            "p11_monitor_configure": lambda a, _c: self.browser_ws.configure_monitor(
                a.get("url", ""), int(a.get("interval_minutes", 60))
            ),
            "p11_monitor_check": lambda a, _c: self.browser_ws.check_monitor(a.get("monitor_id", "")),
            "p11_monitor_stop": lambda a, _c: self.browser_ws.stop_monitor(a.get("monitor_id", "")),
            "p11_monitor_list": lambda _a, _c: self.browser_ws.list_monitors(),
            "p11_export_report": lambda a, _c: self.browser_ws.export_report(
                a.get("root_handle", ""),
                a.get("out_rel", ""),
                a.get("report_markdown", ""),
                grant_id=a.get("grant_id"),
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
            "open_website": lambda a, _c: self.browser_manager.open_website(
                a.get("url", ""), browser=a.get("browser")
            ),
            "browser_tab_action": lambda a, _c: self.browser_manager.browser_tab_action(
                a.get("action", ""),
                browser=a.get("browser"),
                tab_index=a.get("tab_index"),
                target_title=a.get("target_title"),
                confirmed_unsaved=bool(a.get("confirmed_unsaved", False)),
            ),
            "search_google": lambda a, _c: self.browser_manager.search_google(a.get("query", "")),
            "search_youtube": lambda a, _c: self.browser_manager.search_youtube(a.get("query", "")),
            # Phase 14 real browser controls, catalog, web search, understanding, multi-tab, YouTube, forms & downloads
            "get_browser_capabilities": lambda _a, _c: self.browser_manager.detect_installed_browsers(),
            "set_default_browser": lambda a, _c: self.browser_manager.set_default_browser(a.get("browser")),
            "open_browser": lambda a, _c: self.browser_manager.open_browser(a.get("browser")),
            "close_browser_window": lambda a, _c: self.browser_manager.close_browser_window(
                a.get("browser"), confirmed_unsaved=bool(a.get("confirmed_unsaved", False))
            ),
            "browser_page_action": lambda a, _c: self.browser_manager.browser_page_action(
                a.get("action", ""), query=a.get("query"), browser=a.get("browser")
            ),
            "browser_window_action": lambda a, _c: self.browser_manager.browser_window_action(
                a.get("action", ""), browser=a.get("browser"), other_app=a.get("other_app")
            ),
            "list_website_catalog": lambda _a, _c: self.browser_manager._catalog.list_catalog(),
            "add_website_shortcut": lambda a, _c: self.browser_manager._catalog.add_shortcut(
                a.get("name", ""), a.get("url", "")
            ),
            "remove_website_shortcut": lambda a, _c: self.browser_manager._catalog.remove_shortcut(
                a.get("id", "")
            ),
            "web_search": lambda a, _c: self.browser_research.web_search(
                a.get("query", ""),
                category=a.get("category", "general"),
                max_results=int(a.get("max_results", 5)),
                open_in_browser=bool(a.get("open_in_browser", False)),
            ),
            "open_search_result": lambda a, _c: self.browser_research.open_search_result(
                int(a.get("index", 1)), browser=a.get("browser")
            ),
            "understand_webpage": lambda a, _c: self.browser_research.understand_page(
                url=a.get("url"),
                tab_id=a.get("tab_id"),
                question=str(a.get("question") or ""),
                language=str(a.get("language") or "hinglish"),
            ),
            "compare_research_pages": lambda a, _c: self.browser_research.compare_urls_or_tabs(
                a.get("targets") or [], topic=str(a.get("topic") or "")
            ),
            "youtube_control": lambda a, _c: self.browser_research.youtube_control(
                a.get("action", ""),
                query=a.get("query"),
                index=a.get("index"),
                seconds=int(a.get("seconds", 10)),
                speed=float(a.get("speed", 1.0)),
                volume=int(a.get("volume", 80)),
                browser=a.get("browser"),
            ),
            "inspect_web_form": lambda a, _c: self.browser_research.inspect_or_preview_form(
                tab_id=a.get("tab_id"), values=a.get("values")
            ),
            "browser_bookmark_action": lambda a, _c: self.browser_research.bookmark_action(
                a.get("action", "list"),
                url=a.get("url"),
                title=a.get("title"),
                folder=str(a.get("folder") or "Research"),
                query=str(a.get("query") or ""),
                bookmark_id=a.get("id"),
            ),
            "browser_download_file": lambda a, c: self.browser_research.download_authorized_file(
                url=a.get("url", ""),
                root_handle=a.get("root_handle", ""),
                grant_id=a.get("grant_id", ""),
                filename=a.get("filename"),
                cancel_event=c,
            ),
            "browser_cancel_download": lambda a, _c: self.browser_research.cancel_download(
                a.get("download_id")
            ),
            "browser_fill_form_fields": lambda a, _c: self.browser_research.fill_form_fields(
                values=a.get("values") if isinstance(a.get("values"), dict) else {},
                confirmed=bool(a.get("confirmed", False)),
            ),
            "browser_extension_status": lambda _a, _c: self.browser_manager._ext.get_status(),
            "browser_extension_register": lambda a, _c: install_native_messaging_host(
                extension_id=str(a.get("extension_id") or ""),
                browsers=a.get("browsers") if isinstance(a.get("browsers"), list) else None,
            ),
            "browser_extension_unregister": lambda a, _c: uninstall_native_messaging_host(
                browsers=a.get("browsers") if isinstance(a.get("browsers"), list) else None,
            ),
            "disconnect_browser_bridge": lambda _a, _c: self.browser_manager._ext.disconnect(),
            # Phase 3B UI discovery & bounded actions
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
        sys.stdout.write(json.dumps(payload, ensure_ascii=True) + "\n")
        sys.stdout.flush()


def main() -> int:
    # Chrome/Edge/Brave launch Native Messaging hosts with `chrome-extension://<id>/` as argv[1]
    # or explicit `--native-host` flag. Detect before initializing desktop voice/hotkey worker.
    if "--native-host" in sys.argv[1:] or any(
        str(arg).startswith(("chrome-extension://", "extension://")) for arg in sys.argv[1:]
    ):
        from .browser_native_host import run_native_messaging_host

        return run_native_messaging_host()

    for _stream in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(_stream, "reconfigure"):
            try:
                _stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass
    dispatcher = AgentDispatcher()
    if os.environ.get("NAINA_DISABLE_BRIDGE_SERVER", "") != "1":
        try:
            dispatcher.browser_manager._ext.start()
        except Exception:
            pass
    wake_detector = OfflineWakeDetector()
    command_recognizer = OfflineCommandRecognizer()
    command_busy = threading.Lock()
    semantic_embedder = SemanticEmbedderManager()
    deps = check_dependencies()
    missing = [name for name, ok in deps.items() if name not in ("vosk", "onnxruntime") and not ok]

    work_queue: queue.Queue[tuple[Any, str, dict, threading.Event] | None] = queue.Queue()
    wake_queue: queue.Queue[tuple[str, int | None] | None] = queue.Queue(maxsize=12)
    cancel_events: Dict[Any, threading.Event] = {}
    cancel_lock = threading.Lock()

    def _on_emergency_hotkey() -> None:
        wake_detector.force_invalidate_on_emergency()
        while not wake_queue.empty():
            try:
                wake_queue.get_nowait()
                wake_queue.task_done()
            except queue.Empty:
                break
        with cancel_lock:
            for ev in cancel_events.values():
                ev.set()
        _write_line({"type": "emergency_hotkey", "combo": "Ctrl+Alt+Shift+X"})

    def _wake_loop() -> None:
        while True:
            item = wake_queue.get()
            if item is None:
                wake_queue.task_done()
                break
            pcm_b64, gen = item
            try:
                match = wake_detector.feed_pcm_base64(pcm_b64, generation=gen)
                if match is not None:
                    _write_line({"type": "wake_detected", **match})
            except Exception:
                pass
            finally:
                wake_queue.task_done()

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

    wake_worker = threading.Thread(target=_wake_loop, daemon=True)
    wake_worker.start()

    def _transcribe_command(
        req_id: Any,
        encoded: str,
        language: str,
        cancel_event: threading.Event,
        allow_whisper_recovery: bool = True,
    ) -> None:
        try:
            pcm = base64.b64decode(encoded, validate=True)
            result = command_recognizer.transcribe_command(
                pcm,
                language,
                cancel_event,
                allow_whisper_recovery=allow_whisper_recovery,
            )
            _write_line({"id": req_id, "ok": True, "result": result})
        except Exception:
            _write_line({"id": req_id, "ok": False, "error": {
                "code": "recognition_failed", "message": "Local speech recognition was unavailable.",
            }})
        finally:
            with cancel_lock:
                cancel_events.pop(req_id, None)
            command_busy.release()

    _write_line({
        "type": "ready",
        "ok": len(missing) == 0,
        "deps": deps,
        "missing": missing,
        "approved_locations": dispatcher.file_manager.get_approved_locations(),
        "hotkey": hotkey_status,
        "wake": wake_detector.get_status(),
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
                wake_detector.disable(unload=True)
                semantic_embedder.cancel_download()
                semantic_embedder.unload_model()
                with cancel_lock:
                    for ev in cancel_events.values():
                        ev.set()
                work_queue.put(None)
                try:
                    wake_queue.put_nowait(None)
                except queue.Full:
                    pass
                worker.join(timeout=1.5)
                wake_worker.join(timeout=1.0)
                _write_line({"id": req_id, "ok": True, "result": {"status": "shutting_down"}})
                return 0

            if cmd == "wake_status":
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": wake_detector.get_status(),
                })
                continue

            if cmd == "wake_configure":
                res = wake_detector.configure(msg if isinstance(msg, dict) else {})
                _write_line({
                    "id": req_id,
                    "ok": bool(res.get("ok")),
                    **({"result": res} if res.get("ok") else {"error": {"code": "wake_config_error", "message": str(res.get("error") or "Failed to configure wake detector")}}),
                })
                continue

            if cmd == "wake_reset":
                res = wake_detector.reset(generation=msg.get("generation"))
                while not wake_queue.empty():
                    try:
                        wake_queue.get_nowait()
                        wake_queue.task_done()
                    except queue.Empty:
                        break
                _write_line({"id": req_id, "ok": True, "result": res})
                continue

            if cmd == "wake_disable":
                while not wake_queue.empty():
                    try:
                        wake_queue.get_nowait()
                        wake_queue.task_done()
                    except queue.Empty:
                        break
                res = wake_detector.disable(unload=bool(msg.get("unload", True)))
                _write_line({"id": req_id, "ok": True, "result": res})
                continue

            if cmd == "wake_feed":
                pcm_b64 = msg.get("pcmBase64")
                gen = msg.get("generation")
                if isinstance(pcm_b64, str) and pcm_b64:
                    try:
                        wake_queue.put_nowait((pcm_b64, int(gen) if gen is not None else None))
                    except queue.Full:
                        # Drop oldest frame cleanly to keep wake audio bounded & fresh
                        try:
                            wake_queue.get_nowait()
                            wake_queue.task_done()
                        except queue.Empty:
                            pass
                        try:
                            wake_queue.put_nowait((pcm_b64, int(gen) if gen is not None else None))
                        except queue.Full:
                            pass
                continue

            if cmd == "command_voice_status":
                _write_line({"id": req_id, "ok": True, "result": command_recognizer.get_status()})
                continue

            if cmd == "command_transcribe":
                encoded = msg.get("pcmBase64")
                if not isinstance(encoded, str) or len(encoded) > 341336 or not command_busy.acquire(blocking=False):
                    _write_line({"id": req_id, "ok": False, "error": {
                        "code": "recognition_unavailable", "message": "Local speech input is busy or invalid.",
                    }})
                    continue
                cancel_event = threading.Event()
                with cancel_lock:
                    cancel_events[req_id] = cancel_event
                allow_whisper = bool(msg.get("allowWhisperRecovery", True))
                thread = threading.Thread(target=_transcribe_command,
                                          args=(req_id, encoded, msg.get("language"), cancel_event, allow_whisper), daemon=True)
                thread.start()
                continue

            if cmd == "embedding_status":
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": semantic_embedder.get_status(),
                })
                continue

            if cmd == "embedding_download":
                model_id = str(msg.get("modelId") or "")
                sync_mode = bool(msg.get("sync", False))
                if sync_mode:
                    res = semantic_embedder.download_model(model_id)
                    _write_line({"id": req_id, "ok": True, "result": res})
                else:
                    if semantic_embedder._download_state.get("active"):
                        _write_line({
                            "id": req_id,
                            "ok": True,
                            "result": {"ok": False, "status": "already_downloading", "error": "Download already in progress."},
                        })
                    else:
                        t = threading.Thread(
                            target=semantic_embedder.download_model,
                            args=(model_id,),
                            daemon=True,
                        )
                        t.start()
                        _write_line({
                            "id": req_id,
                            "ok": True,
                            "result": {"ok": True, "started": True, "modelId": model_id},
                        })
                continue

            if cmd == "embedding_cancel":
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": semantic_embedder.cancel_download(),
                })
                continue

            if cmd == "embedding_load":
                model_id = str(msg.get("modelId") or "")
                res = semantic_embedder.load_model(model_id)
                _write_line({"id": req_id, "ok": True, "result": res})
                continue

            if cmd == "embedding_unload":
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": semantic_embedder.unload_model(),
                })
                continue

            if cmd == "embedding_remove":
                model_id = str(msg.get("modelId") or "")
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": semantic_embedder.remove_model(model_id),
                })
                continue

            if cmd == "embedding_embed":
                texts = msg.get("texts") if isinstance(msg.get("texts"), list) else []
                kind = str(msg.get("kind") or "passage")
                _write_line({
                    "id": req_id,
                    "ok": True,
                    "result": semantic_embedder.embed_texts([str(t) for t in texts[:64]], kind=kind),
                })
                continue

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
    try:
        dispatcher.browser_manager._ext.stop()
    except Exception:
        pass
    wake_detector.disable(unload=True)
    work_queue.put(None)
    try:
        wake_queue.put_nowait(None)
    except queue.Full:
        pass
    worker.join(timeout=1.0)
    wake_worker.join(timeout=0.5)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
