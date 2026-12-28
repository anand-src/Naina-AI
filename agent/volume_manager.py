"""Windows speaker volume control via pycaw (Phase 3A)."""

from __future__ import annotations

from typing import Protocol


class VolumeAdapter(Protocol):
    def get_state(self) -> tuple[int, bool]:
        """Return (volume_percent_0_to_100, is_muted)."""

    def set_level(self, level: int) -> None:
        """Set master speaker volume percent (0..100)."""

    def set_mute(self, muted: bool) -> None:
        """Mute or unmute master speaker output."""


class PycawVolumeAdapter:
    """Real Windows Core Audio endpoint volume adapter (output speakers only)."""

    def _get_endpoint(self):
        import comtypes
        from ctypes import POINTER, cast
        from comtypes import CLSCTX_ALL
        from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume

        comtypes.CoInitialize()
        speakers = AudioUtilities.GetSpeakers()
        if speakers is None:
            raise RuntimeError("No default Windows audio playback device found.")

        endpoint = getattr(speakers, "EndpointVolume", None)
        if endpoint is not None:
            return endpoint

        interface = speakers.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
        return cast(interface, POINTER(IAudioEndpointVolume))

    def get_state(self) -> tuple[int, bool]:
        endpoint = self._get_endpoint()
        scalar = float(endpoint.GetMasterVolumeLevelScalar())
        muted = bool(endpoint.GetMute())
        return max(0, min(100, round(scalar * 100))), muted

    def set_level(self, level: int) -> None:
        endpoint = self._get_endpoint()
        endpoint.SetMasterVolumeLevelScalar(level / 100.0, None)

    def set_mute(self, muted: bool) -> None:
        endpoint = self._get_endpoint()
        endpoint.SetMute(1 if muted else 0, None)


def _validate_int_range(value: object, name: str, min_val: int, max_val: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{name} must be an integer between {min_val} and {max_val}.")
    if isinstance(value, float) and not value.is_integer():
        raise ValueError(f"{name} must be a whole integer between {min_val} and {max_val}.")
    iv = int(value)
    if iv < min_val or iv > max_val:
        raise ValueError(f"{name} must be between {min_val} and {max_val} (got {iv}).")
    return iv


class VolumeManager:
    def __init__(
        self,
        adapter: VolumeAdapter | None = None,
        readback_retries: int = 3,
        readback_tolerance: int = 2,
    ) -> None:
        self._adapter = adapter or PycawVolumeAdapter()
        self._readback_retries = max(1, min(5, int(readback_retries)))
        self._readback_tolerance = max(0, min(10, int(readback_tolerance)))

    def _verify_level(self, target: int) -> tuple[int, bool, bool]:
        last_level, last_muted = 0, False
        for _ in range(self._readback_retries):
            cur, muted = self._adapter.get_state()
            last_level, last_muted = cur, muted
            if abs(cur - target) <= self._readback_tolerance:
                return cur, muted, True
        return last_level, last_muted, False

    def _verify_mute(self, target_muted: bool) -> tuple[int, bool, bool]:
        last_level, last_muted = 0, False
        for _ in range(self._readback_retries):
            cur, muted = self._adapter.get_state()
            last_level, last_muted = cur, muted
            if muted == target_muted:
                return cur, muted, True
        return last_level, last_muted, False

    def get_volume(self) -> dict:
        level, muted = self._adapter.get_state()
        return {
            "ok": True,
            "volume": level,
            "muted": muted,
        }

    def set_volume(self, level: int) -> dict:
        target = _validate_int_range(level, "Volume level", 0, 100)
        previous, _ = self._adapter.get_state()
        self._adapter.set_level(target)
        actual, muted, verified = self._verify_level(target)
        return {
            "ok": True,
            "action": "volume_set",
            "verified": verified,
            "requested_level": target,
            "previous_volume": previous,
            "volume": actual,
            "muted": muted,
            "changed": actual != previous,
            **({} if verified else {"unverified_reason": "audio_readback_mismatch"}),
        }

    def increase_volume(self, amount: int = 10) -> dict:
        step = _validate_int_range(amount, "Increase amount", 1, 100)
        current, _ = self._adapter.get_state()
        target = min(100, current + step)
        self._adapter.set_level(target)
        actual, muted, verified = self._verify_level(target)
        return {
            "ok": True,
            "action": "volume_increased",
            "verified": verified,
            "previous_volume": current,
            "target_volume": target,
            "volume": actual,
            "muted": muted,
            "changed": actual != current,
            **({} if verified else {"unverified_reason": "audio_readback_mismatch"}),
        }

    def decrease_volume(self, amount: int = 10) -> dict:
        step = _validate_int_range(amount, "Decrease amount", 1, 100)
        current, _ = self._adapter.get_state()
        target = max(0, current - step)
        self._adapter.set_level(target)
        actual, muted, verified = self._verify_level(target)
        return {
            "ok": True,
            "action": "volume_decreased",
            "verified": verified,
            "previous_volume": current,
            "target_volume": target,
            "volume": actual,
            "muted": muted,
            "changed": actual != current,
            **({} if verified else {"unverified_reason": "audio_readback_mismatch"}),
        }

    def mute_volume(self) -> dict:
        _, was_muted = self._adapter.get_state()
        self._adapter.set_mute(True)
        actual, muted, verified = self._verify_mute(True)
        return {
            "ok": True,
            "action": "volume_muted",
            "verified": verified,
            "changed": not was_muted and muted,
            "volume": actual,
            "muted": muted,
        }

    def unmute_volume(self) -> dict:
        _, was_muted = self._adapter.get_state()
        self._adapter.set_mute(False)
        actual, muted, verified = self._verify_mute(False)
        return {
            "ok": True,
            "action": "volume_unmuted",
            "verified": verified,
            "changed": was_muted and not muted,
            "volume": actual,
            "muted": muted,
        }
