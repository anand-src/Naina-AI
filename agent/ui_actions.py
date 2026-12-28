"""Coordinated Phase 3B Windows UI Automation actions with target validation."""

from __future__ import annotations

import re
import threading
import time
from typing import List, Optional

from .keyboard_controller import KeyboardController
from .mouse_controller import MouseController
from .permissions import resolve_allowlisted_app
from .ui_targets import (
    ComUIAutomationBackend,
    RegisteredTarget,
    TargetRegistry,
    UIAutomationBackend,
    UIElementSnapshot,
)
from .ui_verification import UIVerification
from .window_manager import WindowInfo, WindowManager


class UIActionCoordinator:
    def __init__(
        self,
        window_manager: WindowManager | None = None,
        uia_backend: UIAutomationBackend | None = None,
        target_registry: TargetRegistry | None = None,
        mouse_controller: MouseController | None = None,
        keyboard_controller: KeyboardController | None = None,
    ) -> None:
        self.windows = window_manager or WindowManager()
        self.uia = uia_backend or ComUIAutomationBackend()
        self.targets = target_registry or TargetRegistry()
        self.mouse = mouse_controller or MouseController()
        self.keyboard = keyboard_controller or KeyboardController()
        self._selected_window_title: Optional[str] = None
        self._physical_safety_ready = True

    def set_physical_safety_ready(self, ready: bool) -> None:
        self._physical_safety_ready = bool(ready)

    def list_eligible_windows(self, app_name: Optional[str] = None) -> dict:
        wins = self.windows.list_eligible_windows(app_name)
        public_windows = self.targets.register_listed_windows(wins)
        return {
            "ok": True,
            "count": len(public_windows),
            "authorized_window_title": self._selected_window_title,
            "windows": public_windows,
        }

    def select_window(
        self,
        app_name: Optional[str] = None,
        window_title: Optional[str] = None,
        window_id: Optional[str] = None,
    ) -> dict:
        """Authorize a single explicit user-chosen window; refuses silent fallback or ambiguity."""
        chosen: Optional[WindowInfo] = None

        if window_id:
            binding = self.targets.resolve_listed_window(window_id)
            if not binding:
                raise LookupError(
                    "Selected window entry expired or is unknown. Refresh windows and select again."
                )
            live = self.windows.get_window(binding.hwnd)
            if (
                not live
                or live.pid != binding.pid
                or live.process_name != binding.process_name
                or live.class_name != binding.class_name
                or live.app != binding.app
            ):
                raise LookupError(
                    "Selected window closed or changed since listing. Refresh windows and select again."
                )
            chosen = live
        else:
            canonical = resolve_allowlisted_app(app_name)[0] if app_name else None
            wins = self.windows.list_eligible_windows(canonical)
            if not wins:
                raise LookupError("No eligible Windows application window is currently open.")

            if window_title:
                exact_title = window_title.strip().lower()
                matches = [w for w in wins if w.title.strip().lower() == exact_title]
                if not matches:
                    raise LookupError(
                        f"No exact match for window title '{window_title}'. Refresh windows and select from Target Picker."
                    )
                if len(matches) > 1:
                    raise ValueError(
                        f"Multiple windows share the title '{window_title}'. Refresh windows and click the specific window."
                    )
                chosen = matches[0]
            else:
                if len(wins) > 1:
                    raise ValueError(
                        "Multiple eligible windows are open; select the specific window from Target Picker."
                    )
                chosen = wins[0]

        selection_id = self.targets.set_authorized_window_identity(chosen)
        self._selected_window_title = chosen.title
        snapshots = self.uia.discover_elements(chosen)
        registered = self.targets.register_window_elements(chosen, snapshots, selection_id=selection_id)

        public_win = chosen.to_public_dict()
        public_win["selection_id"] = selection_id
        if window_id:
            public_win["window_id"] = window_id

        return {
            "ok": True,
            "status": "window_selected",
            "selection_id": selection_id,
            "window": public_win,
            "target_count": len(registered),
            "targets": [t.to_public_dict() for t in registered[:40]],
        }

    def list_window_targets(
        self,
        app_name: Optional[str] = None,
        window_title: Optional[str] = None,
    ) -> dict:
        """Refresh controls strictly inside the user's currently authorized window; never auto-selects."""
        auth = self.targets.get_authorized_selection()
        if not auth:
            return {
                "ok": False,
                "status": "needs_user_choice",
                "needs_user_choice": True,
                "message": "Koi approved target window selected nahi hai. Target Window picker se window select karein.",
            }

        live_win = self.windows.get_window(auth.hwnd)
        if (
            not live_win
            or (auth.pid and live_win.pid != auth.pid)
            or (auth.process_name and live_win.process_name != auth.process_name)
            or (auth.class_name and live_win.class_name != auth.class_name)
            or (auth.app and live_win.app != auth.app)
        ):
            self.invalidate_session()
            return {
                "ok": False,
                "status": "needs_user_choice",
                "needs_user_choice": True,
                "message": "Selected target window band ho gaya ya badal gaya hai. Target Picker se window dubara select karein.",
            }

        if app_name:
            try:
                canonical, _ = resolve_allowlisted_app(app_name)
            except (PermissionError, ValueError):
                canonical = None
            if not canonical or canonical != live_win.app:
                return {
                    "ok": False,
                    "status": "needs_user_choice",
                    "needs_user_choice": True,
                    "message": (
                        f"Authorized window '{live_win.display_name}' hai, '{app_name}' nahi. "
                        "Target Picker se sahi window select karein."
                    ),
                }

        if window_title and window_title.strip().lower() != live_win.title.strip().lower():
            return {
                "ok": False,
                "status": "needs_user_choice",
                "needs_user_choice": True,
                "message": (
                    f"Authorized window title '{live_win.title}' hai, '{window_title}' nahi. "
                    "Target Picker se sahi window select karein."
                ),
            }

        snapshots = self.uia.discover_elements(live_win)
        registered = self.targets.register_window_elements(
            live_win, snapshots, selection_id=auth.selection_id
        )
        public_win = live_win.to_public_dict()
        public_win["selection_id"] = auth.selection_id
        return {
            "ok": True,
            "status": "targets_refreshed",
            "selection_id": auth.selection_id,
            "window": public_win,
            "target_count": len(registered),
            "targets": [t.to_public_dict() for t in registered[:40]],
        }

    def _prepare_target(
        self,
        target_id: str,
        focus_required: bool = True,
        expected_selection_id: Optional[str] = None,
    ) -> tuple[RegisteredTarget, WindowInfo, UIElementSnapshot]:
        if not self._physical_safety_ready:
            raise RuntimeError(
                "Emergency stop safety gate is unavailable; physical UI automation failed closed."
            )

        auth = self.targets.get_authorized_selection()
        if not auth:
            raise PermissionError(
                "No target window is currently authorized. Select a window in Target Picker first."
            )

        target = self.targets.get_target(target_id, expected_selection_id=expected_selection_id)
        win = self.windows.get_window(target.hwnd)
        if (
            not win
            or (auth.pid and win.pid != auth.pid)
            or (auth.process_name and win.process_name != auth.process_name)
            or (auth.class_name and win.class_name != auth.class_name)
            or (auth.app and win.app != auth.app)
        ):
            self.invalidate_session()
            raise LookupError("Approved target window closed or changed native identity.")

        if focus_required:
            win = self.windows.focus_window(win.hwnd)
            time.sleep(0.04)

        win = self.windows.verify_window_stable(win.hwnd, require_foreground=focus_required)
        snap = self.uia.refresh_element(target)
        if not snap:
            raise LookupError(
                "Target UI control changed or disappeared; refusing to guess click/type location."
            )
        if snap.offscreen or not snap.enabled:
            raise RuntimeError("Target control is currently disabled or offscreen.")

        return target, win, snap

    def click_element(
        self,
        target_id: str,
        click_count: int = 1,
        cancel_event: threading.Event | None = None,
        expected_selection_id: Optional[str] = None,
    ) -> dict:
        target, win, snap = self._prepare_target(
            target_id, focus_required=True, expected_selection_id=expected_selection_id
        )
        res = self.mouse.click_element(
            target=target,
            snap=snap,
            win=win,
            uia=self.uia,
            click_count=click_count,
            cancel_event=cancel_event,
        )
        time.sleep(0.05)
        verified = UIVerification.verify_click(self.uia, win, snap)
        return {
            **res,
            "target_id": target_id,
            "control": snap.name or snap.control_type,
            "app": win.app,
            "window_title": win.title,
            **verified,
        }

    def type_text(
        self,
        target_id: str,
        text: str,
        require_blank: bool = False,
        cancel_event: threading.Event | None = None,
        expected_selection_id: Optional[str] = None,
    ) -> dict:
        target, win, snap = self._prepare_target(
            target_id, focus_required=True, expected_selection_id=expected_selection_id
        )
        previous_text = snap.current_value

        # Click inside the editable control only if needed so caret is active inside it
        if target.control_type in {"Edit", "Document"} and not snap.is_password:
            try:
                cx, cy = self.mouse.verified_center(snap, win)
                self.mouse._driver.click_at(cx, cy, 1)
                time.sleep(0.03)
            except Exception:
                pass

        res = self.keyboard.type_text(
            target=target,
            snap=snap,
            win=win,
            text=text,
            require_blank=require_blank,
            cancel_event=cancel_event,
            verify_still_focused=lambda: self.windows.get_foreground_hwnd() == win.hwnd,
        )

        if not res.get("ok"):
            return {
                **res,
                "target_id": target_id,
                "app": win.app,
                "window_title": win.title,
                "verified": False,
            }

        time.sleep(0.05)
        verification = UIVerification.verify_typed_text(
            self.uia, snap, text, previous_text
        )
        return {
            **res,
            "target_id": target_id,
            "app": win.app,
            "window_title": win.title,
            "verified": verification["verified"],
            **({} if verification["verified"] else {"verification_warning": verification.get("reason")}),
        }

    def scroll_view(
        self,
        target_id: str,
        direction: str,
        steps: int = 2,
        cancel_event: threading.Event | None = None,
        expected_selection_id: Optional[str] = None,
    ) -> dict:
        _target, win, snap = self._prepare_target(
            target_id, focus_required=True, expected_selection_id=expected_selection_id
        )
        before_pct = snap.scroll_percent_y
        res = self.mouse.scroll_view(
            snap=snap,
            win=win,
            uia=self.uia,
            direction=direction,
            steps=steps,
            cancel_event=cancel_event,
        )
        time.sleep(0.05)
        after_snap = self.uia.refresh_element(_target)
        after_pct = after_snap.scroll_percent_y if after_snap else None
        verification = UIVerification.verify_scroll(before_pct, after_pct, direction)
        return {
            **res,
            "target_id": target_id,
            "app": win.app,
            "window_title": win.title,
            **verification,
        }

    def press_shortcut(
        self,
        target_id: str,
        shortcut: str,
        cancel_event: threading.Event | None = None,
        expected_selection_id: Optional[str] = None,
    ) -> dict:
        target, win, snap = self._prepare_target(
            target_id, focus_required=True, expected_selection_id=expected_selection_id
        )
        res = self.keyboard.press_shortcut(
            target=target,
            snap=snap,
            win=win,
            shortcut=shortcut,
            cancel_event=cancel_event,
        )
        return {
            **res,
            "target_id": target_id,
            "app": win.app,
            "window_title": win.title,
            "verified": True,
        }

    def invalidate_session(self) -> None:
        self.targets.invalidate_selection()
        self._selected_window_title = None


CALC_DIGIT_NAMES = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"]
CALC_BUTTON_AUTOMATION_IDS = {
    "Zero": "num0Button",
    "One": "num1Button",
    "Two": "num2Button",
    "Three": "num3Button",
    "Four": "num4Button",
    "Five": "num5Button",
    "Six": "num6Button",
    "Seven": "num7Button",
    "Eight": "num8Button",
    "Nine": "num9Button",
    "Decimal separator": "decimalSeparatorButton",
    "Plus": "plusButton",
    "Minus": "minusButton",
    "Multiply by": "multiplyButton",
    "Divide by": "divideButton",
    "Equals": "equalButton",
    "Clear": "clearButton",
}
CALC_OPERATOR_NAMES = {
    "+": "Plus",
    "-": "Minus",
    "*": "Multiply by",
    "/": "Divide by",
}


def plan_calculator_buttons(raw_expr: str) -> tuple[str, List[str], str]:
    """Deterministic arithmetic tokenizer -> ordered Windows Calculator button names (zero eval)."""
    if not isinstance(raw_expr, str):
        raise ValueError("Invalid Calculator expression.")
    cleaned = raw_expr.strip()
    if not cleaned or len(cleaned) > 40:
        raise ValueError("Calculator expression must be 1-40 characters.")

    norm = cleaned.replace("×", "*").replace("÷", "/").replace("=", "").strip()
    if not re.fullmatch(r"\d+(?:\.\d+)?(?:\s*[+\-*/]\s*\d+(?:\.\d+)?)+", norm):
        raise ValueError("Only positive numeric operands and +, -, *, / operators are supported.")

    tokens = re.findall(r"\d+(?:\.\d+)?|[+\-*/]", norm)
    if len(tokens) < 3 or len(tokens) > 9 or len(tokens) % 2 == 0:
        raise ValueError("Expected 2 to 5 numeric operands separated by operators.")

    buttons: List[str] = []
    pretty: List[str] = []
    for idx, tok in enumerate(tokens):
        if idx % 2 == 0:
            if len(tok.replace(".", "")) > 12:
                raise ValueError("Calculator operand exceeds 12 digits.")
            pretty.append(tok)
            for ch in tok:
                buttons.append("Decimal separator" if ch == "." else CALC_DIGIT_NAMES[int(ch)])
        else:
            op_name = CALC_OPERATOR_NAMES.get(tok)
            if not op_name:
                raise ValueError(f"Unsupported operator '{tok}'.")
            pretty.append(tok)
            buttons.append(op_name)
    buttons.append("Equals")

    acc = float(tokens[0])
    for idx in range(1, len(tokens), 2):
        op = tokens[idx]
        rhs = float(tokens[idx + 1])
        if op == "+":
            acc += rhs
        elif op == "-":
            acc -= rhs
        elif op == "*":
            acc *= rhs
        elif op == "/":
            if rhs == 0.0:
                raise ValueError("Division by zero is not permitted.")
            acc /= rhs
    expected = str(int(acc)) if acc.is_integer() else f"{acc:.12g}"
    return f"{' '.join(pretty)} =", buttons, expected


def _extract_display_number(display_text: Optional[str]) -> Optional[str]:
    if not display_text:
        return None
    m = re.search(r"[-−]?\s*\d[\d,]*(?:\.\d+)?", display_text)
    if not m:
        return None
    return m.group(0).replace(",", "").replace(" ", "").replace("−", "-")


def _find_calculator_button(
    elements: List[UIElementSnapshot], button_name: str
) -> Optional[UIElementSnapshot]:
    expected_auto_id = CALC_BUTTON_AUTOMATION_IDS.get(button_name, "")
    target_lower = button_name.lower()
    for snap in elements:
        if snap.control_type != "Button" or snap.offscreen or not snap.enabled:
            continue
        if expected_auto_id and snap.automation_id == expected_auto_id:
            return snap
        if snap.name.strip().lower() == target_lower:
            return snap
    return None


def _attach_calculator_methods() -> None:
    def _verify_selected_calculator(
        self: UIActionCoordinator, expected_selection_id: Optional[str] = None
    ) -> WindowInfo:
        auth = self.targets.get_authorized_selection()
        if not auth:
            raise PermissionError("Koi target window selected nahi hai. Target Picker se Calculator select karein.")
        if expected_selection_id and expected_selection_id != auth.selection_id:
            raise PermissionError("Calculator selection expired or switched before execution.")
        win = self.windows.get_window(auth.hwnd)
        if (
            not win
            or (auth.pid and win.pid != auth.pid)
            or (auth.process_name and win.process_name != auth.process_name)
            or (auth.class_name and win.class_name != auth.class_name)
            or (auth.app and win.app != auth.app)
        ):
            self.invalidate_session()
            raise LookupError("Selected Calculator window closed or changed native identity.")
        if win.app != "calculator":
            raise PermissionError("Authorized window Calculator nahi hai. Target Picker se Calculator select karein.")
        return win

    def prepare_calculator_plan(
        self: UIActionCoordinator,
        expression: str,
        expected_selection_id: Optional[str] = None,
    ) -> dict:
        normalized_expr, base_buttons, expected_result = plan_calculator_buttons(expression)
        win = self._verify_selected_calculator(expected_selection_id)
        elements = self.uia.discover_elements(win)
        display_raw = self.uia.read_calculator_display(win)
        display_num = _extract_display_number(display_raw)
        needs_clear = bool(display_num is not None and display_num not in {"0", "0.0", "-0"})
        planned_buttons = (["Clear"] + base_buttons) if needs_clear else list(base_buttons)

        missing: List[str] = []
        for btn in planned_buttons:
            if not _find_calculator_button(elements, btn):
                missing.append(btn)
        if missing:
            raise LookupError(
                f"Calculator controls missing or disabled for {normalized_expr}: {', '.join(dict.fromkeys(missing))}."
            )

        auth = self.targets.get_authorized_selection()
        return {
            "ok": True,
            "selection_id": auth.selection_id if auth else None,
            "app": "calculator",
            "window_title": win.title,
            "expression": normalized_expr,
            "expected_result": expected_result,
            "existing_display": display_raw or "0",
            "needs_clear": needs_clear,
            "buttons": planned_buttons,
            "control_count": len(elements),
        }

    def calculate_in_calculator(
        self: UIActionCoordinator,
        expression: str,
        buttons: Optional[List[str]] = None,
        expected_result: Optional[str] = None,
        cancel_event: threading.Event | None = None,
        expected_selection_id: Optional[str] = None,
    ) -> dict:
        if not self._physical_safety_ready:
            raise RuntimeError(
                "Emergency stop safety gate is unavailable; physical Calculator automation failed closed."
            )

        normalized_expr, planned_base, computed_expected = plan_calculator_buttons(expression)
        ordered_buttons = list(buttons) if isinstance(buttons, list) and buttons else list(planned_base)
        target_expected = expected_result if expected_result is not None else computed_expected
        for b in ordered_buttons:
            if b not in CALC_BUTTON_AUTOMATION_IDS:
                raise ValueError(f"Button '{b}' is not an approved Calculator button.")

        completed_buttons: List[str] = []
        for idx, btn_name in enumerate(ordered_buttons):
            if cancel_event is not None and cancel_event.is_set():
                win_now = self.targets.get_authorized_selection()
                live_win = self.windows.get_window(win_now.hwnd) if win_now else None
                cur_disp = self.uia.read_calculator_display(live_win) if live_win else None
                return {
                    "ok": False,
                    "verified": False,
                    "cancelled": True,
                    "status": "partial" if completed_buttons else "cancelled",
                    "expression": normalized_expr,
                    "completed_buttons": completed_buttons,
                    "remaining_buttons": ordered_buttons[idx:],
                    "calculator_display": cur_disp,
                    "error": (
                        f"Cancelled during Calculator sequence after clicking {', '.join(completed_buttons)}."
                        if completed_buttons
                        else "Cancelled Calculator calculation before clicking any button."
                    ),
                }

            win = self._verify_selected_calculator(expected_selection_id)
            win = self.windows.focus_window(win.hwnd)
            time.sleep(0.03)
            win = self.windows.verify_window_stable(win.hwnd, require_foreground=True)

            elements = self.uia.discover_elements(win)
            btn_snap = _find_calculator_button(elements, btn_name)
            if not btn_snap:
                cur_disp = self.uia.read_calculator_display(win)
                return {
                    "ok": False,
                    "verified": False,
                    "status": "partial" if completed_buttons else "failed",
                    "expression": normalized_expr,
                    "completed_buttons": completed_buttons,
                    "remaining_buttons": ordered_buttons[idx:],
                    "calculator_display": cur_disp,
                    "error": f"Calculator button '{btn_name}' disappeared or became disabled.",
                }

            dummy_target = RegisteredTarget(
                target_id=f"calc_step_{idx}",
                selection_id=expected_selection_id or "",
                hwnd=win.hwnd,
                pid=win.pid,
                app="calculator",
                window_title=win.title,
                control_type="Button",
                name=btn_snap.name or btn_name,
                automation_id=btn_snap.automation_id,
                left=btn_snap.left,
                top=btn_snap.top,
                right=btn_snap.right,
                bottom=btn_snap.bottom,
                is_password=False,
                is_address_bar=False,
                supports_invoke=btn_snap.supports_invoke,
                supports_value=False,
                supports_text=False,
                supports_scroll=False,
                created_at=0.0,
                expires_at=0.0,
            )
            self.mouse.click_element(
                target=dummy_target,
                snap=btn_snap,
                win=win,
                uia=self.uia,
                click_count=1,
                cancel_event=cancel_event,
            )
            completed_buttons.append(btn_name)
            time.sleep(0.04)

        win = self._verify_selected_calculator(expected_selection_id)
        final_display = self.uia.read_calculator_display(win)
        actual_num = _extract_display_number(final_display)

        matches_expected = False
        if actual_num is not None:
            try:
                matches_expected = abs(float(actual_num) - float(target_expected)) < 1e-9
            except ValueError:
                matches_expected = actual_num == str(target_expected)

        if not matches_expected:
            return {
                "ok": False,
                "verified": False,
                "status": "unverified",
                "expression": normalized_expr,
                "expected_result": target_expected,
                "actual_value": actual_num,
                "calculator_display": final_display,
                "completed_buttons": completed_buttons,
                "error": (
                    f"Calculator clicked all buttons, but display ({final_display or 'unavailable'}) "
                    f"could not be verified as {target_expected}."
                ),
            }

        return {
            "ok": True,
            "verified": True,
            "status": "completed",
            "app": "calculator",
            "window_title": win.title,
            "expression": normalized_expr,
            "expected_result": target_expected,
            "actual_value": actual_num,
            "calculator_display": final_display,
            "completed_buttons": completed_buttons,
        }

    UIActionCoordinator._verify_selected_calculator = _verify_selected_calculator
    UIActionCoordinator.prepare_calculator_plan = prepare_calculator_plan
    UIActionCoordinator.calculate_in_calculator = calculate_in_calculator


_attach_calculator_methods()
