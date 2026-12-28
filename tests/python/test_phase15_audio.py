import os
from pathlib import Path
import struct
import time
import unittest
import wave

from agent.wake_detector import OfflineCommandRecognizer


class Phase15AudioTests(unittest.TestCase):
    def test_silence_and_out_of_bounds_audio_cannot_be_commands(self):
        recognizer = OfflineCommandRecognizer()
        self.assertFalse(recognizer.transcribe_command(b"\0" * 256002)["ok"])
        self.assertFalse(recognizer.transcribe_command(b"\0" * 16000).get("transcript"))

    @unittest.skipUnless(os.environ.get("NAINA_SPEECH_FIXTURES"), "prerecorded speech fixtures not configured")
    def test_prerecorded_speech_reaches_real_vosk(self):
        # Files documented in PHASE_15_VOICE_RELIABILITY_REPORT.md.
        recognizer = OfflineCommandRecognizer()
        root = Path(os.environ["NAINA_SPEECH_FIXTURES"])
        for language in ("en", "hi"):
            with self.subTest(language=language):
                with wave.open(str(root / f"prerecorded-{language}.wav"), "rb") as wav:
                    self.assertEqual((wav.getnchannels(), wav.getsampwidth()), (1, 2))
                    pcm = wav.readframes(wav.getnframes())
                    sample_rate = wav.getframerate()
                if sample_rate != 16000:
                    samples = [sample for (sample,) in struct.iter_unpack("<h", pcm)]
                    converted = []
                    for index in range(len(samples) * 16000 // sample_rate):
                        left, offset = divmod(index * sample_rate, 16000)
                        right = min(left + 1, len(samples) - 1)
                        converted.append((samples[left] * (16000 - offset) + samples[right] * offset) // 16000)
                    pcm = struct.pack(f"<{len(converted)}h", *converted)
                start = time.perf_counter()
                # The English sample is 8.3 s. Use its first complete number sequence.
                result = recognizer.transcribe_command(pcm[:192000], language)
                print(f"{language}: {(time.perf_counter() - start) * 1000:.0f} ms, {ascii(result)}")
                self.assertTrue(result["ok"])
                self.assertTrue(result.get("transcript"))
