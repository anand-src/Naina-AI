"""Windows speaker volume control via pycaw."""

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
    def __init__(self, adapter: VolumeAdapter | None = None) -> None:
        self._adapter = adapter or PycawVolumeAdapter()

    def get_volume(self) -> dict:
        level, muted = self._adapter.get_state()
        return {
            "ok": True,
            "volume": level,
            "muted": muted,
        }

    def set_volume(self, level: int) -> dict:
        target = _validate_int_range(level, "Volume level", 0, 100)
        self._adapter.set_level(target)
        actual, muted = self._adapter.get_state()
        return {
            "ok": True,
            "action": "volume_set",
            "requested_level": target,
            "volume": actual,
            "muted": muted,
        }

    def increase_volume(self, amount: int = 10) -> dict:
        step = _validate_int_range(amount, "Increase amount", 1, 100)
        current, _ = self._adapter.get_state()
        target = min(100, current + step)
        self._adapter.set_level(target)
        actual, muted = self._adapter.get_state()
        return {
            "ok": True,
            "action": "volume_increased",
            "previous_volume": current,
            "volume": actual,
            "muted": muted,
        }

    def decrease_volume(self, amount: int = 10) -> dict:
        step = _validate_int_range(amount, "Decrease amount", 1, 100)
        current, _ = self._adapter.get_state()
        target = max(0, current - step)
        self._adapter.set_level(target)
        actual, muted = self._adapter.get_state()
        return {
            "ok": True,
            "action": "volume_decreased",
            "previous_volume": current,
            "volume": actual,
            "muted": muted,
        }

    def mute_volume(self) -> dict:
        self._adapter.set_mute(True)
        actual, muted = self._adapter.get_state()
        return {
            "ok": True,
            "action": "volume_muted",
            "volume": actual,
            "muted": muted,
        }

    def unmute_volume(self) -> dict:
        self._adapter.set_mute(False)
        actual, muted = self._adapter.get_state()
        return {
            "ok": True,
            "action": "volume_unmuted",
            "volume": actual,
            "muted": muted,
        }
