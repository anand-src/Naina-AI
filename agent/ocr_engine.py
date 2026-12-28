"""Local offline OCR engine for Phase 10.1 (Windows.Media.Ocr + optional Tesseract).

Strict guarantees:
- 100% offline: ZERO cloud fallback, ZERO network calls, ZERO silent installs.
- Explicitly reports engine availability, version, and per-language support (en vs hi).
- Bounds image size, pixel count, execution timeout, and extracted text length.
- Supports cooperative cancellation by terminating the active OCR subprocess.
- Never fabricates text when an engine or language pack is missing.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

MAX_OCR_FILE_BYTES = 15 * 1024 * 1024  # 15 MiB
MAX_OCR_DIM = 8192
MAX_OCR_PIXELS = 40_000_000
MAX_OCR_OUTPUT_CHARS = 50_000
DEFAULT_OCR_TIMEOUT_SEC = 20.0

_LANG_MAP = {
    "en": {"win_prefixes": ("en-", "en"), "tess_codes": ("eng",)},
    "hi": {"win_prefixes": ("hi-", "hi"), "tess_codes": ("hin",)},
    "en+hi": {"win_prefixes": (), "tess_codes": ("eng+hin", "hin+eng")},
}

_PS_WINDOWS_OCR_LIST = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
$langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object {
  @{ tag = $_.LanguageTag; name = $_.DisplayName }
}
@{ langs = @($langs); maxDim = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension } | ConvertTo-Json -Compress
"""

_PS_WINDOWS_OCR_RUN = r"""
param([string]$ImgPath, [string]$LangTag)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function AwaitOp($op, $resultType) {
  $netTask = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $netTask.Wait() | Out-Null
  return $netTask.Result
}

$lang = New-Object Windows.Globalization.Language($LangTag)
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
if ($null -eq $engine) {
  throw "Windows OCR language unavailable: $LangTag"
}
$file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImgPath)) ([Windows.Storage.StorageFile])
$stream = AwaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
  $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = AwaitOp ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @($result.Lines | ForEach-Object { $_.Text })
  @{
    ok = $true
    language = $engine.RecognizerLanguage.LanguageTag
    text = ($lines -join "`n")
    lineCount = $lines.Count
  } | ConvertTo-Json -Compress
} finally {
  $stream.Dispose()
}
"""


def _run_cancellable(
    cmd: List[str],
    timeout_sec: float,
    cancel_event: Optional[threading.Event] = None,
    env: Optional[dict] = None,
) -> Tuple[int, str, str, bool, bool]:
    """Run subprocess with timeout & cooperative cancel. Returns (rc, stdout, stderr, cancelled, timed_out)."""
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=creationflags,
        env=env,
    )
    deadline = time.monotonic() + max(1.0, timeout_sec)
    cancelled = False
    timed_out = False

    while proc.poll() is None:
        if cancel_event and cancel_event.is_set():
            cancelled = True
            proc.kill()
            break
        if time.monotonic() >= deadline:
            timed_out = True
            proc.kill()
            break
        time.sleep(0.08)

    try:
        stdout, stderr = proc.communicate(timeout=3.0)
    except Exception:
        stdout, stderr = "", ""
    return proc.returncode if proc.returncode is not None else -1, stdout or "", stderr or "", cancelled, timed_out


class LocalOcrEngine:
    """Offline OCR manager supporting Windows.Media.Ocr and optional local Tesseract."""

    def __init__(
        self,
        tesseract_path_fn=None,
        enable_windows_ocr: Optional[bool] = None,
        timeout_sec: float = DEFAULT_OCR_TIMEOUT_SEC,
    ) -> None:
        self._tesseract_path_fn = tesseract_path_fn or (lambda: shutil.which("tesseract"))
        self._enable_windows_ocr = (os.name == "nt") if enable_windows_ocr is None else bool(enable_windows_ocr)
        self._timeout_sec = max(2.0, min(60.0, float(timeout_sec)))

    def _detect_tesseract(self) -> dict:
        exe = self._tesseract_path_fn()
        if not exe or not Path(str(exe)).exists():
            return {"available": False, "path": None, "version": None, "languages": []}
        exe_str = str(exe)
        version = None
        langs: List[str] = []
        rc_v, out_v, err_v, _, _ = _run_cancellable([exe_str, "--version"], timeout_sec=5.0)
        if rc_v == 0:
            first_line = (out_v or err_v).splitlines()[0].strip() if (out_v or err_v).splitlines() else ""
            version = first_line[:80] if first_line else "tesseract"
        rc_l, out_l, _err_l, _, _ = _run_cancellable([exe_str, "--list-langs"], timeout_sec=5.0)
        if rc_l == 0:
            for ln in out_l.splitlines():
                t = ln.strip()
                if not t or t.lower().startswith("list of available languages"):
                    continue
                langs.append(t)
        return {
            "available": True,
            "path": exe_str,
            "version": version,
            "languages": sorted(set(langs)),
        }

    def _detect_windows_ocr(self) -> dict:
        if not self._enable_windows_ocr or os.name != "nt":
            return {"available": False, "version": None, "languages": [], "max_dim": 0}
        ps_exe = shutil.which("powershell.exe") or "powershell.exe"
        rc, out, _err, _, _ = _run_cancellable(
            [ps_exe, "-NoProfile", "-NonInteractive", "-Command", _PS_WINDOWS_OCR_LIST],
            timeout_sec=8.0,
        )
        if rc != 0 or not out.strip():
            return {"available": False, "version": None, "languages": [], "max_dim": 0}
        try:
            data = json.loads(out.strip().splitlines()[-1])
            raw_langs = data.get("langs") or []
            tags = [str(item.get("tag") or "") for item in raw_langs if isinstance(item, dict) and item.get("tag")]
            return {
                "available": len(tags) > 0,
                "version": "Windows.Media.Ocr (built-in offline)",
                "languages": tags,
                "max_dim": int(data.get("maxDim") or 0),
            }
        except Exception:
            return {"available": False, "version": None, "languages": [], "max_dim": 0}

    def get_status(self) -> dict:
        tess = self._detect_tesseract()
        win = self._detect_windows_ocr()

        english_sources: List[str] = []
        hindi_sources: List[str] = []
        if any(tag.lower().startswith("en") for tag in win["languages"]):
            english_sources.append("windows_ocr")
        if "eng" in tess["languages"]:
            english_sources.append("tesseract")
        if any(tag.lower().startswith("hi") for tag in win["languages"]):
            hindi_sources.append("windows_ocr")
        if "hin" in tess["languages"]:
            hindi_sources.append("tesseract")

        available = bool(english_sources or hindi_sources or tess["available"] or win["available"])
        active_engine = (
            "tesseract"
            if tess["available"] and ("hin" in tess["languages"] or "eng" in tess["languages"])
            else ("windows_ocr" if win["available"] else ("tesseract" if tess["available"] else "none"))
        )

        missing_reasons: Dict[str, str] = {}
        setup_instructions: Dict[str, str] = {}
        if not available:
            missing_reasons["engine"] = "No offline OCR engine detected (neither Windows.Media.Ocr nor Tesseract is available)."
        if not english_sources:
            missing_reasons["en"] = "English OCR pack not installed ('en-US'/'en-GB' for Windows OCR or 'eng' for Tesseract)."
        if not hindi_sources:
            missing_reasons["hi"] = (
                "Hindi OCR language pack is not installed on this Windows PC "
                "(requires Windows Hindi OCR pack 'hi-IN' or local Tesseract 'hin' traineddata). "
                "No cloud fallback is used."
            )
            setup_instructions["hi"] = (
                "To enable offline Hindi OCR manually: open Windows Settings → Time & language → "
                "Language & region → Add a language → Hindi (Devanagari) with Optical Character Recognition, "
                "OR install Tesseract OCR with 'hin.traineddata'. Naina never installs OS packs automatically."
            )

        return {
            "ok": True,
            "available": available,
            "active_engine": active_engine,
            "cloud_upload": False,
            "engines": {
                "windows_ocr": win,
                "tesseract": tess,
            },
            "english_supported": bool(english_sources),
            "hindi_supported": bool(hindi_sources),
            "hindi_status": "ready" if hindi_sources else "blocked_missing_pack",
            "english_sources": english_sources,
            "hindi_sources": hindi_sources,
            "supported_languages": (
                (["en"] if english_sources else [])
                + (["hi"] if hindi_sources else [])
                + (["en+hi"] if ("eng" in tess["languages"] and "hin" in tess["languages"]) else [])
            ),
            "missing_reasons": missing_reasons,
            "setup_instructions": setup_instructions,
        }

    def _validate_image(self, image_path: Path) -> Tuple[int, int]:
        if not image_path.exists() or not image_path.is_file():
            raise FileNotFoundError(f"Image not found: '{image_path.name}'.")
        sz = int(image_path.stat().st_size)
        if sz > MAX_OCR_FILE_BYTES:
            raise ValueError(f"Image exceeds {MAX_OCR_FILE_BYTES // (1024 * 1024)} MiB OCR safety bound.")
        from PIL import Image  # type: ignore

        Image.MAX_IMAGE_PIXELS = MAX_OCR_PIXELS
        with Image.open(str(image_path)) as im:
            im.load()
            w, h = im.size
        if w <= 0 or h <= 0 or w > MAX_OCR_DIM or h > MAX_OCR_DIM:
            raise ValueError(f"Image dimensions ({w}x{h}) exceed OCR safety bound ({MAX_OCR_DIM}px).")
        return w, h

    def extract_text(
        self,
        image_path: Path,
        language: str = "en",
        cancel_event: Optional[threading.Event] = None,
    ) -> dict:
        lang_key = str(language or "en").strip().lower()
        if lang_key in ("en", "eng", "en-us", "en-gb", "english"):
            lang_key = "en"
        elif lang_key in ("hi", "hin", "hi-in", "hindi", "devanagari"):
            lang_key = "hi"
        elif lang_key in ("eng+hin", "hin+eng", "hi+en", "en+hi", "both"):
            lang_key = "en+hi"
        else:
            raise ValueError(f"Unsupported OCR language selection: '{language}'. Choose en, hi, or en+hi.")

        if cancel_event and cancel_event.is_set():
            return {"ok": False, "status": "cancelled", "cancelled": True, "error": "OCR cancelled before start.", "cloud_upload": False}

        status = self.get_status()
        if not status["available"]:
            return {
                "ok": False,
                "status": "ocr_engine_unavailable",
                "error": status["missing_reasons"].get("engine", "No offline OCR engine available."),
                "supported_languages": [],
                "cloud_upload": False,
            }

        tess = status["engines"]["tesseract"]
        win = status["engines"]["windows_ocr"]

        # Choose engine strictly offline with verified language support
        use_engine: Optional[str] = None
        chosen_lang_tag: Optional[str] = None

        if lang_key == "en+hi":
            if tess["available"] and "eng" in tess["languages"] and "hin" in tess["languages"]:
                use_engine = "tesseract"
                chosen_lang_tag = "eng+hin"
            else:
                return {
                    "ok": False,
                    "status": "ocr_language_unavailable",
                    "requested_language": "en+hi",
                    "error": "Combined English+Hindi offline OCR requires local Tesseract with both 'eng' and 'hin' traineddata packs. No cloud fallback used.",
                    "supported_languages": status["supported_languages"],
                    "cloud_upload": False,
                }
        elif lang_key == "hi":
            if tess["available"] and "hin" in tess["languages"]:
                use_engine = "tesseract"
                chosen_lang_tag = "hin"
            else:
                hi_win = next((t for t in win["languages"] if t.lower().startswith("hi")), None)
                if hi_win:
                    use_engine = "windows_ocr"
                    chosen_lang_tag = hi_win
        else:  # "en"
            en_win = next((t for t in win["languages"] if t.lower().startswith("en")), None)
            if en_win:
                use_engine = "windows_ocr"
                chosen_lang_tag = en_win
            elif tess["available"] and "eng" in tess["languages"]:
                use_engine = "tesseract"
                chosen_lang_tag = "eng"

        if not use_engine or not chosen_lang_tag:
            return {
                "ok": False,
                "status": "ocr_language_unavailable",
                "requested_language": lang_key,
                "error": status["missing_reasons"].get(lang_key, f"OCR language '{lang_key}' is not installed locally. No cloud fallback used."),
                "supported_languages": status["supported_languages"],
                "cloud_upload": False,
            }

        w, h = self._validate_image(image_path)
        t0 = time.monotonic()

        if use_engine == "windows_ocr":
            import tempfile

            ps_exe = shutil.which("powershell.exe") or "powershell.exe"
            with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False, encoding="utf-8") as tf:
                tf.write(_PS_WINDOWS_OCR_RUN)
                script_path = Path(tf.name)
            try:
                rc, out, err, cancelled, timed_out = _run_cancellable(
                    [
                        ps_exe,
                        "-NoProfile",
                        "-NonInteractive",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-File",
                        str(script_path),
                        "-ImgPath",
                        str(image_path),
                        "-LangTag",
                        chosen_lang_tag,
                    ],
                    timeout_sec=self._timeout_sec,
                    cancel_event=cancel_event,
                )
            finally:
                try:
                    script_path.unlink(missing_ok=True)
                except OSError:
                    pass

            if cancelled:
                return {"ok": False, "status": "cancelled", "cancelled": True, "engine": "windows_ocr", "error": "OCR cancelled.", "cloud_upload": False}
            if timed_out:
                return {"ok": False, "status": "timeout", "engine": "windows_ocr", "error": f"OCR timed out after {int(self._timeout_sec)}s.", "cloud_upload": False}
            if rc != 0 or not out.strip():
                return {"ok": False, "status": "ocr_failed", "engine": "windows_ocr", "error": (err.strip() or "Windows OCR returned no output.")[:300], "cloud_upload": False}
            try:
                payload = json.loads(out.strip().splitlines()[-1])
                raw_text = str(payload.get("text") or "")
            except Exception as exc:
                return {"ok": False, "status": "ocr_failed", "engine": "windows_ocr", "error": f"Failed to parse OCR output: {exc}", "cloud_upload": False}

            truncated = len(raw_text) > MAX_OCR_OUTPUT_CHARS
            final_text = raw_text[:MAX_OCR_OUTPUT_CHARS]
            return {
                "ok": True,
                "status": "completed",
                "engine": "windows_ocr",
                "engine_version": "Windows.Media.Ocr (built-in offline)",
                "language": chosen_lang_tag,
                "requested_language": lang_key,
                "width": w,
                "height": h,
                "text": final_text,
                "char_count": len(final_text),
                "truncated": truncated,
                "duration_ms": int((time.monotonic() - t0) * 1000),
                "cloud_upload": False,
            }

        # Tesseract path (strictly local subprocess, zero shell)
        env = dict(os.environ)
        env["OMP_THREAD_LIMIT"] = "2"
        rc, out, err, cancelled, timed_out = _run_cancellable(
            [str(tess["path"]), str(image_path), "stdout", "-l", chosen_lang_tag, "--oem", "1"],
            timeout_sec=self._timeout_sec,
            cancel_event=cancel_event,
            env=env,
        )
        if cancelled:
            return {"ok": False, "status": "cancelled", "cancelled": True, "engine": "tesseract", "error": "OCR cancelled.", "cloud_upload": False}
        if timed_out:
            return {"ok": False, "status": "timeout", "engine": "tesseract", "error": f"Tesseract OCR timed out after {int(self._timeout_sec)}s.", "cloud_upload": False}
        if rc != 0:
            return {"ok": False, "status": "ocr_failed", "engine": "tesseract", "error": (err.strip() or f"Tesseract exited with code {rc}")[:300], "cloud_upload": False}

        cleaned = re.sub(r"\r\n", "\n", out).strip()
        truncated = len(cleaned) > MAX_OCR_OUTPUT_CHARS
        final_text = cleaned[:MAX_OCR_OUTPUT_CHARS]
        return {
            "ok": True,
            "status": "completed",
            "engine": "tesseract",
            "engine_version": tess.get("version") or "tesseract",
            "language": chosen_lang_tag,
            "requested_language": lang_key,
            "width": w,
            "height": h,
            "text": final_text,
            "char_count": len(final_text),
            "truncated": truncated,
            "duration_ms": int((time.monotonic() - t0) * 1000),
            "cloud_upload": False,
        }
