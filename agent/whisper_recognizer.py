"""Optional Whisper.cpp offline multilingual recognizer for Phase 15.1.

Design & Licensing:
- Evaluates/wraps official ggml-org/whisper.cpp (MIT License) CLI (`whisper-cli.exe`).
- Never bundles heavy models by default when unavailable; discovers optional verified
  binary & GGML weights (`ggml-tiny.bin`, `ggml-base.bin`, `ggml-small*.bin`) across:
  1. `NAINA_WHISPER_DIR` environment override
  2. Packaged `resources/whisper/`
  3. `%LOCALAPPDATA%/NainaAI/whisper/`
- Used selectively for free-form speech and low-confidence Hinglish/noisy recovery;
  routine clear commands stay fast on Vosk.
- Zero persistent disk retention of user audio (uses ephemeral temp WAV deleted immediately).
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional

SAMPLE_RATE = 16000
PREFERRED_MODELS = (
    "ggml-base.bin",
    "ggml-small-q5_1.bin",
    "ggml-small.bin",
    "ggml-tiny.bin",
)


def resolve_whisper_search_dirs() -> List[Path]:
    dirs: List[Path] = []
    env_dir = (os.environ.get("NAINA_WHISPER_DIR") or "").strip()
    if env_dir:
        dirs.append(Path(env_dir))
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        dirs.append(exe_dir.parent / "whisper")
        dirs.append(exe_dir / "whisper")
    local_app = (os.environ.get("LOCALAPPDATA") or "").strip()
    if local_app:
        dirs.append(Path(local_app) / "NainaAI" / "whisper")
    dirs.append(Path(__file__).resolve().parent / "models" / "whisper")
    return dirs


class WhisperCppRecognizer:
    """Optional MIT-licensed whisper.cpp wrapper with bounded CPU threads and zero audio retention."""

    def __init__(
        self,
        executable: Optional[Path] = None,
        model_path: Optional[Path] = None,
        threads: Optional[int] = None,
    ) -> None:
        self._lock = threading.Lock()
        self._explicit_exe = Path(executable) if executable else None
        self._explicit_model = Path(model_path) if model_path else None
        cpu_count = os.cpu_count() or 4
        self._threads = threads or max(1, min(4, cpu_count - 2))

    def _discover(self) -> tuple[Optional[Path], Optional[Path]]:
        exe = self._explicit_exe if (self._explicit_exe and self._explicit_exe.is_file()) else None
        model = self._explicit_model if (self._explicit_model and self._explicit_model.is_file()) else None

        for base in resolve_whisper_search_dirs():
            if exe is None:
                for cand_name in ("whisper-cli.exe", "main.exe", "whisper-cli"):
                    for cand in (base / cand_name, base / "Release" / cand_name):
                        if cand.is_file():
                            exe = cand
                            break
                    if exe is not None:
                        break
            if model is None:
                for model_name in PREFERRED_MODELS:
                    cand_m = base / model_name
                    if cand_m.is_file() and cand_m.stat().st_size > 1_000_000:
                        model = cand_m
                        break

        if exe is None:
            which_cli = shutil.which("whisper-cli.exe") or shutil.which("whisper-cli")
            if which_cli:
                exe = Path(which_cli)
        return exe, model

    def is_available(self) -> bool:
        exe, model = self._discover()
        return exe is not None and model is not None

    def get_status(self) -> Dict[str, Any]:
        exe, model = self._discover()
        return {
            "available": exe is not None and model is not None,
            "engine": "whisper.cpp",
            "license": "MIT",
            "executableFound": exe is not None,
            "executablePath": str(exe) if exe else None,
            "modelFound": model is not None,
            "modelName": model.name if model else None,
            "modelSizeBytes": model.stat().st_size if (model and model.is_file()) else 0,
            "threads": self._threads,
        }

    def transcribe_pcm(
        self,
        pcm_bytes: bytes,
        language: str = "auto",
        *,
        timeout_sec: float = 12.0,
        cancel_event: Optional[threading.Event] = None,
    ) -> dict:
        if not pcm_bytes or len(pcm_bytes) > 512_000 or len(pcm_bytes) % 2:
            return {"ok": False, "reason": "invalid_pcm"}

        exe, model = self._discover()
        if exe is None or model is None:
            return {"ok": False, "reason": "whisper_unavailable"}

        if cancel_event is not None and cancel_event.is_set():
            return {"ok": False, "reason": "cancelled"}

        lang_flag = "hi" if language == "hi" else ("en" if language == "en" else "auto")
        tmp_path: Optional[Path] = None
        started = time.perf_counter()

        with self._lock:
            try:
                fd, raw_path = tempfile.mkstemp(prefix="naina_wsp_", suffix=".wav")
                os.close(fd)
                tmp_path = Path(raw_path)
                with wave.open(str(tmp_path), "wb") as wf:
                    wf.setnchannels(1)
                    wf.setsampwidth(2)
                    wf.setframerate(SAMPLE_RATE)
                    wf.writeframes(pcm_bytes)

                cmd = [
                    str(exe),
                    "-m",
                    str(model),
                    "-f",
                    str(tmp_path),
                    "-l",
                    lang_flag,
                    "-t",
                    str(self._threads),
                    "-nt",
                    "-np",
                ]
                proc = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=timeout_sec,
                    cwd=str(exe.parent),
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                elapsed_ms = round((time.perf_counter() - started) * 1000)
                if proc.returncode != 0:
                    return {
                        "ok": False,
                        "engine": "whisper.cpp",
                        "latencyMs": elapsed_ms,
                        "reason": f"whisper_exit_{proc.returncode}",
                    }
                lines = [ln.strip() for ln in (proc.stdout or "").splitlines() if ln.strip()]
                transcript = " ".join(lines).strip()
                # Filter common Whisper hallucinated silence tags
                lower = transcript.lower()
                if lower in {"[blank_audio]", "(blank audio)", "[silence]", "(silence)", "you", "thank you."}:
                    transcript = ""
                return {
                    "ok": True,
                    "engine": "whisper.cpp",
                    "model": model.name,
                    "transcript": transcript,
                    "language": lang_flag,
                    "confidence": 0.85 if transcript else 0.0,
                    "latencyMs": elapsed_ms,
                }
            except subprocess.TimeoutExpired:
                return {"ok": False, "engine": "whisper.cpp", "reason": "whisper_timeout"}
            except Exception as exc:
                return {"ok": False, "engine": "whisper.cpp", "reason": str(exc)}
            finally:
                if tmp_path is not None:
                    try:
                        tmp_path.unlink(missing_ok=True)
                    except OSError:
                        pass
