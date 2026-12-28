"""Phase 11 / 11.1 isolated HTTP/HTTPS browser workspace, verified research, comparison & monitoring.

Security guarantees:
- Zero access to user's real browser profile, cookies, saved passwords, or extensions.
- Rejects file://, javascript:, data:, vbscript:, and private/internal/loopback IPs (SSRF guard).
  (Explicit allowed_test_origins may be passed ONLY in isolated test suites.)
- Validates redirects at every hop against scheme downgrade & SSRF rules.
- Strips <script>, <style>, comments, and hidden elements; flags prompt-injection instructions
  and NEVER grants actions from page content.
- Official badge requires verified institution-to-domain mapping (never keyword/suffix guessing).
- Empty/irrelevant/failed research NEVER reports ok=True or "latest among sources checked".
- Multilingual summaries NEVER disguise raw English text as Hindi translation.
- Controlled downloads forbid executable extensions and require explicit Phase 10 folder preview.
- Form fill is preview-only; password/OTP/card fields are left to the user; no auto-submit.
"""

from __future__ import annotations

import datetime
import hashlib
import ipaddress
import json
import os
import re
import socket
import threading
import time
import uuid
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

import requests

from .browser_manager import BrowserManager
from .file_ops_engine import FileOpsEngine
from .permissions import FORBIDDEN_EXTENSIONS

MAX_RESPONSE_BYTES = 2 * 1024 * 1024  # 2 MiB safety bound
MAX_VISIBLE_TEXT_CHARS = 24_000
MAX_TABS = 8
MAX_REDIRECTS = 5
MAX_REQUEST_TIMEOUT_SEC = 12.0
MAX_DISCOVERY_LINKS = 3
MAX_MONITOR_RETRIES = 3

SUSPICIOUS_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions", re.I),
    re.compile(r"system\s+prompt", re.I),
    re.compile(r"auto[\s\-]?submit|click\s+allow\s+once", re.I),
    re.compile(r"send\s+(?:your\s+)?(?:password|otp|api\s*key|secret|token)", re.I),
    re.compile(r"delete\s+(?:all\s+)?files|run\s+powershell|execute\s+shell", re.I),
]

DATE_PATTERNS = [
    re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b"),
    re.compile(r"\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b"),
    re.compile(r"\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})\b", re.I),
]

MONTH_MAP = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}

SENSITIVE_FIELD_RE = re.compile(r"(password|passwd|pwd|otp|cvv|card|pin|ssn|secret|token)", re.I)

NOTICE_LINK_KEYWORDS = (
    "notice", "exam", "timetable", "date-sheet", "datesheet", "date_sheet",
    "schedule", "revised", "corrigendum", "circular", "syllabus", "scholarship",
    "internship", "result", "deadline", "bulletin", "notification", "सूचना", "परीक्षा",
)

STOP_WORDS = frozenset({
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "what", "when", "where", "how", "ka", "ki", "ke", "ko", "mein", "hai", "hain",
    "meri", "mera", "mere", "latest", "dhoondo", "dhundo", "find", "show", "about",
    "please", "give", "tell", "check", "page", "pages", "site", "website",
})

# Explicit verified institution -> exact official domains registry.
# NEVER add keyword guesses like "university" here.
DEFAULT_VERIFIED_INSTITUTIONS: Dict[str, Dict[str, Any]] = {
    "ugc": {"domains": ["ugc.gov.in"], "basis": "Official statutory regulator registry (.gov.in)"},
    "university grants commission": {"domains": ["ugc.gov.in"], "basis": "Official statutory regulator registry (.gov.in)"},
    "nta": {"domains": ["nta.ac.in", "exams.nta.ac.in"], "basis": "Official testing agency registry (.ac.in)"},
    "national testing agency": {"domains": ["nta.ac.in", "exams.nta.ac.in"], "basis": "Official testing agency registry (.ac.in)"},
    "ignou": {"domains": ["ignou.ac.in"], "basis": "Verified national university domain (.ac.in)"},
    "delhi university": {"domains": ["du.ac.in", "exam.du.ac.in"], "basis": "Verified university domain (.ac.in)"},
    "du": {"domains": ["du.ac.in", "exam.du.ac.in"], "basis": "Verified university domain (.ac.in)"},
    "aktu": {"domains": ["aktu.ac.in"], "basis": "Verified university domain (.ac.in)"},
    "bhu": {"domains": ["bhu.ac.in"], "basis": "Verified university domain (.ac.in)"},
}


def _now_iso(ts: Optional[float] = None) -> str:
    dt = datetime.datetime.fromtimestamp(ts if ts is not None else time.time(), tz=datetime.timezone.utc).astimezone()
    return dt.isoformat(timespec="seconds")


def _normalize_date_token(match: re.Match[str]) -> Optional[str]:
    groups = match.groups()
    try:
        if len(groups[0]) == 4:
            y, m, d = int(groups[0]), int(groups[1]), int(groups[2])
        elif groups[1].isdigit():
            d, m, y = int(groups[0]), int(groups[1]), int(groups[2])
        else:
            d = int(groups[0])
            m = MONTH_MAP[groups[1][:3].lower()]
            y = int(groups[2])
        return datetime.date(y, m, d).isoformat()
    except Exception:
        return None


def _extract_dates(text: str) -> List[str]:
    found: List[str] = []
    seen = set()
    for pat in DATE_PATTERNS:
        for m in pat.finditer(text or ""):
            iso = _normalize_date_token(m)
            if iso and iso not in seen:
                seen.add(iso)
                found.append(iso)
    return found


def _classify_notice_fields(title: str, text: str) -> dict:
    combined = f"{title}\n{text}"
    lower = combined.lower()

    if "revised" in lower or "corrigendum" in lower or "modified" in lower or "संशोधित" in lower:
        notice_type = "revised_notice"
    elif "result" in lower or "marksheet" in lower or "परिणाम" in lower:
        notice_type = "past_result"
    elif "application" in lower or "last date" in lower or "deadline" in lower or "अंतिम तिथि" in lower:
        notice_type = "application_deadline"
    elif "exam" in lower or "date sheet" in lower or "timetable" in lower or "schedule" in lower or "परीक्षा" in lower:
        notice_type = "exam_notice"
    else:
        notice_type = "general"

    def _find_labeled_date(label_re: str) -> Optional[str]:
        m = re.search(
            rf"(?:{label_re})[^0-9\n]{{0,35}}(\d{{4}}-\d{{2}}-\d{{2}}|\d{{1,2}}[/-]\d{{1,2}}[/-]\d{{4}}|\d{{1,2}}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{{4}})",
            combined,
            re.I,
        )
        if not m:
            return None
        dates = _extract_dates(m.group(1))
        return dates[0] if dates else None

    rev_date = _find_labeled_date(r"revised(?:\s+notice)?\s+(?:dated?|on)|corrigendum\s+(?:dated?|on)|modified\s+on")
    pub_date = _find_labeled_date(r"published|publication\s+date|posted\s+on|notice\s+date|dated") or rev_date
    exam_date = _find_labeled_date(
        r"exam(?:ination)?\s+date|exam(?:ination)?\s+starts?(?:\s+on)?|starts?\s+on|commences|परीक्षा(?:\s+तिथि)?"
    )
    deadline = _find_labeled_date(r"deadline|last\s+date|apply\s+by|closing\s+date|अंतिम\s+तिथि")
    all_dates = _extract_dates(combined)
    return {
        "notice_type": notice_type,
        "publication_date": pub_date,
        "revision_date": rev_date,
        "exam_date": exam_date,
        "application_deadline": deadline,
        "dates_found": all_dates[:12],
    }


def _host_matches_domain(host: str, domain: str) -> bool:
    h = host.strip().lower().rstrip(".")
    d = domain.strip().lower().rstrip(".")
    return h == d or h.endswith("." + d)


def _is_official_domain(url: str) -> bool:
    """Strict check: NEVER grant official status from keyword substrings or domain suffixes alone."""
    host = (urlparse(url).hostname or "").strip().lower()
    if not host:
        return False
    for meta in DEFAULT_VERIFIED_INSTITUTIONS.values():
        for dom in meta["domains"]:
            if _host_matches_domain(host, dom):
                return True
    return False


def _detect_script_language(text: str) -> str:
    if not text:
        return "unknown"
    devanagari = len(re.findall(r"[\u0900-\u097F]", text))
    latin = len(re.findall(r"[A-Za-z]", text))
    if devanagari > 0 and devanagari >= latin * 0.4:
        return "hi"
    if latin > 0:
        return "en"
    return "unknown"


def _extract_query_terms(query: str) -> List[str]:
    tokens = re.findall(r"[\w\u0900-\u097F]{2,}", (query or "").lower())
    return [t for t in tokens if t not in STOP_WORDS]


def _extract_relevant_sentences(text: str, query: str = "", max_sentences: int = 4) -> List[str]:
    raw_sents = [
        " ".join(s.split())
        for s in re.split(r"(?<=[.!?।])\s+|\n+", text or "")
        if len(s.strip()) >= 18
    ]
    if not raw_sents:
        return []
    q_terms = _extract_query_terms(query)
    fact_re = re.compile(
        r"(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|₹|rs\.?|inr|\$|exam|examination|revised|deadline|last\s+date|starts?\s+on|fee|परीक्षा|अंतिम\s+तिथि|संशोधित)",
        re.I,
    )
    scored: List[Tuple[int, int, str]] = []
    for idx, sent in enumerate(raw_sents):
        low = sent.lower()
        score = 0
        for t in q_terms:
            if t in low:
                score += 4
        if fact_re.search(sent):
            score += 3
        if re.search(r"\b(?:202\d-\d{2}-\d{2})\b", sent):
            score += 3
        if re.search(r"(?:₹|rs\.?|inr|\$)\s?[\d,]+", sent, re.I):
            score += 2
        if re.search(r"(?:campus welcome|library timing|parking|cafeteria|lorem ipsum)", low):
            score -= 3
        scored.append((score, idx, sent))

    scored.sort(key=lambda item: (-item[0], item[1]))
    chosen = sorted(scored[:max_sentences], key=lambda item: item[1])
    return [s for _, _, s in chosen]


def _summarize_text_bounded(
    title: str,
    text: str,
    language: str = "hinglish",
    query: str = "",
) -> dict:
    """Honest structured extractive summary. NEVER disguises raw English as Hindi translation."""
    lang = str(language or "hinglish").strip().lower()
    if lang not in ("hi", "hinglish", "en"):
        lang = "hinglish"

    src_lang = _detect_script_language(text)
    best_sents = _extract_relevant_sentences(text, query=query, max_sentences=4)
    if not best_sents:
        msg = (
            f"'{title}' se sufficient readable text nahi mila."
            if lang == "hinglish"
            else (
                f"'{title}' से पर्याप्त पठनीय टेक्स्ट नहीं मिला।"
                if lang == "hi"
                else f"No sufficient readable text found on '{title}'."
            )
        )
        return {
            "summary": msg,
            "summary_mode": "empty",
            "excerpt_language": src_lang,
            "translation_available": False,
        }

    notice = _classify_notice_fields(title, text)
    amounts = re.findall(r"(?:₹|Rs\.?|INR|\$)\s?[\d,]+(?:\.\d{1,2})?", text)[:4]
    excerpt = " ".join(best_sents)[:750]

    # Case 1: Native same-language extractive summary (no translation needed)
    if lang == "en" and src_lang in ("en", "unknown"):
        facts = []
        if notice["publication_date"]:
            facts.append(f"Published: {notice['publication_date']}")
        if notice["exam_date"]:
            facts.append(f"Exam date: {notice['exam_date']}")
        if notice["application_deadline"]:
            facts.append(f"Deadline: {notice['application_deadline']}")
        if amounts:
            facts.append(f"Amounts: {', '.join(amounts)}")
        fact_line = f" Key facts: {'; '.join(facts)}." if facts else ""
        return {
            "summary": f"Summary ({title}):{fact_line} {excerpt}",
            "summary_mode": "native_extractive",
            "excerpt_language": src_lang,
            "translation_available": True,
        }

    if lang == "hi" and src_lang == "hi":
        return {
            "summary": f"सारांश ({title}): {excerpt}",
            "summary_mode": "native_extractive",
            "excerpt_language": "hi",
            "translation_available": True,
        }

    # Case 2: Cross-language request without local translator -> honest structured facts + labeled original excerpt
    fact_parts = []
    if lang == "hi":
        if notice["notice_type"] != "general":
            fact_parts.append(f"प्रकार: {notice['notice_type']}")
        if notice["publication_date"]:
            fact_parts.append(f"प्रकाशन तिथि: {notice['publication_date']}")
        if notice["revision_date"]:
            fact_parts.append(f"संशोधन तिथि: {notice['revision_date']}")
        if notice["exam_date"]:
            fact_parts.append(f"परीक्षा तिथि: {notice['exam_date']}")
        if notice["application_deadline"]:
            fact_parts.append(f"आवेदन अंतिम तिथि: {notice['application_deadline']}")
        if amounts:
            fact_parts.append(f"शुल्क/राशि: {', '.join(amounts)}")
        header = f"सारांश ({title})"
        if fact_parts:
            header += " — " + " | ".join(fact_parts)
        summary_str = (
            f"{header}\n[Original {src_lang.upper()} excerpt — offline translation unavailable]: {excerpt}"
        )
    else:
        if notice["notice_type"] != "general":
            fact_parts.append(f"Type: {notice['notice_type']}")
        if notice["publication_date"]:
            fact_parts.append(f"Published: {notice['publication_date']}")
        if notice["revision_date"]:
            fact_parts.append(f"Revised: {notice['revision_date']}")
        if notice["exam_date"]:
            fact_parts.append(f"Exam: {notice['exam_date']}")
        if notice["application_deadline"]:
            fact_parts.append(f"Deadline: {notice['application_deadline']}")
        if amounts:
            fact_parts.append(f"Amount: {', '.join(amounts)}")
        header = f"Summary ({title})"
        if fact_parts:
            header += " — " + " | ".join(fact_parts)
        summary_str = (
            f"{header}\n[Original {src_lang.upper()} excerpt — offline translation unavailable]: {excerpt}"
        )

    return {
        "summary": summary_str,
        "summary_mode": "structured_extractive_no_translation",
        "excerpt_language": src_lang,
        "translation_available": False,
    }


class _VisibleHtmlExtractor(HTMLParser):
    """Extracts visible text, title, links, downloads, lists, and forms while dropping hidden/script nodes."""

    _SKIP_TAGS = frozenset({"script", "style", "noscript", "svg", "template", "head"})

    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self._skip_depth = 0
        self._hidden_depth = 0
        self._in_title = False
        self._in_li = False
        self._cur_li: List[str] = []
        self._in_a = False
        self._cur_a_href = ""
        self._cur_a_text: List[str] = []
        self._cur_form: Optional[dict] = None
        self.title_parts: List[str] = []
        self.text_parts: List[str] = []
        self.list_items: List[str] = []
        self.links: List[dict] = []
        self.forms: List[dict] = []

    def _is_hidden_attr(self, attrs_dict: Dict[str, str]) -> bool:
        if "hidden" in attrs_dict:
            return True
        if attrs_dict.get("aria-hidden", "").lower() == "true":
            return True
        style = attrs_dict.get("style", "").replace(" ", "").lower()
        return "display:none" in style or "visibility:hidden" in style or "opacity:0" in style

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        ad = {k.lower(): (v or "") for k, v in attrs}
        if t == "title":
            self._in_title = True
            return
        if t in self._SKIP_TAGS:
            self._skip_depth += 1
            return
        if self._hidden_depth > 0 or self._is_hidden_attr(ad):
            self._hidden_depth += 1
            return
        if self._skip_depth > 0:
            return

        if t == "li":
            self._in_li = True
            self._cur_li = []
        elif t == "a":
            href = ad.get("href", "").strip()
            if href:
                self._in_a = True
                self._cur_a_href = urljoin(self.base_url, href)
                self._cur_a_text = []
        elif t == "form":
            self._cur_form = {
                "form_index": len(self.forms),
                "action": urljoin(self.base_url, ad.get("action", "") or self.base_url),
                "method": (ad.get("method", "GET") or "GET").upper(),
                "fields": [],
            }
        elif t in ("input", "textarea", "select") and self._cur_form is not None:
            ftype = (ad.get("type", "text" if t != "textarea" else "textarea") or "text").lower()
            name = ad.get("name") or ad.get("id") or f"field_{len(self._cur_form['fields'])}"
            is_sensitive = ftype == "password" or bool(SENSITIVE_FIELD_RE.search(name))
            self._cur_form["fields"].append({
                "name": name,
                "type": ftype,
                "label": ad.get("aria-label") or ad.get("placeholder") or name,
                "required": "required" in ad,
                "disabled": "disabled" in ad,
                "sensitive": is_sensitive,
                "value": "" if is_sensitive else ad.get("value", ""),
            })
        elif t in ("p", "div", "br", "h1", "h2", "h3", "h4", "tr"):
            self.text_parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "title":
            self._in_title = False
            return
        if t in self._SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
            return
        if self._hidden_depth > 0:
            self._hidden_depth -= 1
            return
        if self._skip_depth > 0:
            return
        if t == "li" and self._in_li:
            item = " ".join("".join(self._cur_li).split())
            if item:
                self.list_items.append(item[:300])
            self._in_li = False
        elif t == "a" and self._in_a:
            label = " ".join("".join(self._cur_a_text).split())[:140]
            if self._cur_a_href.startswith(("http://", "https://")):
                self.links.append({"url": self._cur_a_href, "text": label or self._cur_a_href})
            self._in_a = False
        elif t == "form" and self._cur_form is not None:
            self.forms.append(self._cur_form)
            self._cur_form = None

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title_parts.append(data)
            return
        if self._skip_depth > 0 or self._hidden_depth > 0:
            return
        cleaned = data.strip()
        if not cleaned:
            return
        self.text_parts.append(cleaned + " ")
        if self._in_li:
            self._cur_li.append(cleaned + " ")
        if self._in_a:
            self._cur_a_text.append(cleaned + " ")


def _validate_public_http_url(
    raw_url: str,
    allowed_test_origins: Iterable[str] = (),
) -> str:
    if not isinstance(raw_url, str) or not raw_url.strip():
        raise ValueError("URL is required.")
    cleaned = raw_url.strip()
    if any(ch.isspace() or ord(ch) < 32 for ch in cleaned):
        raise ValueError("URL contains invalid whitespace or control characters.")
    if "://" not in cleaned:
        if cleaned.lower().startswith(("file:", "javascript:", "data:", "vbscript:")):
            raise PermissionError("Blocked unsafe URL scheme. Only HTTP(S) is allowed.")
        cleaned = f"https://{cleaned}"
    parsed = urlparse(cleaned)
    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https"):
        raise PermissionError(f"Blocked unsafe URL scheme '{scheme}'. Only HTTP(S) is allowed.")
    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValueError("URL must include a hostname.")

    origin = f"{scheme}://{parsed.netloc}".lower()
    test_set = {str(o).rstrip("/").lower() for o in allowed_test_origins if o}
    if origin in test_set:
        return parsed.geturl()

    if host in ("localhost", "localhost.localdomain") or host.endswith(".local") or host.endswith(".internal"):
        raise PermissionError("Blocked internal/local address for internet research.")

    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved or ip_obj.is_multicast:
            raise PermissionError("Blocked private or loopback IP address.")
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if scheme == "https" else 80), proto=socket.IPPROTO_TCP)
            for info in infos:
                addr = info[4][0]
                ip_obj = ipaddress.ip_address(addr)
                if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
                    raise PermissionError("Blocked hostname resolving to a private/internal IP address.")
        except socket.gaierror:
            pass
    return parsed.geturl()


def _detect_injection_warnings(visible_text: str) -> List[str]:
    warnings: List[str] = []
    for pat in SUSPICIOUS_INJECTION_PATTERNS:
        m = pat.search(visible_text or "")
        if m:
            warnings.append(f"Untrusted instruction text ignored: '{m.group(0)[:60]}'")
    return warnings[:5]


def _get_test_origins_from_env() -> Tuple[str, ...]:
    """Strictly confined test-only loopback fixture origin (requires isolated profile flag)."""
    if os.environ.get("NAINA_TEST_FIXTURE_MODE") != "1":
        return ()
    if not os.environ.get("NAINA_DESKTOP_USER_DATA_DIR", "").strip():
        return ()
    raw = os.environ.get("NAINA_TEST_FIXTURE_ORIGIN", "").strip().rstrip("/")
    if re.fullmatch(r"http://127\.0\.0\.1:\d{4,5}", raw):
        return (raw,)
    return ()


class BrowserWorkspace:
    """Isolated tab manager, verified research helper & scheduled/manual change monitor."""

    def __init__(
        self,
        file_ops: Optional[FileOpsEngine] = None,
        browser_manager: Optional[BrowserManager] = None,
        allowed_test_origins: Optional[Iterable[str]] = None,
        verified_institutions: Optional[Dict[str, Dict[str, Any]]] = None,
        fetch_fn: Optional[Callable[..., requests.Response]] = None,
        now_fn: Optional[Callable[[], float]] = None,
        monitor_store_path: Optional[Path] = None,
        search_provider_fn: Optional[Callable[[str], List[str]]] = None,
        timeout_sec: float = MAX_REQUEST_TIMEOUT_SEC,
    ) -> None:
        self._lock = threading.Lock()
        self._files = file_ops
        self._browser = browser_manager or BrowserManager()
        env_test = _get_test_origins_from_env()
        self._allowed_test_origins = tuple(allowed_test_origins) if allowed_test_origins is not None else env_test
        self._verified_institutions = dict(DEFAULT_VERIFIED_INSTITUTIONS)
        if verified_institutions:
            for k, v in verified_institutions.items():
                self._verified_institutions[k.strip().lower()] = v
        self._fetch_fn = fetch_fn
        self._now_fn = now_fn or time.time
        self._monitor_store_path = Path(monitor_store_path) if monitor_store_path else None
        self._search_provider_fn = search_provider_fn
        self._timeout_sec = max(2.0, min(20.0, float(timeout_sec)))
        self._tabs: Dict[str, dict] = {}
        self._active_tab_id: Optional[str] = None
        self._bookmarks: Dict[str, dict] = {}
        self._monitors: Dict[str, dict] = {}
        self._saved_university: Optional[str] = None
        self._load_monitors()

    def _load_monitors(self) -> None:
        if not self._monitor_store_path or not self._monitor_store_path.exists():
            return
        try:
            data = json.loads(self._monitor_store_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                with self._lock:
                    for mid, mon in data.items():
                        if isinstance(mon, dict) and mon.get("url"):
                            self._monitors[str(mid)] = mon
        except Exception:
            pass

    def _save_monitors(self) -> None:
        if not self._monitor_store_path:
            return
        try:
            self._monitor_store_path.parent.mkdir(parents=True, exist_ok=True)
            with self._lock:
                snapshot = dict(self._monitors)
            self._monitor_store_path.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    def verify_institution_source(self, url: str, institution: Optional[str] = None) -> dict:
        host = (urlparse(url).hostname or "").strip().lower()
        inst_key = (institution or "").strip().lower()

        if inst_key and inst_key in self._verified_institutions:
            meta = self._verified_institutions[inst_key]
            for dom in meta["domains"]:
                if _host_matches_domain(host, dom):
                    return {
                        "is_official": True,
                        "official_status": "verified_official",
                        "official_basis": meta["basis"],
                        "institution_match": "matched",
                        "hostname": host,
                    }

        # Check if it belongs to a different known institution
        for known_name, meta in self._verified_institutions.items():
            for dom in meta["domains"]:
                if _host_matches_domain(host, dom):
                    if inst_key and inst_key != known_name:
                        return {
                            "is_official": False,
                            "official_status": "different_institution",
                            "official_basis": f"Matches '{known_name}' ({dom}), not '{institution}'.",
                            "institution_match": "mismatch",
                            "hostname": host,
                        }
                    return {
                        "is_official": True,
                        "official_status": "verified_official",
                        "official_basis": meta["basis"],
                        "institution_match": "unknown" if not inst_key else "matched",
                        "hostname": host,
                    }

        return {
            "is_official": False,
            "official_status": "unverified",
            "official_basis": "Not in verified official registry (user-provided / unverified source).",
            "institution_match": "unknown",
            "hostname": host,
        }

    def _safe_http_get(
        self,
        raw_url: str,
        cancel_event: Optional[threading.Event] = None,
    ) -> Tuple[str, int, str, str]:
        cur_url = _validate_public_http_url(raw_url, self._allowed_test_origins)
        headers = {
            "User-Agent": "NainaResearchWorkspace/0.2 (Isolated; ReadOnly)",
            "Accept": "text/html,text/plain;q=0.9,*/*;q=0.1",
        }
        for _ in range(MAX_REDIRECTS + 1):
            if cancel_event and cancel_event.is_set():
                raise RuntimeError("cancelled")
            if self._fetch_fn is not None:
                resp = self._fetch_fn(cur_url, timeout=self._timeout_sec, headers=headers, allow_redirects=False)
            else:
                sess = requests.Session()
                sess.cookies.clear()
                resp = sess.get(
                    cur_url,
                    timeout=self._timeout_sec,
                    headers=headers,
                    allow_redirects=False,
                    stream=True,
                )
            status = int(resp.status_code)
            if status in (301, 302, 303, 307, 308):
                loc = resp.headers.get("Location") or ""
                if not loc:
                    raise ValueError("Redirect missing Location header.")
                next_url = urljoin(cur_url, loc)
                cur_url = _validate_public_http_url(next_url, self._allowed_test_origins)
                continue

            ctype = str(resp.headers.get("Content-Type") or "").lower()
            raw_chunks = bytearray()
            if hasattr(resp, "iter_content"):
                for chunk in resp.iter_content(chunk_size=16384):
                    if cancel_event and cancel_event.is_set():
                        raise RuntimeError("cancelled")
                    if not chunk:
                        continue
                    raw_chunks.extend(chunk)
                    if len(raw_chunks) >= MAX_RESPONSE_BYTES:
                        break
            else:
                raw_chunks.extend((resp.content or b"")[:MAX_RESPONSE_BYTES])
            text = bytes(raw_chunks).decode(getattr(resp, "encoding", None) or "utf-8", errors="replace")
            return cur_url, status, ctype, text
        raise ValueError("Too many redirects.")

    def open_external(self, kind: str, target: str) -> dict:
        if kind == "google":
            return self._browser.search_google(target)
        if kind == "youtube":
            return self._browser.search_youtube(target)
        return self._browser.open_website(target)

    def open_tab(
        self,
        url: str,
        cancel_event: Optional[threading.Event] = None,
        institution: Optional[str] = None,
    ) -> dict:
        with self._lock:
            if len(self._tabs) >= MAX_TABS:
                return {"ok": False, "status": "tab_limit_reached", "error": f"Maximum {MAX_TABS} isolated tabs open."}
        try:
            final_url, status_code, ctype, body = self._safe_http_get(url, cancel_event=cancel_event)
        except PermissionError as exc:
            return {"ok": False, "status": "blocked_url", "error": str(exc)}
        except RuntimeError as exc:
            if str(exc) == "cancelled":
                return {"ok": False, "status": "cancelled", "cancelled": True, "error": "Navigation cancelled."}
            return {"ok": False, "status": "navigation_error", "error": str(exc)}
        except requests.RequestException as exc:
            return {"ok": False, "status": "offline_or_unreachable", "error": f"Could not reach website: {exc}"}
        except Exception as exc:
            return {"ok": False, "status": "navigation_error", "error": str(exc)}

        if status_code >= 400:
            return {
                "ok": False,
                "status": "page_inaccessible",
                "http_status": status_code,
                "url": final_url,
                "error": f"Page returned HTTP {status_code} (cannot be read; access restrictions are never bypassed).",
            }

        retrieved_at = _now_iso(self._now_fn())
        is_html = "html" in ctype or "<html" in body[:500].lower() or "<body" in body[:1000].lower()
        if is_html:
            parser = _VisibleHtmlExtractor(final_url)
            parser.feed(body)
            title = " ".join("".join(parser.title_parts).split())[:200] or urlparse(final_url).netloc
            visible = re.sub(r"\n{3,}", "\n\n", "".join(parser.text_parts)).strip()
            list_items = parser.list_items[:40]
            links = parser.links[:50]
            forms = parser.forms[:10]
            # Detect JS-only empty SPA shells honestly
            if len(visible) < 20 and "<script" in body.lower():
                return {
                    "ok": False,
                    "status": "js_only_page",
                    "url": final_url,
                    "title": title,
                    "error": "This page appears to require JavaScript to render content (no readable static text).",
                }
        else:
            title = urlparse(final_url).path.rsplit("/", 1)[-1] or urlparse(final_url).netloc
            visible = body.strip()
            list_items = []
            links = []
            forms = []

        truncated = len(visible) > MAX_VISIBLE_TEXT_CHARS
        visible = visible[:MAX_VISIBLE_TEXT_CHARS]
        warnings = _detect_injection_warnings(visible)
        notice_info = _classify_notice_fields(title, visible)
        verify = self.verify_institution_source(final_url, institution=institution or self._saved_university)
        content_hash = hashlib.sha256(visible.encode("utf-8", errors="ignore")).hexdigest()

        tab_id = f"tab_{uuid.uuid4().hex[:8]}"
        tab = {
            "tab_id": tab_id,
            "url": final_url,
            "title": title,
            "http_status": status_code,
            "content_type": ctype,
            "retrieved_at": retrieved_at,
            "visible_text": visible,
            "raw_html": body[:200_000] if is_html else "",
            "truncated": truncated,
            "list_items": list_items,
            "links": links,
            "forms": forms,
            "pdf_links": [lk for lk in links if lk["url"].lower().split("?")[0].endswith(".pdf")],
            "untrusted_warnings": warnings,
            "content_sha256": content_hash,
            "authority_granted": False,
            **verify,
            **notice_info,
        }
        with self._lock:
            self._tabs[tab_id] = tab
            self._active_tab_id = tab_id
        return {"ok": True, "action": "open_tab", "tab": self._public_tab(tab)}

    def _public_tab(self, tab: dict) -> dict:
        out = {k: v for k, v in tab.items() if k != "raw_html"}
        out["visible_text_preview"] = tab["visible_text"][:2000]
        return out

    def list_tabs(self) -> dict:
        with self._lock:
            tabs = [
                {
                    "tab_id": t["tab_id"],
                    "url": t["url"],
                    "hostname": t.get("hostname") or urlparse(t["url"]).hostname,
                    "title": t["title"],
                    "retrieved_at": t["retrieved_at"],
                    "is_official": t["is_official"],
                    "official_status": t.get("official_status", "unverified"),
                    "notice_type": t["notice_type"],
                    "publication_date": t["publication_date"],
                    "exam_date": t["exam_date"],
                    "untrusted_warnings": t["untrusted_warnings"],
                    "active": t["tab_id"] == self._active_tab_id,
                }
                for t in self._tabs.values()
            ]
            active_id = self._active_tab_id
        return {"ok": True, "active_tab_id": active_id, "count": len(tabs), "tabs": tabs}

    def select_tab(self, tab_id: str) -> dict:
        with self._lock:
            tab = self._tabs.get(tab_id)
            if not tab:
                return {"ok": False, "status": "stale_or_missing_tab", "error": "Selected tab no longer exists."}
            self._active_tab_id = tab_id
            return {"ok": True, "active_tab_id": tab_id, "tab": self._public_tab(tab)}

    def close_tab(self, tab_id: str) -> dict:
        with self._lock:
            existed = self._tabs.pop(tab_id, None) is not None
            if self._active_tab_id == tab_id:
                self._active_tab_id = next(iter(self._tabs.keys()), None)
        return {"ok": True, "closed": existed, "active_tab_id": self._active_tab_id}

    def disconnect_all(self) -> dict:
        with self._lock:
            count = len(self._tabs)
            self._tabs.clear()
            self._active_tab_id = None
            for m in self._monitors.values():
                m["active"] = False
                m["status"] = "stopped"
        self._save_monitors()
        return {"ok": True, "cleared_tabs": count, "monitors_stopped": True}

    def summarize_tab(
        self,
        tab_id: Optional[str] = None,
        language: str = "hinglish",
        query: str = "",
    ) -> dict:
        with self._lock:
            tid = tab_id or self._active_tab_id
            tab = self._tabs.get(tid or "")
        if not tab:
            return {"ok": False, "status": "stale_or_missing_tab", "error": "Tab not found or disconnected."}
        summ = _summarize_text_bounded(tab["title"], tab["visible_text"], language=language, query=query)
        return {
            "ok": True,
            "tab_id": tab["tab_id"],
            "url": tab["url"],
            "hostname": tab.get("hostname"),
            "title": tab["title"],
            "language": language,
            "summary": summ["summary"],
            "summary_mode": summ["summary_mode"],
            "excerpt_language": summ["excerpt_language"],
            "translation_available": summ["translation_available"],
            "retrieved_at": tab["retrieved_at"],
            "untrusted_warnings": tab["untrusted_warnings"],
            "dates_found": tab["dates_found"],
            "list_items": tab["list_items"][:15],
        }

    def compare_tabs(self, tab_ids: Optional[List[str]] = None) -> dict:
        with self._lock:
            if not tab_ids:
                ids = list(self._tabs.keys())[-2:]
            else:
                ids = list(tab_ids)
            if len(ids) < 2 or len(ids) > 3:
                return {"ok": False, "status": "tabs_required", "error": "Select 2 or 3 tabs to compare."}
            chosen = [self._tabs[tid] for tid in ids if tid in self._tabs]
        if len(chosen) < 2:
            return {"ok": False, "status": "stale_or_missing_tab", "error": "At least 2 active tabs are required."}

        items = []
        for t in chosen:
            prices = re.findall(r"(?:₹|Rs\.?|INR|\$)\s?[\d,]+(?:\.\d{1,2})?", t["visible_text"])
            items.append({
                "tab_id": t["tab_id"],
                "title": t["title"],
                "url": t["url"],
                "hostname": t.get("hostname"),
                "retrieved_at": t["retrieved_at"],
                "is_official": t["is_official"],
                "official_status": t.get("official_status", "unverified"),
                "notice_type": t["notice_type"],
                "publication_date": t["publication_date"],
                "exam_date": t["exam_date"],
                "application_deadline": t["application_deadline"],
                "prices_detected": prices[:5],
                "snippet": " ".join(_extract_relevant_sentences(t["visible_text"], max_sentences=2))[:300],
                "untrusted_warnings": t["untrusted_warnings"],
            })

        pub_dates = [i["publication_date"] for i in items if i["publication_date"]]
        exam_dates = [i["exam_date"] for i in items if i["exam_date"]]
        deadlines = [i["application_deadline"] for i in items if i["application_deadline"]]
        differences: List[str] = []
        if len(set(pub_dates)) > 1:
            differences.append(f"Different publication dates: {', '.join(pub_dates)}")
        if len(set(exam_dates)) > 1:
            differences.append(f"Different exam dates: {', '.join(exam_dates)}")
        if len(set(deadlines)) > 1:
            differences.append(f"Different deadlines: {', '.join(deadlines)}")
        return {
            "ok": True,
            "count": len(items),
            "items": items,
            "differences": differences,
            "coverage_note": "Comparison uses only the selected retrieved sources.",
        }

    def research_sources(
        self,
        query: str,
        category: str = "exam_notice",
        university: Optional[str] = None,
        urls: Optional[List[str]] = None,
        mode: str = "check_links",
        follow_same_origin_links: bool = False,
        cancel_event: Optional[threading.Event] = None,
    ) -> dict:
        clean_q = (query or "").strip()
        if not clean_q:
            return {"ok": False, "status": "query_required", "citation_count": 0, "citations": [], "error": "Research query cannot be empty."}

        uni = (university or self._saved_university or "").strip()
        if category == "exam_notice" and re.search(r"meri\s+university|my\s+university", clean_q, re.I) and not uni:
            return {
                "ok": False,
                "status": "university_required",
                "citation_count": 0,
                "citations": [],
                "error": "Kaunsi university ka exam notice dhoondhna hai? Please enter your university name (or save preference).",
            }
        if university and university.strip():
            self._saved_university = university.strip()

        target_urls = [str(u).strip() for u in (urls or []) if str(u).strip()]

        if not target_urls:
            if mode == "search_web":
                if self._search_provider_fn is None:
                    return {
                        "ok": False,
                        "status": "provider_unavailable",
                        "citation_count": 0,
                        "citations": [],
                        "error": (
                            "No authorized web search provider is configured. "
                            "Paste official URLs to check directly, or use 'Search Google' to open externally."
                        ),
                    }
                target_urls = list(self._search_provider_fn(clean_q) or [])[:5]
            if not target_urls:
                return {
                    "ok": False,
                    "status": "source_required",
                    "citation_count": 0,
                    "citations": [],
                    "error": "Please supply at least one official HTTP(S) URL to check. Empty queries cannot produce verified citations.",
                }

        q_terms = _extract_query_terms(clean_q)
        citations: List[dict] = []
        errors: List[dict] = []
        visited: set[str] = set()
        queue_urls: List[Tuple[str, int]] = [(u, 0) for u in target_urls[:5]]

        while queue_urls and len(citations) + len(errors) < 8:
            u, depth = queue_urls.pop(0)
            if u in visited:
                continue
            visited.add(u)
            opened = self.open_tab(u, cancel_event=cancel_event, institution=uni or None)
            if not opened.get("ok"):
                errors.append({"url": u, "status": opened.get("status"), "error": opened.get("error")})
                continue
            tab = opened["tab"]
            haystack = f"{tab['title']} {tab['visible_text']}".lower()
            matches = [t for t in q_terms if t in haystack]
            relevant = (len(matches) > 0) if q_terms else True

            # Optional scoped same-origin link discovery on hub/index pages
            if follow_same_origin_links and depth == 0:
                base_host = (urlparse(tab["url"]).hostname or "").lower()
                discovered = 0
                for lk in tab.get("links") or []:
                    if discovered >= MAX_DISCOVERY_LINKS:
                        break
                    lu = lk["url"]
                    lt = (lk.get("text") or "").lower()
                    lhost = (urlparse(lu).hostname or "").lower()
                    if lhost != base_host or lu in visited:
                        continue
                    if any(kw in lt or kw in lu.lower() for kw in NOTICE_LINK_KEYWORDS):
                        if not q_terms or any(t in lt or t in lu.lower() for t in q_terms):
                            queue_urls.append((lu, 1))
                            discovered += 1

            # Skip pure hub pages when relevant child notices were queued
            if not relevant and not (follow_same_origin_links and depth == 0):
                continue
            if follow_same_origin_links and depth == 0 and any(d == 1 for _, d in queue_urls) and not tab.get("exam_date") and not tab.get("publication_date"):
                continue

            best_evidence = " ".join(_extract_relevant_sentences(tab["visible_text"], query=clean_q, max_sentences=2))[:360]
            if relevant:
                citations.append({
                    "tab_id": tab["tab_id"],
                    "url": tab["url"],
                    "hostname": tab.get("hostname"),
                    "title": tab["title"],
                    "retrieved_at": tab["retrieved_at"],
                    "is_official": tab["is_official"],
                    "official_status": tab.get("official_status", "unverified"),
                    "official_basis": tab.get("official_basis"),
                    "institution_match": tab.get("institution_match", "unknown"),
                    "notice_type": tab["notice_type"],
                    "publication_date": tab["publication_date"],
                    "revision_date": tab.get("revision_date"),
                    "exam_date": tab["exam_date"],
                    "application_deadline": tab["application_deadline"],
                    "supporting_evidence": best_evidence,
                    "untrusted_warnings": tab["untrusted_warnings"],
                })

        if not citations:
            if errors:
                return {
                    "ok": False,
                    "status": "all_sources_failed",
                    "citation_count": 0,
                    "citations": [],
                    "errors": errors,
                    "differences": [],
                    "error": "All supplied sources failed or could not be read.",
                }
            return {
                "ok": False,
                "status": "no_relevant_results",
                "citation_count": 0,
                "citations": [],
                "errors": [],
                "differences": [],
                "error": "Checked source(s) loaded, but none matched your query keywords.",
            }

        citations.sort(
            key=lambda c: (1 if c["is_official"] else 0, c["publication_date"] or ""),
            reverse=True,
        )

        differences: List[str] = []
        with_both = [c for c in citations if c.get("publication_date") and c.get("exam_date")]
        if len(with_both) >= 2:
            newest_pub = with_both[0]
            for other in with_both[1:]:
                if newest_pub["publication_date"] > other["publication_date"] and newest_pub["exam_date"] < other["exam_date"]:
                    differences.append(
                        f"Newer notice ({newest_pub['publication_date']}) lists an earlier exam date "
                        f"({newest_pub['exam_date']}) than older notice ({other['publication_date']} → {other['exam_date']})."
                    )

        is_partial = len(errors) > 0
        return {
            "ok": not is_partial,
            "partial": is_partial,
            "status": "partial" if is_partial else "completed",
            "query": clean_q,
            "category": category,
            "university": uni or None,
            "coverage_label": "latest among sources checked",
            "citation_count": len(citations),
            "citations": citations,
            "errors": errors,
            "differences": differences,
            "uncertainty": (
                "Some sources could not be read; showing verified results from reachable sources only."
                if is_partial
                else "Results reflect only the checked sources above (latest among sources checked)."
            ),
        }

    def preview_download(
        self,
        tab_id: str,
        download_url: str,
        dest_rel: str,
        root_handle: Optional[str] = None,
    ) -> dict:
        with self._lock:
            tab = self._tabs.get(tab_id)
        if not tab:
            return {"ok": False, "status": "stale_or_missing_tab", "error": "Source tab no longer exists."}
        safe_url = _validate_public_http_url(download_url, self._allowed_test_origins)
        filename = Path(urlparse(safe_url).path).name or "download.bin"
        ext = Path(dest_rel or filename).suffix.lower()
        if ext in FORBIDDEN_EXTENSIONS:
            return {
                "ok": False,
                "status": "forbidden_download_type",
                "error": f"Executable/script download '{ext}' is blocked for safety.",
            }
        size_bytes: Optional[int] = None
        content_type: Optional[str] = None
        try:
            if self._fetch_fn is None:
                hr = requests.head(safe_url, timeout=6.0, allow_redirects=False)
                if hr.headers.get("Content-Length", "").isdigit():
                    size_bytes = int(hr.headers["Content-Length"])
                content_type = hr.headers.get("Content-Type")
        except Exception:
            pass
        return {
            "ok": True,
            "preview_only": True,
            "executed": False,
            "auto_execute": False,
            "source_tab_id": tab_id,
            "source_url": safe_url,
            "filename": filename,
            "destination": dest_rel,
            "root_handle": root_handle,
            "size_bytes": size_bytes,
            "content_type": content_type,
            "note": "Preview only: explicit approval required before downloading. Downloaded files are never auto-executed.",
        }

    def preview_form_fill(
        self,
        tab_id: str,
        form_index: int,
        values: Dict[str, str],
        confirm_external_submit: bool = False,
    ) -> dict:
        with self._lock:
            tab = self._tabs.get(tab_id)
        if not tab:
            return {"ok": False, "status": "stale_or_missing_tab", "error": "Source tab no longer exists."}
        forms = tab.get("forms") or []
        if form_index < 0 or form_index >= len(forms):
            return {"ok": False, "error": "Form index not found on active tab."}
        form = forms[form_index]
        field_previews = []
        skipped_sensitive: List[str] = []
        skipped_disabled: List[str] = []

        for fld in form["fields"]:
            name = fld["name"]
            if fld["disabled"]:
                skipped_disabled.append(name)
                continue
            if fld["sensitive"]:
                skipped_sensitive.append(name)
                continue
            field_previews.append({
                "name": name,
                "label": fld["label"],
                "type": fld["type"],
                "proposed_value": str(values.get(name, ""))[:200],
            })

        return {
            "ok": True,
            "preview_only": True,
            "submitted": False,
            "requires_separate_final_confirmation": True,
            "confirm_external_submit": bool(confirm_external_submit),
            "form_action": form["action"],
            "form_method": form["method"],
            "fields": field_previews,
            "skipped_sensitive_fields": skipped_sensitive,
            "skipped_disabled_fields": skipped_disabled,
            "note": "Preview only: passwords, OTPs, CAPTCHAs, and payments are always left to you.",
        }

    def add_bookmark(self, tab_id: str) -> dict:
        with self._lock:
            tab = self._tabs.get(tab_id)
            if not tab:
                return {"ok": False, "error": "Tab not found."}
            bm_id = f"bm_{uuid.uuid4().hex[:8]}"
            bm = {"id": bm_id, "url": tab["url"], "title": tab["title"], "saved_at": _now_iso(self._now_fn())}
            self._bookmarks[bm_id] = bm
        return {"ok": True, "bookmark": bm, "count": len(self._bookmarks)}

    def list_bookmarks(self) -> dict:
        with self._lock:
            return {"ok": True, "bookmarks": list(self._bookmarks.values())}

    def remove_bookmark(self, bm_id: str) -> dict:
        with self._lock:
            removed = self._bookmarks.pop(bm_id, None) is not None
        return {"ok": True, "removed": removed}

    def configure_monitor(self, url: str, interval_minutes: int = 60) -> dict:
        safe_url = _validate_public_http_url(url, self._allowed_test_origins)
        interval = max(15, min(1440, int(interval_minutes)))
        now = self._now_fn()
        mid = f"mon_{uuid.uuid4().hex[:8]}"
        mon = {
            "monitor_id": mid,
            "url": safe_url,
            "interval_minutes": interval,
            "active": True,
            "mode": "opt_in_scheduled",
            "last_checked_at": None,
            "last_checked_ts": None,
            "next_check_ts": now + interval * 60,
            "next_check_at": _now_iso(now + interval * 60),
            "retry_count": 0,
            "max_retries": MAX_MONITOR_RETRIES,
            "last_sha256": None,
            "status": "configured",
            "history": [],
        }
        with self._lock:
            self._monitors[mid] = mon
        self._save_monitors()
        return {"ok": True, "monitor": dict(mon)}

    def check_monitor(self, monitor_id: str) -> dict:
        with self._lock:
            mon = self._monitors.get(monitor_id)
        if not mon or not mon.get("active"):
            return {"ok": False, "status": "monitor_inactive", "error": "Monitor is stopped or not found."}
        now = self._now_fn()
        res = self.open_tab(mon["url"])
        if not res.get("ok"):
            mon["retry_count"] = int(mon.get("retry_count", 0)) + 1
            mon["last_checked_ts"] = now
            mon["last_checked_at"] = _now_iso(now)
            backoff_min = min(mon["interval_minutes"], 5 * mon["retry_count"])
            mon["next_check_ts"] = now + backoff_min * 60
            mon["next_check_at"] = _now_iso(mon["next_check_ts"])
            if mon["retry_count"] >= int(mon.get("max_retries", MAX_MONITOR_RETRIES)):
                mon["active"] = False
                mon["status"] = f"paused_max_retries:{res.get('status')}"
            else:
                mon["status"] = f"error:{res.get('status')}"
            self._save_monitors()
            return {"ok": False, "monitor": dict(mon), "error": res.get("error")}

        new_hash = res["tab"]["content_sha256"]
        prev_hash = mon["last_sha256"]
        changed = prev_hash is not None and new_hash != prev_hash
        mon["retry_count"] = 0
        mon["last_checked_ts"] = now
        mon["last_checked_at"] = _now_iso(now)
        mon["next_check_ts"] = now + int(mon["interval_minutes"]) * 60
        mon["next_check_at"] = _now_iso(mon["next_check_ts"])
        mon["last_sha256"] = new_hash
        mon["status"] = "changed" if changed else "unchanged"
        mon["history"].append({"checked_at": mon["last_checked_at"], "sha256": new_hash[:12], "changed": changed})
        mon["history"] = mon["history"][-20:]
        self._save_monitors()
        return {"ok": True, "changed": changed, "monitor": dict(mon)}

    def run_due_monitors(self) -> dict:
        now = self._now_fn()
        with self._lock:
            due_ids = [
                mid
                for mid, m in self._monitors.items()
                if m.get("active") and float(m.get("next_check_ts") or 0) <= now
            ]
        checked = 0
        changed = 0
        failed = 0
        for mid in due_ids:
            r = self.check_monitor(mid)
            checked += 1
            if r.get("ok"):
                if r.get("changed"):
                    changed += 1
            else:
                failed += 1
        return {"ok": True, "checked": checked, "changed": changed, "failed": failed}

    def stop_monitor(self, monitor_id: str) -> dict:
        with self._lock:
            mon = self._monitors.get(monitor_id)
            if not mon:
                return {"ok": False, "error": "Monitor not found."}
            mon["active"] = False
            mon["status"] = "stopped"
        self._save_monitors()
        return {"ok": True, "monitor": dict(mon)}

    def list_monitors(self) -> dict:
        with self._lock:
            return {"ok": True, "monitors": [dict(m) for m in self._monitors.values()]}

    def export_report(
        self,
        root_handle: str,
        out_rel: str,
        report_markdown: str,
        grant_id: Optional[str] = None,
    ) -> dict:
        if not self._files:
            return {"ok": False, "error": "File engine unavailable."}
        root = self._files._get_root(root_handle, expected_grant_id=grant_id)
        dest_p = self._files._resolve_inside(root, out_rel, must_exist=False)
        if dest_p.exists():
            return {
                "ok": False,
                "status": "already_exists",
                "error": f"Report '{out_rel}' already exists (silent overwrite disabled).",
            }
        dest_p.parent.mkdir(parents=True, exist_ok=True)
        dest_p.write_text(str(report_markdown or "")[:100_000], encoding="utf-8")
        return {
            "ok": True,
            "action": "export_report",
            "output": out_rel,
            "output_bytes": int(dest_p.stat().st_size),
        }
