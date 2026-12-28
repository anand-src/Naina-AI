"""Unit tests for Phase 13.10 optional ONNX semantic embedder & integrity lifecycle."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import onnxruntime as ort

from agent.semantic_embedder import (
    EMBEDDING_MODELS,
    SemanticEmbedderManager,
    UnigramJsonTokenizer,
)


def _write_minimal_unigram_tokenizer(path: Path) -> None:
    payload = {
        "model": {
            "type": "Unigram",
            "unk_id": 3,
            "vocab": [
                ["<s>", 0.0],
                ["<pad>", 0.0],
                ["</s>", 0.0],
                ["<unk>", 0.0],
                ["\u2581", -2.0],
                ["\u2581bca", -1.5],
                ["\u2581session", -1.5],
                ["\u2581python", -1.5],
                ["\u2581मेरी", -1.5],
                ["\u2581बीसीए", -1.5],
                ["2026", -2.0],
                ["2029", -2.0],
            ],
        },
        "added_tokens": [
            {"id": 0, "content": "<s>", "special": True},
            {"id": 1, "content": "<pad>", "special": True},
            {"id": 2, "content": "</s>", "special": True},
            {"id": 3, "content": "<unk>", "special": True},
        ],
    }
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


class _FakeStreamResp:
    def __init__(self, data: bytes, status_code: int = 200, fail_midway: bool = False) -> None:
        self._data = data
        self.status_code = status_code
        self._fail_midway = fail_midway

    def iter_content(self, chunk_size: int = 65536):
        mid = len(self._data) // 2
        if self._fail_midway:
            yield self._data[: max(1, mid)]
            raise ConnectionError("Simulated connection reset")
        for i in range(0, len(self._data), chunk_size):
            yield self._data[i : i + chunk_size]


class SemanticEmbedderTests(unittest.TestCase):
    def test_tokenizer_encodes_hindi_hinglish_english(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tok_path = Path(tmp) / "tokenizer.json"
            _write_minimal_unigram_tokenizer(tok_path)
            tok = UnigramJsonTokenizer(tok_path, max_length=32)
            ids, mask = tok.encode_batch(["BCA session 2026", "मेरी बीसीए"])
            self.assertEqual(len(ids), 2)
            self.assertEqual(len(ids[0]), len(ids[1]))
            self.assertEqual(ids[0][0], 0)
            self.assertIn(2, ids[0])
            self.assertEqual(sum(mask[0]), len([x for x in ids[0] if x != 1]))

    def test_download_integrity_cancel_retry_offline_load_and_remove(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp) / "models"
            tok_bytes_buf = Path(tmp) / "src_tok.json"
            _write_minimal_unigram_tokenizer(tok_bytes_buf)
            tok_bytes = tok_bytes_buf.read_bytes()
            cfg_bytes = b'{"model_type":"bert","hidden_size":384}'
            onnx_bytes = b"FAKE_ONNX_PAYLOAD_FOR_DOWNLOAD_HASH_TEST"

            custom_models = {
                "multilingual-e5-small-int8": {
                    **EMBEDDING_MODELS["multilingual-e5-small-int8"],
                    "files": [
                        {"rel": "config.json", "url": "https://example.test/config.json", "size": len(cfg_bytes), "sha256": None},
                        {"rel": "tokenizer.json", "url": "https://example.test/tokenizer.json", "size": len(tok_bytes), "sha256": hashlib.sha256(tok_bytes).hexdigest()},
                        {"rel": "onnx/model_int8.onnx", "url": "https://example.test/model.onnx", "size": len(onnx_bytes), "sha256": hashlib.sha256(onnx_bytes).hexdigest()},
                    ],
                }
            }

            class _FakeOnnxInput:
                def __init__(self, name: str) -> None:
                    self.name = name

            class _FakeOrtSession:
                def get_inputs(self):
                    return [_FakeOnnxInput("input_ids"), _FakeOnnxInput("attention_mask")]

                def run(self, _out, feed):
                    batch, seq = feed["input_ids"].shape
                    rng = np.zeros((batch, seq, 384), dtype=np.float32)
                    for b in range(batch):
                        for d in range(384):
                            rng[b, :, d] = float((np.sum(feed["input_ids"][b]) % 17) + (d % 5) + 1)
                    return [rng]

            fail_flag = {"fail": True}

            def _http_get(url, **_kwargs):
                if url.endswith("config.json"):
                    return _FakeStreamResp(cfg_bytes)
                if url.endswith("tokenizer.json"):
                    return _FakeStreamResp(tok_bytes)
                if url.endswith("model.onnx"):
                    return _FakeStreamResp(onnx_bytes, fail_midway=fail_flag["fail"])
                return _FakeStreamResp(b"", status_code=404)

            with patch.dict("agent.semantic_embedder.EMBEDDING_MODELS", custom_models, clear=False):
                mgr = SemanticEmbedderManager(
                    models_dir=cache_dir,
                    session_factory=lambda _p: _FakeOrtSession(),
                    http_get_fn=_http_get,
                )
                # Not active before download/load
                st0 = mgr.get_status()
                self.assertIsNone(st0["activeModelId"])
                self.assertFalse(st0["verified"])

                # First attempt fails cleanly (network drop), leaves no corrupt final file
                dl_fail = mgr.download_model("multilingual-e5-small-int8")
                self.assertFalse(dl_fail["ok"])
                self.assertEqual(dl_fail["status"], "failed")
                self.assertFalse((cache_dir / "multilingual-e5-small-int8" / "onnx" / "model_int8.onnx").exists())

                # Retry succeeds and verifies SHA-256
                fail_flag["fail"] = False
                dl_ok = mgr.download_model("multilingual-e5-small-int8")
                self.assertTrue(dl_ok["ok"])
                self.assertTrue(dl_ok["verified"])

                # Still not marked active until load_model succeeds!
                self.assertIsNone(mgr.get_status()["activeModelId"])

                # Offline load succeeds (network callable intentionally disabled)
                mgr._http_get = lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("Network called during offline load"))
                load_res = mgr.load_model("multilingual-e5-small-int8")
                self.assertTrue(load_res["ok"])
                self.assertTrue(load_res["verified"])
                self.assertEqual(load_res["activeModelId"], "multilingual-e5-small-int8")

                # Real embed call returns normalized 384-dim vectors
                emb = mgr.embed_texts(["Mera BCA session 2026 se 2029 tak hai."], kind="passage")
                self.assertTrue(emb["ok"])
                self.assertEqual(emb["dim"], 384)
                norm_sq = sum(x * x for x in emb["vectors"][0])
                self.assertAlmostEqual(norm_sq, 1.0, places=4)

                # Removal unloads & cleans files
                rem = mgr.remove_model("multilingual-e5-small-int8")
                self.assertTrue(rem["ok"])
                self.assertFalse((cache_dir / "multilingual-e5-small-int8").exists())
                self.assertIsNone(mgr.get_status()["activeModelId"])

    def test_corrupt_model_file_rejected_before_load(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp) / "models"
            mdir = cache_dir / "multilingual-e5-small-int8"
            (mdir / "onnx").mkdir(parents=True)
            (mdir / "config.json").write_text("{}", encoding="utf-8")
            _write_minimal_unigram_tokenizer(mdir / "tokenizer.json")
            (mdir / "onnx" / "model_int8.onnx").write_bytes(b"TAMPERED")

            mgr = SemanticEmbedderManager(models_dir=cache_dir)
            res = mgr.load_model("multilingual-e5-small-int8")
            self.assertFalse(res["ok"])
            self.assertIsNone(res["activeModelId"])
            self.assertIsNone(mgr.get_status()["activeModelId"])

    def test_real_onnxruntime_cpu_session_execution(self) -> None:
        """Verifies real onnxruntime.InferenceSession CPU graph execution end-to-end (no mock)."""
        from google.protobuf import descriptor_pb2, descriptor_pool, message_factory

        self.assertIsNotNone(ort.__version__)
        self.assertIn("CPUExecutionProvider", ort.get_available_providers())

        def _write_min_onnx(path: Path, dim: int = 384) -> None:
            fdp = descriptor_pb2.FileDescriptorProto()
            fdp.name = "onnx_min_test.proto"
            fdp.package = "onnx"
            attr = fdp.message_type.add()
            attr.name = "AttributeProto"
            for name, num, typ in [("name", 1, 9), ("f", 2, 2), ("i", 3, 3), ("type", 20, 5), ("t", 5, 11), ("ints", 8, 3)]:
                fld = attr.field.add()
                fld.name, fld.number, fld.type = name, num, typ
                fld.label = 3 if name == "ints" else 1
                if name == "t":
                    fld.type_name = ".onnx.TensorProto"
            tshape = fdp.message_type.add()
            tshape.name = "TensorShapeProto"
            dimm = tshape.nested_type.add()
            dimm.name = "Dimension"
            for name, num, typ in [("dim_value", 1, 3), ("dim_param", 2, 9)]:
                fld = dimm.field.add()
                fld.name, fld.number, fld.type, fld.label = name, num, typ, 1
            fd = tshape.field.add()
            fd.name, fd.number, fd.type, fd.type_name, fd.label = "dim", 1, 11, ".onnx.TensorShapeProto.Dimension", 3
            tp = fdp.message_type.add()
            tp.name = "TensorProto"
            for name, num, typ in [("dims", 1, 3), ("data_type", 2, 5), ("name", 8, 9), ("raw_data", 9, 12), ("float_data", 4, 2), ("int64_data", 7, 3)]:
                fld = tp.field.add()
                fld.name, fld.number, fld.type = name, num, typ
                fld.label = 3 if name in ("dims", "float_data", "int64_data") else 1
            typep = fdp.message_type.add()
            typep.name = "TypeProto"
            tt = typep.nested_type.add()
            tt.name = "Tensor"
            for name, num, typ, tname in [("elem_type", 1, 5, None), ("shape", 2, 11, ".onnx.TensorShapeProto")]:
                fld = tt.field.add()
                fld.name, fld.number, fld.type, fld.label = name, num, typ, 1
                if tname:
                    fld.type_name = tname
            ftt = typep.field.add()
            ftt.name, ftt.number, ftt.type, ftt.type_name, ftt.label = "tensor_type", 1, 11, ".onnx.TypeProto.Tensor", 1
            vi = fdp.message_type.add()
            vi.name = "ValueInfoProto"
            for name, num, typ, tname in [("name", 1, 9, None), ("type", 2, 11, ".onnx.TypeProto")]:
                fld = vi.field.add()
                fld.name, fld.number, fld.type, fld.label = name, num, typ, 1
                if tname:
                    fld.type_name = tname
            np_ = fdp.message_type.add()
            np_.name = "NodeProto"
            for name, num, typ, lbl, tname in [
                ("input", 1, 9, 3, None), ("output", 2, 9, 3, None),
                ("name", 3, 9, 1, None), ("op_type", 4, 9, 1, None),
                ("attribute", 5, 11, 3, ".onnx.AttributeProto"),
            ]:
                fld = np_.field.add()
                fld.name, fld.number, fld.type, fld.label = name, num, typ, lbl
                if tname:
                    fld.type_name = tname
            gp = fdp.message_type.add()
            gp.name = "GraphProto"
            for name, num, typ, lbl, tname in [
                ("node", 1, 11, 3, ".onnx.NodeProto"), ("name", 2, 9, 1, None),
                ("initializer", 5, 11, 3, ".onnx.TensorProto"),
                ("input", 11, 11, 3, ".onnx.ValueInfoProto"), ("output", 12, 11, 3, ".onnx.ValueInfoProto"),
            ]:
                fld = gp.field.add()
                fld.name, fld.number, fld.type, fld.label = name, num, typ, lbl
                if tname:
                    fld.type_name = tname
            opset = fdp.message_type.add()
            opset.name = "OperatorSetIdProto"
            for name, num, typ in [("domain", 1, 9), ("version", 2, 3)]:
                fld = opset.field.add()
                fld.name, fld.number, fld.type, fld.label = name, num, typ, 1
            mp = fdp.message_type.add()
            mp.name = "ModelProto"
            for name, num, typ, lbl, tname in [
                ("ir_version", 1, 3, 1, None),
                ("opset_import", 8, 11, 3, ".onnx.OperatorSetIdProto"),
                ("graph", 7, 11, 1, ".onnx.GraphProto"),
            ]:
                fld = mp.field.add()
                fld.name, fld.number, fld.type, fld.label = name, num, typ, lbl
                if tname:
                    fld.type_name = tname

            pool = descriptor_pool.DescriptorPool()
            pool.Add(fdp)
            ModelProto = message_factory.GetMessageClass(pool.FindMessageTypeByName("onnx.ModelProto"))
            m = ModelProto()
            m.ir_version = 7
            oi = m.opset_import.add()
            oi.domain = ""
            oi.version = 13
            g = m.graph
            g.name = "naina_cpu_inference_graph"
            for nm in ("input_ids", "attention_mask"):
                inp = g.input.add()
                inp.name = nm
                inp.type.tensor_type.elem_type = 7
                inp.type.tensor_type.shape.dim.add().dim_param = "batch"
                inp.type.tensor_type.shape.dim.add().dim_param = "seq"
            out = g.output.add()
            out.name = "last_hidden_state"
            out.type.tensor_type.elem_type = 1
            out.type.tensor_type.shape.dim.add().dim_param = "batch"
            out.type.tensor_type.shape.dim.add().dim_param = "seq"
            out.type.tensor_type.shape.dim.add().dim_value = dim

            ax = g.initializer.add()
            ax.name = "axes_c"
            ax.data_type = 7
            ax.dims.append(1)
            ax.int64_data.append(2)
            w = g.initializer.add()
            w.name = "proj_w"
            w.data_type = 1
            w.dims.extend([1, 1, dim])
            w.float_data.extend([float(((i % 13) + 1) * 0.05) for i in range(dim)])
            b = g.initializer.add()
            b.name = "proj_b"
            b.data_type = 1
            b.dims.extend([1, 1, dim])
            b.float_data.extend([float(((i * 7) % 19) * 0.02 + 0.01) for i in range(dim)])

            n1 = g.node.add()
            n1.op_type = "Cast"
            n1.input.append("input_ids")
            n1.output.append("ids_f")
            a1 = n1.attribute.add()
            a1.name = "to"
            a1.type = 2
            a1.i = 1
            n2 = g.node.add()
            n2.op_type = "Unsqueeze"
            n2.input.extend(["ids_f", "axes_c"])
            n2.output.append("ids_3d")
            n3 = g.node.add()
            n3.op_type = "Mul"
            n3.input.extend(["ids_3d", "proj_w"])
            n3.output.append("scaled")
            n4 = g.node.add()
            n4.op_type = "Add"
            n4.input.extend(["scaled", "proj_b"])
            n4.output.append("last_hidden_state")
            path.write_bytes(m.SerializeToString())

        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp) / "models"
            mdir = cache_dir / "multilingual-e5-small-int8"
            (mdir / "onnx").mkdir(parents=True)
            cfg_bytes = b'{"model_type":"xlm-roberta","hidden_size":384}'
            (mdir / "config.json").write_bytes(cfg_bytes)
            _write_minimal_unigram_tokenizer(mdir / "tokenizer.json")
            tok_bytes = (mdir / "tokenizer.json").read_bytes()
            onnx_path = mdir / "onnx" / "model_int8.onnx"
            _write_min_onnx(onnx_path, dim=384)
            onnx_bytes = onnx_path.read_bytes()

            custom_models = {
                "multilingual-e5-small-int8": {
                    **EMBEDDING_MODELS["multilingual-e5-small-int8"],
                    "files": [
                        {"rel": "config.json", "url": "", "size": len(cfg_bytes), "sha256": hashlib.sha256(cfg_bytes).hexdigest()},
                        {"rel": "tokenizer.json", "url": "", "size": len(tok_bytes), "sha256": hashlib.sha256(tok_bytes).hexdigest()},
                        {"rel": "onnx/model_int8.onnx", "url": "", "size": len(onnx_bytes), "sha256": hashlib.sha256(onnx_bytes).hexdigest()},
                    ],
                }
            }

            with patch.dict("agent.semantic_embedder.EMBEDDING_MODELS", custom_models, clear=False):
                # NO session_factory mock — genuine onnxruntime.InferenceSession CPU execution!
                mgr = SemanticEmbedderManager(models_dir=cache_dir)
                load_res = mgr.load_model("multilingual-e5-small-int8")
                self.assertTrue(load_res["ok"], msg=f"load failed: {load_res}")
                self.assertTrue(load_res["verified"])
                self.assertEqual(load_res["activeModelId"], "multilingual-e5-small-int8")
                emb = mgr.embed_texts(
                    ["Mera BCA session 2026 se 2029 tak hai.", "Python beginner course"],
                    kind="query",
                )
                self.assertTrue(emb["ok"])
                self.assertEqual(emb["dim"], 384)
                self.assertEqual(len(emb["vectors"]), 2)
                self.assertAlmostEqual(sum(x * x for x in emb["vectors"][0]), 1.0, places=4)
                self.assertNotEqual(emb["vectors"][0][:8], emb["vectors"][1][:8])


if __name__ == "__main__":
    unittest.main()
