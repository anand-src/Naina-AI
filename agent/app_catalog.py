"""Bounded, security-filtered dynamic Windows app catalog for Phase 12.9."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

from .permissions import APP_DEFINITIONS, FORBIDDEN_EXTENSIONS

BLOCKED_DISCOVERY_EXES = frozenset({
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "wscript.exe",
    "cscript.exe",
    "mshta.exe",
    "regedit.exe",
    "reg.exe",
    "msiexec.exe",
    "rundll32.exe",
    "mmc.exe",
    "diskpart.exe",
    "bcdedit.exe",
    "schtasks.exe",
    "control.exe",
    "taskmgr.exe",
    "conhost.exe",
    "windowsterminal.exe",
    "wt.exe",
    "sudo.exe",
    "runas.exe",
    "net.exe",
    "net1.exe",
    "sc.exe",
    "wmic.exe",
    "certutil.exe",
    "bitsadmin.exe",
})

UNINSTALL_OR_ADMIN_NAME_RE = re.compile(
    r"(?:^|\b)(?:uninstall|uninstaller|unins\d+|remove\s+app|repair\s+tool|command\s+prompt|windows\s+powershell|registry\s+editor|disk\s+management|task\s+manager|control\s+panel|device\s+manager|computer\s+management)(?:\b|$)",
    re.IGNORECASE,
)

STORE_AUMID_RE = re.compile(r"^[A-Za-z0-9_.\-]+![A-Za-z0-9_.\-]+$")

KNOWN_EXTRA_ALIASES: Dict[str, List[str]] = {
    "whatsapp": ["whatsapp", "whats app", "व्हाट्सएप", "व्हाट्सएप ऐप", "watsapp"],
    "whatsapp beta": ["whatsapp beta", "whatsapp preview", "व्हाट्सएप बीटा"],
    "brave": ["brave", "brave browser", "ब्रेव"],
    "firefox": ["firefox", "mozilla firefox", "फायरफॉक्स"],
    "spotify": ["spotify", "स्पॉटिफाई"],
    "telegram": ["telegram", "telegram desktop", "टेलीग्राम"],
    "discord": ["discord", "डिस्कॉर्ड"],
    "vlc": ["vlc", "vlc media player", "वीएलसी"],
    "word": ["word", "microsoft word", "winword"],
    "excel": ["excel", "microsoft excel"],
    "powerpoint": ["powerpoint", "microsoft powerpoint"],
}

BROWSER_EXE_TO_ID: Dict[str, str] = {
    "chrome.exe": "chrome",
    "msedge.exe": "edge",
    "brave.exe": "brave",
    "firefox.exe": "firefox",
}

FAMILY_WEB_FALLBACKS: Dict[str, dict] = {
    "whatsapp": {"url": "https://web.whatsapp.com/", "label": "WhatsApp Web"},
}


@dataclass
class CatalogAppEntry:
    id: str
    name: str
    kind: str  # 'builtin' | 'win32' | 'store'
    target_kind: str  # 'exe' | 'aumid' | 'ms_settings'
    target: str
    aliases: List[str] = field(default_factory=list)
    process_names: List[str] = field(default_factory=list)
    title_hints: List[str] = field(default_factory=list)
    edition: Optional[str] = None
    family: Optional[str] = None
    installed: bool = True
    browser_id: Optional[str] = None
    source_kind: str = "builtin"

    def to_public_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "kind": self.kind,
            "aliases": list(self.aliases[:8]),
            "installed": bool(self.installed),
            "edition": self.edition,
            "processNames": list(self.process_names),
            "capability": "open_and_window",
            "sourceKind": self.source_kind,
            "launchable": bool(self.installed and self.target),
            "browserId": self.browser_id,
        }


def _slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.strip().lower()).strip("_") or "app"


def is_safe_app_name_and_target(
    name: str,
    target_kind: str,
    target: str,
    *,
    require_exists: bool = False,
    exists_fn: Callable[[Path], bool] = Path.exists,
    is_file_fn: Callable[[Path], bool] = Path.is_file,
) -> Tuple[bool, str]:
    clean_name = " ".join(str(name or "").split())
    if not clean_name:
        return False, "empty_name"
    if UNINSTALL_OR_ADMIN_NAME_RE.search(clean_name):
        return False, "blocked_admin_or_uninstaller_name"

    if target_kind == "ms_settings":
        if target == "ms-settings:":
            return True, "ok"
        return False, "unsafe_uri"

    if target_kind == "aumid":
        if STORE_AUMID_RE.match(str(target or "").strip()):
            return True, "ok"
        return False, "invalid_aumid"

    if target_kind == "exe":
        raw = str(target or "").strip().strip('"')
        if not raw or any(ch in raw for ch in ("\r", "\n", "\0")):
            return False, "empty_or_malformed_path"
        p = Path(raw)
        suffix = p.suffix.lower()
        if suffix in FORBIDDEN_EXTENSIONS and suffix != ".exe":
            return False, f"forbidden_extension:{suffix}"
        if suffix != ".exe":
            return False, "non_executable_target"
        base = p.name.lower()
        if base in BLOCKED_DISCOVERY_EXES or base.startswith("unins") or "uninstall" in base:
            return False, f"blocked_executable:{base}"
        lower_str = str(p).lower()
        if any(tok in lower_str for tok in ("\\windows\\system32\\cmd.exe", "\\windowspowershell\\")):
            return False, "blocked_system_shell"
        if require_exists:
            try:
                if not (exists_fn(p) and is_file_fn(p)):
                    return False, "target_missing"
            except OSError:
                return False, "target_unreadable"
        return True, "ok"

    return False, f"unsupported_target_kind:{target_kind}"


def _read_lnk_target_windows(lnk_path: Path) -> Optional[str]:
    if os.name != "nt":
        return None
    try:
        import win32com.client  # type: ignore

        shell = win32com.client.Dispatch("WScript.Shell")
        sc = shell.CreateShortcut(str(lnk_path))
        target = str(getattr(sc, "TargetPath", "") or "").strip()
        return target or None
    except Exception:
        return None


def _discover_start_menu_shortcuts(
    *,
    shortcut_roots: Optional[List[Path]] = None,
    lnk_resolver: Optional[Callable[[Path], Optional[str]]] = None,
) -> List[dict]:
    if shortcut_roots is None:
        if os.name != "nt":
            return []
        roots = []
        prog_data = os.environ.get("ProgramData")
        app_data = os.environ.get("APPDATA")
        if prog_data:
            roots.append(Path(prog_data) / "Microsoft/Windows/Start Menu/Programs")
        if app_data:
            roots.append(Path(app_data) / "Microsoft/Windows/Start Menu/Programs")
    else:
        roots = shortcut_roots

    resolve_lnk = lnk_resolver or _read_lnk_target_windows
    found: List[dict] = []
    seen_paths = set()

    def _walk_bounded(directory: Path, depth: int) -> None:
        if depth > 3 or not directory.exists() or not directory.is_dir():
            return
        try:
            entries = sorted(directory.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            return
        for item in entries:
            if len(found) >= 180:
                return
            if item.is_symlink():
                continue
            if item.is_dir():
                _walk_bounded(item, depth + 1)
                continue
            if item.suffix.lower() != ".lnk":
                continue
            target = resolve_lnk(item)
            if not target:
                continue
            key = target.lower()
            if key in seen_paths:
                continue
            seen_paths.add(key)
            found.append({
                "name": item.stem.strip(),
                "target_kind": "exe",
                "target": target,
                "shortcut_path": str(item),
                "source_kind": "start_menu",
            })

    for root in roots:
        _walk_bounded(root, 0)
    return found


def _discover_store_start_apps() -> List[dict]:
    if os.name != "nt":
        return []
    try:
        proc = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress",
            ],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return []
        data = json.loads(proc.stdout.strip())
        rows = data if isinstance(data, list) else [data]
        out: List[dict] = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            name = str(row.get("Name") or "").strip()
            appid = str(row.get("AppID") or "").strip()
            if not name or not appid:
                continue
            if STORE_AUMID_RE.match(appid):
                out.append({
                    "name": name,
                    "target_kind": "aumid",
                    "target": appid,
                    "source_kind": "store_start_apps",
                })
        return out
    except Exception:
        return []


def _detect_win32_exe(candidates: List[Path], exe_names: List[str]) -> Optional[str]:
    for p in candidates:
        try:
            if p.exists() and p.is_file():
                return str(p)
        except OSError:
            continue
    for exe in exe_names:
        found = shutil.which(exe)
        if found:
            return found
    if os.name == "nt":
        try:
            import winreg  # type: ignore

            for exe in exe_names:
                for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
                    try:
                        with winreg.OpenKey(
                            hive, rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}"
                        ) as k:
                            val, _ = winreg.QueryValueEx(k, "")
                            if isinstance(val, str):
                                cleaned = val.strip().strip('"')
                                if cleaned and Path(cleaned).exists():
                                    return cleaned
                    except OSError:
                        continue
        except Exception:
            pass
    return None


def _detect_builtin_targets() -> Dict[str, Optional[str]]:
    sys_root = Path(os.environ.get("SystemRoot", r"C:\Windows"))
    local_app = Path(os.environ.get("LOCALAPPDATA", ""))
    prog_files = Path(os.environ.get("ProgramFiles", r"C:\Program Files"))
    prog_x86 = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))

    table: Dict[str, Tuple[List[Path], List[str]]] = {
        "chrome": (
            [
                prog_files / "Google/Chrome/Application/chrome.exe",
                prog_x86 / "Google/Chrome/Application/chrome.exe",
                local_app / "Google/Chrome/Application/chrome.exe",
            ],
            ["chrome.exe"],
        ),
        "edge": (
            [
                prog_x86 / "Microsoft/Edge/Application/msedge.exe",
                prog_files / "Microsoft/Edge/Application/msedge.exe",
            ],
            ["msedge.exe"],
        ),
        "brave": (
            [
                prog_files / "BraveSoftware/Brave-Browser/Application/brave.exe",
                prog_x86 / "BraveSoftware/Brave-Browser/Application/brave.exe",
                local_app / "BraveSoftware/Brave-Browser/Application/brave.exe",
            ],
            ["brave.exe"],
        ),
        "firefox": (
            [
                prog_files / "Mozilla Firefox/firefox.exe",
                prog_x86 / "Mozilla Firefox/firefox.exe",
                local_app / "Mozilla Firefox/firefox.exe",
            ],
            ["firefox.exe"],
        ),
        "notepad": ([sys_root / "System32/notepad.exe", sys_root / "notepad.exe"], ["notepad.exe"]),
        "calculator": ([sys_root / "System32/calc.exe"], ["calc.exe"]),
        "explorer": ([sys_root / "explorer.exe"], ["explorer.exe"]),
        "vscode": (
            [
                local_app / "Programs/Microsoft VS Code/Code.exe",
                prog_files / "Microsoft VS Code/Code.exe",
                prog_x86 / "Microsoft VS Code/Code.exe",
            ],
            ["Code.exe"],
        ),
        "antigravity": (
            [
                local_app / "Programs/Antigravity/Antigravity.exe",
                prog_files / "Antigravity/Antigravity.exe",
            ],
            ["Antigravity.exe", "antigravity.exe"],
        ),
        "paint": ([sys_root / "System32/mspaint.exe"], ["mspaint.exe"]),
    }

    out: Dict[str, Optional[str]] = {"settings": "ms-settings:"}
    for key, (paths, exes) in table.items():
        out[key] = _detect_win32_exe(paths, exes)
    return out


class WindowsAppCatalog:
    """Thread-safe local catalog of approved + discovered safe Windows apps & browsers."""

    def __init__(
        self,
        *,
        discover_shortcuts_fn: Optional[Callable[[], List[dict]]] = None,
        discover_store_apps_fn: Optional[Callable[[], List[dict]]] = None,
        detect_builtins_fn: Optional[Callable[[], Dict[str, Optional[str]]]] = None,
        exists_fn: Callable[[Path], bool] = Path.exists,
        is_file_fn: Callable[[Path], bool] = Path.is_file,
        preferences_path: Optional[Path] = None,
    ) -> None:
        self._discover_shortcuts = discover_shortcuts_fn or _discover_start_menu_shortcuts
        self._discover_store_apps = discover_store_apps_fn or _discover_store_start_apps
        self._detect_builtins = detect_builtins_fn or _detect_builtin_targets
        self._exists = exists_fn
        self._is_file = is_file_fn
        self._preferences_path = preferences_path
        self._disk_cache_enabled = (
            discover_shortcuts_fn is None
            and discover_store_apps_fn is None
            and detect_builtins_fn is None
            and preferences_path is None
        )
        self._entries: Dict[str, CatalogAppEntry] = {}
        self._alias_map: Dict[str, List[str]] = {}
        self._refreshed_at: float = 0.0
        self._preferences: Dict[str, str] = self._load_preferences()

    @staticmethod
    def _disk_cache_path() -> Path:
        override = os.environ.get("NAINA_APP_CATALOG_CACHE")
        if override:
            return Path(override).resolve()
        appdata = os.environ.get("APPDATA")
        if appdata:
            return (Path(appdata) / "naina-voice" / "cache" / "app_catalog_cache.json").resolve()
        return (Path.home() / ".naina-voice" / "cache" / "app_catalog_cache.json").resolve()

    def _try_load_disk_cache(self, ttl_sec: float = 43200.0) -> bool:
        if not self._disk_cache_enabled:
            return False
        cpath = self._disk_cache_path()
        try:
            if not cpath.is_file():
                return False
            raw = json.loads(cpath.read_text(encoding="utf-8"))
            if int(raw.get("version") or 1) < 2:
                return False
            ts = float(raw.get("refreshed_at") or 0)
            if time.time() - ts > ttl_sec:
                return False
            items = raw.get("entries")
            if not isinstance(items, list) or not items:
                return False
            self._entries = {}
            self._alias_map = {}
            for item in items:
                if not isinstance(item, dict):
                    continue
                self._register_entry(
                    CatalogAppEntry(
                        id=str(item["id"]),
                        name=str(item["name"]),
                        kind=str(item["kind"]),
                        target_kind=str(item["target_kind"]),
                        target=str(item["target"]),
                        aliases=list(item.get("aliases") or []),
                        process_names=list(item.get("process_names") or []),
                        title_hints=list(item.get("title_hints") or []),
                        edition=item.get("edition"),
                        family=item.get("family"),
                        installed=bool(item.get("installed", True)),
                        browser_id=item.get("browser_id"),
                        source_kind=str(item.get("source_kind") or "builtin"),
                    )
                )
            self._refreshed_at = ts
            return bool(self._entries)
        except Exception:
            return False

    def _save_disk_cache(self) -> None:
        if not self._disk_cache_enabled:
            return
        try:
            cpath = self._disk_cache_path()
            cpath.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "version": 2,
                "refreshed_at": self._refreshed_at,
                "entries": [
                    {
                        "id": e.id,
                        "name": e.name,
                        "kind": e.kind,
                        "target_kind": e.target_kind,
                        "target": e.target,
                        "aliases": e.aliases,
                        "process_names": e.process_names,
                        "title_hints": e.title_hints,
                        "edition": e.edition,
                        "family": e.family,
                        "installed": e.installed,
                        "browser_id": e.browser_id,
                        "source_kind": e.source_kind,
                    }
                    for e in self._entries.values()
                ],
            }
            cpath.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    def _load_preferences(self) -> Dict[str, str]:
        if not self._preferences_path or not self._preferences_path.exists():
            return {}
        try:
            data = json.loads(self._preferences_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {
                    str(k).lower(): str(v)
                    for k, v in data.items()
                    if isinstance(k, str) and isinstance(v, str)
                }
        except Exception:
            pass
        return {}

    def set_preferred_app(self, family: str, app_id: str) -> None:
        fam = family.strip().lower()
        if not fam or app_id not in self._entries:
            return
        self._preferences[fam] = app_id
        if self._preferences_path:
            try:
                self._preferences_path.parent.mkdir(parents=True, exist_ok=True)
                tmp = self._preferences_path.with_suffix(".tmp")
                tmp.write_text(json.dumps(self._preferences, indent=2), encoding="utf-8")
                tmp.replace(self._preferences_path)
            except Exception:
                pass

    def _register_entry(self, entry: CatalogAppEntry) -> None:
        self._entries[entry.id] = entry
        alias_keys = {entry.id.lower(), entry.name.lower()}
        for a in entry.aliases:
            alias_keys.add(" ".join(a.strip().lower().split()))
        for key in alias_keys:
            if not key:
                continue
            bucket = self._alias_map.setdefault(key, [])
            if entry.id not in bucket:
                bucket.append(entry.id)

    def refresh(self) -> List[dict]:
        import time

        self._entries = {}
        self._alias_map = {}

        builtins = self._detect_builtins()
        # 1. Existing 9 allowlisted apps + named Brave/Firefox browser support
        for canonical, meta in APP_DEFINITIONS.items():
            target = builtins.get(canonical)
            target_kind = "ms_settings" if canonical == "settings" else "exe"
            browser_id = canonical if canonical in {"chrome", "edge"} else None
            entry = CatalogAppEntry(
                id=canonical,
                name=meta["display_name"],
                kind="builtin",
                target_kind=target_kind,
                target=target or "",
                aliases=[canonical, meta["display_name"], *meta.get("aliases", [])],
                process_names=list(meta.get("process_names", [])),
                title_hints=[meta["display_name"]],
                installed=Boolean_target(canonical, target),
                browser_id=browser_id,
                source_kind="builtin",
            )
            self._register_entry(entry)

        for browser_id, display_name, exe_name, aliases in (
            ("brave", "Brave", "brave.exe", ["brave", "brave browser", "ब्रेव"]),
            ("firefox", "Mozilla Firefox", "firefox.exe", ["firefox", "mozilla firefox", "फायरफॉक्स"]),
        ):
            target = builtins.get(browser_id)
            if target:
                safe, _ = is_safe_app_name_and_target(
                    display_name, "exe", target, require_exists=False
                )
                if safe:
                    self._register_entry(
                        CatalogAppEntry(
                            id=browser_id,
                            name=display_name,
                            kind="win32",
                            target_kind="exe",
                            target=target,
                            aliases=aliases,
                            process_names=[exe_name],
                            title_hints=[display_name, browser_id.capitalize()],
                            installed=True,
                            browser_id=browser_id,
                            source_kind="builtin_browser",
                        )
                    )

        # 2. Store / MSIX Start Apps (catches WhatsApp, WhatsApp Beta dynamically!)
        for raw in self._discover_store_apps():
            name = str(raw.get("name") or "").strip()
            aumid = str(raw.get("target") or "").strip()
            safe, _ = is_safe_app_name_and_target(name, "aumid", aumid)
            if not safe:
                continue
            lower_name = name.lower()
            if lower_name in {"google chrome", "microsoft edge", "notepad", "calculator", "paint", "settings"}:
                continue
            family = "whatsapp" if "whatsapp" in lower_name else None
            edition = "beta" if "beta" in lower_name else ("stable" if family == "whatsapp" else None)
            extra_aliases = list(KNOWN_EXTRA_ALIASES.get(lower_name, []))
            if family == "whatsapp":
                extra_aliases.extend(["whatsapp", "व्हाट्सएप"])
                if edition == "beta":
                    extra_aliases.extend(["whatsapp beta", "व्हाट्सएप बीटा"])
            # Store apps often use exe matching prefix or ApplicationFrameHost window title
            proc_hints = ["ApplicationFrameHost.exe"]
            if family == "whatsapp":
                proc_hints.extend(["WhatsApp.exe", "WhatsApp.Root.exe"])
            app_id = f"store_{_slugify(name)}_{_slugify(aumid.split('!')[0][-12:])}"
            self._register_entry(
                CatalogAppEntry(
                    id=app_id,
                    name=name,
                    kind="store",
                    target_kind="aumid",
                    target=aumid,
                    aliases=[name, *extra_aliases],
                    process_names=proc_hints,
                    title_hints=[name, *( ["WhatsApp"] if family == "whatsapp" else [] )],
                    edition=edition,
                    family=family,
                    installed=True,
                    source_kind=str(raw.get("source_kind") or "store_start_apps"),
                )
            )

        # 3. Start Menu Win32 .lnk shortcuts
        for raw in self._discover_shortcuts():
            name = str(raw.get("name") or "").strip()
            target = str(raw.get("target") or "").strip()
            safe, _ = is_safe_app_name_and_target(
                name,
                "exe",
                target,
                require_exists=True,
                exists_fn=self._exists,
                is_file_fn=self._is_file,
            )
            if not safe:
                continue
            lower_name = name.lower()
            exe_name = Path(target).name
            browser_id = BROWSER_EXE_TO_ID.get(exe_name.lower())
            if browser_id and browser_id in self._entries:
                # Already tracked by builtin / builtin_browser
                continue
            # Avoid duplicating an identical already-registered display name unless different edition
            if any(e.name.lower() == lower_name for e in self._entries.values()):
                continue
            family = "whatsapp" if "whatsapp" in lower_name else None
            edition = "beta" if "beta" in lower_name else ("stable" if family == "whatsapp" else None)
            extra_aliases = list(KNOWN_EXTRA_ALIASES.get(lower_name, []))
            if family == "whatsapp":
                extra_aliases.extend(["whatsapp", "व्हाट्सएप"])
                if edition == "beta":
                    extra_aliases.extend(["whatsapp beta", "व्हाट्सएप बीटा"])
            app_id = f"win32_{_slugify(name)}"
            self._register_entry(
                CatalogAppEntry(
                    id=app_id,
                    name=name,
                    kind="win32",
                    target_kind="exe",
                    target=target,
                    aliases=[name, exe_name.rsplit(".", 1)[0], *extra_aliases],
                    process_names=[exe_name],
                    title_hints=[name],
                    edition=edition,
                    family=family,
                    installed=True,
                    browser_id=browser_id,
                    source_kind=str(raw.get("source_kind") or "start_menu"),
                )
            )

        self._refreshed_at = time.time()
        self._save_disk_cache()
        return self.list_public()

    def ensure_loaded(self) -> None:
        if not self._entries:
            if not self._try_load_disk_cache():
                self.refresh()

    def list_public(self) -> List[dict]:
        self.ensure_loaded()
        return [e.to_public_dict() for e in self._entries.values()]

    def get_entry(self, app_id: str) -> Optional[CatalogAppEntry]:
        self.ensure_loaded()
        return self._entries.get(app_id)

    def revalidate_entry(self, entry: CatalogAppEntry) -> Tuple[bool, str]:
        require_exists = entry.target_kind == "exe" and entry.id not in APP_DEFINITIONS
        if entry.target_kind == "exe" and entry.id in APP_DEFINITIONS and not entry.target:
            return False, "not_installed"
        if entry.target_kind == "exe" and entry.target:
            require_exists = True
        return is_safe_app_name_and_target(
            entry.name,
            entry.target_kind,
            entry.target,
            require_exists=require_exists,
            exists_fn=self._exists,
            is_file_fn=self._is_file,
        )

    def resolve_query(self, raw_query: str, *, auto_refresh_on_miss: bool = True) -> dict:
        self.ensure_loaded()
        cleaned = " ".join(str(raw_query or "").strip().lower().split())
        if not cleaned:
            return {"status": "invalid", "error": "Application name is required."}

        if any(
            cleaned == b.removesuffix(".exe") or cleaned == b
            for b in BLOCKED_DISCOVERY_EXES
        ) or UNINSTALL_OR_ADMIN_NAME_RE.search(cleaned):
            return {
                "status": "blocked",
                "error": f"'{raw_query}' is a blocked system shell, admin utility, or uninstaller and cannot be launched.",
            }

        # Explicit ID lookup first
        if cleaned in self._entries:
            e = self._entries[cleaned]
            if not e.installed:
                return self._build_not_installed(cleaned, e.family or cleaned)
            return {"status": "resolved", "entry": e}

        def _match_ids(q: str) -> List[str]:
            if q in self._alias_map:
                return list(self._alias_map[q])
            # Match safe prefix/exact token against catalog names
            hits = []
            for e in self._entries.values():
                names = [e.name.lower(), *(a.lower() for a in e.aliases)]
                if any(q == n or (len(q) >= 4 and n.startswith(f"{q} ")) for n in names):
                    if e.id not in hits:
                        hits.append(e.id)
            return hits

        candidate_ids = _match_ids(cleaned)
        if not candidate_ids and auto_refresh_on_miss:
            self.refresh()
            candidate_ids = _match_ids(cleaned)

        installed_candidates = [self._entries[cid] for cid in candidate_ids if self._entries[cid].installed]

        # Specific edition preference vs ambiguity check (e.g. WhatsApp vs WhatsApp Beta)
        is_generic_whatsapp = cleaned in {"whatsapp", "whats app", "व्हाट्सएप", "watsapp"}
        family = "whatsapp" if (is_generic_whatsapp or "whatsapp" in cleaned) else None

        if len(installed_candidates) == 0:
            return self._build_not_installed(cleaned, family)

        if len(installed_candidates) == 1:
            return {"status": "resolved", "entry": installed_candidates[0]}

        # Check saved user preference when user asks generic edition (e.g., "WhatsApp")
        pref_family = family or installed_candidates[0].family or cleaned
        preferred_id = self._preferences.get(pref_family)
        if preferred_id:
            pref_entry = next((c for c in installed_candidates if c.id == preferred_id), None)
            if pref_entry:
                return {"status": "resolved", "entry": pref_entry, "preferred": True}

        return {
            "status": "needs_user_choice",
            "family": pref_family,
            "candidates": [c.to_public_dict() for c in installed_candidates],
            "message": f"{' aur '.join(c.name for c in installed_candidates[:2])} dono installed hain. Kaunsa kholna hai?",
        }

    def _build_not_installed(self, query: str, family: Optional[str]) -> dict:
        fam_key = (family or "").lower()
        fallback = FAMILY_WEB_FALLBACKS.get(fam_key)
        if fam_key == "whatsapp" or "whatsapp" in query:
            fallback = FAMILY_WEB_FALLBACKS["whatsapp"]
            return {
                "status": "not_installed",
                "family": "whatsapp",
                "app": "whatsapp",
                "display_name": "WhatsApp",
                "web_fallback": fallback,
                "message": "WhatsApp desktop app installed nahi hai. Kya main browser mein WhatsApp Web khol dun?",
            }
        return {
            "status": "not_installed",
            "app": query,
            "display_name": query,
            "web_fallback": fallback,
            "message": f"'{query}' is device par installed nahi mila.",
        }


def Boolean_target(canonical: str, target: Optional[str]) -> bool:
    if canonical == "settings":
        return True
    return bool(target)
