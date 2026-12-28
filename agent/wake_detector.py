"""Offline local wake-word detector using Vosk (Apache-2.0) for Phase 7.

Supports strictly limited grammars for:
  - "Hey Naina"  (vosk-model-small-en-in-0.4)
  - "सुनो नैना"   (vosk-model-small-hi-0.22)

Privacy guarantees:
  - 100% offline local CPU inference; zero network calls or API keys.
  - Zero disk persistence of audio, transcripts, or embeddings.
  - Bounded in-memory buffers reset immediately on trigger, suspend, or disable.
  - Grants zero PC Control or tool permissions.
"""

from __future__ import annotations

import base64
import importlib.util
import json
import os
import sys
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from .whisper_recognizer import WhisperCppRecognizer

SAMPLE_RATE = 16000
MAX_PCM_CHUNK_BYTES = 64000  # 2 seconds @ 16kHz 16-bit mono
PHRASE_WINDOW_SEC = 0.85

EN_MODEL_DIRNAME = "vosk-model-small-en-in-0.4"
HI_MODEL_DIRNAME = "vosk-model-small-hi-0.22"

SENSITIVITY_PROFILES: Dict[str, Dict[str, Any]] = {
    "low": {
        "min_avg_conf": 0.90,
        "en_distractors": [
            "hey maya", "hey anna", "hey there", "hi anna",
            "hello", "open", "what time", "how are",
        ],
        "hi_distractors": ["नमस्ते", "नहीं", "मेरा", "सुना", "नाना"],
    },
    "medium": {
        "min_avg_conf": 0.78,
        "en_distractors": ["hey maya", "hey anna", "hi", "hello", "open", "what time"],
        "hi_distractors": ["नमस्ते", "नहीं", "मेरा"],
    },
    "high": {
        "min_avg_conf": 0.62,
        "en_distractors": [],
        "hi_distractors": [],
    },
}


def resolve_vosk_models_root() -> Path:
    """Resolve Vosk model folder across dev workspace and packaged resources."""
    env_override = (os.environ.get("NAINA_VOSK_MODELS_DIR") or "").strip()
    if env_override:
        return Path(env_override)

    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        # Bundled under resources/agent/models/vosk or resources/models/vosk
        for cand in (
            exe_dir / "models" / "vosk",
            exe_dir.parent / "models" / "vosk",
        ):
            if cand.exists():
                return cand
        return exe_dir / "models" / "vosk"

    return Path(__file__).resolve().parent / "models" / "vosk"


def _to_c_safe_model_path(model_dir: Path) -> str:
    """Return an ASCII-safe path for libvosk.dll when running under non-ASCII Windows dirs."""
    raw = str(model_dir.resolve())
    if raw.isascii() or os.name != "nt":
        return raw
    try:
        import ctypes

        buf_len = max(1024, len(raw) * 2)
        buf = ctypes.create_unicode_buffer(buf_len)
        res = ctypes.windll.kernel32.GetShortPathNameW(raw, buf, buf_len)
        if 0 < res < buf_len and buf.value and buf.value.isascii():
            return buf.value
    except Exception:
        pass
    return raw


def is_vosk_installed() -> bool:
    return importlib.util.find_spec("vosk") is not None


def _match_adjacent_phrase(
    words: List[Dict[str, Any]],
    first_word: str,
    second_word: str,
    min_avg_conf: float,
) -> Optional[float]:
    if not words:
        return None
    for i in range(len(words) - 1):
        w1 = str(words[i].get("word", "")).strip().lower()
        w2 = str(words[i + 1].get("word", "")).strip().lower()
        if w1 == first_word and w2 == second_word:
            c1 = float(words[i].get("conf", 0.0))
            c2 = float(words[i + 1].get("conf", 0.0))
            avg_conf = (c1 + c2) / 2.0
            start_1 = float(words[i].get("start", 0.0))
            end_2 = float(words[i + 1].get("end", start_1))
            gap = end_2 - start_1
            if avg_conf >= min_avg_conf and (end_2 == 0.0 or gap <= 1.8):
                return round(avg_conf, 3)
    return None


def _match_text_only(text: str, phrase: str) -> bool:
    norm = " ".join(text.strip().lower().split())
    target = " ".join(phrase.strip().lower().split())
    return bool(norm) and f" {target} " in f" {norm} "


class OfflineWakeDetector:
    """Thread-safe lazy Vosk keyword spotter for 'Hey Naina' and 'सुनो नैना'."""

    def __init__(self, models_root: Optional[Path] = None) -> None:
        self._lock = threading.Lock()
        self._models_root = Path(models_root) if models_root else resolve_vosk_models_root()
        self._en_model: Any = None
        self._hi_model: Any = None
        self._en_rec: Any = None
        self._hi_rec: Any = None
        self._vosk_mod: Any = None

        self._enabled = False
        self._test_mode = False
        self._suspended = False
        self._generation = 0
        self._sensitivity = "medium"
        self._phrases = {"heyNaina": True, "sunoNaina": True}
        self._last_error: Optional[str] = None
        self._last_trigger_ts = 0.0
        self._cooldown_sec = 1.6

    def _model_paths(self) -> Dict[str, Path]:
        return {
            "en": self._models_root / EN_MODEL_DIRNAME,
            "hi": self._models_root / HI_MODEL_DIRNAME,
        }

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            paths = self._model_paths()
            installed = is_vosk_installed()
            en_present = (paths["en"] / "am" / "final.mdl").exists()
            hi_present = (paths["hi"] / "am" / "final.mdl").exists()
            available = installed and (en_present or hi_present)
            missing_reasons: List[str] = []
            if not installed:
                missing_reasons.append("vosk package is not installed")
            if not en_present:
                missing_reasons.append(f"missing {EN_MODEL_DIRNAME}")
            if not hi_present:
                missing_reasons.append(f"missing {HI_MODEL_DIRNAME}")
            return {
                "available": available,
                "engine": "vosk" if installed else "none",
                "engineVersion": "0.3.41" if installed else None,
                "license": "Apache-2.0",
                "modelsRoot": str(self._models_root),
                "enModelPresent": en_present,
                "hiModelPresent": hi_present,
                "loaded": self._en_model is not None or self._hi_model is not None,
                "enabled": self._enabled,
                "testMode": self._test_mode,
                "suspended": self._suspended,
                "generation": self._generation,
                "sensitivity": self._sensitivity,
                "phrases": dict(self._phrases),
                "missingReason": "; ".join(missing_reasons) if missing_reasons else None,
                "lastError": self._last_error,
                "sampleRate": SAMPLE_RATE,
            }

    def _ensure_vosk(self) -> Any:
        if self._vosk_mod is None:
            import vosk  # type: ignore
            vosk.SetLogLevel(-1)
            self._vosk_mod = vosk
        return self._vosk_mod

    def _build_recognizers_locked(self) -> None:
        vosk = self._ensure_vosk()
        paths = self._model_paths()
        profile = SENSITIVITY_PROFILES.get(self._sensitivity, SENSITIVITY_PROFILES["medium"])

        if self._phrases.get("heyNaina"):
            if not (paths["en"] / "am" / "final.mdl").exists():
                self._en_rec = None
            else:
                if self._en_model is None:
                    self._en_model = vosk.Model(_to_c_safe_model_path(paths["en"]))
                en_grammar = ["hey naina"] + list(profile["en_distractors"]) + ["[unk]"]
                self._en_rec = vosk.KaldiRecognizer(
                    self._en_model, SAMPLE_RATE, json.dumps(en_grammar, ensure_ascii=False)
                )
                self._en_rec.SetWords(True)
        else:
            self._en_rec = None

        if self._phrases.get("sunoNaina"):
            if not (paths["hi"] / "am" / "final.mdl").exists():
                self._hi_rec = None
            else:
                if self._hi_model is None:
                    self._hi_model = vosk.Model(_to_c_safe_model_path(paths["hi"]))
                hi_grammar = ["सुनो नैना"] + list(profile["hi_distractors"]) + ["[unk]"]
                self._hi_rec = vosk.KaldiRecognizer(
                    self._hi_model, SAMPLE_RATE, json.dumps(hi_grammar, ensure_ascii=False)
                )
                self._hi_rec.SetWords(True)
        else:
            self._hi_rec = None

    def configure(self, opts: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            enabled = bool(opts.get("enabled", False))
            test_mode = bool(opts.get("testMode", False))
            suspended = bool(opts.get("suspended", False))
            generation = int(opts.get("generation", self._generation))
            sens = str(opts.get("sensitivity", self._sensitivity)).lower()
            if sens not in SENSITIVITY_PROFILES:
                sens = "medium"
            raw_phrases = opts.get("phrases")
            if isinstance(raw_phrases, dict):
                self._phrases = {
                    "heyNaina": bool(raw_phrases.get("heyNaina", True)),
                    "sunoNaina": bool(raw_phrases.get("sunoNaina", True)),
                }

            self._enabled = enabled
            self._test_mode = test_mode
            self._suspended = suspended
            self._generation = generation
            self._sensitivity = sens
            self._last_error = None

            if not enabled:
                self._en_rec = None
                self._hi_rec = None
                self._en_model = None
                self._hi_model = None
            else:
                if not is_vosk_installed():
                    self._enabled = False
                    self._last_error = "Offline wake-word engine (vosk) is not installed."
                    return {"ok": False, "error": self._last_error}
                try:
                    self._build_recognizers_locked()
                    if self._en_rec is None and self._hi_rec is None:
                        self._enabled = False
                        self._last_error = "No wake-word model files are available for the selected phrase(s)."
                        return {"ok": False, "error": self._last_error}
                except Exception as exc:
                    self._enabled = False
                    self._last_error = f"Failed to load offline wake-word models: {exc}"
                    return {"ok": False, "error": self._last_error}

        return {"ok": True, "status": self.get_status()}

    def reset(self, generation: Optional[int] = None) -> Dict[str, Any]:
        with self._lock:
            if generation is not None and generation < self._generation:
                return {"ok": True, "stale": True}
            if self._en_rec is not None:
                self._en_rec.Reset()
            if self._hi_rec is not None:
                self._hi_rec.Reset()
            return {"ok": True}

    def disable(self, unload: bool = True) -> Dict[str, Any]:
        with self._lock:
            self._generation += 1
            self._enabled = False
            self._test_mode = False
            self._suspended = True
            self._en_rec = None
            self._hi_rec = None
            if unload:
                self._en_model = None
                self._hi_model = None
            return {"ok": True, "generation": self._generation}

    def force_invalidate_on_emergency(self) -> int:
        """Immediately invalidate wake listening upon global Ctrl+Alt+Shift+X."""
        with self._lock:
            self._generation += 1
            self._enabled = False
            self._suspended = True
            self._en_rec = None
            self._hi_rec = None
            return self._generation

    def feed_pcm_base64(self, pcm_base64: str, generation: Optional[int] = None) -> Optional[Dict[str, Any]]:
        if not isinstance(pcm_base64, str) or not pcm_base64:
            return None
        try:
            pcm_bytes = base64.b64decode(pcm_base64, validate=False)
        except Exception:
            return None
        return self.feed_pcm_bytes(pcm_bytes, generation=generation)

    def feed_pcm_bytes(
        self,
        pcm_bytes: bytes,
        generation: Optional[int] = None,
        finalize: bool = False,
    ) -> Optional[Dict[str, Any]]:
        if not pcm_bytes or len(pcm_bytes) > MAX_PCM_CHUNK_BYTES:
            return None

        with self._lock:
            if not self._enabled or self._suspended:
                return None
            if generation is not None and generation != self._generation:
                return None

            now = time.monotonic()
            if (now - self._last_trigger_ts) < self._cooldown_sec:
                return None

            profile = SENSITIVITY_PROFILES.get(self._sensitivity, SENSITIVITY_PROFILES["medium"])
            min_conf = float(profile["min_avg_conf"])

            match: Optional[Dict[str, Any]] = None

            if self._en_rec is not None and self._phrases.get("heyNaina"):
                res_json = None
                if self._en_rec.AcceptWaveform(pcm_bytes):
                    res_json = json.loads(self._en_rec.Result())
                elif finalize:
                    res_json = json.loads(self._en_rec.FinalResult())
                if res_json:
                    words = res_json.get("result") or []
                    conf = _match_adjacent_phrase(words, "hey", "naina", min_conf)
                    if conf is not None:
                        match = {
                            "phrase": "hey_naina",
                            "label": "Hey Naina",
                            "confidence": conf,
                            "generation": self._generation,
                            "testMode": self._test_mode,
                        }
                    elif not words and _match_text_only(res_json.get("text", ""), "hey naina") and min_conf <= 0.78:
                        match = {
                            "phrase": "hey_naina",
                            "label": "Hey Naina",
                            "confidence": 0.78,
                            "generation": self._generation,
                            "testMode": self._test_mode,
                        }

            if match is None and self._hi_rec is not None and self._phrases.get("sunoNaina"):
                res_json = None
                if self._hi_rec.AcceptWaveform(pcm_bytes):
                    res_json = json.loads(self._hi_rec.Result())
                elif finalize:
                    res_json = json.loads(self._hi_rec.FinalResult())
                if res_json:
                    words = res_json.get("result") or []
                    conf = _match_adjacent_phrase(words, "सुनो", "नैना", min_conf)
                    if conf is not None:
                        match = {
                            "phrase": "suno_naina",
                            "label": "सुनो नैना",
                            "confidence": conf,
                            "generation": self._generation,
                            "testMode": self._test_mode,
                        }

            if match is not None:
                self._last_trigger_ts = now
                if self._en_rec is not None:
                    self._en_rec.Reset()
                if self._hi_rec is not None:
                    self._hi_rec.Reset()
                return match

            return None


OFFLINE_COMMAND_GRAMMAR_EN: Dict[str, dict] = {
    "open chrome": {"tool": "open_app", "args": {"app_name": "chrome"}},
    "open notepad": {"tool": "open_app", "args": {"app_name": "notepad"}},
    "open calculator": {"tool": "open_app", "args": {"app_name": "calculator"}},
    "open whatsapp": {"tool": "open_app", "args": {"app_name": "whatsapp"}},
    "open edge": {"tool": "open_app", "args": {"app_name": "edge"}},
    "close calculator": {"tool": "close_app", "args": {"app_name": "calculator"}},
    "close notepad": {"tool": "close_app", "args": {"app_name": "notepad"}},
    "volume up": {"tool": "increase_volume", "args": {"amount": 10}},
    "volume down": {"tool": "decrease_volume", "args": {"amount": 10}},
    "brightness up": {"tool": "increase_brightness", "args": {"amount": 10}},
    "brightness down": {"tool": "decrease_brightness", "args": {"amount": 10}},
    "mute speakers": {"tool": "mute_volume", "args": {}},
}

OFFLINE_COMMAND_GRAMMAR_HI: Dict[str, dict] = {
    "क्रोम खोलो": {"tool": "open_app", "args": {"app_name": "chrome"}},
    "नोटपैड खोलो": {"tool": "open_app", "args": {"app_name": "notepad"}},
    "कैलकुलेटर खोलो": {"tool": "open_app", "args": {"app_name": "calculator"}},
    "व्हाट्सएप खोलो": {"tool": "open_app", "args": {"app_name": "whatsapp"}},
    "वॉल्यूम बढ़ाओ": {"tool": "increase_volume", "args": {"amount": 10}},
    "वॉल्यूम कम करो": {"tool": "decrease_volume", "args": {"amount": 10}},
    "आवाज़ कम करो": {"tool": "decrease_volume", "args": {"amount": 10}},
}


class OfflineCommandRecognizer:
    """Lightweight offline Vosk command recovery fallback (strictly separate from wake word).

    - Reuses bundled `vosk-model-small-en-in-0.4` and `vosk-model-small-hi-0.22`.
    - Captures zero microphone streams itself (accepts buffered PCM frames only).
    - Grants zero execution authority; callers still gate through ToolManager + PermissionManager.
    """

    def __init__(
        self,
        models_root: Optional[Path] = None,
        min_confidence: float = 0.65,
        whisper_recognizer: Optional[WhisperCppRecognizer] = None,
    ) -> None:
        self.models_root = models_root or resolve_vosk_models_root()
        self.min_confidence = min_confidence
        self._lock = threading.Lock()
        self._en_model: Any = None
        self._hi_model: Any = None
        self._whisper = whisper_recognizer or WhisperCppRecognizer()

    def get_status(self) -> dict:
        en_ok = (self.models_root / EN_MODEL_DIRNAME / "am" / "final.mdl").is_file()
        hi_ok = (self.models_root / HI_MODEL_DIRNAME / "am" / "final.mdl").is_file()
        whisper_status = self._whisper.get_status()
        return {
            "available": (is_vosk_installed() and (en_ok or hi_ok)) or bool(whisper_status.get("available")),
            "voskAvailable": is_vosk_installed() and (en_ok or hi_ok),
            "enModelPresent": en_ok,
            "hiModelPresent": hi_ok,
            "whisper": whisper_status,
            "enCommandsCount": len(OFFLINE_COMMAND_GRAMMAR_EN),
            "hiCommandsCount": len(OFFLINE_COMMAND_GRAMMAR_HI),
            "separateFromWakeAuth": True,
        }

    def transcribe_command(
        self,
        pcm: bytes,
        language: str = "auto",
        cancel_event: Optional[threading.Event] = None,
        *,
        allow_whisper_recovery: bool = True,
    ) -> dict:
        """Decode a complete utterance using fast Vosk and optional whisper.cpp recovery."""
        if not pcm or len(pcm) > 256000 or len(pcm) % 2:
            return {"ok": False}

        import math
        import struct

        # 20 ms PCM frames; trim edge silence with padding. Do not discard any
        # later recognized segment, including a correction or negation.
        frame_bytes = 640
        voiced = []
        for offset in range(0, len(pcm), frame_bytes):
            chunk = pcm[offset:offset + frame_bytes]
            if len(chunk) < 2:
                continue
            samples = [sample for (sample,) in struct.iter_unpack("<h", chunk)]
            rms = math.sqrt(sum(sample * sample for sample in samples) / len(samples))
            if rms >= 115:
                voiced.append(offset)
        if len(voiced) < 6:
            return {"ok": True, "transcript": "", "engine": "none"}
        pcm = pcm[max(0, voiced[0] - 4800):voiced[-1] + 6400]

        candidates = []
        if is_vosk_installed():
            import vosk  # type: ignore

            vosk.SetLogLevel(-1)
            with self._lock:
                for code, dirname, attribute in (
                    ("en", EN_MODEL_DIRNAME, "_en_model"),
                    ("hi", HI_MODEL_DIRNAME, "_hi_model"),
                ):
                    if cancel_event is not None and cancel_event.is_set():
                        return {"ok": False}
                    if language in {"en", "hi"} and code != language:
                        continue
                    model_dir = self.models_root / dirname
                    if not (model_dir / "am" / "final.mdl").is_file():
                        continue
                    model = getattr(self, attribute)
                    if model is None:
                        model = vosk.Model(_to_c_safe_model_path(model_dir))
                        setattr(self, attribute, model)
                    recognizer = vosk.KaldiRecognizer(model, SAMPLE_RATE)
                    recognizer.SetWords(True)
                    results = []
                    for offset in range(0, len(pcm), 3200):
                        if cancel_event is not None and cancel_event.is_set():
                            return {"ok": False}
                        if recognizer.AcceptWaveform(pcm[offset:offset + 3200]):
                            results.append(json.loads(recognizer.Result()))
                    results.append(json.loads(recognizer.FinalResult()))
                    words = [word for result in results for word in result.get("result", [])]
                    if not words:
                        continue
                    confidence = sum(word["conf"] for word in words) / len(words)
                    min_word_conf = min(word["conf"] for word in words)
                    max_word_conf = max(word["conf"] for word in words)
                    if confidence >= self.min_confidence and min_word_conf >= 0.32 and max_word_conf >= 0.68:
                        candidates.append({
                            "transcript": " ".join(word["word"] for word in words),
                            "language": code,
                            "confidence": round(confidence, 3),
                            "engine": "vosk",
                        })
            candidates.sort(key=lambda c: c["confidence"], reverse=True)
            if candidates:
                return {"ok": True, **candidates[0]}

        if allow_whisper_recovery and self._whisper.is_available():
            w_res = self._whisper.transcribe_pcm(pcm, language=language, cancel_event=cancel_event)
            if w_res.get("ok") and w_res.get("transcript"):
                return {
                    "ok": True,
                    "transcript": w_res["transcript"],
                    "language": w_res.get("language", language),
                    "confidence": w_res.get("confidence", 0.85),
                    "engine": "whisper.cpp",
                    "model": w_res.get("model"),
                }

        if not is_vosk_installed() and not self._whisper.is_available():
            return {"ok": False}
        return {"ok": True, "transcript": "", "engine": "vosk"}

    def recognize_pcm(self, pcm_bytes: bytes) -> dict:
        if not pcm_bytes or len(pcm_bytes) > 640000:
            return {"ok": False, "matched": False, "reason": "invalid_audio_buffer"}
        if not is_vosk_installed():
            return {"ok": False, "matched": False, "reason": "vosk_unavailable"}

        import vosk  # type: ignore

        vosk.SetLogLevel(-1)
        best: Optional[dict] = None

        with self._lock:
            en_dir = self.models_root / EN_MODEL_DIRNAME
            if (en_dir / "am" / "final.mdl").is_file():
                if self._en_model is None:
                    self._en_model = vosk.Model(_to_c_safe_model_path(en_dir))
                grammar_en = json.dumps([*OFFLINE_COMMAND_GRAMMAR_EN.keys(), "[unk]"], ensure_ascii=False)
                rec = vosk.KaldiRecognizer(self._en_model, SAMPLE_RATE, grammar_en)
                rec.SetWords(True)
                rec.AcceptWaveform(pcm_bytes)
                res = json.loads(rec.FinalResult())
                text = str(res.get("text") or "").strip().lower()
                words = res.get("result") or []
                if text in OFFLINE_COMMAND_GRAMMAR_EN:
                    conf = sum(float(w.get("conf", 0.0)) for w in words) / max(1, len(words)) if words else 0.72
                    if conf >= self.min_confidence:
                        spec = OFFLINE_COMMAND_GRAMMAR_EN[text]
                        best = {
                            "ok": True,
                            "matched": True,
                            "language": "en",
                            "transcript": text,
                            "confidence": round(conf, 3),
                            "tool": spec["tool"],
                            "args": dict(spec["args"]),
                            "source": "offline_vosk_command",
                        }

            if best is None:
                hi_dir = self.models_root / HI_MODEL_DIRNAME
                if (hi_dir / "am" / "final.mdl").is_file():
                    if self._hi_model is None:
                        self._hi_model = vosk.Model(_to_c_safe_model_path(hi_dir))
                    grammar_hi = json.dumps([*OFFLINE_COMMAND_GRAMMAR_HI.keys(), "[unk]"], ensure_ascii=False)
                    rec = vosk.KaldiRecognizer(self._hi_model, SAMPLE_RATE, grammar_hi)
                    rec.SetWords(True)
                    rec.AcceptWaveform(pcm_bytes)
                    res = json.loads(rec.FinalResult())
                    text = str(res.get("text") or "").strip()
                    words = res.get("result") or []
                    if text in OFFLINE_COMMAND_GRAMMAR_HI:
                        conf = sum(float(w.get("conf", 0.0)) for w in words) / max(1, len(words)) if words else 0.72
                        if conf >= self.min_confidence:
                            spec = OFFLINE_COMMAND_GRAMMAR_HI[text]
                            best = {
                                "ok": True,
                                "matched": True,
                                "language": "hi",
                                "transcript": text,
                                "confidence": round(conf, 3),
                                "tool": spec["tool"],
                                "args": dict(spec["args"]),
                                "source": "offline_vosk_command",
                            }

        if best is not None:
            return best
        return {"ok": True, "matched": False, "reason": "no_confident_command"}
