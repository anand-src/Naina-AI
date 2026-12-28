"""Phase 10 / 10.1 safe one-shot smart clipboard text tools, local Pillow/PDF image tools & offline OCR.

Privacy & Safety:
- Zero background clipboard polling or auto-upload.
- Detects likely secrets (API keys, passwords, tokens, OTPs, private keys) and redacts.
- Image ops ALWAYS preserve originals and refuse silent overwrites.
- Validates generated images & PDFs by reopening them.
- Reports target size attainment honestly when constraints prevent meeting target KB.
- Runs strictly offline OCR (Windows.Media.Ocr or local Tesseract); reports missing engines/languages honestly.
"""

from __future__ import annotations

import base64
import io
import json
import re
import threading
from pathlib import Path
from typing import List, Optional

from .file_ops_engine import FileOpsEngine
from .ocr_engine import LocalOcrEngine

MAX_IMAGE_DIM = 8192
MAX_IMAGE_PIXELS = 40_000_000
MAX_CLIPBOARD_CHARS = 50_000
SUPPORTED_IMAGE_EXTS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".bmp"})

SECRET_PATTERNS = [
    ("google_api_key", re.compile(r"AIza[0-9A-Za-z\-_]{20,}")),
    ("openai_or_bearer_key", re.compile(r"\bsk-[A-Za-z0-9\-_]{16,}")),
    ("private_key_block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("password_assignment", re.compile(r'(?i)\b(?:password|passwd|pwd|secret|token|otp)["\']?\s*[:=]\s*["\']?[^\s"\',}]{4,}["\']?')),
]


def detect_sensitive_text(text: str) -> List[str]:
    hits = []
    for label, pat in SECRET_PATTERNS:
        if pat.search(text or ""):
            hits.append(label)
    return hits


def redact_sensitive_text(text: str) -> str:
    out = text
    for _, pat in SECRET_PATTERNS:
        out = pat.sub("[REDACTED]", out)
    return out


class ClipboardTextTools:
    """Explicit one-shot local text actions (never polls OS clipboard automatically)."""

    def run_action(self, text: str, action: str) -> dict:
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Selected text is empty.")
        if len(text) > MAX_CLIPBOARD_CHARS:
            raise ValueError("Text exceeds 50,000 character local safety bound.")
        act = str(action or "").strip().lower()
        sensitive = detect_sensitive_text(text)

        if act == "validate_json":
            try:
                parsed = json.loads(text)
                return {
                    "ok": True,
                    "action": act,
                    "valid": True,
                    "kind": type(parsed).__name__,
                    "contains_sensitive_data": bool(sensitive),
                    "sensitive_kinds": sensitive,
                    "local_only": True,
                    "cloud_upload": False,
                }
            except json.JSONDecodeError as exc:
                return {
                    "ok": True,
                    "action": act,
                    "valid": False,
                    "error": f"Invalid JSON at line {exc.lineno}, column {exc.colno}: {exc.msg}",
                    "contains_sensitive_data": bool(sensitive),
                    "sensitive_kinds": sensitive,
                    "local_only": True,
                    "cloud_upload": False,
                }

        if act == "format_json":
            try:
                parsed = json.loads(text)
            except json.JSONDecodeError as exc:
                return {
                    "ok": False,
                    "action": act,
                    "error": f"Cannot format invalid JSON (line {exc.lineno}, col {exc.colno}).",
                    "local_only": True,
                    "cloud_upload": False,
                }
            formatted = json.dumps(parsed, indent=2, ensure_ascii=False)
            return {
                "ok": True,
                "action": act,
                "result": redact_sensitive_text(formatted) if sensitive else formatted,
                "contains_sensitive_data": bool(sensitive),
                "sensitive_kinds": sensitive,
                "local_only": True,
                "cloud_upload": False,
            }

        if act == "summarize":
            safe = redact_sensitive_text(text) if sensitive else text
            lines = [ln.strip() for ln in safe.splitlines() if ln.strip()]
            words = safe.split()
            preview = " ".join(words[:45]) + ("..." if len(words) > 45 else "")
            return {
                "ok": True,
                "action": act,
                "line_count": len(lines),
                "word_count": len(words),
                "char_count": len(text),
                "result": preview,
                "contains_sensitive_data": bool(sensitive),
                "sensitive_kinds": sensitive,
                "local_only": True,
                "cloud_upload": False,
            }

        if act == "secret_check":
            return {
                "ok": True,
                "action": act,
                "contains_sensitive_data": bool(sensitive),
                "sensitive_kinds": sensitive,
                "redacted_preview": redact_sensitive_text(text[:500]),
                "local_only": True,
                "cloud_upload": False,
            }

        if act in ("explain", "translate"):
            return {
                "ok": False,
                "action": act,
                "status": "remote_consent_required",
                "local_only": False,
                "contains_sensitive_data": bool(sensitive),
                "sensitive_kinds": sensitive,
                "error": (
                    "Full AI explanation/translation sends text to a remote model (Gemini). "
                    "It is disabled by default for privacy. Never send secrets or passwords."
                ),
            }

        raise ValueError(f"Unsupported local clipboard action: '{act}'.")


class ImageTools:
    """Safe local image processing, offline OCR & image-to-PDF engine preserving originals."""

    def __init__(self, file_engine: FileOpsEngine, ocr_engine: Optional[LocalOcrEngine] = None) -> None:
        self._files = file_engine
        self._ocr = ocr_engine or LocalOcrEngine()

    def get_ocr_status(self) -> dict:
        return self._ocr.get_status()

    def list_images(self, root_handle: str, grant_id: Optional[str] = None) -> dict:
        root = self._files._get_root(root_handle, expected_grant_id=grant_id)
        all_files, exceptions = self._files._iter_safe_files(root)
        images: List[dict] = []
        for rel, fp in all_files:
            if fp.suffix.lower() not in SUPPORTED_IMAGE_EXTS:
                continue
            try:
                st = fp.stat()
                img = self._open_bounded(fp)
                try:
                    w, h = img.size
                    fmt = str(img.format or fp.suffix.lstrip(".")).upper()
                finally:
                    img.close()
                images.append({
                    "rel_path": rel,
                    "name": fp.name,
                    "format": fmt,
                    "width": w,
                    "height": h,
                    "size_bytes": int(st.st_size),
                })
            except Exception as exc:
                exceptions.append({"rel_path": rel, "reason": str(exc)[:120]})
            if len(images) >= 100:
                break
        return {
            "ok": True,
            "action": "list_images",
            "count": len(images),
            "images": images,
            "exceptions": exceptions[:30],
        }

    def _open_bounded(self, img_path: Path):
        from PIL import Image  # type: ignore

        Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
        img = Image.open(str(img_path))
        img.load()
        w, h = img.size
        if w <= 0 or h <= 0 or w > MAX_IMAGE_DIM or h > MAX_IMAGE_DIM:
            img.close()
            raise ValueError(f"Image dimensions ({w}x{h}) exceed safety limit ({MAX_IMAGE_DIM}px).")
        return img

    def _make_preview_data_url(self, img, max_side: int = 360) -> str:
        thumb = img.copy()
        thumb.thumbnail((max_side, max_side))
        if thumb.mode in ("RGBA", "LA", "P"):
            thumb = thumb.convert("RGB")
        buf = io.BytesIO()
        thumb.save(buf, format="JPEG", quality=72)
        thumb.close()
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/jpeg;base64,{b64}"

    def process_image(
        self,
        root_handle: str,
        src_rel: str,
        action: str,
        out_rel: Optional[str] = None,
        options: Optional[dict] = None,
        cancel_event: Optional[threading.Event] = None,
        grant_id: Optional[str] = None,
    ) -> dict:
        root = self._files._get_root(root_handle, expected_grant_id=grant_id)
        src_p = self._files._resolve_inside(root, src_rel, must_exist=True)
        opts = options if isinstance(options, dict) else {}
        act = str(action or "").strip().lower()

        if act == "ocr":
            lang = str(opts.get("language") or "en")
            res = self._ocr.extract_text(src_p, language=lang, cancel_event=cancel_event)
            res["source"] = src_rel
            return res

        img = self._open_bounded(src_p)
        try:
            orig_w, orig_h = img.size
            orig_fmt = str(img.format or "").upper()
            orig_bytes = int(src_p.stat().st_size)

            if act == "inspect":
                include_preview = bool(opts.get("include_preview", True))
                return {
                    "ok": True,
                    "action": "inspect",
                    "source": src_rel,
                    "format": orig_fmt,
                    "width": orig_w,
                    "height": orig_h,
                    "size_bytes": orig_bytes,
                    **({"preview_data_url": self._make_preview_data_url(img)} if include_preview else {}),
                }

            if cancel_event and cancel_event.is_set():
                return {"ok": False, "status": "cancelled", "cancelled": True, "error": "Image operation cancelled."}

            if not out_rel:
                raise ValueError("out_rel destination path is required (originals are never overwritten).")
            dest_p = self._files._resolve_inside(root, out_rel, must_exist=False)
            if dest_p.exists():
                raise FileExistsError(f"Output '{out_rel}' already exists (silent overwrite disabled).")
            dest_p.parent.mkdir(parents=True, exist_ok=True)

            out_img = img
            save_fmt = dest_p.suffix.lstrip(".").upper()
            if save_fmt == "JPG":
                save_fmt = "JPEG"
            quality = max(25, min(95, int(opts.get("quality", 82))))
            target_bytes_raw = opts.get("target_bytes")
            target_bytes = int(target_bytes_raw) if target_bytes_raw is not None and int(target_bytes_raw) > 0 else None

            if act == "resize":
                tw = max(16, min(MAX_IMAGE_DIM, int(opts.get("width", orig_w))))
                th = max(16, min(MAX_IMAGE_DIM, int(opts.get("height", orig_h))))
                out_img = img.resize((tw, th))
            elif act == "crop":
                left = max(0, min(orig_w - 1, int(opts.get("left", 0))))
                top = max(0, min(orig_h - 1, int(opts.get("top", 0))))
                right = max(left + 1, min(orig_w, int(opts.get("right", orig_w))))
                bottom = max(top + 1, min(orig_h, int(opts.get("bottom", orig_h))))
                out_img = img.crop((left, top, right, bottom))
            elif act == "compress":
                if not save_fmt:
                    save_fmt = orig_fmt or "JPEG"
            elif act == "convert":
                if save_fmt not in ("PNG", "JPEG", "WEBP"):
                    raise ValueError("Supported conversion formats: PNG, JPEG, WEBP.")
            else:
                raise ValueError(f"Unsupported image action: '{act}'.")

            if save_fmt == "JPEG" and out_img.mode in ("RGBA", "LA", "P"):
                out_img = out_img.convert("RGB")

            used_quality = quality if save_fmt in ("JPEG", "WEBP") else None
            target_met: Optional[bool] = None
            target_note: Optional[str] = None

            if save_fmt in ("JPEG", "WEBP") and target_bytes is not None:
                best_buf: Optional[bytes] = None
                best_q = quality
                q = quality
                while q >= 25:
                    if cancel_event and cancel_event.is_set():
                        return {"ok": False, "status": "cancelled", "cancelled": True, "error": "Image operation cancelled."}
                    buf = io.BytesIO()
                    out_img.save(buf, format=save_fmt, quality=q)
                    data = buf.getvalue()
                    best_buf = data
                    best_q = q
                    if len(data) <= target_bytes:
                        break
                    q -= 10
                assert best_buf is not None
                dest_p.write_bytes(best_buf)
                used_quality = best_q
                target_met = len(best_buf) <= target_bytes
                if not target_met:
                    target_note = (
                        f"Could not reach target {target_bytes} bytes at minimum quality 25 "
                        f"(smallest result: {len(best_buf)} bytes)."
                    )
            else:
                save_kwargs = {"quality": quality} if save_fmt in ("JPEG", "WEBP") else {}
                out_img.save(str(dest_p), format=save_fmt, **save_kwargs)
                if target_bytes is not None:
                    actual_sz = int(dest_p.stat().st_size)
                    target_met = actual_sz <= target_bytes
                    if not target_met:
                        target_note = (
                            f"Target {target_bytes} bytes not attainable for lossless {save_fmt} "
                            f"(actual: {actual_sz} bytes). Try JPEG or WEBP."
                        )

            # Reopen output to verify integrity
            verify = self._open_bounded(dest_p)
            try:
                vw, vh = verify.size
                vfmt = str(verify.format or save_fmt).upper()
                preview_url = self._make_preview_data_url(verify) if bool(opts.get("include_preview", True)) else None
            finally:
                verify.close()

            out_bytes = int(dest_p.stat().st_size)
            return {
                "ok": True,
                "action": act,
                "original_preserved": True,
                "source": src_rel,
                "output": out_rel,
                "format": vfmt,
                "width": vw,
                "height": vh,
                "original_width": orig_w,
                "original_height": orig_h,
                "original_bytes": orig_bytes,
                "output_bytes": out_bytes,
                "quality_used": used_quality,
                **({"target_bytes": target_bytes, "target_met": target_met} if target_bytes is not None else {}),
                **({"target_note": target_note} if target_note else {}),
                **({"preview_data_url": preview_url} if preview_url else {}),
                "verified": True,
            }
        finally:
            img.close()

    def images_to_pdf(
        self,
        root_handle: str,
        src_rels: List[str],
        out_rel: str,
        cancel_event: Optional[threading.Event] = None,
        grant_id: Optional[str] = None,
    ) -> dict:
        if not isinstance(src_rels, list) or not src_rels:
            raise ValueError("At least one image is required.")
        if len(src_rels) > 50:
            raise ValueError("Maximum 50 images per PDF safety bound.")
        root = self._files._get_root(root_handle, expected_grant_id=grant_id)
        dest_p = self._files._resolve_inside(root, out_rel, must_exist=False)
        if dest_p.exists():
            raise FileExistsError(f"PDF '{out_rel}' already exists (silent overwrite disabled).")
        dest_p.parent.mkdir(parents=True, exist_ok=True)

        frames = []
        page_order: List[dict] = []
        try:
            for idx, rel in enumerate(src_rels, start=1):
                if cancel_event and cancel_event.is_set():
                    return {"ok": False, "status": "cancelled", "cancelled": True, "error": "PDF generation cancelled."}
                sp = self._files._resolve_inside(root, rel, must_exist=True)
                im = self._open_bounded(sp)
                rgb = im.convert("RGB")
                w, h = rgb.size
                im.close()
                frames.append(rgb)
                page_order.append({"page": idx, "source": rel, "width": w, "height": h})
            first, rest = frames[0], frames[1:]
            first.save(str(dest_p), format="PDF", save_all=True, append_images=rest)
        finally:
            for fr in frames:
                try:
                    fr.close()
                except Exception:
                    pass

        # Reopen PDF with pypdf to verify page count
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(str(dest_p))
        pages = len(reader.pages)
        return {
            "ok": pages == len(src_rels),
            "action": "images_to_pdf",
            "verified": pages == len(src_rels),
            "original_preserved": True,
            "page_count": pages,
            "page_order": page_order,
            "output": out_rel,
            "output_bytes": int(dest_p.stat().st_size),
        }
