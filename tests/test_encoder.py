"""The base suite stays offline. Opt into the pinned model integration with RUN_MINILM=1."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient

import app
import local
from sentence_encoder import SentenceEncoder


class EncoderTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory(dir=local.BASE)))
        self.enterContext(patch.object(local, "DB", self.directory / "scratch.sqlite"))
        app.encoder.cache_clear()
        self.addCleanup(app.encoder.cache_clear)

    def test_missing_or_corrupt_files_fail_offline(self):
        with patch("sentence_encoder.urlopen") as http:
            for present in (False, True):
                if present:
                    (self.directory / "tokenizer.json").write_bytes(b"bad")
                with self.assertRaisesRegex(RuntimeError, "Missing or invalid"):
                    SentenceEncoder(self.directory)
            http.assert_not_called()

    def test_invalid_first_start_can_be_retried(self):
        with patch.dict(os.environ, BRIEFSHELF_ENCODER="typo"):
            with self.assertRaises(ValueError), TestClient(app.app):
                pass
        with patch.dict(os.environ, BRIEFSHELF_ENCODER="concept"), TestClient(app.app) as client:
            self.assertEqual(len(client.get("/api/workspaces").json()), 2)

    def test_unknown_encoder_fails_closed(self):
        with patch.dict(os.environ, BRIEFSHELF_ENCODER="typo"):
            with self.assertRaises(ValueError):
                app.encoder()

    @unittest.skipUnless(os.getenv("RUN_MINILM") == "1", "optional model integration")
    def test_offline_encoder_and_existing_database_roundtrip(self):
        with patch.dict(os.environ, BRIEFSHELF_ENCODER="concept"), TestClient(app.app) as client:
            client.post("/api/1/changes", json={"mode":"semantic","query":"handoff"}).raise_for_status()

        app.encoder.cache_clear()
        with patch.dict(os.environ, BRIEFSHELF_ENCODER="minilm"), patch("sentence_encoder.urlopen") as http:
            with TestClient(app.app) as client:
                self.assertEqual(client.get("/api/encoder").json()["dimensions"], 384)
                vec = app.encoder().encode("Where is the handoff?")
                self.assertEqual(vec.dtype, np.float32)
                self.assertAlmostEqual(float(np.linalg.norm(vec)), 1, places=5)
                hits = client.get("/api/1/search?q=handoff&mode=semantic").json()
                self.assertIn("18 June", hits[0]["text"])
                self.assertTrue(all(r["workspace"] == 1 for r in hits))
                client.post("/api/1/documents", data=dict(title="Workshop handoff",
                            effective="2026-05-23", replace=True, body="Handoff is 27 June.")).raise_for_status()
                event = client.get("/api/1/changes").json()["events"][0]
                self.assertIn("27 June", event["latest"]["text"])
                self.assertIn("18 June", event["previous"]["text"])
                self.check_cache(SentenceEncoder.version, 384)
            http.assert_not_called()

        app.encoder.cache_clear()
        with patch.dict(os.environ, BRIEFSHELF_ENCODER="concept"), TestClient(app.app) as client:
            self.check_cache("studio-concepts-2", 2048)
            self.assertEqual(len(client.get("/api/1/changes").json()["events"]), 1)

    def check_cache(self, version, dim):
        db = local.connect(local.DB)
        try:
            rows = db.execute("SELECT DISTINCT version, length(vector) FROM passage")
            self.assertEqual([tuple(row) for row in rows], [(version, dim*4)])
        finally:
            db.close()
