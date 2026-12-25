import unittest

from fastapi import HTTPException
import fixtures
from local import connect
from search import add, deactivate, history, initialize, passages, search


class ShelfTests(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        initialize(self.db)

    def test_offsets(self):
        text = "  café 📌\r\n\r\n" + "Hello  " * 220 + "last"
        for start, end, s in passages(text):
            self.assertEqual(text[start:end], s)
            self.assertLessEqual(len(s), 900)

    def test_all_modes_exclude_old_withdrawn_and_other_workspace(self):
        for mode in ("keyword", "semantic", "hybrid"):
            for ws, date in ((1, "18 June"), (2, "24 June")):
                rows = search(self.db, ws, "handoff", mode)
                self.assertIn(date, rows[0]["text"])
                self.assertTrue(all(r["workspace"] == ws and r["status"] == "active" for r in rows))
                self.assertFalse(search(self.db, ws, "parking permits", mode))

    def test_no_revival_after_withdrawal(self):
        r = search(self.db, 1, "handoff")[0]
        with self.assertRaises(HTTPException):
            deactivate(self.db, 2, r["revision"], "withdrawn")
        deactivate(self.db, 1, r["revision"], "withdrawn")
        self.assertFalse(search(self.db, 1, "handoff"))
        self.assertEqual([x["status"] for x in history(self.db, 1, r["doc"])], ["withdrawn", "superseded"])

    def test_revision_needs_confirmation_and_reindexes(self):
        args = (self.db, 1, "Workshop handoff", "deadline", "2026-05-24", "New handoff is 22 June.")
        with self.assertRaises(HTTPException):
            add(*args)
        add(*args, replace=True)
        self.assertIn("22 June", search(self.db, 1, "handoff")[0]["text"])

    def test_conflicting_review_notes(self):
        result = search(self.db, 1, "Review schedule")[0]
        self.assertEqual(len(result["conflicts"]), 1)
        self.assertFalse(search(self.db, 2, "Review schedule")[0]["conflicts"])

    def test_empty_and_paraphrased(self):
        self.assertFalse(search(self.db, 1, "the revised"))
        self.assertIn("18 June", search(self.db, 1, "submission", "semantic")[0]["text"])

    def test_disjoint_groups(self):
        cases = list(fixtures.labels(self.db))
        self.assertEqual(len(cases), 60)
        groups = [{c["group"] for c in cases if c["split"] == s} for s in ("dev", "test")]
        self.assertFalse(groups[0] & groups[1])
