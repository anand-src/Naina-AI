import threading
import unittest

from agent.keyboard_controller import KeyboardController
from agent.mouse_controller import MouseController, to_virtual_desktop_coords
from agent.ui_actions import UIActionCoordinator
from agent.ui_targets import TargetRegistry, UIElementSnapshot
from agent.window_manager import WindowInfo, WindowManager, is_blocked_window


class FakeWindowBackend:
    def __init__(self, windows: list[WindowInfo], fg_hwnd: int) -> None:
        self.windows = windows
        self.fg_hwnd = fg_hwnd

    def list_windows(self) -> list[WindowInfo]:
        return list(self.windows)

    def get_window(self, hwnd: int):
        for w in self.windows:
            if w.hwnd == hwnd:
                return w
        return None

    def get_foreground_hwnd(self) -> int:
        return self.fg_hwnd

    def focus_window(self, hwnd: int) -> bool:
        self.fg_hwnd = hwnd
        return True


class FakeUIABackend:
    def __init__(self, elements_by_hwnd: dict[int, list[UIElementSnapshot]]) -> None:
        self.elements_by_hwnd = elements_by_hwnd
        self.calc_expr = ""
        self.doc_text = ""

    def discover_elements(self, win: WindowInfo) -> list[UIElementSnapshot]:
        return list(self.elements_by_hwnd.get(win.hwnd, []))

    def refresh_element(self, target) -> UIElementSnapshot | None:
        for snap in self.elements_by_hwnd.get(target.hwnd, []):
            if snap.control_type == target.control_type and snap.name == target.name:
                if snap.control_type == "Document":
                    snap.current_value = self.doc_text
                return snap
        return None

    def invoke_element(self, snapshot: UIElementSnapshot) -> bool:
        if snapshot.hwnd == 200:  # Fake Calculator
            if snapshot.name in {"Clear", "Clear entry"}:
                self.calc_expr = ""
                return True
            if snapshot.name in {"Seven", "Plus", "Five"}:
                token = {"Seven": "7", "Plus": "+", "Five": "5"}[snapshot.name]
                self.calc_expr += token
            elif snapshot.name == "Equals":
                if self.calc_expr == "7+5":
                    self.calc_expr = "12"
            return True
        return False

    def read_document_text(self, snapshot: UIElementSnapshot) -> str:
        return self.doc_text

    def read_calculator_display(self, win: WindowInfo) -> str | None:
        if win.hwnd == 200:
            return f"Display is {self.calc_expr}"
        return None

    def scroll_element(self, snapshot: UIElementSnapshot, direction: str, steps: int) -> bool:
        if snapshot.scroll_percent_y is None:
            snapshot.scroll_percent_y = 0.0
        delta = steps * 15.0 if direction == "down" else -(steps * 15.0)
        snapshot.scroll_percent_y = max(0.0, min(100.0, snapshot.scroll_percent_y + delta))
        return True


class FakeMouseDriver:
    def __init__(self) -> None:
        self.clicks: list[tuple[int, int, int]] = []
        self.scrolls: list[tuple[int, int, str, int]] = []

    def click_at(self, x: int, y: int, click_count: int) -> None:
        self.clicks.append((x, y, click_count))

    def scroll_at(self, x: int, y: int, direction: str, steps: int) -> None:
        self.scrolls.append((x, y, direction, steps))


class FakeKeyboardDriver:
    def __init__(self, uia: FakeUIABackend, on_chunk=None) -> None:
        self.uia = uia
        self.chunks: list[str] = []
        self.shortcuts: list[tuple[int, ...]] = []
        self.modifiers_released = 0
        self.on_chunk = on_chunk

    def send_unicode_chunk(self, text_chunk: str) -> None:
        self.chunks.append(text_chunk)
        self.uia.doc_text += text_chunk
        if self.on_chunk:
            self.on_chunk(text_chunk)

    def send_shortcut(self, vk_codes: tuple[int, ...]) -> None:
        self.shortcuts.append(vk_codes)

    def release_modifiers(self) -> None:
        self.modifiers_released += 1


def make_window(hwnd: int, app: str, title: str, dpi: int = 96, left: int = 100, top: int = 100) -> WindowInfo:
    return WindowInfo(
        hwnd=hwnd,
        pid=1000 + hwnd,
        app=app,
        display_name=app.title(),
        process_name=f"{app}.exe",
        class_name="Notepad" if app == "notepad" else "ApplicationFrameWindow",
        title=title,
        left=left,
        top=top,
        right=left + 800,
        bottom=top + 600,
        dpi=dpi,
        scale_factor=round(dpi / 96.0, 2),
        monitor_left=0 if left >= 0 else -1920,
        monitor_top=0,
        monitor_right=1920 if left >= 0 else 0,
        monitor_bottom=1080,
        minimized=False,
        foreground=True,
    )


class TestPhase3BUIAutomation(unittest.TestCase):
    def test_blocked_windows_and_dpi_multi_monitor_coords(self) -> None:
        self.assertTrue(is_blocked_window("Windows PowerShell", "powershell.exe", "ConsoleWindowClass"))
        self.assertTrue(is_blocked_window("Naina · Voice Assistant", "chrome.exe", "Chrome_WidgetWin_1"))
        self.assertTrue(is_blocked_window("Windows Security", "CredentialUIBroker.exe", "Credential Dialog Xaml Host"))
        self.assertFalse(is_blocked_window("Untitled - Notepad", "notepad.exe", "Notepad"))

        # 100%, 125%, 150% DPI & second monitor negative virtual coordinate mapping
        nx1, ny1 = to_virtual_desktop_coords(960, 540, 0, 0, 1920, 1080)
        self.assertGreater(nx1, 30000)
        self.assertGreater(ny1, 30000)

        # Second monitor at [-1920, 0] with total virtual width 3840 (150% DPI scaled bounds)
        nx2, _ = to_virtual_desktop_coords(-960, 540, -1920, 0, 3840, 1080)
        self.assertAlmostEqual(nx2, round((960 * 65535) / 3839), delta=2)

    def test_calculator_click_workflow_and_verification(self) -> None:
        calc_win = make_window(200, "calculator", "Calculator", dpi=120)
        buttons = [
            UIElementSnapshot(200, "Button", name, f"num{name}", 150 + i * 50, 200, 190 + i * 50, 240, True, False, False, False, True, False, False, False)
            for i, name in enumerate(["Seven", "Plus", "Five", "Equals"])
        ]
        uia = FakeUIABackend({200: buttons})
        win_mgr = WindowManager(FakeWindowBackend([calc_win], 200))
        coord = UIActionCoordinator(
            window_manager=win_mgr,
            uia_backend=uia,
            target_registry=TargetRegistry(),
            mouse_controller=MouseController(FakeMouseDriver()),
            keyboard_controller=KeyboardController(FakeKeyboardDriver(uia)),
        )

        selected = coord.select_window(app_name="calculator")
        self.assertTrue(selected["ok"])
        id_map = {t["name"]: t["target_id"] for t in selected["targets"]}

        for key in ("Seven", "Plus", "Five", "Equals"):
            res = coord.click_element(id_map[key], click_count=1)
            self.assertTrue(res["ok"])
            self.assertTrue(res["verified"])

        self.assertEqual(res["calculator_display"], "Display is 12")

    def test_notepad_hindi_typing_blank_guard_cancellation_and_focus_loss(self) -> None:
        notepad_win = make_window(100, "notepad", "Untitled - Notepad", dpi=144)
        other_win = make_window(300, "explorer", "Downloads")
        doc = UIElementSnapshot(
            100, "Document", "Text Editor", "TextBox", 120, 150, 860, 660,
            True, False, False, False, False, False, True, True, current_value="", scroll_percent_y=0.0
        )
        pw_field = UIElementSnapshot(
            100, "Edit", "Password", "Pwd", 120, 150, 400, 180,
            True, False, True, False, False, True, False, False
        )
        addr_bar = UIElementSnapshot(
            400, "Edit", "Address and search bar", "Omnibox", 120, 120, 700, 160,
            True, False, False, True, False, True, False, False
        )
        chrome_win = make_window(400, "chrome", "New Tab - Google Chrome")

        uia = FakeUIABackend({100: [doc, pw_field], 400: [addr_bar]})
        backend = FakeWindowBackend([notepad_win, other_win, chrome_win], 100)
        kbd_driver = FakeKeyboardDriver(uia)
        coord = UIActionCoordinator(
            window_manager=WindowManager(backend),
            uia_backend=uia,
            target_registry=TargetRegistry(),
            mouse_controller=MouseController(FakeMouseDriver()),
            keyboard_controller=KeyboardController(kbd_driver),
        )

        selected = coord.select_window(app_name="notepad")
        targets_by_name = {t["name"]: t["target_id"] for t in selected["targets"]}
        doc_id = targets_by_name["Text Editor"]

        # 1. Hindi + English Unicode insertion with blank-doc verification
        hindi_text = "नमस्ते Alex, आज BCA की पढ़ाई करनी है।"
        typed = coord.type_text(doc_id, hindi_text, require_blank=True)
        self.assertTrue(typed["ok"])
        self.assertTrue(typed["verified"])
        self.assertEqual(uia.doc_text, hindi_text)
        self.assertGreaterEqual(kbd_driver.modifiers_released, 1)

        # 2. require_blank=True rejects existing unsaved document
        with self.assertRaises(RuntimeError):
            coord.type_text(doc_id, "New text", require_blank=True)

        # 3. Active text selection must be rejected without overwriting
        doc.has_selection = True
        with self.assertRaises(RuntimeError):
            coord.type_text(doc_id, "More text")
        doc.has_selection = False

        # 4. Cancellation mid-typing stops early and reports partial accurately
        cancel_ev = threading.Event()
        long_text = "A" * 40
        kbd_driver.on_chunk = lambda _c: cancel_ev.set()
        partial_res = coord.type_text(doc_id, long_text, cancel_event=cancel_ev)
        self.assertFalse(partial_res["ok"])
        self.assertEqual(partial_res["status"], "partial")
        self.assertEqual(partial_res["inserted_chars"], 16)
        kbd_driver.on_chunk = None

        # 5. Focus loss mid-typing stops immediately
        uia.doc_text = ""
        kbd_driver.on_chunk = lambda _c: setattr(backend, "fg_hwnd", 300)
        lost_res = coord.type_text(doc_id, "X" * 40)
        self.assertFalse(lost_res["ok"])
        self.assertEqual(lost_res["reason"], "focus_lost_during_typing")
        kbd_driver.on_chunk = None
        backend.fg_hwnd = 100

        # 6. Harmless navigation shortcut allowed; unsafe shortcuts rejected
        sc_ok = coord.press_shortcut(doc_id, "Ctrl+End")
        self.assertTrue(sc_ok["ok"])
        with self.assertRaises(PermissionError):
            coord.press_shortcut(doc_id, "Ctrl+W")

        # 7. Scroll view verification (1..5 steps ok, >5 rejected)
        scroll_res = coord.scroll_view(doc_id, "down", steps=3)
        self.assertTrue(scroll_res["ok"])
        self.assertTrue(scroll_res["verified"])
        self.assertGreater(scroll_res["after_percent"], 0.0)
        with self.assertRaises(ValueError):
            coord.scroll_view(doc_id, "down", steps=8)

        # 8. Password field and Chrome address bar blocked
        pw_id = targets_by_name["Password"]
        with self.assertRaises(PermissionError):
            coord.type_text(pw_id, "secret123")

        chrome_sel = coord.select_window(app_name="chrome")
        addr_id = chrome_sel["targets"][0]["target_id"]
        with self.assertRaises(PermissionError):
            coord.type_text(addr_id, "https://evil.example")

    def test_authoritative_window_selection_and_hotkey_fail_closed(self) -> None:
        w1 = make_window(101, "notepad", "Untitled - Notepad")
        w2 = make_window(102, "notepad", "Untitled - Notepad")
        w_calc = make_window(201, "calculator", "Calculator")
        doc1 = UIElementSnapshot(
            101, "Document", "Text Editor", "TextBox", 120, 150, 860, 660,
            True, False, False, False, False, False, True, False
        )
        doc2 = UIElementSnapshot(
            102, "Document", "Text Editor", "TextBox", 120, 150, 860, 660,
            True, False, False, False, False, False, True, False
        )
        uia = FakeUIABackend({101: [doc1], 102: [doc2], 201: []})
        backend = FakeWindowBackend([w1, w2, w_calc], 101)
        coord = UIActionCoordinator(
            window_manager=WindowManager(backend),
            uia_backend=uia,
            target_registry=TargetRegistry(),
            mouse_controller=MouseController(FakeMouseDriver()),
            keyboard_controller=KeyboardController(FakeKeyboardDriver(uia)),
        )

        # 1. Discovery without user selection MUST fail closed with needs_user_choice (never auto-selects!)
        unselected = coord.list_window_targets(app_name="notepad")
        self.assertFalse(unselected["ok"])
        self.assertTrue(unselected["needs_user_choice"])
        self.assertIsNone(coord.targets.get_authorized_selection())

        # 2. Ambiguous duplicate window titles require explicit opaque window_id from Target Picker
        with self.assertRaises(ValueError):
            coord.select_window(app_name="notepad", window_title="Untitled - Notepad")

        listed = coord.list_eligible_windows()
        notepad_entries = [w for w in listed["windows"] if w["app"] == "notepad"]
        self.assertEqual(len(notepad_entries), 2)
        self.assertNotIn("hwnd", notepad_entries[0])
        chosen_wid = notepad_entries[1]["window_id"]

        sel = coord.select_window(window_id=chosen_wid)
        self.assertTrue(sel["ok"])
        sel_id = sel["selection_id"]
        target_id = sel["targets"][0]["target_id"]

        # 3. Mismatched app/partial title during discovery never switches away from selected window
        mismatch_app = coord.list_window_targets(app_name="calculator")
        self.assertTrue(mismatch_app["needs_user_choice"])
        mismatch_title = coord.list_window_targets(window_title="Untitled")
        self.assertTrue(mismatch_title["needs_user_choice"])

        # 4. Same selection_id required; stale selection_id rejected
        with self.assertRaises(PermissionError):
            coord.type_text(target_id, "test", expected_selection_id="sel_wrong")

        # 5. Window closed and reopened with new hwnd/pid invalidates selection & targets
        backend.windows = [make_window(999, "notepad", "Untitled - Notepad"), w1, w_calc]
        closed_res = coord.list_window_targets()
        self.assertTrue(closed_res["needs_user_choice"])
        with self.assertRaises(PermissionError):
            coord.type_text(target_id, "test", expected_selection_id=sel_id)

        # 6. Unavailable emergency hotkey fails physical controls closed
        sel_again = coord.select_window(window_id=coord.list_eligible_windows("calculator")["windows"][0]["window_id"])
        self.assertTrue(sel_again["ok"])
        coord.set_physical_safety_ready(False)
        with self.assertRaises(RuntimeError):
            coord.press_shortcut("any_id", "End")

    def test_calculator_single_plan_verify_cancel_and_blocked_reasons(self) -> None:
        w_calc = make_window(200, "calculator", "Calculator")
        w_chrome = make_window(300, "chrome", "Google Chrome")
        btn7 = UIElementSnapshot(200, "Button", "Seven", "", 120, 120, 170, 170, True, False, False, False, True, False, False, False)
        btn_plus = UIElementSnapshot(200, "Button", "Plus", "", 180, 120, 230, 170, True, False, False, False, True, False, False, False)
        btn5 = UIElementSnapshot(200, "Button", "Five", "", 240, 120, 290, 170, True, False, False, False, True, False, False, False)
        btn_eq = UIElementSnapshot(200, "Button", "Equals", "", 300, 120, 350, 170, True, False, False, False, True, False, False, False)
        btn_clear = UIElementSnapshot(200, "Button", "Clear", "", 360, 120, 410, 170, True, False, False, False, True, False, False, False)
        pw_edit = UIElementSnapshot(300, "Edit", "Password", "", 120, 120, 320, 150, True, False, True, False, False, False, True, False)
        addr_edit = UIElementSnapshot(300, "Edit", "Address and search bar", "", 120, 160, 420, 190, True, False, False, True, False, False, True, False)

        uia = FakeUIABackend({
            200: [btn7, btn_plus, btn5, btn_eq, btn_clear],
            300: [pw_edit, addr_edit],
        })
        backend = FakeWindowBackend([w_calc, w_chrome], 200)
        coord = UIActionCoordinator(
            window_manager=WindowManager(backend),
            uia_backend=uia,
            target_registry=TargetRegistry(),
            mouse_controller=MouseController(FakeMouseDriver()),
            keyboard_controller=KeyboardController(FakeKeyboardDriver(uia)),
        )

        # Blocked reasons surfaced cleanly on discovery
        chrome_sel = coord.select_window(window_id=coord.list_eligible_windows("chrome")["windows"][0]["window_id"])
        blocked_map = {t["name"]: t for t in chrome_sel["targets"]}
        self.assertTrue(blocked_map["Password"]["blocked"])
        self.assertEqual(blocked_map["Password"]["blocked_reason"], "password_field_protected")
        self.assertTrue(blocked_map["Address and search bar"]["blocked"])
        self.assertEqual(blocked_map["Address and search bar"]["blocked_reason"], "address_bar_protected")

        # Calculator preflight without selection -> PermissionError
        coord.invalidate_session()
        with self.assertRaises(PermissionError):
            coord.prepare_calculator_plan("7 + 5 =")

        calc_sel = coord.select_window(window_id=coord.list_eligible_windows("calculator")["windows"][0]["window_id"])
        calc_sid = calc_sel["selection_id"]

        # Dirty display adds explicit Clear step at the front
        uia.calc_expr = "99"
        dirty_plan = coord.prepare_calculator_plan("7 + 5 =", expected_selection_id=calc_sid)
        self.assertTrue(dirty_plan["ok"])
        self.assertTrue(dirty_plan["needs_clear"])
        self.assertEqual(dirty_plan["buttons"][0], "Clear")
        self.assertEqual(dirty_plan["expected_result"], "12")

        # Execute full plan and verify display == "12"
        exec_ok = coord.calculate_in_calculator(
            "7 + 5 =",
            buttons=dirty_plan["buttons"],
            expected_selection_id=calc_sid,
        )
        self.assertTrue(exec_ok["ok"])
        self.assertTrue(exec_ok["verified"])
        self.assertEqual(exec_ok["status"], "completed")
        self.assertEqual(exec_ok["actual_value"], "12")

        # Mid-sequence cancellation stops cleanly as partial
        uia.calc_expr = ""
        cancel_ev = threading.Event()
        orig_invoke = uia.invoke_element

        def cancelling_invoke(snap: UIElementSnapshot) -> bool:
            ok = orig_invoke(snap)
            if snap.name == "Plus":
                cancel_ev.set()
            return ok

        uia.invoke_element = cancelling_invoke  # type: ignore[method-assign]
        exec_partial = coord.calculate_in_calculator(
            "7 + 5 =",
            expected_selection_id=calc_sid,
            cancel_event=cancel_ev,
        )
        self.assertFalse(exec_partial["ok"])
        self.assertTrue(exec_partial["cancelled"])
        self.assertEqual(exec_partial["status"], "partial")
        uia.invoke_element = orig_invoke  # type: ignore[method-assign]

        # Wrong display verification reports unverified honestly
        uia.calc_expr = ""
        bad_invoke = lambda snap: True  # noqa: E731
        uia.invoke_element = bad_invoke  # type: ignore[method-assign]
        exec_unverified = coord.calculate_in_calculator(
            "7 + 5 =",
            expected_selection_id=calc_sid,
        )
        self.assertFalse(exec_unverified["ok"])
        self.assertFalse(exec_unverified["verified"])
        self.assertEqual(exec_unverified["status"], "unverified")


if __name__ == "__main__":
    unittest.main()
