"""Real offline Vosk wake-word detector tests (Phase 7).

Evidence classification:
  - Uses the REAL installed Vosk 0.3.41 engine and Apache-2.0 models
    (vosk-model-small-en-in-0.4 & vosk-model-small-hi-0.22).
  - Positive/negative audio fixtures are synthesized locally via Windows SAPI/OneCore
    (David, Zira, Heera-IN, Ravi-IN) â€” NOT recorded from a live human microphone.
"""

from __future__ import annotations

import pathlib
import unittest
import wave

from agent.wake_detector import OfflineWakeDetector

SCRATCH_WAV_DIR = pathlib.Path(__file__).parent / "fixtures" / "wake_wavs"
needs_models = unittest.skipUnless(OfflineWakeDetector().get_status()["available"], "Optional Vosk speech models absent in online build")


def _feed_wav(detector: OfflineWakeDetector, wav_path: pathlib.Path, generation: int = 1) -> dict | None:
    with wave.open(str(wav_path), "rb") as wf:
        pcm = wf.readframes(wf.getnframes())
    for i in range(0, len(pcm), 4000):
        hit = detector.feed_pcm_bytes(pcm[i : i + 4000], generation=generation)
        if hit is not None:
            return hit
    return detector.feed_pcm_bytes(b"\x00" * 3200, generation=generation, finalize=True)


class TestOfflineWakeDetector(unittest.TestCase):
    @needs_models
    def test_status_reports_both_models_present_and_disabled_by_default(self) -> None:
        det = OfflineWakeDetector()
        st = det.get_status()
        self.assertTrue(st["available"], f"Models should be available: {st}")
        self.assertTrue(st["enModelPresent"])
        self.assertTrue(st["hiModelPresent"])
        self.assertEqual(st["engine"], "vosk")
        self.assertEqual(st["license"], "Apache-2.0")
        self.assertFalse(st["enabled"])
        self.assertFalse(st["loaded"])

    def test_missing_models_directory_fails_gracefully_without_crashing(self) -> None:
        det = OfflineWakeDetector(models_root=pathlib.Path("nonexistent/vosk/dir"))
        st = det.get_status()
        self.assertFalse(st["available"])
        self.assertFalse(st["enModelPresent"])
        self.assertFalse(st["hiModelPresent"])
        res = det.configure({"enabled": True, "generation": 1})
        self.assertFalse(res["ok"])

    @needs_models
    def test_stale_generation_and_disabled_ignore_audio(self) -> None:
        det = OfflineWakeDetector()
        # Disabled -> always None
        self.assertIsNone(det.feed_pcm_bytes(b"\x00" * 4000, generation=1))
        cfg = det.configure({"enabled": True, "generation": 5, "sensitivity": "medium"})
        self.assertTrue(cfg["ok"])
        # Stale generation 4 must be ignored
        self.assertIsNone(det.feed_pcm_bytes(b"\x00" * 4000, generation=4))
        # Emergency stop invalidates generation and clears state
        new_gen = det.force_invalidate_on_emergency()
        self.assertGreater(new_gen, 5)
        self.assertFalse(det.get_status()["enabled"])
        self.assertIsNone(det.feed_pcm_bytes(b"\x00" * 4000, generation=5))
        det.disable(unload=True)

    @unittest.skipUnless(SCRATCH_WAV_DIR.exists(), "Synthesized WAV fixtures unavailable")
    def test_real_offline_detection_on_synthesized_wavs(self) -> None:
        det = OfflineWakeDetector()
        self.assertTrue(
            det.configure({
                "enabled": True,
                "generation": 1,
                "sensitivity": "high",
                "phrases": {"heyNaina": True, "sunoNaina": True},
            })["ok"]
        )
        det._cooldown_sec = 0.0  # Allow consecutive clip evaluation without sleeping

        en_pos = sorted(SCRATCH_WAV_DIR.glob("pos_hey_naina_*.wav"))
        hi_pos = sorted(SCRATCH_WAV_DIR.glob("pos_suno_naina_*.wav"))
        neg_unrelated = [
            SCRATCH_WAV_DIR / "neg_open_chrome.wav",
            SCRATCH_WAV_DIR / "neg_namaste.wav",
            SCRATCH_WAV_DIR / "neg_namaste_heera.wav",
            SCRATCH_WAV_DIR / "neg_namaste_ravi.wav",
            SCRATCH_WAV_DIR / "neg_hello_nisha.wav",
            SCRATCH_WAV_DIR / "neg_hey_maya.wav",
            SCRATCH_WAV_DIR / "neg_hi_anna.wav",
        ]

        en_hits = 0
        for wav_path in en_pos:
            det.reset(1)
            hit = _feed_wav(det, wav_path, generation=1)
            if hit and hit["phrase"] == "hey_naina":
                en_hits += 1

        hi_hits = 0
        for wav_path in hi_pos:
            det.reset(1)
            hit = _feed_wav(det, wav_path, generation=1)
            if hit and hit["phrase"] == "suno_naina":
                hi_hits += 1

        unrelated_false = 0
        for wav_path in neg_unrelated:
            if not wav_path.exists():
                continue
            det.reset(1)
            hit = _feed_wav(det, wav_path, generation=1)
            if hit is not None:
                unrelated_false += 1

        det.disable(unload=True)
        # Verify high recall on real synthesized English-IN/US and Hindi target phrases
        self.assertGreaterEqual(en_hits, len(en_pos) - 1, f"EN hits {en_hits}/{len(en_pos)}")
        self.assertEqual(hi_hits, len(hi_pos), f"HI hits {hi_hits}/{len(hi_pos)}")
        self.assertEqual(unrelated_false, 0, f"Unexpected false triggers on unrelated speech: {unrelated_false}")


if __name__ == "__main__":
    unittest.main()
