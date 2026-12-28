"""Post-action UI verification helpers (Phase 3B)."""

from __future__ import annotations

from typing import Optional

from .ui_targets import UIAutomationBackend, UIElementSnapshot
from .window_manager import WindowInfo


class UIVerification:
    @staticmethod
    def verify_typed_text(
        uia: UIAutomationBackend,
        snap: UIElementSnapshot,
        expected_text: str,
        previous_text: str,
    ) -> dict:
        try:
            current_text = uia.read_document_text(snap)
        except Exception:
            return {
                "verified": False,
                "reason": "Could not read back document text after insertion.",
            }

        # Normalize CRLF vs LF for Windows Notepad/RichEdit comparison
        norm_curr = current_text.replace("\r\n", "\n")
        norm_expected = expected_text.replace("\r\n", "\n")
        norm_prev = previous_text.replace("\r\n", "\n")

        if norm_expected in norm_curr and len(norm_curr) >= len(norm_prev) + len(norm_expected):
            return {
                "verified": True,
                "observed_length": len(norm_curr),
            }

        return {
            "verified": False,
            "reason": "Inserted text could not be confirmed in document readback.",
            "observed_length": len(norm_curr),
        }

    @staticmethod
    def verify_click(
        uia: UIAutomationBackend,
        win: WindowInfo,
        snap: UIElementSnapshot,
    ) -> dict:
        result: dict = {
            "verified": True,
            "window_title": win.title,
            "control_name": snap.name or snap.control_type,
        }
        if win.app == "calculator":
            try:
                display = uia.read_calculator_display(win)
                if display:
                    result["calculator_display"] = display
            except Exception:
                pass
        return result

    @staticmethod
    def verify_scroll(
        before_percent: Optional[float],
        after_percent: Optional[float],
        direction: str,
    ) -> dict:
        if before_percent is None or after_percent is None:
            return {
                "verified": True,
                "note": "Scroll executed; target does not expose scroll percentage telemetry.",
            }
        delta = round(after_percent - before_percent, 2)
        moved = (direction == "down" and delta > 0) or (direction == "up" and delta < 0)
        at_edge = (direction == "down" and after_percent >= 99.5) or (
            direction == "up" and after_percent <= 0.5
        )
        return {
            "verified": bool(moved or at_edge),
            "before_percent": round(before_percent, 2),
            "after_percent": round(after_percent, 2),
            "delta_percent": delta,
        }
