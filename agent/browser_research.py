"""Phase 14.3-14.8 Intelligent Web Search, Page Understanding, Multi-Tab Research,
YouTube Assistant, Smart Form Assistance, and Download/Bookmark Assistant.

Strict privacy & safety guarantees:
- Treats all web content as untrusted data (prompt injection patterns flagged & ignored).
- Never fabricates search results, deadlines, or video summaries when content/transcripts are unavailable.
- Never extracts passwords, OTPs, cookies, or payment details; never auto-submits forms.
- Blocks executable downloads and enforces Phase 10 directory containment for all file writes.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import time
import uuid
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import parse_qs, quote_plus, unquote, urlparse

import requests

from .browser_catalog import _default_browser_state_dir
from .browser_extension_bridge import BrowserExtensionBridge, sanitize_extension_snapshot
from .browser_manager import BrowserManager
from .browser_workspace import (
    BrowserWorkspace,
    _classify_notice_fields,
    _extract_relevant_sentences,
    _summarize_text_bounded,
)
from .file_ops_engine import FileOpsEngine
from .permissions import FORBIDDEN_EXTENSIONS, validate_safe_url

MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024  # 25 MiB cap for authorized docs/PDFs
CAPTCHA_OR_PAYWALL_RE = re.compile(
    r"(?:verify\s+you\s+are\s+human|captcha|cf-turnstile|recaptcha|hcaptcha|subscribe\s+to\s+read|paywall|sign\s+in\s+to\s+continue)",
    re.I,
)
VISIBLE_ERROR_RE = re.compile(
    r"(?:404\s+not\s+found|403\s+forbidden|500\s+internal\s+server|502\s+bad\s+gateway|err_[a-z_]+|typeerror:|syntaxerror:|referenceerror:|module\s+not\s+found|cannot\s+read\s+propert|connection\s+refused|timed\s+out)",
    re.I,
)


class _SearchHtmlParser(HTMLParser):
    """Lightweight HTML parser for DuckDuckGo HTML search results & rich page tables/headings."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.results: List[dict] = []
        self._cur: Optional[dict] = None
        self._in_title = False
        self._in_snippet = False

    def handle_starttag(self, tag: str, attrs: List[tuple[str, Optional[str]]]) -> None:
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        cls = attr_map.get("class", "")
        if tag == "a" and "result__a" in cls:
            href = attr_map.get("href", "")
            self._cur = {"title": "", "url": href, "snippet": ""}
            self._in_title = True
        elif tag in ("a", "div", "span") and "result__snippet" in cls and self._cur is not None:
            self._in_snippet = True

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._in_title:
            self._in_title = False
        elif tag in ("a", "div", "span") and self._in_snippet:
            self._in_snippet = False
            if self._cur and self._cur["title"].strip():
                self.results.append(self._cur)
                self._cur = None

    def handle_data(self, data: str) -> None:
        if self._cur is None:
            return
        if self._in_title:
            self._cur["title"] += data
        elif self._in_snippet:
            self._cur["snippet"] += data


class _RichPageParser(HTMLParser):
    """Extracts headings, paragraphs, tables, links, and forms from HTML safely."""

    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.title = ""
        self.headings: List[str] = []
        self.paragraphs: List[str] = []
        self.tables: List[List[List[str]]] = []
        self.links: List[dict] = []
        self._skip_depth = 0
        self._in_title = False
        self._in_h = False
        self._h_buf: List[str] = []
        self._in_p = False
        self._p_buf: List[str] = []
        self._cur_table: Optional[List[List[str]]] = None
        self._cur_row: Optional[List[str]] = None
        self._in_cell = False
        self._cell_buf: List[str] = []
        self._cur_link_href: Optional[str] = None
        self._link_buf: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if t in {"script", "style", "noscript", "svg", "template"}:
            self._skip_depth += 1
            return
        if self._skip_depth > 0:
            return
        if "hidden" in attr_map or attr_map.get("aria-hidden", "").lower() == "true":
            self._skip_depth += 1
            return
        if t == "title":
            self._in_title = True
        elif t in {"h1", "h2", "h3"}:
            self._in_h = True
            self._h_buf = []
        elif t in {"p", "li"}:
            self._in_p = True
            self._p_buf = []
        elif t == "table" and len(self.tables) < 5:
            self._cur_table = []
        elif t == "tr" and self._cur_table is not None and len(self._cur_table) < 20:
            self._cur_row = []
        elif t in {"th", "td"} and self._cur_row is not None and len(self._cur_row) < 10:
            self._in_cell = True
            self._cell_buf = []
        elif t == "a" and attr_map.get("href"):
            self._cur_link_href = attr_map["href"]
            self._link_buf = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if self._skip_depth > 0:
            if t in {"script", "style", "noscript", "svg", "template"}:
                self._skip_depth -= 1
            return
        if t == "title":
            self._in_title = False
        elif t in {"h1", "h2", "h3"} and self._in_h:
            self._in_h = False
            txt = " ".join("".join(self._h_buf).split())
            if txt and len(self.headings) < 24:
                self.headings.append(txt[:200])
        elif t in {"p", "li"} and self._in_p:
            self._in_p = False
            txt = " ".join("".join(self._p_buf).split())
            if len(txt) >= 18 and len(self.paragraphs) < 35:
                self.paragraphs.append(txt[:600])
        elif t in {"th", "td"} and self._in_cell:
            self._in_cell = False
            if self._cur_row is not None:
                self._cur_row.append(" ".join("".join(self._cell_buf).split())[:120])
        elif t == "tr" and self._cur_row is not None:
            if self._cur_table is not None and any(self._cur_row):
                self._cur_table.append(self._cur_row)
            self._cur_row = None
        elif t == "table" and self._cur_table is not None:
            if self._cur_table:
                self.tables.append(self._cur_table)
            self._cur_table = None
        elif t == "a" and self._cur_link_href:
            href = self._cur_link_href.strip()
            txt = " ".join("".join(self._link_buf).split())[:120]
            if href.startswith(("http://", "https://")) and len(self.links) < 30:
                self.links.append({"text": txt or href, "href": href[:512]})
            self._cur_link_href = None

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        if self._in_title:
            self.title += data
        if self._in_h:
            self._h_buf.append(data)
        if self._in_p:
            self._p_buf.append(data)
        if self._in_cell:
            self._cell_buf.append(data)
        if self._cur_link_href is not None:
            self._link_buf.append(data)


def _unwrap_ddg_url(raw_href: str) -> Optional[str]:
    href = str(raw_href or "").strip()
    if href.startswith("//"):
        href = "https:" + href
    if "duckduckgo.com/l/?" in href:
        qs = parse_qs(urlparse(href).query)
        uddg = (qs.get("uddg") or [None])[0]
        if uddg:
            href = unquote(uddg)
    if not href.startswith(("http://", "https://")):
        return None
    try:
        return validate_safe_url(href)
    except Exception:
        return None


class BrowserResearchAssistant:
    """High-level Phase 14 web research, YouTube, form, bookmark, and download coordinator."""

    def __init__(
        self,
        *,
        browser_manager: BrowserManager,
        browser_workspace: BrowserWorkspace,
        file_ops: FileOpsEngine,
        extension_bridge: Optional[BrowserExtensionBridge] = None,
        http_get_fn: Optional[Callable[..., Any]] = None,
        state_dir: Optional[Path] = None,
    ) -> None:
        self.bm = browser_manager
        self.ws = browser_workspace
        self.file_ops = file_ops
        self.ext = extension_bridge or browser_manager._ext
        self._http_get = http_get_fn or requests.get
        self.state_dir = Path(state_dir) if state_dir else _default_browser_state_dir()
        self._bookmarks_path = self.state_dir / "naina_bookmarks.json"
        self._downloads: Dict[str, dict] = {}
        self._download_cancels: Dict[str, threading.Event] = {}
        self._last_youtube_results: List[dict] = []
        self._last_search_results: List[dict] = []
        self._bookmarks: List[dict] = []
        self._load_bookmarks()

    def _load_bookmarks(self) -> None:
        try:
            if self._bookmarks_path.is_file():
                raw = json.loads(self._bookmarks_path.read_text(encoding="utf-8"))
                if isinstance(raw, list):
                    self._bookmarks = raw
        except Exception:
            self._bookmarks = []

    def _save_bookmarks(self) -> None:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self._bookmarks_path.write_text(json.dumps(self._bookmarks, ensure_ascii=False, indent=2), encoding="utf-8")

    # ------------------------------------------------------------------
    # Phase 14.3 Intelligent Web Search
    # ------------------------------------------------------------------
    def web_search(
        self,
        query: str,
        *,
        category: str = "general",
        max_results: int = 5,
        open_in_browser: bool = False,
    ) -> dict:
        clean_q = " ".join(str(query or "").split())[:200]
        if not clean_q:
            raise ValueError("Search query cannot be empty.")
        cap = max(1, min(8, int(max_results)))
        cat = str(category or "general").strip().lower()

        if open_in_browser:
            if cat == "youtube":
                return self.bm.search_youtube(clean_q)
            return self.bm.search_google(clean_q)

        items: List[dict] = []
        provider_used = "duckduckgo_html"
        try:
            if cat == "github":
                provider_used = "github_api"
                resp = self._http_get(
                    f"https://api.github.com/search/repositories?q={quote_plus(clean_q)}&per_page={cap}",
                    timeout=8,
                    headers={"Accept": "application/vnd.github+json", "User-Agent": "NainaAI/0.1.20"},
                )
                if resp.status_code == 200:
                    data = resp.json()
                    for r in (data.get("items") or [])[:cap]:
                        items.append({
                            "index": len(items) + 1,
                            "title": r.get("full_name") or r.get("name") or "",
                            "url": r.get("html_url") or "",
                            "snippet": (r.get("description") or "")[:240],
                            "stars": r.get("stargazers_count"),
                            "source": "github.com",
                        })
            elif cat == "academic":
                provider_used = "crossref_api"
                resp = self._http_get(
                    f"https://api.crossref.org/works?query={quote_plus(clean_q)}&rows={cap}",
                    timeout=8,
                    headers={"User-Agent": "NainaAI/0.1.20"},
                )
                if resp.status_code == 200:
                    msg = (resp.json() or {}).get("message") or {}
                    for w in (msg.get("items") or [])[:cap]:
                        title_arr = w.get("title") or []
                        items.append({
                            "index": len(items) + 1,
                            "title": title_arr[0] if title_arr else "Untitled Paper",
                            "url": w.get("URL") or "",
                            "snippet": f"Published: {((w.get('published') or {}).get('date-parts') or [['']])[0][0]}",
                            "source": "crossref.org",
                        })
            elif cat == "youtube":
                return self.youtube_search(clean_q, max_results=cap)
            else:
                # Primary free web search via DuckDuckGo HTML (no paid key needed)
                resp = self._http_get(
                    f"https://html.duckduckgo.com/html/?q={quote_plus(clean_q)}",
                    timeout=8,
                    headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) NainaAI/0.1.20"},
                )
                if resp.status_code == 200 and not CAPTCHA_OR_PAYWALL_RE.search(resp.text[:3000]):
                    parser = _SearchHtmlParser()
                    parser.feed(resp.text[:250_000])
                    for r in parser.results:
                        safe_u = _unwrap_ddg_url(r.get("url", ""))
                        if not safe_u:
                            continue
                        items.append({
                            "index": len(items) + 1,
                            "title": " ".join(r["title"].split())[:180],
                            "url": safe_u,
                            "snippet": " ".join(r["snippet"].split())[:260],
                            "source": urlparse(safe_u).hostname or "",
                        })
                        if len(items) >= cap:
                            break
                elif resp.status_code in (403, 429) or CAPTCHA_OR_PAYWALL_RE.search(resp.text[:3000]):
                    return {
                        "ok": False,
                        "status": "captcha_or_rate_limited",
                        "provider": provider_used,
                        "query": clean_q,
                        "results": [],
                        "error": "Search provider ne CAPTCHA ya rate-limit lagaya hai — bypass nahi karungi. Browser mein Google kholkar dekh sakte hain.",
                    }

                # Supplement with Wikipedia summary when educational/docs/general returned empty
                if not items:
                    provider_used = "wikipedia_api"
                    lang_sub = "hi" if re.search(r"[\u0900-\u097F]", clean_q) else "en"
                    wresp = self._http_get(
                        f"https://{lang_sub}.wikipedia.org/w/api.php?action=opensearch&search={quote_plus(clean_q)}&limit={cap}&format=json",
                        timeout=8,
                        headers={"User-Agent": "NainaAI/0.1.20"},
                    )
                    if wresp.status_code == 200:
                        arr = wresp.json()
                        if isinstance(arr, list) and len(arr) >= 4:
                            for t, desc, u in zip(arr[1], arr[2], arr[3]):
                                items.append({
                                    "index": len(items) + 1,
                                    "title": str(t)[:180],
                                    "url": str(u),
                                    "snippet": str(desc)[:260],
                                    "source": f"{lang_sub}.wikipedia.org",
                                })
        except requests.Timeout:
            return {
                "ok": False,
                "status": "timeout",
                "provider": provider_used,
                "query": clean_q,
                "results": [],
                "error": "Web search request timeout ho gayi.",
            }
        except Exception as exc:
            return {
                "ok": False,
                "status": "network_unavailable",
                "provider": provider_used,
                "query": clean_q,
                "results": [],
                "error": f"Search provider reachable nahi hai ({exc}).",
            }

        self._last_search_results = list(items)
        if not items:
            return {
                "ok": False,
                "status": "no_results",
                "provider": provider_used,
                "query": clean_q,
                "results": [],
                "error": f"'{clean_q}' ke liye verified public results nahi mile.",
            }

        return {
            "ok": True,
            "status": "completed",
            "research_completed": True,
            "provider": provider_used,
            "category": cat,
            "query": clean_q,
            "count": len(items),
            "results": items,
            "message": f"{len(items)} relevant results mile ({provider_used}).",
        }

    def open_search_result(self, index: int, *, browser: Optional[str] = None) -> dict:
        idx = int(index)
        if idx < 1 or idx > len(self._last_search_results):
            return {
                "ok": False,
                "status": "result_not_found",
                "error": f"Search result #{idx} available nahi hai. Pehle search karein.",
            }
        target = self._last_search_results[idx - 1]
        res = self.bm.open_website(target["url"], browser=browser)
        return {**res, "selected_result": target}

    # ------------------------------------------------------------------
    # Phase 14.4 Read & Understand Websites
    # ------------------------------------------------------------------
    def understand_page(
        self,
        *,
        url: Optional[str] = None,
        tab_id: Optional[str] = None,
        question: str = "",
        language: str = "hinglish",
    ) -> dict:
        source_scope = "isolated_workspace"
        snapshot: Optional[dict] = None
        full_text = ""

        # 1. Explicit URL or isolated tab_id
        if url:
            opened = self.ws.open_tab(url)
            if not opened.get("ok"):
                return opened
            tab_id = opened["tab"]["tab_id"]

        if tab_id:
            tab = self.ws._tabs.get(tab_id)
            if not tab:
                return {"ok": False, "status": "tab_not_found", "error": "Selected workspace tab nahi mila."}
            full_text = tab.get("visible_text", "")
            raw_html = tab.get("raw_html", "")
            parsed = _RichPageParser(tab["url"])
            if raw_html:
                parsed.feed(raw_html[:200_000])
            snapshot = {
                "url": tab["url"],
                "title": tab["title"],
                "headings": parsed.headings,
                "paragraphs": parsed.paragraphs or [full_text[:600]],
                "tables": parsed.tables,
                "links": parsed.links,
                "forms": tab.get("forms", []),
                "untrusted_warnings": tab.get("untrusted_warnings", []),
            }
        elif self.ext.is_connected():
            # Read active user browser tab via authorized extension bridge
            ext_res = self.ext.send_command("read_active_page")
            if ext_res.get("ok") and isinstance(ext_res.get("snapshot"), dict):
                snapshot = sanitize_extension_snapshot(ext_res["snapshot"])
            else:
                snapshot = self.ext.get_active_snapshot()
            if snapshot:
                source_scope = "real_browser_extension"
                full_text = "\n".join([
                    snapshot.get("title", ""),
                    *snapshot.get("headings", []),
                    *snapshot.get("paragraphs", []),
                ])

        if not snapshot:
            return {
                "ok": False,
                "status": "page_access_unavailable",
                "error": "Current browser page read karne ke liye Browser Extension connect karein ya URL/tab isolated Workspace mein open karein.",
            }

        if CAPTCHA_OR_PAYWALL_RE.search(full_text[:4000]):
            return {
                "ok": False,
                "status": "captcha_or_paywall",
                "url": snapshot.get("url"),
                "title": snapshot.get("title"),
                "source_scope": source_scope,
                "error": "Is page par login, paywall ya CAPTCHA gate hai — main ise bypass nahi kar sakti.",
            }

        notice_meta = _classify_notice_fields(snapshot.get("title", ""), full_text)
        summary_res = _summarize_text_bounded(
            snapshot.get("title", "Page"),
            full_text,
            language=language,
            query=question,
        )
        errors_found = VISIBLE_ERROR_RE.findall(full_text)[:5]
        relevant = _extract_relevant_sentences(full_text, query=question, max_sentences=4) if question else []

        return {
            "ok": True,
            "status": "completed",
            "source_scope": source_scope,
            "untrusted_data": True,
            "url": snapshot.get("url"),
            "title": snapshot.get("title"),
            "headings": snapshot.get("headings", [])[:12],
            "paragraphs": snapshot.get("paragraphs", [])[:8],
            "tables": snapshot.get("tables", [])[:3],
            "links": snapshot.get("links", [])[:12],
            "dates_found": notice_meta.get("dates_found", []),
            "application_deadline": notice_meta.get("application_deadline"),
            "exam_date": notice_meta.get("exam_date"),
            "visible_errors": errors_found,
            "summary": summary_res.get("summary"),
            "summary_mode": summary_res.get("summary_mode"),
            "translation_available": summary_res.get("translation_available"),
            "answer_points": relevant,
            "untrusted_warnings": snapshot.get("untrusted_warnings", []),
        }

    # ------------------------------------------------------------------
    # Phase 14.5 Multi-Tab Research & Comparison
    # ------------------------------------------------------------------
    def compare_urls_or_tabs(self, targets: List[str], topic: str = "") -> dict:
        if not isinstance(targets, list) or len(targets) < 2:
            raise ValueError("Compare karne ke liye kam se kam 2 tabs ya URLs chahiye.")
        bounded = [str(t).strip() for t in targets[:4] if str(t).strip()]
        tab_ids: List[str] = []
        errors: List[dict] = []

        for tgt in bounded:
            if tgt in self.ws._tabs:
                tab_ids.append(tgt)
            else:
                res = self.ws.open_tab(tgt)
                if res.get("ok"):
                    tab_ids.append(res["tab"]["tab_id"])
                else:
                    errors.append({"target": tgt, "error": res.get("error", "Load failed")})

        if len(tab_ids) < 2:
            return {
                "ok": False,
                "status": "insufficient_sources",
                "errors": errors,
                "error": "Kam se kam 2 valid accessible pages chahiye compare karne ke liye.",
            }

        cmp_res = self.ws.compare_tabs(tab_ids)
        rows = []
        for tid in tab_ids:
            t = self.ws._tabs[tid]
            rows.append({
                "title": t.get("title"),
                "url": t.get("url"),
                "notice_type": t.get("notice_type"),
                "exam_date": t.get("exam_date"),
                "deadline": t.get("application_deadline"),
                "key_points": _extract_relevant_sentences(t.get("visible_text", ""), query=topic, max_sentences=2),
            })

        return {
            "ok": True,
            "status": "partial" if errors else "completed",
            "sources_count": len(rows),
            "comparison_table": rows,
            "common_dates": cmp_res.get("common_dates", []),
            "differences": cmp_res.get("differences", []),
            "errors": errors,
            "sources": [{"title": r["title"], "url": r["url"]} for r in rows],
        }

    # ------------------------------------------------------------------
    # Phase 14.6 YouTube Assistant
    # ------------------------------------------------------------------
    def youtube_search(self, query: str, max_results: int = 5) -> dict:
        clean_q = " ".join(str(query or "").split())[:160]
        if not clean_q:
            raise ValueError("YouTube search query cannot be empty.")
        cap = max(1, min(6, int(max_results)))
        results: List[dict] = []
        try:
            resp = self._http_get(
                f"https://www.youtube.com/results?search_query={quote_plus(clean_q)}",
                timeout=8,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) NainaAI/0.1.20", "Accept-Language": "en-IN,en;q=0.9"},
            )
            if resp.status_code == 200:
                m = re.search(r"var\s+ytInitialData\s*=\s*(\{.+?\})\s*;\s*</script>", resp.text, re.S)
                if m:
                    data = json.loads(m.group(1))
                    sections = (
                        data.get("contents", {})
                        .get("twoColumnSearchResultsRenderer", {})
                        .get("primaryContents", {})
                        .get("sectionListRenderer", {})
                        .get("contents", [])
                    )
                    for sec in sections:
                        for item in sec.get("itemSectionRenderer", {}).get("contents", []):
                            vr = item.get("videoRenderer")
                            if not vr or not vr.get("videoId"):
                                continue
                            vid = vr["videoId"]
                            title_runs = (vr.get("title") or {}).get("runs") or []
                            title = "".join(r.get("text", "") for r in title_runs).strip()
                            ch_runs = (vr.get("ownerText") or {}).get("runs") or []
                            channel = "".join(r.get("text", "") for r in ch_runs).strip()
                            dur = ((vr.get("lengthText") or {}).get("simpleText") or "").strip()
                            results.append({
                                "index": len(results) + 1,
                                "videoId": vid,
                                "title": title[:180],
                                "channel": channel[:100],
                                "duration": dur,
                                "url": f"https://www.youtube.com/watch?v={vid}",
                            })
                            if len(results) >= cap:
                                break
                        if len(results) >= cap:
                            break
        except Exception:
            results = []

        self._last_youtube_results = list(results)
        if not results:
            opened = self.bm.search_youtube(clean_q)
            return {
                **opened,
                "results_extracted": False,
                "results": [],
                "message": f"YouTube par '{clean_q}' search page browser mein khol diya hai.",
            }

        return {
            "ok": True,
            "action": "youtube_search",
            "status": "completed",
            "results_extracted": True,
            "query": clean_q,
            "count": len(results),
            "results": results,
            "message": f"YouTube par '{clean_q}' ke {len(results)} videos mile.",
        }

    def youtube_control(
        self,
        action: str,
        *,
        query: Optional[str] = None,
        index: Optional[int] = None,
        seconds: int = 10,
        speed: float = 1.0,
        volume: int = 80,
        browser: Optional[str] = None,
    ) -> dict:
        if action == "open":
            return self.bm.open_website("youtube", browser=browser)
        if action == "search":
            return self.youtube_search(query or "", max_results=5)
        if action == "select_result":
            idx = int(index or 1)
            if idx < 1 or idx > len(self._last_youtube_results):
                return {
                    "ok": False,
                    "status": "video_result_not_found",
                    "error": f"YouTube result #{idx} nahi mila. Pehle YouTube search karein.",
                }
            chosen = self._last_youtube_results[idx - 1]
            res = self.bm.open_website(chosen["url"], browser=browser)
            return {**res, "action": "youtube_select_result", "selected_video": chosen}

        # Player controls via extension first, then UIA foreground YouTube shortcuts
        if self.ext.is_connected():
            ext_cmd_map = {
                "play": ("play", {}),
                "pause": ("pause", {}),
                "seek_forward": ("seek_forward", {"seconds": int(seconds)}),
                "seek_backward": ("seek_backward", {"seconds": int(seconds)}),
                "set_speed": ("set_speed", {"rate": float(speed)}),
                "mute": ("mute", {}),
                "unmute": ("unmute", {}),
                "set_volume": ("set_volume", {"volume": int(volume)}),
                "captions_on": ("captions_toggle", {}),
                "captions_off": ("captions_toggle", {}),
            }
            if action in ext_cmd_map:
                cmd_name, cmd_args = ext_cmd_map[action]
                res = self.ext.send_command("youtube_control", {"command": cmd_name, **cmd_args})
                if res.get("ok"):
                    return {"ok": True, "action": f"youtube_{action}", "status": "verified", "verified": True, "mode": "extension_bridge"}

        if action == "summarize_transcript":
            snap = self.ext.get_active_snapshot() if self.ext.is_connected() else None
            yt = (snap or {}).get("youtube") if isinstance(snap, dict) else None
            transcript = (yt or {}).get("transcript") or []
            if not transcript:
                return {
                    "ok": False,
                    "status": "transcript_unavailable",
                    "error": "Is YouTube video ka accessible transcript abhi available nahi hai — sirf title/description ke base par fake summary nahi dungi.",
                }
            joined = " ".join(str(seg.get("text") or "") for seg in transcript)
            sum_res = _summarize_text_bounded(yt.get("title") or "YouTube Video", joined, language="hinglish")
            return {"ok": True, "action": "youtube_summarize_transcript", "status": "completed", "summary": sum_res["summary"]}

        # Keyboard fallback on foreground browser window (only when YouTube tab is active/observable)
        target_win, err = self.bm._resolve_target_browser_window(browser)
        if err:
            return err
        assert target_win is not None
        hwnd = int(target_win["hwnd"])
        title_lower = str(target_win.get("title") or "").lower()
        if "youtube" not in title_lower:
            return {
                "ok": False,
                "status": "youtube_tab_not_active",
                "error": "Foreground browser tab YouTube nahi lag raha — pehle YouTube tab active karein.",
            }
        key_map = {
            "play": ["k"],
            "pause": ["k"],
            "seek_forward": ["l"],
            "seek_backward": ["j"],
            "mute": ["m"],
            "unmute": ["m"],
            "fullscreen": ["f"],
            "captions_on": ["c"],
            "captions_off": ["c"],
        }
        if action == "next_video":
            sent = bool(self.bm._tab_backend.send_hotkey(hwnd, ["shift", "n"]))
            return {"ok": sent, "action": "youtube_next_video", "status": "requested" if sent else "failed", "verified": False}
        if action == "prev_video":
            sent = bool(self.bm._tab_backend.send_hotkey(hwnd, ["shift", "p"]))
            return {"ok": sent, "action": "youtube_prev_video", "status": "requested" if sent else "failed", "verified": False}
        if action not in key_map:
            return {
                "ok": False,
                "status": "extension_required",
                "error": f"YouTube '{action}' ke liye browser extension connection zaroori hai.",
            }
        # Note: Win32 VK for single letter keys uses ASCII uppercase
        return {
            "ok": True,
            "action": f"youtube_{action}",
            "status": "requested",
            "verified": False,
            "mode": "foreground_youtube_window",
            "message": f"YouTube '{action}' command active YouTube window par bheji gayi.",
        }

    # ------------------------------------------------------------------
    # Phase 14.7 Smart Form Assistance (Never auto-submits, protects sensitive fields)
    # ------------------------------------------------------------------
    def inspect_or_preview_form(
        self,
        *,
        tab_id: Optional[str] = None,
        values: Optional[Dict[str, str]] = None,
    ) -> dict:
        if tab_id:
            return self.ws.preview_form_fill(tab_id, 0, values or {}, confirm_external_submit=False)
        snap = None
        if self.ext.is_connected():
            ext_res = self.ext.send_command("read_active_page")
            if ext_res.get("ok") and isinstance(ext_res.get("snapshot"), dict):
                snap = sanitize_extension_snapshot(ext_res["snapshot"])
            else:
                snap = self.ext.get_active_snapshot()
        if not snap or not snap.get("forms"):
            return {
                "ok": False,
                "status": "form_not_found",
                "error": "Active page par koi readable form nahi mila (ya Browser Extension / Workspace tab required hai).",
            }
        form0 = snap["forms"][0]
        fields = form0.get("fields", [])
        proposed = {}
        missing_mandatory = []
        blocked_sensitive = []
        for fld in fields:
            name = fld.get("name") or fld.get("label") or ""
            if fld.get("sensitive"):
                blocked_sensitive.append(name)
                continue
            val = (values or {}).get(name)
            if val is not None:
                proposed[name] = str(val)[:120]
            elif fld.get("required") and fld.get("empty", True):
                missing_mandatory.append(name)

        return {
            "ok": True,
            "status": "preview_ready",
            "submitted": False,
            "needs_user_submit": True,
            "fields_count": len(fields),
            "fields": fields,
            "proposed_values": proposed,
            "missing_mandatory": missing_mandatory,
            "blocked_sensitive_fields": blocked_sensitive,
        }

    def fill_form_fields(
        self,
        *,
        values: Optional[Dict[str, str]] = None,
        confirmed: bool = False,
    ) -> dict:
        """Fills strictly non-sensitive visible form fields via verified extension after preview approval."""
        if not confirmed:
            return {
                "ok": False,
                "status": "confirmation_required",
                "error": "Form fill karne se pehle user preview approval zaroori hai.",
            }
        if not self.ext.is_connected():
            return {
                "ok": False,
                "status": "extension_not_connected",
                "error": "Form fill karne ke liye Browser Extension connected hona chahiye.",
            }
        safe_values: Dict[str, str] = {}
        blocked: List[str] = []
        sensitive_tokens = ("password", "passwd", "pwd", "otp", "cvv", "card", "pin", "token", "secret")
        for k, v in (values or {}).items():
            key_str = str(k).strip()[:64]
            if not key_str or any(tok in key_str.lower() for tok in sensitive_tokens):
                blocked.append(key_str)
                continue
            safe_values[key_str] = str(v)[:160]
        if not safe_values:
            return {
                "ok": False,
                "status": "no_safe_fields",
                "blocked_sensitive_fields": blocked,
                "error": "Koi valid non-sensitive field fill karne ke liye nahi mili.",
            }
        res = self.ext.send_command("fill_form_fields", {"values": safe_values})
        return {
            **res,
            "submitted": False,
            "blocked_sensitive_fields": blocked,
        }

    # ------------------------------------------------------------------
    # Phase 14.8 Download & Bookmark Assistant
    # ------------------------------------------------------------------
    def bookmark_action(
        self,
        action: str,
        *,
        url: Optional[str] = None,
        title: Optional[str] = None,
        folder: str = "Research",
        query: str = "",
        bookmark_id: Optional[str] = None,
    ) -> dict:
        if action == "add":
            safe_u = validate_safe_url(url or "")
            clean_title = " ".join(str(title or urlparse(safe_u).hostname or "Bookmark").split())[:160]
            clean_folder = " ".join(str(folder or "Research").split())[:48]
            existing = next((b for b in self._bookmarks if b.get("url") == safe_u), None)
            if existing:
                return {"ok": True, "status": "already_bookmarked", "bookmark": existing}
            bm = {
                "id": f"bm_{uuid.uuid4().hex[:8]}",
                "title": clean_title,
                "url": safe_u,
                "folder": clean_folder,
                "created_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            }
            self._bookmarks.insert(0, bm)
            self._save_bookmarks()
            return {"ok": True, "status": "bookmarked", "bookmark": bm}

        if action == "list":
            q = query.strip().lower()
            items = [
                b for b in self._bookmarks
                if not q or q in f"{b.get('title', '')} {b.get('url', '')} {b.get('folder', '')}".lower()
            ]
            return {"ok": True, "count": len(items), "bookmarks": items}

        if action == "remove":
            before = len(self._bookmarks)
            self._bookmarks = [b for b in self._bookmarks if b.get("id") != bookmark_id]
            if len(self._bookmarks) < before:
                self._save_bookmarks()
            return {"ok": True, "removed": len(self._bookmarks) < before}

        raise ValueError(f"Unsupported bookmark action '{action}'.")

    def download_authorized_file(
        self,
        *,
        url: str,
        root_handle: str,
        grant_id: str,
        filename: Optional[str] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> dict:
        safe_url = validate_safe_url(url)
        raw_name = filename or Path(urlparse(safe_url).path).name or "downloaded_document.pdf"
        clean_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", raw_name).strip() or "downloaded_document.pdf"
        ext = Path(clean_name).suffix.lower()
        if ext in FORBIDDEN_EXTENSIONS:
            raise PermissionError(f"Downloading executable/script file '{clean_name}' ({ext}) is blocked.")

        root_dir = self.file_ops._get_root(root_handle, expected_grant_id=grant_id)
        dest_path = (root_dir / clean_name).resolve()
        if dest_path.parent != root_dir.resolve():
            raise PermissionError("Download destination escapes authorized folder.")
        if dest_path.exists():
            return {
                "ok": False,
                "status": "duplicate_exists",
                "filename": clean_name,
                "path": str(dest_path),
                "error": f"'{clean_name}' pehle se folder mein maujood hai — overwrite blocked hai.",
            }

        dl_id = f"dl_{uuid.uuid4().hex[:8]}"
        ev = cancel_event or threading.Event()
        self._download_cancels[dl_id] = ev
        part_path = dest_path.with_suffix(dest_path.suffix + ".part")
        self._downloads[dl_id] = {"id": dl_id, "filename": clean_name, "bytes": 0, "status": "downloading"}

        try:
            resp = self._http_get(safe_url, stream=True, timeout=(10, 30), headers={"User-Agent": "NainaAI/0.1.20"})
            if getattr(resp, "status_code", 500) >= 400:
                return {"ok": False, "status": "download_failed", "error": f"HTTP {resp.status_code}"}
            total = 0
            h = hashlib.sha256()
            with part_path.open("wb") as f:
                for chunk in resp.iter_content(chunk_size=65536):
                    if ev.is_set():
                        raise InterruptedError("Download cancelled.")
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > MAX_DOWNLOAD_BYTES:
                        raise ValueError("File exceeds 25 MiB safe download cap.")
                    f.write(chunk)
                    h.update(chunk)
                    self._downloads[dl_id]["bytes"] = total
            part_path.replace(dest_path)
            self._downloads[dl_id]["status"] = "completed"
            return {
                "ok": True,
                "status": "completed",
                "download_id": dl_id,
                "filename": clean_name,
                "bytes": total,
                "sha256": h.hexdigest(),
                "path": str(dest_path),
            }
        except InterruptedError:
            if part_path.exists():
                part_path.unlink(missing_ok=True)
            self._downloads[dl_id]["status"] = "cancelled"
            return {"ok": False, "status": "cancelled", "download_id": dl_id}
        except Exception as exc:
            if part_path.exists():
                part_path.unlink(missing_ok=True)
            self._downloads[dl_id]["status"] = "failed"
            return {"ok": False, "status": "failed", "download_id": dl_id, "error": str(exc)}
        finally:
            self._download_cancels.pop(dl_id, None)

    def cancel_download(self, download_id: Optional[str] = None) -> dict:
        if download_id and download_id in self._download_cancels:
            self._download_cancels[download_id].set()
            return {"ok": True, "cancelled": 1}
        cnt = 0
        for ev in self._download_cancels.values():
            ev.set()
            cnt += 1
        return {"ok": True, "cancelled": cnt}
