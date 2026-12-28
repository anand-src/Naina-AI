"""Phase 11.1 reproduction & acceptance tests (local test-only HTTP origin)."""

from __future__ import annotations

import http.server
import json
import shutil
import tempfile
import threading
import unittest
from pathlib import Path

from agent.browser_workspace import BrowserWorkspace, _is_official_domain, _summarize_text_bounded
from agent.file_ops_engine import FileOpsEngine


class _FixtureHandler(http.server.BaseHTTPRequestHandler):
    pages = {}

    def log_message(self, format, *args):  # noqa: A002
        return

    def do_GET(self):
        entry = self.pages.get(self.path)
        if entry is None:
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"<html><title>Not Found</title><body>Missing</body></html>")
            return
        if len(entry) == 4:
            status, ctype, body, extra_headers = entry
        else:
            status, ctype, body = entry
            extra_headers = {}
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        for k, v in extra_headers.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body.encode("utf-8"))


class TestPhase111Research(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _FixtureHandler)
        cls.port = cls.server.server_address[1]
        cls.origin = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="naina_p111_"))
        self.clock = [1_766_700_000.0]
        self.file_ops = FileOpsEngine()
        self.ws = BrowserWorkspace(
            file_ops=self.file_ops,
            allowed_test_origins=(self.origin,),
            now_fn=lambda: self.clock[0],
        )

        filler = " ".join(
            [
                f"General campus welcome paragraph number {i} describing library timings, auditorium rules, parking instructions, and cafeteria notices for students."
                for i in range(1, 10)
            ]
        )
        _FixtureHandler.pages = {
            "/late-fact": (
                200,
                "text/html; charset=utf-8",
                f"<html><title>Semester Bulletin</title><body>"
                f"<h1>Campus Bulletin</h1><p>{filler}</p>"
                f"<p>Revised Notice Dated: 2026-12-22. BCA Semester 3 examination starts on 2027-01-15. Application deadline: 2027-01-05. Exam fee ₹1,200.</p>"
                f"</body></html>",
            ),
            "/hub": (
                200,
                "text/html; charset=utf-8",
                "<html><title>Notice Hub</title><body>"
                "<h1>University Notice Board</h1>"
                "<a href='/late-fact'>BCA Semester 3 Exam Revised Notice</a>"
                "<a href='/unrelated'>Canteen Tender Notice</a>"
                "</body></html>",
            ),
            "/unrelated": (
                200,
                "text/html; charset=utf-8",
                "<html><title>Canteen Tender</title><body><p>Vendor applications for tea stall open till next quarter.</p></body></html>",
            ),
            "/js-shell": (
                200,
                "text/html; charset=utf-8",
                "<html><title>Portal</title><body><div id='root'></div><script>window.app='spa'</script></body></html>",
            ),
            "/hindi-notice": (
                200,
                "text/html; charset=utf-8",
                "<html><title>बी सी ए परीक्षा सूचना</title><body>"
                "<p>बी सी ए तृतीय सेमेस्टर परीक्षा 2027-01-20 से प्रारंभ होगी। आवेदन की अंतिम तिथि 2027-01-08 है।</p>"
                "</body></html>",
            ),
            "/fail-403": (
                403,
                "text/html; charset=utf-8",
                "<html><title>Forbidden</title><body>Sign in required</body></html>",
            ),
            "/monitor": (
                200,
                "text/html; charset=utf-8",
                "<html><title>Monitor Page</title><body><p>Exam schedule version 1.</p></body></html>",
            ),
        }

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_defect1_empty_research_never_reports_success(self) -> None:
        res = self.ws.research_sources(
            "BCA latest exam notice",
            category="exam_notice",
            university="Example University",
            urls=[],
        )
        self.assertFalse(res["ok"])
        self.assertEqual(res["status"], "source_required")
        self.assertEqual(res["citation_count"], 0)
        self.assertNotIn("latest among sources checked", str(res.get("coverage_label", "")).lower())

    def test_defect2_no_false_official_from_keyword_or_suffix(self) -> None:
        self.assertFalse(_is_official_domain("https://university-news.example/"))
        self.assertFalse(_is_official_domain("https://fake-university.com/notice"))
        self.assertFalse(_is_official_domain("https://random-other.ac.in/"))
        # Only verified institution mapping marks official for matching institution
        verified = self.ws.verify_institution_source(
            "https://university-news.example/", institution="Example University"
        )
        self.assertFalse(verified["is_official"])
        self.assertEqual(verified["official_status"], "unverified")
        self.assertEqual(verified["hostname"], "university-news.example")

    def test_defect3_honest_hindi_summary_and_late_fact_extraction(self) -> None:
        # English input summarized to Hindi MUST NOT disguise raw English as Hindi translation
        en_text = "The new examination will begin on Friday. Read the instructions before arriving at the venue."
        s_hi = _summarize_text_bounded("Notices", en_text, "hi")
        self.assertIsInstance(s_hi, dict)
        self.assertFalse(s_hi["translation_available"])
        self.assertEqual(s_hi["excerpt_language"], "en")
        self.assertIn("translation unavailable", s_hi["summary"].lower())

        # Late key fact beyond first 4 boilerplate sentences MUST be captured!
        opened = self.ws.open_tab(f"{self.origin}/late-fact")
        self.assertTrue(opened["ok"])
        tab = opened["tab"]
        self.assertEqual(tab["revision_date"], "2026-12-22")
        self.assertEqual(tab["exam_date"], "2027-01-15")
        self.assertEqual(tab["application_deadline"], "2027-01-05")
        summ = self.ws.summarize_tab(tab["tab_id"], language="hi", query="BCA exam deadline")
        self.assertTrue(summ["ok"])
        self.assertIn("2027-01-15", summ["summary"])
        self.assertIn("2027-01-05", summ["summary"])
        self.assertIn("1,200", summ["summary"])

    def test_native_hindi_page_summary_and_no_relevant_results(self) -> None:
        opened = self.ws.open_tab(f"{self.origin}/hindi-notice")
        self.assertTrue(opened["ok"])
        summ = self.ws.summarize_tab(opened["tab"]["tab_id"], language="hi", query="परीक्षा")
        self.assertTrue(summ["ok"])
        self.assertEqual(summ["summary_mode"], "native_extractive")
        self.assertIn("2027-01-20", summ["summary"])

        # Unrelated supplied page -> no_relevant_results (never fake success!)
        unrel = self.ws.research_sources(
            "BCA semester exam timetable",
            category="exam_notice",
            university="Example University",
            urls=[f"{self.origin}/unrelated"],
        )
        self.assertFalse(unrel["ok"])
        self.assertEqual(unrel["status"], "no_relevant_results")
        self.assertEqual(unrel["citation_count"], 0)

    def test_all_sources_failed_js_only_scoped_discovery_and_partial(self) -> None:
        failed = self.ws.research_sources(
            "BCA exam",
            category="exam_notice",
            university="Example University",
            urls=[f"{self.origin}/fail-403"],
        )
        self.assertFalse(failed["ok"])
        self.assertEqual(failed["status"], "all_sources_failed")

        js_tab = self.ws.open_tab(f"{self.origin}/js-shell")
        self.assertFalse(js_tab["ok"])
        self.assertEqual(js_tab["status"], "js_only_page")

        # Scoped hub discovery follows relevant notice links on same origin
        disc = self.ws.research_sources(
            "BCA semester exam",
            category="exam_notice",
            university="Example University",
            urls=[f"{self.origin}/hub"],
            follow_same_origin_links=True,
        )
        self.assertTrue(disc["ok"])
        self.assertTrue(any("/late-fact" in c["url"] for c in disc["citations"]))
        self.assertFalse(any("/unrelated" in c["url"] for c in disc["citations"]))

    def test_scheduled_monitor_fake_clock_retry_and_restart_persistence(self) -> None:
        persist_file = self.tmp / "monitors.json"
        ws1 = BrowserWorkspace(
            allowed_test_origins=(self.origin,),
            now_fn=lambda: self.clock[0],
            monitor_store_path=persist_file,
        )
        mon = ws1.configure_monitor(f"{self.origin}/monitor", interval_minutes=30)["monitor"]
        self.assertIsNotNone(mon["next_check_at"])
        c1 = ws1.check_monitor(mon["monitor_id"])
        self.assertTrue(c1["ok"])
        self.assertFalse(c1["changed"])

        # Advance fake clock 31 minutes and update page -> due check detects change
        self.clock[0] += 31 * 60
        _FixtureHandler.pages["/monitor"] = (
            200,
            "text/html; charset=utf-8",
            "<html><title>Monitor Page</title><body><p>Exam schedule version 2 UPDATED.</p></body></html>",
        )
        due = ws1.run_due_monitors()
        self.assertEqual(due["checked"], 1)
        self.assertEqual(due["changed"], 1)

        # Simulate app restart loading persisted monitor store
        ws2 = BrowserWorkspace(
            allowed_test_origins=(self.origin,),
            now_fn=lambda: self.clock[0],
            monitor_store_path=persist_file,
        )
        listed = ws2.list_monitors()["monitors"]
        self.assertEqual(len(listed), 1)
        self.assertEqual(listed[0]["status"], "changed")
        ws2.stop_monitor(mon["monitor_id"])
        self.assertFalse(ws2.check_monitor(mon["monitor_id"])["ok"])


if __name__ == "__main__":
    unittest.main()
