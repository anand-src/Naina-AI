"""Security, allowlists, and Windows Known Folder validation for Phase 3A."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Dict, Optional, Tuple
from urllib.parse import urlparse

FORBIDDEN_EXTENSIONS = frozenset({
    ".exe", ".bat", ".cmd", ".ps1", ".psm1", ".psd1",
    ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh",
    ".msi", ".msp", ".com", ".scr", ".pif", ".dll",
    ".sys", ".hta", ".cpl", ".lnk", ".reg", ".inf",
})

RESERVED_WINDOWS_NAMES = frozenset({
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
})

FORBIDDEN_SYSTEM_SEGMENTS = frozenset({
    "windows", "system32", "syswow64", "programdata", "appdata",
    "$recycle.bin", "recovery", "program files", "program files (x86)",
})

MAX_FILE_CONTENT_BYTES = 256 * 1024

APP_DEFINITIONS: Dict[str, dict] = {
    "chrome": {
        "display_name": "Google Chrome",
        "process_names": ["chrome.exe"],
        "aliases": ["chrome", "google chrome", "google-chrome", "क्रोम"],
    },
    "edge": {
        "display_name": "Microsoft Edge",
        "process_names": ["msedge.exe"],
        "aliases": ["edge", "microsoft edge", "msedge", "एज"],
    },
    "notepad": {
        "display_name": "Notepad",
        "process_names": ["notepad.exe"],
        "aliases": ["notepad", "note pad", "नोटपैड"],
    },
    "calculator": {
        "display_name": "Calculator",
        "process_names": ["CalculatorApp.exe", "calc.exe", "ApplicationFrameHost.exe"],
        "aliases": ["calculator", "calc", "कैलकुलेटर"],
    },
    "explorer": {
        "display_name": "File Explorer",
        "process_names": ["explorer.exe"],
        "aliases": ["explorer", "file explorer", "files", "my computer", "this pc", "फाइल एक्सप्लोरर"],
    },
    "vscode": {
        "display_name": "Visual Studio Code",
        "process_names": ["Code.exe"],
        "aliases": ["vscode", "vs code", "visual studio code", "code", "वीएस कोड"],
    },
    "antigravity": {
        "display_name": "Antigravity",
        "process_names": ["Antigravity.exe", "antigravity.exe"],
        "aliases": ["antigravity", "agy", "एंटीग्रेविटी"],
    },
    "settings": {
        "display_name": "Windows Settings",
        "process_names": ["SystemSettings.exe"],
        "aliases": ["settings", "windows settings", "system settings", "सेटिंग्स"],
    },
    "paint": {
        "display_name": "Paint",
        "process_names": ["mspaint.exe"],
        "aliases": ["paint", "ms paint", "mspaint", "पेंट"],
    },
}

_APP_ALIAS_INDEX: Dict[str, str] = {}
for _canonical, _meta in APP_DEFINITIONS.items():
    _APP_ALIAS_INDEX[_canonical] = _canonical
    for _alias in _meta["aliases"]:
        _APP_ALIAS_INDEX[_alias.lower()] = _canonical


def resolve_allowlisted_app(app_name: str) -> Tuple[str, dict]:
    if not isinstance(app_name, str) or not app_name.strip():
        raise ValueError("Application name is required.")
    normalized = " ".join(app_name.strip().lower().split())
    canonical = _APP_ALIAS_INDEX.get(normalized)
    if not canonical:
        allowed = ", ".join(meta["display_name"] for meta in APP_DEFINITIONS.values())
        raise PermissionError(
            f"'{app_name}' is not in the approved application allowlist. Allowed apps: {allowed}."
        )
    return canonical, APP_DEFINITIONS[canonical]


def _win_known_folder_path(csidl: int, registry_value_name: Optional[str] = None) -> Optional[Path]:
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            buf = ctypes.create_unicode_buffer(wintypes.MAX_PATH)
            # SHGetFolderPathW(hwnd=0, csidl=csidl, hToken=0, dwFlags=0, pszPath=buf)
            hr = ctypes.windll.shell32.SHGetFolderPathW(0, csidl, 0, 0, buf)
            if hr == 0 and buf.value:
                return Path(buf.value)
        except Exception:
            pass

        if registry_value_name:
            try:
                import winreg

                key_path = r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders"
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path) as key:
                    val, _ = winreg.QueryValueEx(key, registry_value_name)
                    if isinstance(val, str) and val.strip():
                        return Path(os.path.expandvars(val.strip()))
            except Exception:
                pass
    return None


def detect_approved_roots(overrides: Optional[Dict[str, Path]] = None) -> Dict[str, Path]:
    if overrides is not None:
        return {k.lower(): Path(os.path.realpath(v)) for k, v in overrides.items()}

    home = Path.home()
    onedrive = os.environ.get("OneDrive") or os.environ.get("OneDriveConsumer")

    # CSIDL_DESKTOPDIRECTORY = 0x0010, CSIDL_PERSONAL (Documents) = 0x0005
    desktop = _win_known_folder_path(0x0010, "Desktop")
    if not desktop:
        if onedrive and (Path(onedrive) / "Desktop").exists():
            desktop = Path(onedrive) / "Desktop"
        else:
            desktop = home / "Desktop"

    documents = _win_known_folder_path(0x0005, "Personal")
    if not documents:
        if onedrive and (Path(onedrive) / "Documents").exists():
            documents = Path(onedrive) / "Documents"
        else:
            documents = home / "Documents"

    downloads = _win_known_folder_path(-1, "{374DE290-123F-4565-9164-39C4925E467B}")
    if not downloads:
        downloads = home / "Downloads"

    naina_workspace = documents / "Naina Workspace"

    return {
        "desktop": Path(os.path.realpath(desktop)),
        "documents": Path(os.path.realpath(documents)),
        "downloads": Path(os.path.realpath(downloads)),
        "naina_workspace": Path(os.path.realpath(naina_workspace)),
    }


_FOLDER_ALIASES = {
    "desktop": "desktop",
    "डेस्कटॉप": "desktop",
    "documents": "documents",
    "document": "documents",
    "docs": "documents",
    "डॉक्यूमेंट्स": "documents",
    "downloads": "downloads",
    "download": "downloads",
    "डाउनलोड्स": "downloads",
    "naina workspace": "naina_workspace",
    "naina_workspace": "naina_workspace",
    "workspace": "naina_workspace",
    "naina": "naina_workspace",
}


def validate_single_segment_name(name: str, kind: str = "file", allow_extension: bool = True) -> str:
    if not isinstance(name, str) or not name.strip():
        raise ValueError(f"Valid {kind} name is required.")
    clean = name.strip()
    if "/" in clean or "\\" in clean or ".." in clean or clean in {".", ".."}:
        raise PermissionError(f"Path traversal or separators are not allowed in {kind} name '{name}'.")
    if re.search(r'[<>:"|?*\x00-\x1f]', clean):
        raise ValueError(f"Invalid Windows characters in {kind} name '{name}'.")
    if clean.startswith("."):
        raise PermissionError(f"Hidden {kind} names starting with '.' are not allowed.")

    stem = Path(clean).stem.upper()
    if stem in RESERVED_WINDOWS_NAMES:
        raise ValueError(f"'{clean}' uses a reserved Windows device name.")

    if allow_extension:
        ext = Path(clean).suffix.lower()
        if ext in FORBIDDEN_EXTENSIONS:
            raise PermissionError(f"Creating executable or script file '{clean}' ({ext}) is blocked.")
    return clean


def resolve_approved_directory(
    directory_spec: str,
    approved_roots: Optional[Dict[str, Path]] = None,
    create_workspace_if_missing: bool = False,
) -> Path:
    if not isinstance(directory_spec, str) or not directory_spec.strip():
        raise ValueError("Directory is required.")

    roots = detect_approved_roots(approved_roots)
    raw = directory_spec.strip()
    normalized = " ".join(raw.lower().split())

    # 1. Exact friendly alias ("Desktop", "Documents", "Downloads", "Naina Workspace")
    if normalized in _FOLDER_ALIASES:
        key = _FOLDER_ALIASES[normalized]
        root_path = roots[key]
        if key == "naina_workspace" and create_workspace_if_missing:
            root_path.mkdir(parents=True, exist_ok=True)
        return root_path

    # 2. Subpath relative to a friendly alias, e.g. "Documents/BCA Notes" or "Desktop\Work"
    parts = re.split(r"[/\\]+", raw)
    head_key = _FOLDER_ALIASES.get(parts[0].strip().lower())
    if head_key and len(parts) > 1:
        root_path = roots[head_key]
        if head_key == "naina_workspace" and create_workspace_if_missing:
            root_path.mkdir(parents=True, exist_ok=True)
        candidate = root_path
        for seg in parts[1:]:
            if not seg or seg == ".":
                continue
            valid_seg = validate_single_segment_name(seg, kind="folder", allow_extension=False)
            if valid_seg.lower() in FORBIDDEN_SYSTEM_SEGMENTS:
                raise PermissionError(f"Access to system folder '{valid_seg}' is blocked.")
            candidate = candidate / valid_seg
        return _verify_containment(candidate, [root_path])

    # 3. Explicit absolute path inside one of the approved roots
    if ".." in parts:
        raise PermissionError("Path traversal ('..') is not allowed.")

    candidate_abs = Path(os.path.abspath(raw))
    return _verify_containment(candidate_abs, list(roots.values()))


def _verify_containment(candidate: Path, allowed_roots: list[Path]) -> Path:
    # Check both un-resolved absolute path (each segment checked) and realpath (catches junctions/symlinks)
    cand_abs = os.path.abspath(candidate)
    cand_real = os.path.realpath(candidate)

    for root in allowed_roots:
        root_real = os.path.realpath(root)
        try:
            if os.path.commonpath([root_real, cand_real]) == root_real:
                # If the path already exists (or its parent exists), also verify abs path didn't jump from outside
                if os.path.commonpath([root_real, cand_abs]) == root_real:
                    rel_parts = Path(cand_real).relative_to(root_real).parts
                    for part in rel_parts:
                        if part.lower() in FORBIDDEN_SYSTEM_SEGMENTS or part.startswith("."):
                            raise PermissionError(
                                f"Access to restricted directory segment '{part}' is blocked."
                            )
                    return Path(cand_real)
        except ValueError:
            continue

    raise PermissionError(
        f"Directory '{candidate}' is outside approved Windows locations (Desktop, Documents, Downloads, Naina Workspace)."
    )


SITE_SHORTCUTS = {
    "youtube": "https://www.youtube.com",
    "google": "https://www.google.com",
    "github": "https://github.com",
    "gmail": "https://mail.google.com",
    "wikipedia": "https://www.wikipedia.org",
    "whatsapp": "https://web.whatsapp.com/",
}


def validate_safe_url(raw_url: str) -> str:
    if not isinstance(raw_url, str) or not raw_url.strip():
        raise ValueError("URL is required.")

    cleaned = raw_url.strip()
    if any(ch.isspace() or ord(ch) < 32 for ch in cleaned):
        raise ValueError("URL contains invalid whitespace or control characters.")

    shortcut = SITE_SHORTCUTS.get(cleaned.lower())
    if shortcut:
        return shortcut

    if "://" not in cleaned and "." in cleaned and not cleaned.lower().startswith(("file:", "javascript:", "data:", "vbscript:")):
        cleaned = f"https://{cleaned}"

    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise PermissionError(
            f"Blocked unsafe URL scheme '{parsed.scheme or 'unknown'}'. Only HTTP and HTTPS are allowed."
        )
    if not parsed.netloc or "." not in parsed.netloc and parsed.hostname not in {"localhost"}:
        raise ValueError(f"Invalid destination URL: '{raw_url}'.")

    return parsed.geturl()
