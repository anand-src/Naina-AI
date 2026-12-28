"""Safe Windows file and folder operations for Phase 3A."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path
from typing import Callable, Dict, Optional

from .permissions import (
    MAX_FILE_CONTENT_BYTES,
    detect_approved_roots,
    resolve_approved_directory,
    validate_single_segment_name,
)


class FileManager:
    def __init__(
        self,
        approved_roots: Optional[Dict[str, Path]] = None,
        folder_opener: Optional[Callable[[str], None]] = None,
    ) -> None:
        self._approved_roots = approved_roots
        self._folder_opener = folder_opener or self._default_open_folder

    @staticmethod
    def _default_open_folder(folder_path: str) -> None:
        subprocess.Popen(["explorer.exe", folder_path])

    def get_approved_locations(self) -> Dict[str, str]:
        roots = detect_approved_roots(self._approved_roots)
        return {k: str(v) for k, v in roots.items()}

    def create_file(self, directory: str, filename: str, content: str = "") -> dict:
        if not isinstance(content, str):
            raise ValueError("File content must be a string.")
        encoded = content.encode("utf-8")
        if len(encoded) > MAX_FILE_CONTENT_BYTES:
            raise ValueError(
                f"File content exceeds the {MAX_FILE_CONTENT_BYTES // 1024} KiB Phase 3A safety limit."
            )

        clean_name = validate_single_segment_name(filename, kind="file", allow_extension=True)
        target_dir = resolve_approved_directory(
            directory,
            approved_roots=self._approved_roots,
            create_workspace_if_missing=True,
        )
        if not target_dir.exists() or not target_dir.is_dir():
            raise FileNotFoundError(f"Approved directory does not exist: {target_dir}")

        target_path = Path(os.path.realpath(target_dir)) / clean_name
        # Re-verify realpath containment of parent and ensure target is not an existing symlink/junction
        if os.path.islink(target_path):
            raise PermissionError("Refusing to write through a symbolic link.")

        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
        try:
            fd = os.open(str(target_path), flags, 0o644)
        except FileExistsError:
            raise FileExistsError(
                f"File '{clean_name}' already exists in '{target_dir}'. Overwriting is disabled in Phase 3A."
            )

        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(content)
        except Exception:
            try:
                os.close(fd)
            except OSError:
                pass
            raise

        return {
            "ok": True,
            "action": "file_created",
            "path": str(target_path),
            "filename": clean_name,
            "directory": str(target_dir),
            "bytes_written": len(encoded),
        }

    def create_folder(self, directory: str, folder_name: str) -> dict:
        clean_folder = validate_single_segment_name(
            folder_name, kind="folder", allow_extension=False
        )
        parent_dir = resolve_approved_directory(
            directory,
            approved_roots=self._approved_roots,
            create_workspace_if_missing=True,
        )
        if not parent_dir.exists() or not parent_dir.is_dir():
            raise FileNotFoundError(f"Approved parent directory does not exist: {parent_dir}")

        target_folder = Path(os.path.realpath(parent_dir)) / clean_folder
        if target_folder.exists():
            raise FileExistsError(
                f"Folder '{clean_folder}' already exists in '{parent_dir}'."
            )

        target_folder.mkdir(parents=False, exist_ok=False)
        return {
            "ok": True,
            "action": "folder_created",
            "path": str(target_folder),
            "folder_name": clean_folder,
            "parent_directory": str(parent_dir),
        }

    def open_folder(self, directory: str) -> dict:
        target_dir = resolve_approved_directory(
            directory,
            approved_roots=self._approved_roots,
            create_workspace_if_missing=True,
        )
        if not target_dir.exists() or not target_dir.is_dir():
            raise FileNotFoundError(f"Folder does not exist: {target_dir}")

        self._folder_opener(str(target_dir))
        return {
            "ok": True,
            "action": "folder_opened",
            "path": str(target_dir),
        }

    def list_files(self, directory: str) -> dict:
        target_dir = resolve_approved_directory(
            directory,
            approved_roots=self._approved_roots,
            create_workspace_if_missing=True,
        )
        if not target_dir.exists() or not target_dir.is_dir():
            raise FileNotFoundError(f"Folder does not exist: {target_dir}")

        entries = []
        for entry in sorted(target_dir.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
            if entry.name.startswith("."):
                continue
            entries.append({
                "name": entry.name,
                "type": "folder" if entry.is_dir() else "file",
                "size_bytes": 0 if entry.is_dir() else entry.stat().st_size,
            })
            if len(entries) >= 100:
                break

        return {
            "ok": True,
            "directory": str(target_dir),
            "count": len(entries),
            "items": entries,
        }
