import os
import subprocess
import tempfile
import time
import unittest
import wave
from pathlib import Path

from agent.wake_detector import OfflineCommandRecognizer
from agent.whisper_recognizer import WhisperCppRecognizer


def synthesize_sapi_wav_16k(text: str, wav_path: Path, voice_hint: str = "Heera") -> bool:
    ps = f"""
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object {{ $_.Enabled -and $_.VoiceInfo.Name -like '*{voice_hint}*' }} | Select-Object -First 1
if ($v) {{ $s.SelectVoice($v.VoiceInfo.Name) }}
$s.Rate = -1
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToWaveFile('{str(wav_path).replace("'", "''")}', $fmt)
$s.Speak('{text.replace("'", "''")}')
$s.SetOutputToNull()
$s.Dispose()
"""
    proc = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps],
        capture_output=True,
        text=True,
        timeout=20,
    )
    return proc.returncode == 0 and wav_path.is_file() and wav_path.stat().st_size > 1000


class Phase151WhisperAndTtsTests(unittest.TestCase):
    def test_synthesized_indian_english_audio_benchmark_vosk_and_whisper(self):
        recognizer = OfflineCommandRecognizer()
        status = recognizer.get_status()
        whisper_rec = WhisperCppRecognizer()
        self.assertIn("voskAvailable", status)
        self.assertIn("whisper", status)

        with tempfile.TemporaryDirectory(prefix="naina-p151-audio-") as tmp:
            wav_path = Path(tmp) / "cmd.wav"
            ok = synthesize_sapi_wav_16k("Open notepad and increase volume", wav_path)
            self.assertTrue(ok, "Windows SAPI SpeechSynthesizer should produce 16kHz PCM WAV")
            with wave.open(str(wav_path), "rb") as wf:
                self.assertEqual((wf.getnchannels(), wf.getsampwidth(), wf.getframerate()), (1, 2, 16000))
                pcm = wf.readframes(wf.getnframes())

            t0 = time.perf_counter()
            vosk_res = recognizer.transcribe_command(pcm, "en", allow_whisper_recovery=False)
            vosk_ms = round((time.perf_counter() - t0) * 1000, 1)
            self.assertTrue(vosk_res.get("ok"))
            print(f"[Benchmark] Vosk: {vosk_ms} ms -> {vosk_res}")

            if whisper_rec.is_available():
                t1 = time.perf_counter()
                wsp_res = whisper_rec.transcribe_pcm(pcm, language="en")
                wsp_ms = round((time.perf_counter() - t1) * 1000, 1)
                self.assertTrue(wsp_res.get("ok"))
                self.assertTrue(wsp_res.get("transcript"))
                print(f"[Benchmark] Whisper.cpp: {wsp_ms} ms -> {wsp_res}")


if __name__ == "__main__":
    unittest.main()
