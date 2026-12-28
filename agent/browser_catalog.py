"""Phase 14.2 Smart Website Launcher catalog, alias resolution, and user shortcuts."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Dict, List, Optional
from urllib.parse import urlparse

from .permissions import validate_safe_url

OFFICIAL_WEBSITES: List[dict] = [
    {"id": "google", "name": "Google", "url": "https://www.google.com/", "category": "search", "aliases": ["google", "google search", "गूगल"]},
    {"id": "youtube", "name": "YouTube", "url": "https://www.youtube.com/", "category": "media", "aliases": ["youtube", "yt", "यूट्यूब"]},
    {"id": "gmail", "name": "Gmail", "url": "https://mail.google.com/", "category": "productivity", "aliases": ["gmail", "google mail", "email", "जीमेल"]},
    {"id": "google_drive", "name": "Google Drive", "url": "https://drive.google.com/", "category": "productivity", "aliases": ["google drive", "drive", "gdrive", "गूगल ड्राइव"]},
    {"id": "google_docs", "name": "Google Docs", "url": "https://docs.google.com/", "category": "productivity", "aliases": ["google docs", "docs", "gdocs", "गूगल डॉक्स"]},
    {"id": "google_sheets", "name": "Google Sheets", "url": "https://sheets.google.com/", "category": "productivity", "aliases": ["google sheets", "sheets", "gsheets", "गूगल शीट्स"]},
    {"id": "google_calendar", "name": "Google Calendar", "url": "https://calendar.google.com/", "category": "productivity", "aliases": ["google calendar", "calendar", "gcal", "कैलेंडर"]},
    {"id": "whatsapp_web", "name": "WhatsApp Web", "url": "https://web.whatsapp.com/", "category": "messaging", "aliases": ["whatsapp web", "web whatsapp", "whatsapp", "व्हाट्सएप वेब"]},
    {"id": "telegram_web", "name": "Telegram Web", "url": "https://web.telegram.org/", "category": "messaging", "aliases": ["telegram web", "telegram", "टेलीग्राम वेब"]},
    {"id": "github", "name": "GitHub", "url": "https://github.com", "category": "developer", "aliases": ["github", "git hub", "गिटहब"]},
    {"id": "linkedin", "name": "LinkedIn", "url": "https://www.linkedin.com/", "category": "social", "aliases": ["linkedin", "लिंक्डइन"]},
    {"id": "chatgpt", "name": "ChatGPT", "url": "https://chatgpt.com/", "category": "ai", "aliases": ["chatgpt", "chat gpt", "चैटजीपीटी"]},
    {"id": "gemini", "name": "Gemini", "url": "https://gemini.google.com/", "category": "ai", "aliases": ["gemini", "google gemini", "जेमिनी"]},
    {"id": "claude", "name": "Claude", "url": "https://claude.ai/", "category": "ai", "aliases": ["claude", "claude ai", "क्लॉड"]},
    {"id": "perplexity", "name": "Perplexity", "url": "https://www.perplexity.ai/", "category": "ai", "aliases": ["perplexity", "perplexity ai", "परप्लेक्सिटी"]},
    {"id": "wikipedia", "name": "Wikipedia", "url": "https://www.wikipedia.org/", "category": "reference", "aliases": ["wikipedia", "wiki", "विकिपीडिया"]},
    {"id": "stackoverflow", "name": "Stack Overflow", "url": "https://stackoverflow.com/", "category": "developer", "aliases": ["stack overflow", "stackoverflow", "स्टैक ओवरफ्लो"]},
    {"id": "reddit", "name": "Reddit", "url": "https://www.reddit.com/", "category": "community", "aliases": ["reddit", "रेडिट"]},
    {"id": "amazon_india", "name": "Amazon India", "url": "https://www.amazon.in/", "category": "shopping", "aliases": ["amazon india", "amazon.in", "amazon", "अमेज़न"]},
    {"id": "flipkart", "name": "Flipkart", "url": "https://www.flipkart.com/", "category": "shopping", "aliases": ["flipkart", "फ्लिपकार्ट"]},
    {"id": "netflix", "name": "Netflix", "url": "https://www.netflix.com/", "category": "media", "aliases": ["netflix", "नेटफ्लिक्स"]},
    {"id": "spotify", "name": "Spotify", "url": "https://open.spotify.com/", "category": "media", "aliases": ["spotify", "spotify web", "स्पॉटिफाई"]},
    {"id": "canva", "name": "Canva", "url": "https://www.canva.com/", "category": "design", "aliases": ["canva", "कैनवा"]},
    {"id": "notion", "name": "Notion", "url": "https://www.notion.so/", "category": "productivity", "aliases": ["notion", "नोशन"]},
    {"id": "coursera", "name": "Coursera", "url": "https://www.coursera.org/", "category": "education", "aliases": ["coursera", "कोर्सेरा"]},
    {"id": "udemy", "name": "Udemy", "url": "https://www.udemy.com/", "category": "education", "aliases": ["udemy", "यूडेमी"]},
    {"id": "geeksforgeeks", "name": "GeeksforGeeks", "url": "https://www.geeksforgeeks.org/", "category": "education", "aliases": ["geeksforgeeks", "gfg", "geeks for geeks", "गीक्सफॉरगीक्स"]},
    {"id": "w3schools", "name": "W3Schools", "url": "https://www.w3schools.com/", "category": "education", "aliases": ["w3schools", "w3 schools", "डब्ल्यू3स्कूल्स"]},
    {"id": "hackerrank", "name": "HackerRank", "url": "https://www.hackerrank.com/", "category": "education", "aliases": ["hackerrank", "hacker rank", "हैकररैंक"]},
    {"id": "leetcode", "name": "LeetCode", "url": "https://leetcode.com/", "category": "education", "aliases": ["leetcode", "leet code", "लीटकोड"]},
]


def _default_browser_state_dir() -> Path:
    override = os.environ.get("NAINA_BROWSER_STATE_DIR")
    if override:
        return Path(override).resolve()
    appdata = os.environ.get("APPDATA")
    if appdata:
        return (Path(appdata) / "naina-voice" / "browser").resolve()
    return (Path.home() / ".naina-voice" / "browser").resolve()


class WebsiteCatalog:
    """Validated official website catalog + user-defined shortcuts + default browser preference."""

    def __init__(self, state_dir: Optional[Path] = None) -> None:
        self.state_dir = Path(state_dir) if state_dir else _default_browser_state_dir()
        self._shortcuts_path = self.state_dir / "shortcuts.json"
        self._prefs_path = self.state_dir / "prefs.json"
        self._shortcuts: Dict[str, dict] = {}
        self._prefs: Dict[str, object] = {"default_browser": None}
        self._load()

    def _load(self) -> None:
        try:
            if self._shortcuts_path.is_file():
                raw = json.loads(self._shortcuts_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    self._shortcuts = raw
        except Exception:
            self._shortcuts = {}
        try:
            if self._prefs_path.is_file():
                raw = json.loads(self._prefs_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    self._prefs.update(raw)
        except Exception:
            pass

    def _save_shortcuts(self) -> None:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self._shortcuts_path.write_text(json.dumps(self._shortcuts, ensure_ascii=False, indent=2), encoding="utf-8")

    def _save_prefs(self) -> None:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self._prefs_path.write_text(json.dumps(self._prefs, ensure_ascii=False, indent=2), encoding="utf-8")

    def get_default_browser(self) -> Optional[str]:
        val = self._prefs.get("default_browser")
        return str(val) if isinstance(val, str) and val in {"chrome", "edge", "brave", "firefox"} else None

    def set_default_browser(self, browser_id: Optional[str]) -> dict:
        if browser_id is not None and browser_id not in {"chrome", "edge", "brave", "firefox"}:
            raise ValueError(f"Unsupported default browser: '{browser_id}'.")
        self._prefs["default_browser"] = browser_id
        self._save_prefs()
        return {"ok": True, "default_browser": browser_id}

    def list_catalog(self) -> dict:
        shortcuts = [
            {"id": sid, **meta, "custom": True}
            for sid, meta in sorted(self._shortcuts.items())
        ]
        return {
            "ok": True,
            "official_count": len(OFFICIAL_WEBSITES),
            "custom_count": len(shortcuts),
            "websites": OFFICIAL_WEBSITES,
            "shortcuts": shortcuts,
            "default_browser": self.get_default_browser(),
        }

    def add_shortcut(self, name: str, url: str) -> dict:
        clean_name = " ".join(str(name or "").strip().split())
        if not clean_name or len(clean_name) > 64:
            raise ValueError("Shortcut name must be 1-64 characters.")
        safe_url = validate_safe_url(url)
        slug = re.sub(r"[^a-z0-9]+", "_", clean_name.lower()).strip("_") or "shortcut"
        self._shortcuts[slug] = {
            "name": clean_name,
            "url": safe_url,
            "aliases": [clean_name.lower()],
        }
        self._save_shortcuts()
        return {"ok": True, "id": slug, "name": clean_name, "url": safe_url}

    def remove_shortcut(self, shortcut_id: str) -> dict:
        key = str(shortcut_id or "").strip().lower()
        existed = key in self._shortcuts
        self._shortcuts.pop(key, None)
        if existed:
            self._save_shortcuts()
        return {"ok": True, "removed": existed, "id": key}

    def resolve_destination(self, raw_target: str) -> dict:
        raw = str(raw_target or "").strip()
        if not raw:
            return {"ok": False, "status": "missing_target", "error": "Website ka naam ya URL batayein."}

        # 1. Explicit scheme check (rejects file://, javascript:, data:, ms-msdt:, etc. via PermissionError)
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", raw):
            safe = validate_safe_url(raw)
            host = (urlparse(safe).hostname or "").lower()
            matched = next(
                (w for w in OFFICIAL_WEBSITES if (urlparse(w["url"]).hostname or "").lower().lstrip("www.") == host.lstrip("www.")),
                None,
            )
            return {
                "ok": True,
                "url": safe,
                "name": matched["name"] if matched else host,
                "id": matched["id"] if matched else host,
                "official_verified": bool(matched),
                "source": "explicit_url",
            }

        cleaned = " ".join(raw.lower().split())

        # 2. User-defined shortcuts first (so personal shortcuts resolve cleanly)
        for sid, meta in self._shortcuts.items():
            aliases = [sid, str(meta.get("name", "")).lower(), *(str(a).lower() for a in meta.get("aliases", []))]
            if cleaned in aliases:
                return {
                    "ok": True,
                    "id": sid,
                    "name": meta["name"],
                    "url": validate_safe_url(meta["url"]),
                    "official_verified": True,
                    "source": "user_shortcut",
                }

        # 3. Official validated catalog (longest alias match first)
        candidates: List[tuple[int, dict]] = []
        for entry in OFFICIAL_WEBSITES:
            all_names = [entry["id"], entry["name"].lower(), *(a.lower() for a in entry["aliases"])]
            for alias in all_names:
                if cleaned == alias:
                    return {
                        "ok": True,
                        "id": entry["id"],
                        "name": entry["name"],
                        "url": entry["url"],
                        "official_verified": True,
                        "source": "official_catalog",
                    }
                if alias in cleaned and len(alias) >= 4:
                    candidates.append((len(alias), entry))
        if candidates:
            candidates.sort(key=lambda x: -x[0])
            best = candidates[0][1]
            return {
                "ok": True,
                "id": best["id"],
                "name": best["name"],
                "url": best["url"],
                "official_verified": True,
                "source": "official_catalog",
            }

        # 4. Explicit domain string like "github.com" or "docs.python.org" (do NOT guess unfamiliar single words!)
        if re.match(r"^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:/[^\s]*)?$", cleaned, re.I):
            safe = validate_safe_url(f"https://{raw}")
            host = (urlparse(safe).hostname or "").lower()
            return {
                "ok": True,
                "id": host,
                "name": host,
                "url": safe,
                "official_verified": False,
                "source": "explicit_domain",
            }

        return {
            "ok": False,
            "status": "unfamiliar_domain",
            "target": raw,
            "error": f"'{raw}' verified website catalog mein nahi mila. Unfamiliar domain guess nahi karungi — exact URL ya catalog website batayein.",
        }
