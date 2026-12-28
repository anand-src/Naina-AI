"""Optional on-device multilingual ONNX semantic embedding engine (Phase 13.10).

Design & privacy guarantees:
- Never downloads any model silently. Downloads occur ONLY on explicit user action.
- Never uploads personal memories to remote embedding APIs.
- Supports explicit progress reporting, cancellation, retry, SHA-256 integrity checks,
  strictly offline model loading, and clean model removal.
- Never reports an optional model as active unless onnxruntime loads it AND a real
  inference probe succeeds returning a valid finite normalized vector.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
import threading
import time
import unicodedata
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import requests

try:
    import numpy as np  # type: ignore
except Exception:  # pragma: no cover
    np = None  # type: ignore

try:
    import onnxruntime as ort  # type: ignore
except Exception:  # pragma: no cover
    ort = None  # type: ignore


EMBEDDING_MODELS: Dict[str, dict] = {
    "multilingual-e5-small-int8": {
        "id": "multilingual-e5-small-int8",
        "name": "intfloat/multilingual-e5-small (INT8 ONNX, Opt-in)",
        "repo": "Xenova/multilingual-e5-small",
        "license": "MIT",
        "dim": 384,
        "disk_mb": 129,
        "ram_mb": 220,
        "recommended": True,
        "query_prefix": "query: ",
        "passage_prefix": "passage: ",
        "files": [
            {
                "rel": "config.json",
                "url": "https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/config.json",
                "size": 658,
                "sha256": None,
            },
            {
                "rel": "tokenizer.json",
                "url": "https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/tokenizer.json",
                "size": 17082730,
                "sha256": "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
            },
            {
                "rel": "onnx/model_int8.onnx",
                "url": "https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/onnx/model_int8.onnx",
                "size": 118054593,
                "sha256": "4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c",
            },
        ],
    },
    "paraphrase-multilingual-MiniLM-L12-v2-q8": {
        "id": "paraphrase-multilingual-MiniLM-L12-v2-q8",
        "name": "paraphrase-multilingual-MiniLM-L12-v2 (INT8 ONNX, Opt-in)",
        "repo": "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
        "license": "Apache-2.0",
        "dim": 384,
        "disk_mb": 129,
        "ram_mb": 240,
        "recommended": False,
        "query_prefix": "",
        "passage_prefix": "",
        "files": [
            {
                "rel": "config.json",
                "url": "https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/main/config.json",
                "size": 673,
                "sha256": None,
            },
            {
                "rel": "tokenizer.json",
                "url": "https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/main/tokenizer.json",
                "size": 17082913,
                "sha256": "b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441",
            },
            {
                "rel": "onnx/model_int8.onnx",
                "url": "https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/main/onnx/model_int8.onnx",
                "size": 118054609,
                "sha256": "d6ea442ff6a891daefed7c83b2f596fc5dc66bf697e4d006236f64f34bbcf4c8",
            },
        ],
    },
}


def default_embedding_cache_dir() -> Path:
    appdata = os.environ.get("NAINA_EMBEDDING_MODELS_DIR") or os.environ.get("APPDATA")
    if os.environ.get("NAINA_EMBEDDING_MODELS_DIR"):
        return Path(os.environ["NAINA_EMBEDDING_MODELS_DIR"]).resolve()
    if appdata:
        return (Path(appdata) / "naina-voice" / "models" / "embeddings").resolve()
    return (Path.home() / ".naina-voice" / "models" / "embeddings").resolve()


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


class UnigramJsonTokenizer:
    """Pure-Python SentencePiece/Unigram tokenizer reading HuggingFace tokenizer.json."""

    def __init__(self, tokenizer_path: Path, max_length: int = 128) -> None:
        raw = json.loads(tokenizer_path.read_text(encoding="utf-8"))
        model = raw.get("model") or {}
        if model.get("type") != "Unigram":
            raise ValueError(f"Unsupported tokenizer type: {model.get('type')}")

        self.max_length = max_length
        self.cls_id = 0
        self.pad_id = 1
        self.sep_id = 2
        self.unk_id = int(model.get("unk_id", 3))

        for tok in raw.get("added_tokens") or []:
            content = tok.get("content")
            tid = tok.get("id")
            if isinstance(tid, int):
                if content == "<s>":
                    self.cls_id = tid
                elif content == "<pad>":
                    self.pad_id = tid
                elif content == "</s>":
                    self.sep_id = tid
                elif content == "<unk>":
                    self.unk_id = tid

        vocab_list = model.get("vocab") or []
        self.pieces: Dict[str, Tuple[int, float]] = {}
        self.max_piece_len = 1
        for idx, entry in enumerate(vocab_list):
            if not isinstance(entry, (list, tuple)) or len(entry) < 2:
                continue
            piece = str(entry[0])
            score = float(entry[1])
            self.pieces[piece] = (idx, score)
            if len(piece) > self.max_piece_len:
                self.max_piece_len = len(piece)

    def _normalize_metaspace(self, text: str) -> str:
        cleaned = unicodedata.normalize("NFKC", str(text or "")).strip()
        if not cleaned:
            return ""
        parts = cleaned.split()
        return "\u2581" + "\u2581".join(parts)

    def _viterbi_encode(self, norm_text: str) -> List[int]:
        n = len(norm_text)
        if n == 0:
            return []
        neg_inf = -1e18
        best_score = [neg_inf] * (n + 1)
        best_prev: List[Tuple[int, int]] = [(0, self.unk_id)] * (n + 1)
        best_score[0] = 0.0

        for i in range(n):
            if best_score[i] <= neg_inf / 2:
                continue
            matched = False
            upper = min(n, i + self.max_piece_len)
            for j in range(i + 1, upper + 1):
                sub = norm_text[i:j]
                hit = self.pieces.get(sub)
                if hit is not None:
                    matched = True
                    tid, score = hit
                    cand = best_score[i] + score
                    if cand > best_score[j]:
                        best_score[j] = cand
                        best_prev[j] = (i, tid)
            if not matched:
                cand = best_score[i] - 25.0
                if cand > best_score[i + 1]:
                    best_score[i + 1] = cand
                    best_prev[i + 1] = (i, self.unk_id)

        ids: List[int] = []
        pos = n
        while pos > 0:
            prev_pos, tid = best_prev[pos]
            ids.append(tid)
            pos = prev_pos
        ids.reverse()
        return ids

    def encode_batch(self, texts: List[str]) -> Tuple[List[List[int]], List[List[int]]]:
        encoded: List[List[int]] = []
        max_len = 0
        cap = max(8, self.max_length - 2)
        for text in texts:
            norm = self._normalize_metaspace(text)
            toks = self._viterbi_encode(norm)[:cap]
            seq = [self.cls_id] + toks + [self.sep_id]
            encoded.append(seq)
            if len(seq) > max_len:
                max_len = len(seq)

        input_ids: List[List[int]] = []
        attention_mask: List[List[int]] = []
        for seq in encoded:
            pad_count = max_len - len(seq)
            input_ids.append(seq + [self.pad_id] * pad_count)
            attention_mask.append([1] * len(seq) + [0] * pad_count)
        return input_ids, attention_mask


class SemanticEmbedderManager:
    """Manages optional local ONNX embedding downloads, verification, offline loading & inference."""

    def __init__(
        self,
        models_dir: Optional[Path] = None,
        session_factory: Optional[Callable[[str], Any]] = None,
        http_get_fn: Optional[Callable[..., Any]] = None,
    ) -> None:
        self.models_dir = Path(models_dir) if models_dir else default_embedding_cache_dir()
        self._session_factory = session_factory
        self._http_get = http_get_fn or requests.get
        self._lock = threading.Lock()
        self._download_lock = threading.Lock()
        self._cancel_event: Optional[threading.Event] = None
        self._download_state: Dict[str, Any] = {
            "active": False,
            "model_id": None,
            "status": "idle",
            "bytes_downloaded": 0,
            "total_bytes": 0,
            "percent": 0,
            "error": None,
        }
        self._loaded_model_id: Optional[str] = None
        self._session: Any = None
        self._tokenizer: Any = None
        self._verified: bool = False
        self._last_error: Optional[str] = None

    @staticmethod
    def runtime_available() -> bool:
        return ort is not None and np is not None

    def _model_dir(self, model_id: str) -> Path:
        if model_id not in EMBEDDING_MODELS:
            raise ValueError(f"Unknown embedding model '{model_id}'.")
        return self.models_dir / model_id

    def verify_model_files(self, model_id: str) -> dict:
        if model_id not in EMBEDDING_MODELS:
            return {"ok": False, "installed": False, "verified": False, "error": f"Unknown model '{model_id}'."}
        meta = EMBEDDING_MODELS[model_id]
        mdir = self._model_dir(model_id)
        if not mdir.exists():
            return {"ok": False, "installed": False, "verified": False, "error": "Model not downloaded."}
        for fspec in meta["files"]:
            fpath = mdir / fspec["rel"]
            if not fpath.is_file():
                return {
                    "ok": False,
                    "installed": False,
                    "verified": False,
                    "error": f"Missing file: {fspec['rel']}",
                }
            expected_size = fspec.get("size")
            if isinstance(expected_size, int) and expected_size > 0:
                actual_size = fpath.stat().st_size
                if actual_size != expected_size:
                    return {
                        "ok": False,
                        "installed": True,
                        "verified": False,
                        "error": f"Size mismatch for {fspec['rel']} ({actual_size} != {expected_size})",
                    }
            expected_sha = fspec.get("sha256")
            if expected_sha:
                actual_sha = _sha256_file(fpath)
                if actual_sha.lower() != str(expected_sha).lower():
                    return {
                        "ok": False,
                        "installed": True,
                        "verified": False,
                        "error": f"SHA-256 checksum mismatch for {fspec['rel']}",
                    }
        return {"ok": True, "installed": True, "verified": True}

    def get_status(self) -> dict:
        models = []
        for mid, meta in EMBEDDING_MODELS.items():
            v = self.verify_model_files(mid)
            total_bytes = sum(int(f.get("size") or 0) for f in meta["files"])
            is_loaded = self._loaded_model_id == mid and self._session is not None and self._verified
            models.append({
                "id": mid,
                "name": meta["name"],
                "license": meta["license"],
                "dim": meta["dim"],
                "diskMb": meta["disk_mb"],
                "totalBytes": total_bytes,
                "ramMb": meta["ram_mb"],
                "recommended": meta["recommended"],
                "installed": bool(v.get("installed")),
                "integrityVerified": bool(v.get("verified")),
                "loaded": bool(is_loaded),
                "active": bool(is_loaded),
                "verifyError": v.get("error") if v.get("installed") and not v.get("verified") else None,
            })
        return {
            "ok": True,
            "runtimeAvailable": self.runtime_available() or self._session_factory is not None,
            "onnxruntimeVersion": getattr(ort, "__version__", None),
            "activeModelId": self._loaded_model_id if (self._session is not None and self._verified) else None,
            "verified": bool(self._verified and self._session is not None),
            "lastError": self._last_error,
            "download": dict(self._download_state),
            "models": models,
        }

    def cancel_download(self) -> dict:
        ev = self._cancel_event
        if ev is not None:
            ev.set()
            return {"ok": True, "cancelled": True}
        return {"ok": True, "cancelled": False}

    def download_model(self, model_id: str) -> dict:
        if model_id not in EMBEDDING_MODELS:
            return {"ok": False, "status": "unknown_model", "error": f"Unsupported model '{model_id}'."}
        if not self._download_lock.acquire(blocking=False):
            return {"ok": False, "status": "already_downloading", "error": "Another model download is already running."}

        meta = EMBEDDING_MODELS[model_id]
        mdir = self._model_dir(model_id)
        total_bytes = sum(int(f.get("size") or 0) for f in meta["files"])
        cancel_ev = threading.Event()
        self._cancel_event = cancel_ev
        self._download_state = {
            "active": True,
            "model_id": model_id,
            "status": "downloading",
            "bytes_downloaded": 0,
            "total_bytes": total_bytes,
            "percent": 0,
            "error": None,
        }

        downloaded_so_far = 0
        temp_paths: List[Path] = []
        try:
            mdir.mkdir(parents=True, exist_ok=True)
            for fspec in meta["files"]:
                dest = mdir / fspec["rel"]
                dest.parent.mkdir(parents=True, exist_ok=True)
                part = dest.with_suffix(dest.suffix + ".part")
                temp_paths.append(part)

                # Skip re-download if existing file already passes exact size + sha256
                if dest.is_file():
                    size_ok = not fspec.get("size") or dest.stat().st_size == fspec["size"]
                    sha_ok = not fspec.get("sha256") or _sha256_file(dest).lower() == str(fspec["sha256"]).lower()
                    if size_ok and sha_ok:
                        downloaded_so_far += dest.stat().st_size
                        self._download_state["bytes_downloaded"] = downloaded_so_far
                        self._download_state["percent"] = (
                            min(100, int((downloaded_so_far / max(1, total_bytes)) * 100))
                        )
                        continue

                resp = self._http_get(
                    fspec["url"],
                    stream=True,
                    timeout=(10, 30),
                    headers={"User-Agent": "NainaAI-LocalModelDownloader/0.1.20"},
                )
                if getattr(resp, "status_code", 500) >= 400:
                    raise RuntimeError(f"Download failed for {fspec['rel']} (HTTP {resp.status_code}).")

                h = hashlib.sha256()
                file_bytes = 0
                with part.open("wb") as out:
                    for chunk in resp.iter_content(chunk_size=131072):
                        if cancel_ev.is_set():
                            raise InterruptedError("Download cancelled by user.")
                        if not chunk:
                            continue
                        out.write(chunk)
                        h.update(chunk)
                        file_bytes += len(chunk)
                        cur_total = downloaded_so_far + file_bytes
                        self._download_state["bytes_downloaded"] = cur_total
                        self._download_state["percent"] = min(
                            99, int((cur_total / max(1, total_bytes)) * 100)
                        )

                expected_size = fspec.get("size")
                if isinstance(expected_size, int) and expected_size > 0 and file_bytes != expected_size:
                    raise ValueError(
                        f"Integrity check failed: {fspec['rel']} size {file_bytes} != {expected_size}"
                    )
                expected_sha = fspec.get("sha256")
                if expected_sha and h.hexdigest().lower() != str(expected_sha).lower():
                    raise ValueError(f"Integrity check failed: SHA-256 mismatch for {fspec['rel']}")

                part.replace(dest)
                downloaded_so_far += file_bytes

            verify = self.verify_model_files(model_id)
            if not verify.get("ok"):
                raise ValueError(verify.get("error") or "Model integrity verification failed.")

            self._download_state = {
                "active": False,
                "model_id": model_id,
                "status": "completed",
                "bytes_downloaded": total_bytes,
                "total_bytes": total_bytes,
                "percent": 100,
                "error": None,
            }
            return {"ok": True, "status": "downloaded", "modelId": model_id, "verified": True}
        except InterruptedError as exc:
            for p in temp_paths:
                try:
                    if p.exists():
                        p.unlink()
                except OSError:
                    pass
            self._download_state = {
                "active": False,
                "model_id": model_id,
                "status": "cancelled",
                "bytes_downloaded": downloaded_so_far,
                "total_bytes": total_bytes,
                "percent": 0,
                "error": str(exc),
            }
            return {"ok": False, "status": "cancelled", "modelId": model_id, "error": str(exc)}
        except Exception as exc:
            for p in temp_paths:
                try:
                    if p.exists():
                        p.unlink()
                except OSError:
                    pass
            self._download_state = {
                "active": False,
                "model_id": model_id,
                "status": "failed",
                "bytes_downloaded": downloaded_so_far,
                "total_bytes": total_bytes,
                "percent": 0,
                "error": str(exc),
            }
            return {"ok": False, "status": "failed", "modelId": model_id, "error": str(exc)}
        finally:
            self._cancel_event = None
            self._download_lock.release()

    def unload_model(self) -> dict:
        with self._lock:
            self._session = None
            self._tokenizer = None
            self._loaded_model_id = None
            self._verified = False
            self._last_error = None
        return {"ok": True, "activeModelId": None}

    def remove_model(self, model_id: str) -> dict:
        if model_id not in EMBEDDING_MODELS:
            return {"ok": False, "error": f"Unknown model '{model_id}'."}
        if self._loaded_model_id == model_id:
            self.unload_model()
        mdir = self._model_dir(model_id)
        if mdir.exists():
            shutil.rmtree(mdir, ignore_errors=False)
        return {"ok": True, "removed": model_id, "status": self.get_status()}

    def load_model(self, model_id: str) -> dict:
        if model_id not in EMBEDDING_MODELS:
            return {"ok": False, "error": f"Unknown model '{model_id}'."}
        if not self.runtime_available() and self._session_factory is None:
            self._last_error = "ONNX Runtime (onnxruntime + numpy) is not installed."
            return {"ok": False, "error": self._last_error, "activeModelId": None}

        # Strictly offline verification before loading
        verify = self.verify_model_files(model_id)
        if not verify.get("ok"):
            self._last_error = verify.get("error") or "Model files missing or corrupted."
            return {"ok": False, "error": self._last_error, "activeModelId": None}

        mdir = self._model_dir(model_id)
        onnx_path = mdir / "onnx" / "model_int8.onnx"
        tok_path = mdir / "tokenizer.json"

        with self._lock:
            try:
                tokenizer = UnigramJsonTokenizer(tok_path, max_length=128)
                if self._session_factory is not None:
                    sess = self._session_factory(str(onnx_path))
                else:
                    opts = ort.SessionOptions()
                    opts.intra_op_num_threads = 2
                    opts.inter_op_num_threads = 1
                    sess = ort.InferenceSession(
                        str(onnx_path),
                        sess_options=opts,
                        providers=["CPUExecutionProvider"],
                    )

                self._tokenizer = tokenizer
                self._session = sess
                self._loaded_model_id = model_id
                self._verified = False

                # Real inference probe — NEVER mark active unless inference actually succeeds!
                probe = self._embed_locked(["Mera BCA session 2026 se 2029 tak hai."], kind="passage")
                expected_dim = EMBEDDING_MODELS[model_id]["dim"]
                if (
                    not probe
                    or len(probe[0]) != expected_dim
                    or not all(math.isfinite(x) for x in probe[0])
                    or sum(x * x for x in probe[0]) < 0.5
                ):
                    raise RuntimeError("ONNX inference probe returned invalid embedding vector.")

                self._verified = True
                self._last_error = None
                return {
                    "ok": True,
                    "activeModelId": model_id,
                    "verified": True,
                    "dim": expected_dim,
                    "offlineLoaded": True,
                }
            except Exception as exc:
                self._session = None
                self._tokenizer = None
                self._loaded_model_id = None
                self._verified = False
                self._last_error = str(exc)
                return {"ok": False, "error": self._last_error, "activeModelId": None, "verified": False}

    def _embed_locked(self, texts: List[str], kind: str = "passage") -> List[List[float]]:
        if self._session is None or self._tokenizer is None or not self._loaded_model_id:
            raise RuntimeError("No ONNX embedding model is loaded.")
        meta = EMBEDDING_MODELS[self._loaded_model_id]
        prefix = meta["query_prefix"] if kind == "query" else meta["passage_prefix"]
        prefixed = [f"{prefix}{t}" for t in texts]

        input_ids, attention_mask = self._tokenizer.encode_batch(prefixed)
        if np is None:
            raise RuntimeError("numpy is required for ONNX embedding inference.")

        ids_arr = np.asarray(input_ids, dtype=np.int64)
        mask_arr = np.asarray(attention_mask, dtype=np.int64)
        feed: Dict[str, Any] = {}
        input_names = [inp.name for inp in self._session.get_inputs()]
        if "input_ids" in input_names:
            feed["input_ids"] = ids_arr
        if "attention_mask" in input_names:
            feed["attention_mask"] = mask_arr
        if "token_type_ids" in input_names:
            feed["token_type_ids"] = np.zeros_like(ids_arr, dtype=np.int64)

        outputs = self._session.run(None, feed)
        token_embs = np.asarray(outputs[0], dtype=np.float32)
        if token_embs.ndim == 2:
            pooled = token_embs
        else:
            mask_f = mask_arr[..., None].astype(np.float32)
            summed = np.sum(token_embs * mask_f, axis=1)
            counts = np.clip(np.sum(mask_f, axis=1), 1e-9, None)
            pooled = summed / counts

        norms = np.linalg.norm(pooled, axis=1, keepdims=True)
        norms = np.clip(norms, 1e-12, None)
        normalized = pooled / norms
        return normalized.tolist()

    def embed_texts(self, texts: List[str], kind: str = "passage") -> dict:
        if not texts:
            return {"ok": True, "vectors": [], "modelId": self._loaded_model_id}
        if not self._verified or self._session is None:
            return {"ok": False, "error": "No verified ONNX embedding model is active.", "vectors": []}
        t0 = time.perf_counter()
        with self._lock:
            vecs = self._embed_locked([str(t) for t in texts], kind=kind)
        dt_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {
            "ok": True,
            "modelId": self._loaded_model_id,
            "dim": len(vecs[0]) if vecs else 0,
            "latencyMs": dt_ms,
            "vectors": vecs,
        }
