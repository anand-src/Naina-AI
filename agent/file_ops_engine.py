"""Phase 10 safe intelligent file manager with opaque roots, preview plans & undo.

Safety guarantees:
- Strict opaque root handle scoping; zero arbitrary machine-wide filesystem access.
- Rejects traversal (..), device paths, alternate data streams, symlinks, and junctions.
- Never silently overwrites existing files or permanently deletes user data.
- Move verifies SHA-256 copy before removing source.
- ZIP extraction enforces entry count, total bytes, and compression ratio bounds.
- Online-only cloud placeholders are flagged and skipped without hydrating.
- Undo refuses to overwrite any file modified after apply.
"""

from __future__ import annotations

import ctypes
import datetime
import hashlib
import os
import re
import shutil
import stat
import threading
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

MAX_SEARCH_RESULTS = 100
MAX_SCAN_FILES = 1500
MAX_CONTENT_READ_BYTES = 1024 * 1024  # 1 MiB per text file
MAX_PDF_PAGES_SCAN = 20
MAX_ZIP_FILES = 200
MAX_ZIP_BYTES = 100 * 1024 * 1024  # 100 MiB
MAX_ZIP_RATIO = 100.0
MIN_FREE_DISK_MARGIN = 50 * 1024 * 1024  # 50 MiB safety margin

FILE_ATTRIBUTE_REPARSE_POINT = 0x0400
FILE_ATTRIBUTE_OFFLINE = 0x1000
FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS = 0x00400000
FILE_ATTRIBUTE_RECALL_ON_OPEN = 0x00040000

TEXT_EXTENSIONS = frozenset({".txt", ".md", ".csv", ".json", ".py", ".js", ".ts", ".html", ".xml", ".log", ".ini", ".cfg"})

SUBJECT_RULES: List[Tuple[str, Tuple[str, ...]]] = [
    ("DBMS", ("dbms", "sql", "database", "normalization", "er_diagram", "rdbms", "डेटाबेस")),
    ("DSA", ("dsa", "data_structure", "algorithm", "linked_list", "binary_tree", "sorting", "graph")),
    ("OS", ("operating_system", "os_", "deadlock", "scheduling", "paging", "semaphore")),
    ("C_Programming", ("c_lang", "c_prog", "pointers", "stdio", "turbo_c", "cprogramming")),
    ("Networking", ("network", "tcp", "osi_model", "ip_address", "subnet", "routing")),
    ("Web_Dev", ("html", "css", "javascript", "react", "web_dev", "bootstrap", "php")),
    ("Math", ("math", "matrix", "calculus", "discrete", "probability", "statistics", "गणित")),
    ("English", ("english", "grammar", "communication", "essay", "letter")),
    ("Environmental_Studies", ("evs", "environment", "pollution", "ecology", "पर्यावरण")),
]


def _win_attrs(path: Path) -> int:
    if os.name != "nt":
        return 0
    try:
        st = os.lstat(str(path))
        return int(getattr(st, "st_file_attributes", 0))
    except OSError:
        return 0


def is_reparse_or_link(path: Path) -> bool:
    try:
        if path.is_symlink():
            return True
    except OSError:
        return True
    return bool(_win_attrs(path) & FILE_ATTRIBUTE_REPARSE_POINT)


def is_cloud_placeholder(path: Path) -> bool:
    attrs = _win_attrs(path)
    return bool(attrs & (FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | FILE_ATTRIBUTE_RECALL_ON_OPEN))


def _sha256_file(path: Path, partial_bytes: Optional[int] = None) -> str:
    h = hashlib.sha256()
    remaining = partial_bytes
    with open(str(path), "rb") as f:
        while True:
            to_read = 65536 if remaining is None else min(65536, remaining)
            if to_read <= 0:
                break
            chunk = f.read(to_read)
            if not chunk:
                break
            h.update(chunk)
            if remaining is not None:
                remaining -= len(chunk)
    return h.hexdigest()


def _fingerprint(path: Path) -> dict:
    st = os.lstat(str(path))
    return {
        "size": int(st.st_size),
        "mtime_ns": int(st.st_mtime_ns),
        "partial_hash": _sha256_file(path, 65536) if st.st_size > 0 and stat.S_ISREG(st.st_mode) else "",
    }


def _validate_rel_path(rel: str) -> str:
    if not isinstance(rel, str):
        raise ValueError("Relative path must be a string.")
    cleaned = rel.strip().replace("\\", "/")
    if not cleaned:
        raise ValueError("Relative path cannot be empty.")
    if cleaned.startswith("/") or cleaned.startswith("//"):
        raise PermissionError("Absolute or UNC paths are forbidden.")
    if cleaned.startswith("\\\\") or cleaned.startswith("?"):
        raise PermissionError("Device paths are forbidden.")
    if ":" in cleaned:
        raise PermissionError("Drive prefixes and alternate data streams are forbidden.")
    parts = [p for p in cleaned.split("/") if p]
    if not parts:
        raise ValueError("Relative path cannot be empty.")
    for p in parts:
        if p in (".", ".."):
            raise PermissionError("Path traversal segments (., ..) are forbidden.")
        if any(ord(ch) < 32 for ch in p):
            raise ValueError("Invalid control character in path.")
    return "/".join(parts)


def _send_to_recycle_bin(target: Path) -> Tuple[bool, str]:
    """Move a file or directory to Windows Recycle Bin (never permanent delete)."""
    if os.name != "nt":
        return False, "recycle_bin_unavailable_non_windows"
    try:
        from ctypes import wintypes

        class SHFILEOPSTRUCTW(ctypes.Structure):
            _fields_ = [
                ("hwnd", wintypes.HWND),
                ("wFunc", wintypes.UINT),
                ("pFrom", wintypes.LPCWSTR),
                ("pTo", wintypes.LPCWSTR),
                ("fFlags", ctypes.c_ushort),
                ("fAnyOperationsAborted", wintypes.BOOL),
                ("hNameMappings", ctypes.c_void_p),
                ("lpszProgressTitle", wintypes.LPCWSTR),
            ]

        FO_DELETE = 3
        FOF_ALLOWUNDO = 0x0040
        FOF_NOCONFIRMATION = 0x0010
        FOF_SILENT = 0x0004
        FOF_NOERRORUI = 0x0400

        op = SHFILEOPSTRUCTW()
        op.wFunc = FO_DELETE
        op.pFrom = str(target) + "\0\0"
        op.fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI
        rc = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
        if rc == 0 and not op.fAnyOperationsAborted and not target.exists():
            return True, "recycled"
        return False, f"recycle_failed_code_{rc}"
    except Exception as exc:
        return False, f"recycle_error:{exc}"


def _read_text_snippet(path: Path) -> Tuple[Optional[str], Optional[str]]:
    """Return (text, exception_reason) for supported text/PDF files without hydrating cloud files."""
    if is_cloud_placeholder(path):
        return None, "cloud_placeholder"
    ext = path.suffix.lower()
    if ext in TEXT_EXTENSIONS:
        try:
            if path.stat().st_size > MAX_CONTENT_READ_BYTES:
                return None, "too_large_for_content_scan"
            return path.read_text(encoding="utf-8", errors="ignore"), None
        except PermissionError:
            return None, "locked_or_unreadable"
        except OSError:
            return None, "unreadable"
    if ext == ".pdf":
        try:
            from pypdf import PdfReader  # type: ignore

            reader = PdfReader(str(path))
            if reader.is_encrypted:
                return None, "encrypted_pdf"
            chunks: List[str] = []
            for page in reader.pages[:MAX_PDF_PAGES_SCAN]:
                t = page.extract_text() or ""
                if t.strip():
                    chunks.append(t)
            joined = "\n".join(chunks).strip()
            if not joined:
                return None, "scanned_or_empty_pdf"
            return joined, None
        except ImportError:
            return None, "pdf_reader_unavailable"
        except Exception:
            return None, "unreadable_pdf"
    return None, "unsupported_content_type"


def _classify_subject(name: str, content_hint: str = "") -> Optional[str]:
    norm = re.sub(r"[\s\-]+", "_", (name + " " + content_hint[:400]).lower())
    hits: List[str] = []
    for subject, keywords in SUBJECT_RULES:
        if any(kw in norm for kw in keywords):
            hits.append(subject)
    # Require unambiguous single subject match
    if len(hits) == 1:
        return hits[0]
    return None


class FileOpsEngine:
    """Session-safe Phase 10 file manager scoped strictly to user-authorized root handles."""

    def __init__(
        self,
        free_space_fn: Optional[Callable[[Path], int]] = None,
        recycle_fn: Optional[Callable[[Path], Tuple[bool, str]]] = None,
        plan_ttl_sec: int = 300,
    ) -> None:
        self._lock = threading.Lock()
        self._roots: Dict[str, Path] = {}
        self._grant_ids: Dict[str, str] = {}
        self._plans: Dict[str, dict] = {}
        self._undo_journal: Dict[str, dict] = {}
        self._free_space_fn = free_space_fn or (lambda p: int(shutil.disk_usage(str(p)).free))
        self._recycle_fn = recycle_fn or _send_to_recycle_bin
        self._plan_ttl_sec = max(30, int(plan_ttl_sec))

    def authorize_root(self, folder_path: str, explicit_handle: Optional[str] = None) -> dict:
        if not isinstance(folder_path, str) or not folder_path.strip():
            raise ValueError("Folder path is required.")
        raw = folder_path.strip()
        if raw.startswith("\\\\?\\") or raw.startswith("\\\\.\\"):
            raise PermissionError("Windows device paths are forbidden.")
        p = Path(raw)
        if not p.exists() or not p.is_dir():
            raise FileNotFoundError("Selected folder does not exist.")
        if is_reparse_or_link(p):
            raise PermissionError("Refusing to authorize a symbolic link or junction root.")
        resolved = Path(os.path.realpath(str(p)))
        handle = explicit_handle or f"root_{uuid.uuid4().hex[:10]}"
        grant_id = f"grant_{uuid.uuid4().hex[:12]}"
        with self._lock:
            self._roots[handle] = resolved
            self._grant_ids[handle] = grant_id
        return {
            "ok": True,
            "root_handle": handle,
            "grant_id": grant_id,
            "label": resolved.name or str(resolved),
            "path": str(resolved),
            "recycle_available": os.name == "nt",
        }

    def revoke_root(self, root_handle: str) -> dict:
        with self._lock:
            existed = self._roots.pop(root_handle, None) is not None
            self._grant_ids.pop(root_handle, None)
            # Invalidate any unapplied plans bound to the revoked root
            stale_plans = [pid for pid, pl in self._plans.items() if pl.get("root_handle") == root_handle]
            for pid in stale_plans:
                self._plans.pop(pid, None)
        return {"ok": True, "revoked": existed, "invalidated_plans": len(stale_plans)}

    def _get_root(self, root_handle: str, expected_grant_id: Optional[str] = None) -> Path:
        with self._lock:
            root = self._roots.get(root_handle)
            grant_id = self._grant_ids.get(root_handle)
        if root is None:
            raise PermissionError("Folder scope is not authorized or has been revoked.")
        if expected_grant_id is not None and grant_id != expected_grant_id:
            raise PermissionError("Folder authorization grant is stale or revoked.")
        if not root.exists() or not root.is_dir():
            raise FileNotFoundError("Authorized folder is no longer available.")
        if is_reparse_or_link(root):
            raise PermissionError("Authorized root became a symbolic link/junction.")
        return Path(os.path.realpath(str(root)))

    def _resolve_inside(self, root: Path, rel_path: str, must_exist: bool = False) -> Path:
        clean_rel = _validate_rel_path(rel_path)
        candidate = root / Path(*clean_rel.split("/"))
        # Walk every existing segment to block junctions/symlinks escaping root
        cur = root
        for part in clean_rel.split("/"):
            cur = cur / part
            if cur.exists() or cur.is_symlink():
                if is_reparse_or_link(cur):
                    raise PermissionError(f"Refusing to follow link/junction '{part}'.")
        real_root = os.path.realpath(str(root))
        real_cand = os.path.realpath(str(candidate))
        if os.path.commonpath([real_root, real_cand]) != real_root:
            raise PermissionError("Target path escapes the authorized root directory.")
        if must_exist and not candidate.exists():
            raise FileNotFoundError(f"File or folder not found: '{clean_rel}'.")
        return candidate

    def _iter_safe_files(self, root: Path) -> Tuple[List[Tuple[str, Path]], List[dict]]:
        files: List[Tuple[str, Path]] = []
        exceptions: List[dict] = []
        scanned = 0
        for dirpath, dirnames, filenames in os.walk(str(root), followlinks=False):
            dp = Path(dirpath)
            safe_dirs = []
            for d in sorted(dirnames, key=lambda s: s.casefold()):
                sub = dp / d
                if d.startswith(".") or d in (".venv", "node_modules", "__pycache__"):
                    continue
                if is_reparse_or_link(sub):
                    exceptions.append({"rel_path": str(sub.relative_to(root)).replace("\\", "/"), "reason": "skipped_link_or_junction"})
                    continue
                safe_dirs.append(d)
            dirnames[:] = safe_dirs

            for fname in sorted(filenames, key=lambda s: s.casefold()):
                scanned += 1
                if scanned > MAX_SCAN_FILES:
                    exceptions.append({"rel_path": "", "reason": "scan_limit_reached"})
                    return files, exceptions
                fp = dp / fname
                rel = str(fp.relative_to(root)).replace("\\", "/")
                if is_reparse_or_link(fp):
                    exceptions.append({"rel_path": rel, "reason": "skipped_link_or_junction"})
                    continue
                if is_cloud_placeholder(fp):
                    exceptions.append({"rel_path": rel, "reason": "cloud_placeholder_not_hydrated"})
                    continue
                files.append((rel, fp))
        return files, exceptions

    def search_files(
        self,
        root_handle: str,
        query: Optional[str] = None,
        extension: Optional[str] = None,
        days_back: Optional[int] = None,
        min_size_bytes: Optional[int] = None,
        max_size_bytes: Optional[int] = None,
        search_content: bool = False,
        cancel_event: Optional[threading.Event] = None,
        grant_id: Optional[str] = None,
    ) -> dict:
        root = self._get_root(root_handle, expected_grant_id=grant_id)
        q_norm = (query or "").strip().casefold()
        ext_norm = (extension or "").strip().lower()
        if ext_norm and not ext_norm.startswith("."):
            ext_norm = "." + ext_norm

        cutoff_ts: Optional[float] = None
        if days_back is not None:
            days = max(0, min(3650, int(days_back)))
            local_now = datetime.datetime.now()
            start_day = (local_now - datetime.timedelta(days=days)).replace(hour=0, minute=0, second=0, microsecond=0)
            cutoff_ts = start_day.timestamp()

        all_files, exceptions = self._iter_safe_files(root)
        matches: List[dict] = []
        for rel, fp in all_files:
            if cancel_event and cancel_event.is_set():
                return {
                    "ok": False,
                    "cancelled": True,
                    "status": "cancelled",
                    "items": matches,
                    "exceptions": exceptions,
                }
            try:
                st = fp.stat()
            except OSError:
                exceptions.append({"rel_path": rel, "reason": "unreadable"})
                continue
            if ext_norm and fp.suffix.lower() != ext_norm:
                continue
            if cutoff_ts is not None and st.st_mtime < cutoff_ts:
                continue
            if min_size_bytes is not None and st.st_size < int(min_size_bytes):
                continue
            if max_size_bytes is not None and st.st_size > int(max_size_bytes):
                continue

            matched_by = "filter"
            if q_norm:
                if q_norm in fp.name.casefold() or q_norm in rel.casefold():
                    matched_by = "filename"
                elif search_content:
                    text, err = _read_text_snippet(fp)
                    if err:
                        exceptions.append({"rel_path": rel, "reason": err})
                        continue
                    if text and q_norm in text.casefold():
                        matched_by = "content"
                    else:
                        continue
                else:
                    continue

            matches.append({
                "rel_path": rel,
                "name": fp.name,
                "ext": fp.suffix.lower(),
                "size_bytes": int(st.st_size),
                "modified_at": datetime.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"),
                "matched_by": matched_by,
            })
            if len(matches) >= MAX_SEARCH_RESULTS:
                break

        matches.sort(key=lambda item: item["rel_path"].casefold())
        return {
            "ok": True,
            "action": "search_files",
            "count": len(matches),
            "items": matches,
            "exceptions": exceptions[:50],
        }

    def find_duplicates(
        self,
        root_handle: str,
        cancel_event: Optional[threading.Event] = None,
        grant_id: Optional[str] = None,
    ) -> dict:
        root = self._get_root(root_handle, expected_grant_id=grant_id)
        all_files, exceptions = self._iter_safe_files(root)
        by_size: Dict[int, List[Tuple[str, Path]]] = {}
        for rel, fp in all_files:
            try:
                sz = fp.stat().st_size
            except OSError:
                exceptions.append({"rel_path": rel, "reason": "unreadable"})
                continue
            by_size.setdefault(int(sz), []).append((rel, fp))

        groups: List[dict] = []
        same_size_not_dup: List[dict] = []
        for sz, bucket in sorted(by_size.items()):
            if len(bucket) < 2:
                continue
            if cancel_event and cancel_event.is_set():
                return {"ok": False, "cancelled": True, "status": "cancelled", "groups": groups}
            # Cheap 64 KiB prefix hash filter
            by_prefix: Dict[str, List[Tuple[str, Path]]] = {}
            for rel, fp in bucket:
                try:
                    ph = _sha256_file(fp, 65536) if sz > 0 else "empty"
                    by_prefix.setdefault(ph, []).append((rel, fp))
                except OSError:
                    exceptions.append({"rel_path": rel, "reason": "locked_or_unreadable"})
            # Confirm with FULL SHA-256 hash
            by_full: Dict[str, List[str]] = {}
            for ph, pb in by_prefix.items():
                if len(pb) < 2:
                    continue
                for rel, fp in pb:
                    try:
                        fh = _sha256_file(fp, None) if sz > 0 else "empty"
                        by_full.setdefault(fh, []).append(rel)
                    except OSError:
                        exceptions.append({"rel_path": rel, "reason": "locked_or_unreadable"})

            has_exact = False
            for fh, rels in by_full.items():
                if len(rels) >= 2:
                    has_exact = True
                    groups.append({
                        "sha256": fh,
                        "size_bytes": sz,
                        "files": sorted(rels, key=lambda s: s.casefold()),
                        "reclaimable_bytes": sz * (len(rels) - 1),
                    })
            if not has_exact:
                same_size_not_dup.append({"size_bytes": sz, "files": [r for r, _ in bucket]})

        return {
            "ok": True,
            "action": "find_duplicates",
            "duplicate_groups": groups,
            "duplicate_group_count": len(groups),
            "same_size_different_content": same_size_not_dup,
            "exceptions": exceptions[:50],
            "note": "No files were deleted automatically.",
        }

    def preview_organize_subjects(
        self,
        root_handle: str,
        extension: str = ".pdf",
        cancel_event: Optional[threading.Event] = None,
        grant_id: Optional[str] = None,
    ) -> dict:
        root = self._get_root(root_handle, expected_grant_id=grant_id)
        ext_norm = extension.lower() if extension.startswith(".") else f".{extension.lower()}"
        all_files, exceptions = self._iter_safe_files(root)
        planned_ops: List[dict] = []
        uncertain: List[dict] = []
        conflicts: List[dict] = []

        for rel, fp in all_files:
            if cancel_event and cancel_event.is_set():
                return {"ok": False, "cancelled": True, "status": "cancelled", "operations": planned_ops}
            if fp.suffix.lower() != ext_norm:
                continue
            # Only organize top-level or unsorted files (skip already inside subject folders)
            rel_parts = rel.split("/")
            if len(rel_parts) > 1 and any(rel_parts[0] == subj for subj, _ in SUBJECT_RULES):
                continue

            text_hint = ""
            if fp.suffix.lower() in (".pdf", *TEXT_EXTENSIONS):
                snippet, err = _read_text_snippet(fp)
                if err in ("encrypted_pdf", "scanned_or_empty_pdf", "locked_or_unreadable", "unreadable_pdf"):
                    uncertain.append({"rel_path": rel, "reason": err})
                    continue
                text_hint = snippet or ""

            subj = _classify_subject(fp.name, text_hint)
            if not subj:
                uncertain.append({"rel_path": rel, "reason": "ambiguous_or_unknown_subject"})
                continue

            dest_rel = f"{subj}/{fp.name}"
            dest_path = self._resolve_inside(root, dest_rel, must_exist=False)
            if dest_path.exists():
                conflicts.append({"from": rel, "to": dest_rel, "reason": "destination_already_exists"})
                continue
            planned_ops.append({
                "type": "move",
                "from": rel,
                "to": dest_rel,
                "subject": subj,
            })

        return self.preview_batch(
            root_handle,
            planned_ops,
            extra_meta={
                "kind": "organize_subjects",
                "uncertain": uncertain,
                "pre_conflicts": conflicts,
                "exceptions": exceptions[:50],
            },
        )

    def preview_batch(
        self,
        root_handle: str,
        operations: List[dict],
        extra_meta: Optional[dict] = None,
        grant_id: Optional[str] = None,
    ) -> dict:
        root = self._get_root(root_handle, expected_grant_id=grant_id)
        if not isinstance(operations, list):
            raise ValueError("operations must be a list.")
        if len(operations) > 200:
            raise ValueError("Batch exceeds 200-operation safety limit.")

        plan_id = f"plan_{uuid.uuid4().hex[:12]}"
        entries: List[dict] = []
        conflicts: List[dict] = list((extra_meta or {}).get("pre_conflicts", []))
        seen_dests: set[str] = set()
        total_copy_bytes = 0

        for idx, raw_op in enumerate(operations):
            if not isinstance(raw_op, dict):
                continue
            op_id = f"op_{idx + 1}"
            op_type = str(raw_op.get("type") or "").strip().lower()

            try:
                if op_type == "create_folder":
                    dest_rel = _validate_rel_path(raw_op.get("to") or raw_op.get("path") or "")
                    dest_p = self._resolve_inside(root, dest_rel)
                    if dest_p.exists():
                        conflicts.append({"op_id": op_id, "to": dest_rel, "reason": "folder_already_exists"})
                        continue
                    entries.append({
                        "op_id": op_id,
                        "type": "create_folder",
                        "from": None,
                        "to": dest_rel,
                        "size_bytes": 0,
                        "fingerprint": None,
                    })

                elif op_type in ("copy", "move", "rename", "backup"):
                    src_rel = _validate_rel_path(raw_op.get("from") or "")
                    dest_rel = _validate_rel_path(raw_op.get("to") or "")
                    src_p = self._resolve_inside(root, src_rel, must_exist=True)
                    dest_p = self._resolve_inside(root, dest_rel)
                    if is_cloud_placeholder(src_p):
                        conflicts.append({"op_id": op_id, "from": src_rel, "reason": "cloud_placeholder_not_hydrated"})
                        continue
                    if src_p.is_dir() and op_type != "backup":
                        conflicts.append({"op_id": op_id, "from": src_rel, "reason": "directory_op_not_supported_here"})
                        continue
                    norm_dest = dest_rel.casefold()
                    if dest_p.exists() or norm_dest in seen_dests:
                        conflicts.append({"op_id": op_id, "from": src_rel, "to": dest_rel, "reason": "destination_collision"})
                        continue
                    seen_dests.add(norm_dest)
                    st = src_p.stat()
                    sz = int(st.st_size) if src_p.is_file() else 0
                    if op_type in ("copy", "backup", "move"):
                        total_copy_bytes += sz
                    entries.append({
                        "op_id": op_id,
                        "type": op_type,
                        "from": src_rel,
                        "to": dest_rel,
                        "size_bytes": sz,
                        "fingerprint": _fingerprint(src_p) if src_p.is_file() else None,
                    })

                elif op_type == "zip":
                    sources = raw_op.get("sources") or []
                    dest_rel = _validate_rel_path(raw_op.get("to") or "")
                    dest_p = self._resolve_inside(root, dest_rel)
                    if dest_p.exists() or dest_rel.casefold() in seen_dests:
                        conflicts.append({"op_id": op_id, "to": dest_rel, "reason": "archive_already_exists"})
                        continue
                    norm_srcs = []
                    est_sz = 0
                    for s in sources:
                        sr = _validate_rel_path(s)
                        sp = self._resolve_inside(root, sr, must_exist=True)
                        est_sz += int(sp.stat().st_size) if sp.is_file() else 0
                        norm_srcs.append(sr)
                    total_copy_bytes += est_sz
                    seen_dests.add(dest_rel.casefold())
                    entries.append({
                        "op_id": op_id,
                        "type": "zip",
                        "from": norm_srcs,
                        "to": dest_rel,
                        "size_bytes": est_sz,
                        "fingerprint": None,
                    })

                elif op_type == "extract_zip":
                    src_rel = _validate_rel_path(raw_op.get("from") or "")
                    dest_rel = _validate_rel_path(raw_op.get("to") or "")
                    src_p = self._resolve_inside(root, src_rel, must_exist=True)
                    dest_p = self._resolve_inside(root, dest_rel)
                    self._validate_zip_safety(src_p, dest_p)
                    with zipfile.ZipFile(str(src_p), "r") as zf:
                        est_sz = sum(int(i.file_size) for i in zf.infolist())
                    total_copy_bytes += est_sz
                    entries.append({
                        "op_id": op_id,
                        "type": "extract_zip",
                        "from": src_rel,
                        "to": dest_rel,
                        "size_bytes": est_sz,
                        "fingerprint": _fingerprint(src_p),
                    })

                elif op_type == "recycle":
                    src_rel = _validate_rel_path(raw_op.get("from") or "")
                    src_p = self._resolve_inside(root, src_rel, must_exist=True)
                    st = src_p.stat()
                    entries.append({
                        "op_id": op_id,
                        "type": "recycle",
                        "from": src_rel,
                        "to": "Recycle Bin",
                        "size_bytes": int(st.st_size) if src_p.is_file() else 0,
                        "fingerprint": _fingerprint(src_p) if src_p.is_file() else None,
                    })
                else:
                    conflicts.append({"op_id": op_id, "reason": f"unsupported_op:{op_type}"})
            except Exception as exc:
                conflicts.append({"op_id": op_id, "from": raw_op.get("from"), "to": raw_op.get("to"), "reason": str(exc)})

        free_bytes = self._free_space_fn(root)
        low_disk = total_copy_bytes > 0 and free_bytes < (total_copy_bytes + MIN_FREE_DISK_MARGIN)

        plan_record = {
            "plan_id": plan_id,
            "root_handle": root_handle,
            "created_at": time.time(),
            "expires_at": time.time() + self._plan_ttl_sec,
            "consumed": False,
            "operations": entries,
            "conflicts": conflicts,
            "estimated_bytes": total_copy_bytes,
            "free_bytes": free_bytes,
            "low_disk": low_disk,
            "uncertain": (extra_meta or {}).get("uncertain", []),
            "exceptions": (extra_meta or {}).get("exceptions", []),
        }
        with self._lock:
            self._plans[plan_id] = plan_record

        return {
            "ok": True,
            "preview_only": True,
            "executed": False,
            "plan_id": plan_id,
            "root_handle": root_handle,
            "operation_count": len(entries),
            "operations": entries,
            "conflicts": conflicts,
            "uncertain": plan_record["uncertain"],
            "exceptions": plan_record["exceptions"],
            "estimated_bytes": total_copy_bytes,
            "free_bytes": free_bytes,
            "low_disk": low_disk,
            "expires_in_seconds": self._plan_ttl_sec,
        }

    def _validate_zip_safety(self, zip_path: Path, dest_dir: Path) -> None:
        if not zipfile.is_zipfile(str(zip_path)):
            raise ValueError("Selected file is not a valid ZIP archive.")
        with zipfile.ZipFile(str(zip_path), "r") as zf:
            infos = zf.infolist()
            if len(infos) > MAX_ZIP_FILES:
                raise ValueError(f"ZIP exceeds maximum allowed file count ({MAX_ZIP_FILES}).")
            total_uncompressed = 0
            total_compressed = 0
            for info in infos:
                name = info.filename.replace("\\", "/")
                if name.startswith("/") or ":" in name or ".." in name.split("/"):
                    raise PermissionError(f"Unsafe ZIP entry path blocked: '{name}'.")
                # Block POSIX symlink entries stored in ZIP external_attr
                mode = (info.external_attr >> 16) & 0o170000
                if mode == 0o120000:
                    raise PermissionError(f"ZIP symbolic link entry blocked: '{name}'.")
                total_uncompressed += int(info.file_size)
                total_compressed += max(1, int(info.compress_size))
                if total_uncompressed > MAX_ZIP_BYTES:
                    raise ValueError("ZIP expanded size exceeds 100 MiB safety limit.")
            if total_compressed > 0 and (total_uncompressed / total_compressed) > MAX_ZIP_RATIO:
                raise ValueError("ZIP compression ratio exceeds 100x safety limit (possible zip bomb).")

    def apply_plan(
        self,
        plan_id: str,
        root_handle: str,
        selected_op_ids: Optional[List[str]] = None,
        cancel_event: Optional[threading.Event] = None,
        grant_id: Optional[str] = None,
    ) -> dict:
        with self._lock:
            plan = self._plans.get(plan_id)
            if plan is None:
                return {"ok": False, "status": "plan_not_found", "error": "Preview plan not found or invalidated."}
            if plan["consumed"]:
                return {"ok": False, "status": "plan_already_consumed", "error": "Preview plan has already been used."}
            if plan["root_handle"] != root_handle:
                return {"ok": False, "status": "scope_mismatch", "error": "Plan does not belong to the authorized folder scope."}
            if grant_id is not None and self._grant_ids.get(root_handle) != grant_id:
                return {"ok": False, "status": "grant_mismatch", "error": "Authorization grant is stale or revoked."}
            if time.time() > plan["expires_at"]:
                self._plans.pop(plan_id, None)
                return {"ok": False, "status": "plan_expired", "error": "Preview plan expired. Please generate a fresh preview."}
            if plan["low_disk"]:
                return {"ok": False, "status": "low_disk_space", "error": "Insufficient free disk space to safely apply this batch."}
            plan["consumed"] = True

        root = self._get_root(root_handle, expected_grant_id=grant_id)
        chosen = set(selected_op_ids) if selected_op_ids is not None else None
        ops = [op for op in plan["operations"] if chosen is None or op["op_id"] in chosen]

        results: List[dict] = []
        undo_entries: List[dict] = []
        stop_reason: Optional[str] = None

        for idx, op in enumerate(ops):
            if cancel_event and cancel_event.is_set():
                stop_reason = "cancelled"
                for rem in ops[idx:]:
                    results.append({"op_id": rem["op_id"], "type": rem["type"], "status": "skipped", "reason": stop_reason})
                break

            # Revalidate grant immediately before each effect
            try:
                self._get_root(root_handle, expected_grant_id=grant_id)
            except Exception as exc:
                stop_reason = "grant_revoked"
                for rem in ops[idx:]:
                    results.append({"op_id": rem["op_id"], "type": rem["type"], "status": "skipped", "reason": str(exc)})
                break

            try:
                res, undo_item = self._exec_single_op(root, op)
                results.append(res)
                if undo_item:
                    undo_entries.append(undo_item)
            except Exception as exc:
                results.append({
                    "op_id": op["op_id"],
                    "type": op["type"],
                    "from": op.get("from"),
                    "to": op.get("to"),
                    "status": "failed",
                    "reason": str(exc),
                })

        completed = sum(1 for r in results if r["status"] == "completed")
        failed = sum(1 for r in results if r["status"] == "failed")
        skipped = sum(1 for r in results if r["status"] == "skipped")
        attempted = len(results) - skipped
        all_ok = completed == len(ops) and len(ops) > 0
        is_partial = completed > 0 and completed < len(ops)
        status = "completed" if all_ok else ("partial" if is_partial else ("cancelled" if stop_reason == "cancelled" else "failed"))

        undo_id: Optional[str] = None
        if undo_entries:
            undo_id = f"undo_{uuid.uuid4().hex[:10]}"
            with self._lock:
                self._undo_journal[undo_id] = {
                    "undo_id": undo_id,
                    "root_handle": root_handle,
                    "created_at": time.time(),
                    "used": False,
                    "entries": list(reversed(undo_entries)),
                }

        return {
            "ok": all_ok,
            "partial": is_partial,
            "status": status,
            "plan_id": plan_id,
            "undo_id": undo_id,
            "totals": {
                "planned": len(ops),
                "attempted": attempted,
                "completed": completed,
                "failed": failed,
                "cancelled": skipped if stop_reason == "cancelled" else 0,
                "skipped": skipped,
            },
            "steps": results,
        }

    def _exec_single_op(self, root: Path, op: dict) -> Tuple[dict, Optional[dict]]:
        op_type = op["type"]
        if op_type == "create_folder":
            dest_p = self._resolve_inside(root, op["to"])
            dest_p.mkdir(parents=True, exist_ok=False)
            return (
                {"op_id": op["op_id"], "type": op_type, "to": op["to"], "status": "completed"},
                {"type": "remove_empty_dir", "path": op["to"]},
            )

        if op_type in ("copy", "move", "rename", "backup"):
            src_p = self._resolve_inside(root, op["from"], must_exist=True)
            dest_p = self._resolve_inside(root, op["to"])
            if dest_p.exists():
                raise FileExistsError("Destination already exists (refusing silent overwrite).")
            if op.get("fingerprint") and src_p.is_file():
                cur_fp = _fingerprint(src_p)
                if cur_fp["size"] != op["fingerprint"]["size"] or cur_fp["mtime_ns"] != op["fingerprint"]["mtime_ns"]:
                    raise RuntimeError("stale_source_modified")

            dest_p.parent.mkdir(parents=True, exist_ok=True)
            if op_type in ("copy", "backup"):
                shutil.copy2(str(src_p), str(dest_p))
                if _sha256_file(src_p) != _sha256_file(dest_p):
                    raise IOError("copy_verification_failed")
                return (
                    {"op_id": op["op_id"], "type": op_type, "from": op["from"], "to": op["to"], "status": "completed"},
                    {"type": "remove_copy", "path": op["to"], "fingerprint": _fingerprint(dest_p)},
                )

            # move / rename: copy + SHA-256 verify BEFORE removing source
            src_hash = _sha256_file(src_p)
            shutil.copy2(str(src_p), str(dest_p))
            if _sha256_file(dest_p) != src_hash:
                raise IOError("move_copy_verification_failed")
            src_p.unlink()
            return (
                {"op_id": op["op_id"], "type": op_type, "from": op["from"], "to": op["to"], "status": "completed"},
                {"type": "move_back", "from": op["to"], "to": op["from"], "fingerprint": _fingerprint(dest_p)},
            )

        if op_type == "zip":
            dest_p = self._resolve_inside(root, op["to"])
            if dest_p.exists():
                raise FileExistsError("Archive already exists.")
            dest_p.parent.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(str(dest_p), "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for sr in op["from"]:
                    sp = self._resolve_inside(root, sr, must_exist=True)
                    zf.write(str(sp), arcname=sr)
            return (
                {"op_id": op["op_id"], "type": op_type, "to": op["to"], "status": "completed"},
                {"type": "remove_copy", "path": op["to"], "fingerprint": _fingerprint(dest_p)},
            )

        if op_type == "extract_zip":
            src_p = self._resolve_inside(root, op["from"], must_exist=True)
            dest_p = self._resolve_inside(root, op["to"])
            self._validate_zip_safety(src_p, dest_p)
            dest_p.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(str(src_p), "r") as zf:
                for info in zf.infolist():
                    if info.is_dir():
                        continue
                    safe_rel = _validate_rel_path(info.filename)
                    target = self._resolve_inside(dest_p, safe_rel)
                    if target.exists():
                        raise FileExistsError(f"Extraction conflict: '{safe_rel}' already exists.")
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info, "r") as s_fh, open(str(target), "wb") as d_fh:
                        shutil.copyfileobj(s_fh, d_fh)
            return (
                {"op_id": op["op_id"], "type": op_type, "from": op["from"], "to": op["to"], "status": "completed"},
                None,
            )

        if op_type == "recycle":
            src_p = self._resolve_inside(root, op["from"], must_exist=True)
            if op.get("fingerprint") and src_p.is_file():
                cur_fp = _fingerprint(src_p)
                if cur_fp["size"] != op["fingerprint"]["size"] or cur_fp["mtime_ns"] != op["fingerprint"]["mtime_ns"]:
                    raise RuntimeError("stale_source_modified")
            ok, reason = self._recycle_fn(src_p)
            if not ok:
                raise RuntimeError(reason)
            return (
                {"op_id": op["op_id"], "type": op_type, "from": op["from"], "to": "Recycle Bin", "status": "completed"},
                None,
            )

        raise ValueError(f"Unsupported operation type: {op_type}")

    def undo_operation(
        self,
        undo_id: str,
        root_handle: str,
        cancel_event: Optional[threading.Event] = None,
        grant_id: Optional[str] = None,
    ) -> dict:
        with self._lock:
            rec = self._undo_journal.get(undo_id)
            if rec is None:
                return {"ok": False, "status": "undo_not_found", "error": "Undo record not found."}
            if rec["used"]:
                return {"ok": False, "status": "undo_already_used", "error": "Undo record was already applied."}
            if rec["root_handle"] != root_handle:
                return {"ok": False, "status": "scope_mismatch", "error": "Undo belongs to another folder scope."}
            if grant_id is not None and self._grant_ids.get(root_handle) != grant_id:
                return {"ok": False, "status": "grant_mismatch", "error": "Authorization grant is stale or revoked."}
            rec["used"] = True

        root = self._get_root(root_handle, expected_grant_id=grant_id)
        steps = []
        for entry in rec["entries"]:
            if cancel_event and cancel_event.is_set():
                steps.append({"type": entry["type"], "status": "skipped", "reason": "cancelled"})
                continue
            try:
                etype = entry["type"]
                if etype == "move_back":
                    cur = self._resolve_inside(root, entry["from"], must_exist=True)
                    orig = self._resolve_inside(root, entry["to"])
                    if orig.exists():
                        raise FileExistsError("Original location already has a newer file.")
                    fp = _fingerprint(cur)
                    if fp["size"] != entry["fingerprint"]["size"] or fp["mtime_ns"] != entry["fingerprint"]["mtime_ns"]:
                        raise RuntimeError("edited_after_apply")
                    orig.parent.mkdir(parents=True, exist_ok=True)
                    shutil.move(str(cur), str(orig))
                    steps.append({"type": etype, "from": entry["from"], "to": entry["to"], "status": "completed"})
                elif etype == "remove_copy":
                    cur = self._resolve_inside(root, entry["path"], must_exist=True)
                    fp = _fingerprint(cur)
                    if fp["size"] != entry["fingerprint"]["size"] or fp["mtime_ns"] != entry["fingerprint"]["mtime_ns"]:
                        raise RuntimeError("edited_after_apply")
                    ok, reason = self._recycle_fn(cur)
                    if not ok:
                        raise RuntimeError(reason)
                    steps.append({"type": etype, "path": entry["path"], "status": "completed"})
                elif etype == "remove_empty_dir":
                    d = self._resolve_inside(root, entry["path"], must_exist=True)
                    if d.is_dir() and not any(d.iterdir()):
                        d.rmdir()
                        steps.append({"type": etype, "path": entry["path"], "status": "completed"})
                    else:
                        steps.append({"type": etype, "path": entry["path"], "status": "skipped", "reason": "directory_not_empty"})
            except Exception as exc:
                steps.append({"type": entry["type"], "status": "failed", "reason": str(exc)})

        completed = sum(1 for s in steps if s["status"] == "completed")
        all_ok = completed == len(steps) and len(steps) > 0
        is_partial = completed > 0 and completed < len(steps)
        return {
            "ok": all_ok,
            "partial": is_partial,
            "status": "completed" if all_ok else ("partial" if is_partial else "failed"),
            "totals": {"planned": len(steps), "completed": completed, "failed": len(steps) - completed},
            "steps": steps,
        }
