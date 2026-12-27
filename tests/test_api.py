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

    def test_change_inbox_is_scoped_and_preserves_withdrawals(self):
        c = self.client
        url = "/api/1/changes"
        for _ in range(2):
            watches = c.post(url, json={"query":"handoff", "mode":"hybrid"}).json()["queries"]
            self.assertEqual(len(watches), 1)
        data = dict(title="Workshop handoff", replace=True, effective="2026-05-22",
                    body="The revised handoff is 29 June.")
        rev = c.post("/api/1/documents", data=data).json()["revision"]
        c.post(f"/api/1/revisions/{rev}/withdrawn").raise_for_status()
        removed, changed = c.get(url).json()["events"]
        self.assertIn("18 June", changed["previous"]["text"])
        self.assertEqual(changed["latest"], removed["previous"])
        self.assertEqual(removed["kind"], "Source removed")
        self.assertIsNone(removed["latest"])
        self.assertFalse(removed["acknowledged"])
        self.assertEqual(c.get("/api/2/changes").json(), {"queries":[], "events":[]})
        for action, key in [("ack", removed["id"]), ("remove", watches[0]["id"])]:
            self.assertEqual(c.post(f"/api/2/changes/{action}/{key}").status_code, 404)
            c.post(f"{url}/{action}/{key}").raise_for_status()
        state = c.get(url).json()
        self.assertEqual(state["queries"], [])
        self.assertTrue(state["events"][0]["acknowledged"])
        self.assertFalse(state["events"][1]["acknowledged"])

    def test_saved_query_without_match_and_failed_replacement(self):
        c = self.client
        url = "/api/1/changes"
        c.post(url, json={"query":"zircon", "mode":"keyword"}).raise_for_status()
        data = dict(title="Metals", effective="2025-01-01", body="Zircon")
        c.post("/api/1/documents", data=data).raise_for_status()
        self.assertEqual(c.post("/api/1/documents", data=data).status_code, 409)
        event, = c.get(url).json()["events"]
        self.assertEqual(event["kind"], "New match")
        self.assertIsNone(event["previous"])

    def test_invalid_upload(self):
        res = self.client.post("/api/1/documents", data={"title":"Plan","effective":"2025-01-01"},
                               files={"file":("bad.txt", b"\xff")})
        self.assertEqual(res.status_code, 422)
