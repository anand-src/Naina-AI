"""Session-scoped opaque UI target discovery and revalidation via Windows UI Automation."""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass
from typing import Dict, List, Optional, Protocol

from .window_manager import WindowInfo, is_blocked_window

DEFAULT_TARGET_TTL_SEC = 60.0
MAX_DISCOVERED_TARGETS = 120

INTERACTIVE_CONTROL_TYPES = frozenset({
    "Button",
    "Edit",
    "Document",
    "CheckBox",
    "RadioButton",
    "ComboBox",
    "ListItem",
    "TabItem",
    "MenuItem",
    "Pane",
    "ScrollBar",
    "Text",
})

ADDRESS_BAR_MARKERS = (
    "address and search bar",
    "omnibox",
    "address bar",
    "url",
)


@dataclass
class UIElementSnapshot:
    hwnd: int
    control_type: str
    name: str
    automation_id: str
    left: int
    top: int
    right: int
    bottom: int
    enabled: bool
    offscreen: bool
    is_password: bool
    is_address_bar: bool
    supports_invoke: bool
    supports_value: bool
    supports_text: bool
    supports_scroll: bool
    current_value: str = ""
    has_selection: bool = False
    scroll_percent_y: Optional[float] = None
    native_element: object = None


@dataclass
class ListedWindowBinding:
    window_id: str
    hwnd: int
    pid: int
    app: str
    process_name: str
    class_name: str
    title: str


@dataclass
class AuthorizedWindowSelection:
    selection_id: str
    hwnd: int
    pid: int
    app: str
    process_name: str
    class_name: str
    title: str


@dataclass
class RegisteredTarget:
    target_id: str
    selection_id: str
    hwnd: int
    pid: int
    app: str
    window_title: str
    control_type: str
    name: str
    automation_id: str
    left: int
    top: int
    right: int
    bottom: int
    is_password: bool
    is_address_bar: bool
    supports_invoke: bool
    supports_value: bool
    supports_text: bool
    supports_scroll: bool
    created_at: float
    expires_at: float

    def to_public_dict(self) -> dict:
        actions: List[str] = []
        blocked_reason: Optional[str] = None
        if self.is_password:
            blocked_reason = "password_field_protected"
        elif self.is_address_bar:
            blocked_reason = "address_bar_protected"

        if not self.is_password:
            if (
                self.control_type in {"Button", "CheckBox", "RadioButton", "TabItem", "MenuItem", "ListItem"}
                or self.supports_invoke
            ) and not self.is_address_bar:
                actions.append("click")
            if (self.control_type in {"Edit", "Document"} or self.supports_text or self.supports_value) and not self.is_address_bar:
                actions.extend(["type", "shortcut"])
            if self.supports_scroll or self.control_type in {"Document", "Pane", "List", "ScrollBar"}:
                actions.append("scroll")
        return {
            "target_id": self.target_id,
            "selection_id": self.selection_id,
            "app": self.app,
            "window_title": self.window_title,
            "control_type": self.control_type,
            "name": self.name or self.control_type,
            "actions": actions,
            **({"blocked": True, "blocked_reason": blocked_reason} if blocked_reason else {}),
            "bounds": {
                "left": self.left,
                "top": self.top,
                "width": max(0, self.right - self.left),
                "height": max(0, self.bottom - self.top),
            },
        }


class UIAutomationBackend(Protocol):
    def discover_elements(self, win: WindowInfo) -> List[UIElementSnapshot]:
        ...

    def refresh_element(self, target: RegisteredTarget) -> Optional[UIElementSnapshot]:
        ...

    def invoke_element(self, snapshot: UIElementSnapshot) -> bool:
        ...

    def read_document_text(self, snapshot: UIElementSnapshot) -> str:
        ...

    def read_calculator_display(self, win: WindowInfo) -> Optional[str]:
        ...

    def scroll_element(self, snapshot: UIElementSnapshot, direction: str, steps: int) -> bool:
        ...


class ComUIAutomationBackend:
    """Native Windows UIAutomationCore COM backend (thread-safe per worker thread)."""

    def __init__(self) -> None:
        self._uia = None

    def _get_uia(self):
        if self._uia is not None:
            return self._uia
        import comtypes
        import comtypes.client

        comtypes.CoInitialize()
        comtypes.client.GetModule("UIAutomationCore.dll")
        from comtypes.gen.UIAutomationClient import CUIAutomation, IUIAutomation

        self._uia = comtypes.CoCreateInstance(
            CUIAutomation._reg_clsid_, interface=IUIAutomation
        )
        return self._uia

    @staticmethod
    def _control_type_name(ct_id: int) -> str:
        mapping = {
            50000: "Button",
            50002: "CheckBox",
            50003: "ComboBox",
            50004: "Edit",
            50007: "ListItem",
            50008: "List",
            50011: "MenuItem",
            50013: "RadioButton",
            50014: "ScrollBar",
            50019: "TabItem",
            50020: "Text",
            50030: "Document",
            50033: "Pane",
        }
        return mapping.get(int(ct_id), f"Control_{ct_id}")

    def _snapshot_from_element(self, el, hwnd: int, app: str) -> UIElementSnapshot:
        from comtypes.gen.UIAutomationClient import (
            IUIAutomationInvokePattern,
            IUIAutomationScrollPattern,
            IUIAutomationTextPattern,
            IUIAutomationValuePattern,
            UIA_InvokePatternId,
            UIA_ScrollPatternId,
            UIA_TextPatternId,
            UIA_ValuePatternId,
        )

        name = str(el.CurrentName or "").strip()
        auto_id = str(el.CurrentAutomationId or "").strip()
        ct_name = self._control_type_name(el.CurrentControlType)
        rect = el.CurrentBoundingRectangle
        enabled = bool(el.CurrentIsEnabled)
        offscreen = bool(el.CurrentIsOffscreen)
        is_pw = bool(el.CurrentIsPassword)

        lower_name = name.lower()
        lower_auto = auto_id.lower()
        is_addr = app in {"chrome", "edge"} and any(
            m in lower_name or m in lower_auto for m in ADDRESS_BAR_MARKERS
        )

        invoke_pat = el.GetCurrentPattern(UIA_InvokePatternId)
        value_pat = el.GetCurrentPattern(UIA_ValuePatternId)
        text_pat = el.GetCurrentPattern(UIA_TextPatternId)
        scroll_pat = el.GetCurrentPattern(UIA_ScrollPatternId)

        current_val = ""
        has_sel = False
        scroll_y: Optional[float] = None

        if text_pat:
            try:
                tp = text_pat.QueryInterface(IUIAutomationTextPattern)
                current_val = str(tp.DocumentRange.GetText(4096) or "")
                sel = tp.GetSelection()
                if sel and sel.Length > 0:
                    for i in range(sel.Length):
                        rng = sel.GetElement(i)
                        if str(rng.GetText(64) or ""):
                            has_sel = True
                            break
            except Exception:
                pass
        elif value_pat:
            try:
                vp = value_pat.QueryInterface(IUIAutomationValuePattern)
                current_val = str(vp.CurrentValue or "")
            except Exception:
                pass

        if scroll_pat:
            try:
                sp = scroll_pat.QueryInterface(IUIAutomationScrollPattern)
                if sp.CurrentVerticallyScrollable:
                    scroll_y = float(sp.CurrentVerticalScrollPercent)
            except Exception:
                pass

        return UIElementSnapshot(
            hwnd=hwnd,
            control_type=ct_name,
            name=name,
            automation_id=auto_id,
            left=int(rect.left),
            top=int(rect.top),
            right=int(rect.right),
            bottom=int(rect.bottom),
            enabled=enabled,
            offscreen=offscreen,
            is_password=is_pw,
            is_address_bar=is_addr,
            supports_invoke=bool(invoke_pat),
            supports_value=bool(value_pat),
            supports_text=bool(text_pat),
            supports_scroll=bool(scroll_pat),
            current_value=current_val,
            has_selection=has_sel,
            scroll_percent_y=scroll_y,
            native_element=el,
        )

    def discover_elements(self, win: WindowInfo) -> List[UIElementSnapshot]:
        from comtypes.gen.UIAutomationClient import TreeScope_Descendants, UIA_ControlTypePropertyId

        uia = self._get_uia()
        root = uia.ElementFromHandle(win.hwnd)
        if not root:
            return []

        cond = None
        try:
            ct_ids = [50000, 50002, 50003, 50004, 50007, 50008, 50011, 50013, 50014, 50019, 50020, 50030, 50033]
            conds = [uia.CreatePropertyCondition(UIA_ControlTypePropertyId, cid) for cid in ct_ids]
            cond = conds[0]
            for c in conds[1:]:
                cond = uia.CreateOrCondition(cond, c)
        except Exception:
            cond = uia.CreateTrueCondition()

        arr = root.FindAll(TreeScope_Descendants, cond)
        if not arr:
            return []

        snapshots: List[UIElementSnapshot] = []
        count = min(int(arr.Length), 1500)
        for idx in range(count):
            try:
                el = arr.GetElement(idx)
                ct_name = self._control_type_name(el.CurrentControlType)
                if ct_name not in INTERACTIVE_CONTROL_TYPES:
                    continue
                snap = self._snapshot_from_element(el, win.hwnd, win.app)
                if snap.offscreen or (snap.right - snap.left <= 0) or (snap.bottom - snap.top <= 0):
                    continue
                snapshots.append(snap)
            except Exception:
                continue

        # Prioritize direct controls (Buttons, Edits, Documents, etc.) ahead of container Panes
        snapshots.sort(key=lambda s: 1 if s.control_type == "Pane" else 0)
        return snapshots[:MAX_DISCOVERED_TARGETS]

    def refresh_element(self, target: RegisteredTarget) -> Optional[UIElementSnapshot]:
        fake_win = WindowInfo(
            hwnd=target.hwnd,
            pid=target.pid,
            app=target.app,
            display_name=target.app,
            process_name="",
            class_name="",
            title=target.window_title,
            left=0,
            top=0,
            right=0,
            bottom=0,
            dpi=96,
            scale_factor=1.0,
            monitor_left=0,
            monitor_top=0,
            monitor_right=1920,
            monitor_bottom=1080,
            minimized=False,
            foreground=True,
        )
        elements = self.discover_elements(fake_win)
        for snap in elements:
            if snap.control_type == target.control_type:
                if target.automation_id and snap.automation_id == target.automation_id:
                    return snap
                if target.name and snap.name == target.name:
                    return snap
        return None

    def invoke_element(self, snapshot: UIElementSnapshot) -> bool:
        from comtypes.gen.UIAutomationClient import (
            IUIAutomationInvokePattern,
            UIA_InvokePatternId,
        )

        if not snapshot.native_element:
            return False
        pat = snapshot.native_element.GetCurrentPattern(UIA_InvokePatternId)
        if not pat:
            return False
        inv = pat.QueryInterface(IUIAutomationInvokePattern)
        inv.Invoke()
        return True

    def read_document_text(self, snapshot: UIElementSnapshot) -> str:
        refreshed = self.refresh_element(
            RegisteredTarget(
                target_id="tmp",
                selection_id="tmp",
                hwnd=snapshot.hwnd,
                pid=0,
                app="",
                window_title="",
                control_type=snapshot.control_type,
                name=snapshot.name,
                automation_id=snapshot.automation_id,
                left=snapshot.left,
                top=snapshot.top,
                right=snapshot.right,
                bottom=snapshot.bottom,
                is_password=snapshot.is_password,
                is_address_bar=snapshot.is_address_bar,
                supports_invoke=snapshot.supports_invoke,
                supports_value=snapshot.supports_value,
                supports_text=snapshot.supports_text,
                supports_scroll=snapshot.supports_scroll,
                created_at=0,
                expires_at=0,
            )
        )
        return refreshed.current_value if refreshed else snapshot.current_value

    def read_calculator_display(self, win: WindowInfo) -> Optional[str]:
        for snap in self.discover_elements(win):
            if snap.automation_id == "CalculatorResults" or (
                snap.control_type == "Text" and "display is" in snap.name.lower()
            ):
                return snap.name
        return None

    def scroll_element(self, snapshot: UIElementSnapshot, direction: str, steps: int) -> bool:
        from comtypes.gen.UIAutomationClient import (
            IUIAutomationScrollPattern,
            ScrollAmount_NoAmount,
            ScrollAmount_SmallDecrement,
            ScrollAmount_SmallIncrement,
            UIA_ScrollPatternId,
        )

        if not snapshot.native_element:
            return False
        pat = snapshot.native_element.GetCurrentPattern(UIA_ScrollPatternId)
        if not pat:
            return False
        sp = pat.QueryInterface(IUIAutomationScrollPattern)
        if not sp.CurrentVerticallyScrollable:
            return False
        amount = ScrollAmount_SmallIncrement if direction == "down" else ScrollAmount_SmallDecrement
        for _ in range(steps):
            sp.Scroll(ScrollAmount_NoAmount, amount)
        return True


class TargetRegistry:
    """Session-scoped opaque selection & target ID mapping backed by native window identity."""

    def __init__(self, ttl_seconds: float = DEFAULT_TARGET_TTL_SEC) -> None:
        self._ttl = ttl_seconds
        self._targets: Dict[str, RegisteredTarget] = {}
        self._listed_windows: Dict[str, ListedWindowBinding] = {}
        self._authorized_selection: Optional[AuthorizedWindowSelection] = None

    def register_listed_windows(self, windows: List[WindowInfo]) -> List[dict]:
        """Map live eligible windows to session-scoped opaque window_ids without exposing HWND/PID."""
        existing_by_identity = {
            (b.hwnd, b.pid, b.process_name, b.class_name, b.app): b.window_id
            for b in self._listed_windows.values()
        }
        next_listed: Dict[str, ListedWindowBinding] = {}
        public_list: List[dict] = []
        authorized_hwnd = self.get_authorized_hwnd()

        for win in windows:
            if is_blocked_window(win.title, win.process_name, win.class_name):
                continue
            ident = (win.hwnd, win.pid, win.process_name, win.class_name, win.app)
            wid = existing_by_identity.get(ident) or f"win_{uuid.uuid4().hex[:12]}"
            next_listed[wid] = ListedWindowBinding(
                window_id=wid,
                hwnd=win.hwnd,
                pid=win.pid,
                app=win.app,
                process_name=win.process_name,
                class_name=win.class_name,
                title=win.title,
            )
            pub = win.to_public_dict()
            pub["window_id"] = wid
            pub["selected"] = (
                self._authorized_selection is not None
                and win.hwnd == authorized_hwnd
                and win.pid == self._authorized_selection.pid
            )
            public_list.append(pub)

        self._listed_windows = next_listed
        return public_list

    def resolve_listed_window(self, window_id: str) -> Optional[ListedWindowBinding]:
        if not window_id or not isinstance(window_id, str):
            return None
        return self._listed_windows.get(window_id.strip())

    def set_authorized_window_identity(self, win: WindowInfo) -> str:
        """Issue a fresh session-scoped opaque selection_id for an explicitly selected window."""
        if is_blocked_window(win.title, win.process_name, win.class_name):
            raise PermissionError("Cannot authorize a blocked window.")
        self._targets.clear()
        selection_id = f"sel_{uuid.uuid4().hex[:12]}"
        self._authorized_selection = AuthorizedWindowSelection(
            selection_id=selection_id,
            hwnd=win.hwnd,
            pid=win.pid,
            app=win.app,
            process_name=win.process_name,
            class_name=win.class_name,
            title=win.title,
        )
        return selection_id

    def invalidate_selection(self) -> None:
        self._authorized_selection = None
        self._targets.clear()
        self._listed_windows.clear()

    def set_authorized_window(self, hwnd: Optional[int]) -> None:
        if hwnd is None:
            self.invalidate_selection()
            return
        if self._authorized_selection and self._authorized_selection.hwnd == hwnd:
            return
        self._targets.clear()
        self._authorized_selection = AuthorizedWindowSelection(
            selection_id=f"sel_{uuid.uuid4().hex[:12]}",
            hwnd=hwnd,
            pid=0,
            app="",
            process_name="",
            class_name="",
            title="",
        )

    def get_authorized_selection(self) -> Optional[AuthorizedWindowSelection]:
        return self._authorized_selection

    def get_authorized_hwnd(self) -> Optional[int]:
        return self._authorized_selection.hwnd if self._authorized_selection else None

    def clear(self) -> None:
        self._targets.clear()

    def register_window_elements(
        self,
        win: WindowInfo,
        snapshots: List[UIElementSnapshot],
        selection_id: Optional[str] = None,
    ) -> List[RegisteredTarget]:
        if is_blocked_window(win.title, win.process_name, win.class_name):
            raise PermissionError("Cannot register targets from a blocked window.")

        auth = self._authorized_selection
        if not auth or auth.hwnd != win.hwnd or (auth.pid and auth.pid != win.pid):
            raise PermissionError("Cannot register targets for an unauthorized window.")
        if selection_id and selection_id != auth.selection_id:
            raise PermissionError("Selection ID mismatch; refusing stale target registration.")

        now = time.monotonic()
        self._prune_expired(now)
        self._targets = {
            tid: t for tid, t in self._targets.items() if t.hwnd != win.hwnd
        }

        registered: List[RegisteredTarget] = []
        for snap in snapshots:
            tid = f"t_{uuid.uuid4().hex[:10]}"
            rec = RegisteredTarget(
                target_id=tid,
                selection_id=auth.selection_id,
                hwnd=win.hwnd,
                pid=win.pid,
                app=win.app,
                window_title=win.title,
                control_type=snap.control_type,
                name=snap.name,
                automation_id=snap.automation_id,
                left=snap.left,
                top=snap.top,
                right=snap.right,
                bottom=snap.bottom,
                is_password=snap.is_password,
                is_address_bar=snap.is_address_bar,
                supports_invoke=snap.supports_invoke,
                supports_value=snap.supports_value,
                supports_text=snap.supports_text,
                supports_scroll=snap.supports_scroll,
                created_at=now,
                expires_at=now + self._ttl,
            )
            self._targets[tid] = rec
            registered.append(rec)
        return registered

    def get_target(
        self, target_id: str, expected_selection_id: Optional[str] = None
    ) -> RegisteredTarget:
        now = time.monotonic()
        self._prune_expired(now)
        auth = self._authorized_selection
        if not auth:
            raise PermissionError(
                "No target window is currently authorized. Select a window in Target Picker first."
            )
        if expected_selection_id and expected_selection_id != auth.selection_id:
            raise PermissionError("Target selection expired or switched before dispatch.")

        rec = self._targets.get(target_id)
        if not rec:
            raise LookupError(
                f"Target '{target_id}' is unknown or expired. Discover window targets again."
            )
        if (
            rec.selection_id != auth.selection_id
            or rec.hwnd != auth.hwnd
            or (auth.pid and rec.pid != auth.pid)
        ):
            raise PermissionError("Target belongs to an unauthorized, stale, or switched window.")
        return rec

    def _prune_expired(self, now: float) -> None:
        expired = [tid for tid, t in self._targets.items() if t.expires_at <= now]
        for tid in expired:
            self._targets.pop(tid, None)
