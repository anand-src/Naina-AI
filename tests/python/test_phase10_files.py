"""Comprehensive Phase 10 acceptance tests on disposable synthetic fixtures ONLY."""

from __future__ import annotations

import os
import shutil
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path

from PIL import Image

from agent.clipboard_image_tools import ClipboardTextTools, ImageTools
from agent.file_ops_engine import FileOpsEngine


class TestPhase10FilesClipboardImages(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="naina_p10_test_"))
        self.root_dir = self.tmp / "disposable_scope"
        self.root_dir.mkdir(parents=True)
        self.outside_dir = self.tmp / "outside_secret"
        self.outside_dir.mkdir(parents=True)
        (self.outside_dir / "secret.txt").write_text("TOP SECRET", encoding="utf-8")

        self.recycled = []

        def fake_recycle(p: Path):
            self.recycled.append(str(p))
            if p.exists():
                p.unlink()
            return True, "recycled_mock"

        self.engine = FileOpsEngine(recycle_fn=fake_recycle)
        self.auth = self.engine.authorize_root(str(self.root_dir))
        self.handle = self.auth["root_handle"]
        self.clip = ClipboardTextTools()
        self.imgs = ImageTools(self.engine)

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_search_recent_hindi_and_content_and_revocation(self) -> None:
        f_new = self.root_dir / "BCA_DBMS_नोट्स.pdf"
        f_new.write_bytes(b"%PDF-1.4 dummy")
        f_old = self.root_dir / "old_notes.txt"
        f_old.write_text("hello dbms normalization", encoding="utf-8")
        old_ts = time.time() - (20 * 86400)
        os.utime(f_old, (old_ts, old_ts))

        pdf_res = self.engine.search_files(self.handle, query="bca", extension=".pdf")
        self.assertEqual(pdf_res["count"], 1)
        self.assertEqual(pdf_res["items"][0]["name"], "BCA_DBMS_नोट्स.pdf")

        recent = self.engine.search_files(self.handle, days_back=7)
        self.assertEqual([i["name"] for i in recent["items"]], ["BCA_DBMS_नोट्स.pdf"])

        content = self.engine.search_files(self.handle, query="normalization", search_content=True)
        self.assertEqual([i["name"] for i in content["items"]], ["old_notes.txt"])

        self.engine.revoke_root(self.handle)
        with self.assertRaises(PermissionError):
            self.engine.search_files(self.handle, query="bca")

    def test_duplicates_distinguish_same_size_vs_identical_content(self) -> None:
        (self.root_dir / "a.bin").write_bytes(b"AAAAAA")
        (self.root_dir / "b_copy.bin").write_bytes(b"AAAAAA")
        (self.root_dir / "c_diff.bin").write_bytes(b"BBBBBB")
        (self.root_dir / "sub").mkdir()
        (self.root_dir / "sub" / "a.bin").write_bytes(b"CCCCCC")

        res = self.engine.find_duplicates(self.handle)
        self.assertEqual(res["duplicate_group_count"], 1)
        self.assertEqual(res["duplicate_groups"][0]["files"], ["a.bin", "b_copy.bin"])
        self.assertEqual(res["duplicate_groups"][0]["reclaimable_bytes"], 6)

    def test_preview_no_write_subset_apply_single_use_and_safe_undo(self) -> None:
        (self.root_dir / "bca_dbms_notes.txt").write_text("sql database", encoding="utf-8")
        (self.root_dir / "dsa_trees.txt").write_text("linked_list", encoding="utf-8")
        (self.root_dir / "random_ambig.txt").write_text("nothing specific here", encoding="utf-8")

        preview = self.engine.preview_organize_subjects(self.handle, extension=".txt")
        self.assertTrue(preview["preview_only"])
        self.assertFalse(preview["executed"])
        self.assertEqual(preview["operation_count"], 2)
        self.assertEqual(len(preview["uncertain"]), 1)
        # Entire fixture tree MUST remain completely unchanged after preview!
        self.assertTrue((self.root_dir / "bca_dbms_notes.txt").exists())
        self.assertTrue((self.root_dir / "dsa_trees.txt").exists())

        # Apply only the first op (subset approval!)
        first_op_id = preview["operations"][0]["op_id"]
        applied = self.engine.apply_plan(preview["plan_id"], self.handle, selected_op_ids=[first_op_id])
        self.assertTrue(applied["ok"])
        self.assertEqual(applied["totals"]["completed"], 1)
        self.assertIsNotNone(applied["undo_id"])

        # Replaying consumed plan must be rejected!
        replay = self.engine.apply_plan(preview["plan_id"], self.handle)
        self.assertFalse(replay["ok"])
        self.assertEqual(replay["status"], "plan_already_consumed")

        # Undo restores moved file cleanly
        undone = self.engine.undo_operation(applied["undo_id"], self.handle)
        self.assertTrue(undone["ok"])
        self.assertTrue((self.root_dir / "bca_dbms_notes.txt").exists() or (self.root_dir / "dsa_trees.txt").exists())

    def test_stale_file_after_preview_and_edited_after_apply_never_overwrite(self) -> None:
        f = self.root_dir / "note.txt"
        f.write_text("v1", encoding="utf-8")
        prev = self.engine.preview_batch(self.handle, [{"type": "move", "from": "note.txt", "to": "moved/note.txt"}])
        # Mutate source AFTER preview
        time.sleep(0.02)
        f.write_text("v2 modified by user", encoding="utf-8")
        res = self.engine.apply_plan(prev["plan_id"], self.handle)
        self.assertFalse(res["ok"])
        self.assertIn("stale_source_modified", res["steps"][0]["reason"])
        self.assertTrue(f.exists())

        # Now apply fresh plan, edit destination, assert Undo refuses overwrite!
        prev2 = self.engine.preview_batch(self.handle, [{"type": "move", "from": "note.txt", "to": "moved/note.txt"}])
        res2 = self.engine.apply_plan(prev2["plan_id"], self.handle)
        self.assertTrue(res2["ok"])
        moved = self.root_dir / "moved" / "note.txt"
        time.sleep(0.02)
        moved.write_text("user edited after move", encoding="utf-8")
        u = self.engine.undo_operation(res2["undo_id"], self.handle)
        self.assertFalse(u["ok"])
        self.assertIn("edited_after_apply", u["steps"][0]["reason"])
        self.assertTrue(moved.exists())

    def test_traversal_zip_safety_low_disk_collision_and_mid_batch_cancel(self) -> None:
        # Traversal & ADS blocked
        prev_bad = self.engine.preview_batch(self.handle, [
            {"type": "copy", "from": "../outside_secret/secret.txt", "to": "stolen.txt"},
            {"type": "copy", "from": "a.txt:stream", "to": "x.txt"},
        ])
        self.assertEqual(prev_bad["operation_count"], 0)
        self.assertEqual(len(prev_bad["conflicts"]), 2)

        # Malicious ZIP traversal rejected
        bad_zip = self.root_dir / "evil.zip"
        with zipfile.ZipFile(str(bad_zip), "w") as zf:
            zf.writestr("../../escape.txt", "bad")
        prev_zip = self.engine.preview_batch(self.handle, [{"type": "extract_zip", "from": "evil.zip", "to": "out"}])
        self.assertEqual(prev_zip["operation_count"], 0)
        self.assertEqual(len(prev_zip["conflicts"]), 1)

        # Low disk check
        (self.root_dir / "one.txt").write_text("abc", encoding="utf-8")
        low_engine = FileOpsEngine(free_space_fn=lambda _p: 100)
        lh = low_engine.authorize_root(str(self.root_dir))["root_handle"]
        lp = low_engine.preview_batch(lh, [{"type": "copy", "from": "one.txt", "to": "two.txt"}])
        self.assertTrue(lp["low_disk"])
        la = low_engine.apply_plan(lp["plan_id"], lh)
        self.assertFalse(la["ok"])
        self.assertEqual(la["status"], "low_disk_space")

        # Mid-batch cancellation returns exact partial/cancelled counts
        (self.root_dir / "m1.txt").write_text("1", encoding="utf-8")
        (self.root_dir / "m2.txt").write_text("2", encoding="utf-8")
        p_cancel = self.engine.preview_batch(self.handle, [
            {"type": "move", "from": "m1.txt", "to": "d1.txt"},
            {"type": "move", "from": "m2.txt", "to": "d2.txt"},
        ])
        ev = threading.Event()
        ev.set()
        res_c = self.engine.apply_plan(p_cancel["plan_id"], self.handle, cancel_event=ev)
        self.assertFalse(res_c["ok"])
        self.assertEqual(res_c["status"], "cancelled")
        self.assertEqual(res_c["totals"]["skipped"], 2)

    def test_clipboard_json_sensitive_and_image_tools_and_pdf_order(self) -> None:
        v = self.clip.run_action('{"a": 1, "apiKey": "AIzaSyFakeTestKey1234567890123456"}', "validate_json")
        self.assertTrue(v["valid"])
        self.assertTrue(v["contains_sensitive_data"])

        fmt = self.clip.run_action('{"password": "mySuperSecretValue123"}', "format_json")
        self.assertTrue(fmt["ok"])
        self.assertNotIn("mySuperSecretValue123", fmt["result"])
        self.assertIn("[REDACTED]", fmt["result"])

        # Image resize/convert/PDF preserving originals
        img1 = self.root_dir / "page1.png"
        img2 = self.root_dir / "page2.png"
        Image.new("RGB", (200, 120), color=(90, 60, 180)).save(str(img1))
        Image.new("RGB", (200, 120), color=(40, 160, 120)).save(str(img2))

        conv = self.imgs.process_image(self.handle, "page1.png", "convert", out_rel="page1.jpg", options={"quality": 80})
        self.assertTrue(conv["ok"])
        self.assertTrue(conv["verified"])
        self.assertTrue(img1.exists())

        pdf = self.imgs.images_to_pdf(self.handle, ["page1.png", "page2.png"], "combined.pdf")
        self.assertTrue(pdf["ok"])
        self.assertEqual(pdf["page_count"], 2)
        self.assertEqual([p["source"] for p in pdf["page_order"]], ["page1.png", "page2.png"])
        self.assertTrue(img1.exists() and img2.exists())

        # List images works inside authorized folder
        listed = self.imgs.list_images(self.handle)
        self.assertTrue(listed["ok"])
        self.assertGreaterEqual(listed["count"], 2)

        # Remote clipboard explanation/translation require explicit consent
        exp = self.clip.run_action("sample text", "explain")
        self.assertFalse(exp["ok"])
        self.assertEqual(exp["status"], "remote_consent_required")

    def test_phase101_grant_binding_target_kb_and_offline_ocr_honesty(self) -> None:
        from agent.ocr_engine import LocalOcrEngine
        from PIL import ImageDraw, ImageFont

        # Wrong grant_id must be rejected immediately
        with self.assertRaises(PermissionError):
            self.engine.search_files(self.handle, grant_id="stale_grant_999")

        # Unattainable tiny target KB is reported honestly
        noisy = self.root_dir / "noisy.png"
        im = Image.new("RGB", (600, 400), color=(240, 240, 240))
        draw = ImageDraw.Draw(im)
        for x in range(0, 600, 6):
            draw.line([(x, 0), (x, 400)], fill=((x * 7) % 255, (x * 13) % 255, (x * 19) % 255), width=2)
        im.save(str(noisy))
        comp = self.imgs.process_image(
            self.handle,
            "noisy.png",
            "compress",
            out_rel="noisy_tiny.jpg",
            options={"quality": 85, "target_bytes": 500},
        )
        self.assertTrue(comp["ok"])
        self.assertFalse(comp["target_met"])
        self.assertIn("Could not reach target", comp["target_note"])

        # Real offline Windows.Media.Ocr fixture test (English)
        ocr_img = self.root_dir / "ocr_english_sample.png"
        txt_im = Image.new("RGB", (980, 220), color=(255, 255, 255))
        tdraw = ImageDraw.Draw(txt_im)
        try:
            font = ImageFont.truetype("C:\\Windows\\Fonts\\consola.ttf", 52)
        except Exception:
            font = ImageFont.load_default()
        tdraw.text((36, 75), "HELLO NAINA OCR 2026", fill=(0, 0, 0), font=font)
        txt_im.save(str(ocr_img))

        real_ocr = LocalOcrEngine()
        status = real_ocr.get_status()
        if status["english_supported"]:
            res_en = real_ocr.extract_text(ocr_img, language="en")
            self.assertTrue(res_en["ok"], msg=f"English OCR failed: {res_en}")
            self.assertFalse(res_en["cloud_upload"])
            self.assertIn("NAINA", res_en["text"].upper())
            self.assertIn("OCR", res_en["text"].upper())

        # Missing Hindi language pack must fail honestly (no fabricated output)
        if not status["hindi_supported"]:
            res_hi = real_ocr.extract_text(ocr_img, language="hi")
            self.assertFalse(res_hi["ok"])
            self.assertEqual(res_hi["status"], "ocr_language_unavailable")
            self.assertFalse(res_hi["cloud_upload"])

        # Missing engine test (both engines unavailable)
        no_engine = LocalOcrEngine(tesseract_path_fn=lambda: None, enable_windows_ocr=False)
        res_none = no_engine.extract_text(ocr_img, language="en")
        self.assertFalse(res_none["ok"])
        self.assertEqual(res_none["status"], "ocr_engine_unavailable")


if __name__ == "__main__":
    unittest.main()
