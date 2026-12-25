# Naina Windows Local Agent Setup Guide

Naina runs a private Python 3.13+ automation worker over Node.js `child_process` stdio pipes (`server/tools/AgentBridge.mjs` -> `.venv\Scripts\python.exe -u -m agent.main`).

---

## 1. Prerequisites
- **Windows 11** (or Windows 10)
- **Python 3.13+** installed locally (tested with Python `3.13.17`)
- **Node.js LTS** (tested with `v26.15.0`)
- No administrator privileges required.

---

## 2. Create & Verify the Isolated Virtual Environment

From the project root in Windows PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r agent\requirements.txt
```

Installed packages (`agent/requirements.txt`):
- `pycaw` (Windows speaker master volume & mute control + readback)
- `pywin32` (`win32gui` / `win32con` / `win32process` for window listing, DPI/multi-monitor bounds, focus, graceful `WM_CLOSE`, plus `win32com.client` WMI panel brightness)
- `dxva2.dll` (`ctypes` DDC/CI external monitor brightness support)
- Windows GSMTC WinRT (`GlobalSystemMediaTransportControlsSessionManager`) + `VK_MEDIA_*` session media controls without random app launches
- `psutil` (safe process inspection, battery/charging telemetry, CPU & RAM %)
- `comtypes` (installed automatically with `pycaw`; drives native `UIAutomationCore.dll` COM for `agent/ui_targets.py`, `agent/mouse_controller.py`, and `agent/ui_verification.py`)
- Win32 `ctypes` `SendInput` (`KEYEVENTF_UNICODE`) & `RegisterHotKey` (`Ctrl+Alt+Shift+X` global emergency abort)

---

## 3. Verify Dependencies & Readback (Safe Read-Only Check)

```powershell
.\.venv\Scripts\python.exe -c "from agent.main import check_dependencies; from agent.permissions import detect_approved_roots; from agent.volume_manager import VolumeManager; print(check_dependencies()); print(detect_approved_roots()); print(VolumeManager().get_volume())"
```

Expected output includes:
- `{'pycaw': True, 'pywin32': True, 'psutil': True, 'uiautomation': True}`
- Detected Windows Known Folders (`desktop`, `documents`, `downloads`, `naina_workspace`) including OneDrive-redirected paths when active.
- Current speaker volume percentage and mute state.

To also verify native `UIAutomationCore.dll` COM initialization without sending any input:
```powershell
.\.venv\Scripts\python.exe -c "from agent.ui_targets import ComUIAutomationBackend; b = ComUIAutomationBackend(); root = b.get_desktop_element(); print('UIA ready:', root.CurrentName)"
```

---

## 4. Automatic Startup & Lifecycle
You **do not** need to start the Python agent in a separate terminal window.
- Running `Start-Naina.cmd` (`npm.cmd run desktop:start` / `desktop:dev`), `npm.cmd run dev` (dev mode, `http://127.0.0.1:5173`), or `npm.cmd start` (production relay serving `dist/` on `http://127.0.0.1:8787`) automatically spawns `.venv\Scripts\python.exe -u -m agent.main`, waits for the `ready` JSON handshake, monitors health every 20s, recovers up to 3 unexpected crashes in 60s, and terminates the child process cleanly on exit.
- In Desktop mode (`electron/workerSupervisor.ts`), Naina Desktop verifies port availability **before** spawning Python or registering `Ctrl+Alt+Shift+X` so pre-existing web previews never cause duplicate workers or hotkey conflicts.

---

- Physical UI automation (`click_element`, `type_text`, `scroll_view`, `press_shortcut`) is bound strictly to the user's explicit opaque `selection_id` / `window_id` from `TargetPicker` (`list_window_targets` never silently switches windows) and **fails closed** in `agent/main.py` if the global `Ctrl+Alt+Shift+X` hotkey fails to register.

## 5. Troubleshooting
- **Header/Footer shows `Agent Offline` with missing dependency message:** Re-run `.\.venv\Scripts\python.exe -m pip install -r agent\requirements.txt` and restart `npm.cmd run dev` / `npm.cmd start`.
- **UI actions refused with hotkey warning:** Another process may own `Ctrl+Alt+Shift+X` or desktop hotkey registration failed; close duplicate Naina instances and restart the relay so the sole hotkey owner binds cleanly.
- **App executable not found:** Ensure the app is installed in standard Windows locations or on `PATH`.
- **Volume read/set error:** Verify an active Windows speaker playback device is connected/enabled.
