"""Validated HTTP/HTTPS browser navigation and search."""

from __future__ import annotations

import webbrowser
from typing import Callable, Optional
from urllib.parse import quote_plus

from .permissions import validate_safe_url


class BrowserManager:
    def __init__(self, url_opener: Optional[Callable[[str], bool]] = None) -> None:
        self._open_url = url_opener or webbrowser.open

    def open_website(self, url: str) -> dict:
        safe_url = validate_safe_url(url)
        opened = bool(self._open_url(safe_url))
        return {
            "ok": True,
            "action": "website_opened",
            "url": safe_url,
            "launched": opened,
        }

    def search_google(self, query: str) -> dict:
        if not isinstance(query, str) or not query.strip():
            raise ValueError("Search query cannot be empty.")
        clean_query = " ".join(query.strip().split())
        url = f"https://www.google.com/search?q={quote_plus(clean_query)}"
        opened = bool(self._open_url(url))
        return {
            "ok": True,
            "action": "google_search_opened",
            "query": clean_query,
            "url": url,
            "launched": opened,
        }

    def search_youtube(self, query: str) -> dict:
        if not isinstance(query, str) or not query.strip():
            raise ValueError("Search query cannot be empty.")
        clean_query = " ".join(query.strip().split())
        url = f"https://www.youtube.com/results?search_query={quote_plus(clean_query)}"
        opened = bool(self._open_url(url))
        return {
            "ok": True,
            "action": "youtube_search_opened",
            "query": clean_query,
            "url": url,
            "launched": opened,
        }
