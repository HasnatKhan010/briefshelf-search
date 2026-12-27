"""Exercise the HTTP contract against a fresh scratch database."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import local
from app import app


class WebTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory(dir=local.BASE))
        self.enterContext(patch.object(local, "DB", Path(tmp) / "test.db"))
        self.client = self.enterContext(TestClient(app))

    def test_home(self):
        self.assertIn(app.title, self.client.get("/").text)
        self.assertEqual(self.client.get("/web/app.js").status_code, 200)

    def test_utf8_import_and_history_boundary(self):
        c = self.client
        key = c.post("/api/workspaces", json={"name":"Pilot"}).json()["id"]
        res = c.post(f"/api/{key}/documents", data={"title":"Plan","effective":"2025-10-21"},
                     files={"file": ("plan.md", "Coffee ☕\n\nGuest count is 21.".encode())})
        self.assertEqual(res.status_code, 200, res.text)
        hit = c.get(f"/api/{key}/search?q=coffee").json()[0]
        self.assertEqual(hit["text"], "Coffee ☕")
        self.assertEqual(c.get(f"/api/1/documents/{hit['doc']}").status_code, 404)

    def test_bom_does_not_hide_truncated_upload(self):
        raw = b"\xef\xbb\xbf" + b"x" * 250001
        response = self.client.post("/api/1/documents", data={"title":"Plan","effective":"2025-01-01"},
                                    files={"file":("large.md", raw)})
        self.assertEqual(response.status_code, 422)

    def test_invalid_upload(self):
        res = self.client.post("/api/1/documents", data={"title":"Plan","effective":"2025-01-01"},
                               files={"file":("bad.txt", b"\xff")})
        self.assertEqual(res.status_code, 422)
