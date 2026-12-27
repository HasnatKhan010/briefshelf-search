import unittest

import numpy as np
from fastapi import HTTPException
import fixtures
from local import connect
from search import (
    ConceptEncoder, add, deactivate, has_sufficient_evidence, history,
    initialize, passages, rebuild_embeddings, search,
)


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

    def test_evidence_gate_helper(self):
        self.assertFalse(has_sufficient_evidence(set(), {"handoff"}))
        self.assertTrue(has_sufficient_evidence({"handoff"}, {"handoff", "deck"}))
        self.assertFalse(has_sufficient_evidence({"speaker", "biographies"}, {"speaker", "notes"}))
        self.assertTrue(has_sufficient_evidence({"speaker", "notes"}, {"speaker", "notes", "slides"}))
        self.assertTrue(has_sufficient_evidence({"slide", "deck", "tomorrow"}, {"slide", "deck", "4pm"}))
        self.assertFalse(has_sufficient_evidence({"slide", "deck", "tomorrow"}, {"slide", "notes"}))

    def test_rejects_speaker_biographies_false_match(self):
        for mode in ("keyword", "hybrid"):
            for ws in (1, 2):
                self.assertTrue(search(self.db, ws, "Speaker biographies", mode, strict_evidence=False))
                self.assertFalse(search(self.db, ws, "Speaker biographies", mode, strict_evidence=True))

    def test_unseen_topics_confirmation_suite(self):
        ws = self.db.execute("INSERT INTO workspace(name) VALUES('Confirmation Lab')").lastrowid
        docs = [
            ("Tablet delivery", "hardware", "Tablet delivery arrives on 14 July via courier."),
            ("Printing invoice", "print", "Printing invoice for the workshop handbook is $240."),
            ("Signage board", "signage", "Lobby signage board uses matte vinyl panels."),
            ("Stage lighting", "lighting", "Stage lighting rig uses warm LED wash fixtures."),
            ("Allergen sheet", "allergens", "Allergen sheet lists gluten-free and nut-free plates."),
            ("Badge lanyard", "badges", "Badge lanyard color for presenters is cobalt blue."),
        ]
        for title, topic, body in docs:
            add(self.db, ws, title, topic, "2026-05-20", body)

        answerable = [
            ("tablet delivery", "Tablet delivery"),
            ("printing invoice", "Printing invoice"),
            ("lobby signage board", "Signage board"),
            ("stage lighting rig", "Stage lighting"),
            ("allergen sheet plates", "Allergen sheet"),
            ("badge lanyard presenters", "Badge lanyard"),
        ]
        hard_negatives = [
            "tablet warranty",
            "printing schedule",
            "signage permit",
            "stage seating",
            "allergen doctor",
            "badge software",
        ]

        baseline_kw_false = 0
        gated_kw_false = 0
        gated_semantic_false = []
        for q, expected_title in answerable:
            for mode in ("keyword", "hybrid"):
                hits = search(self.db, ws, q, mode, strict_evidence=True)
                self.assertTrue(hits, f"Lost valid hit for {q!r} in {mode}")
                self.assertEqual(hits[0]["title"], expected_title)
        for q in hard_negatives:
            baseline_kw_false += bool(search(self.db, ws, q, "keyword", strict_evidence=False))
            gated_kw_false += bool(search(self.db, ws, q, "keyword", strict_evidence=True))
            if search(self.db, ws, q, "semantic", strict_evidence=True):
                gated_semantic_false.append(q)

        # Keyword evidence gating eliminates all partial-overlap false matches without losing hits.
        self.assertGreater(baseline_kw_false, 0)
        self.assertEqual(gated_kw_false, 0)
        # Signed 2048-d ConceptEncoder (studio-concepts-2) eliminates the v1 "allergen" ↔ "240"
        # hash collision. Only "printing schedule" still clears 0.32 via genuine 1-of-2 lexical
        # overlap on the 4-token passage "Printing invoice for the workshop handbook is $240."
        self.assertEqual(gated_semantic_false, ["printing schedule"])

    def test_specific_venue_outweighs_where_regardless_of_order(self):
        enc = ConceptEncoder()
        for phrase in ("where venue budget", "venue budget where"):
            self.assertEqual(enc.encode(phrase).tolist(), enc.encode("venue budget").tolist())

    def test_encoder_v2_dimensions_norm_and_collision_fixes(self):
        enc = ConceptEncoder()
        self.assertEqual(enc.version, "studio-concepts-2")
        vec = enc.encode("Allergen sheet lists gluten-free plates")
        self.assertEqual(vec.shape, (2048,))
        self.assertEqual(vec.dtype, np.float32)
        self.assertAlmostEqual(float(np.linalg.norm(vec)), 1.0, places=5)
        # v1 (512-d unsigned) had a hidden collision of 0.289 here; v2 drops it to 0.0.
        speaker_notes = "Include the speaker notes and the editable cover artwork."
        self.assertEqual(float(enc.encode("Insurance provider") @ enc.encode(speaker_notes)), 0.0)

    def test_encoder_v2_rebuilds_v1_cached_rows_per_workspace(self):
        legacy_blob = np.zeros(512, dtype=np.float32).tobytes()
        self.db.execute("UPDATE passage SET version='studio-concepts-1', vector=?", (legacy_blob,))
        # Searching with v2 must fall back cleanly to live encoding without a shape mismatch.
        hits = search(self.db, 1, "submission", "semantic")
        self.assertTrue(hits)
        self.assertIn("18 June", hits[0]["text"])
        # Scoped rebuild upgrades workspace 1 only and leaves workspace 2 untouched.
        rebuilt_ws1 = rebuild_embeddings(self.db, workspace=1)
        self.assertGreater(rebuilt_ws1, 0)
        versions_ws1 = {
            r[0] for r in self.db.execute(
                "SELECT p.version FROM passage p JOIN revision r ON p.revision=r.id "
                "JOIN document d ON r.doc=d.id WHERE d.workspace=1"
            )
        }
        versions_ws2 = {
            r[0] for r in self.db.execute(
                "SELECT p.version FROM passage p JOIN revision r ON p.revision=r.id "
                "JOIN document d ON r.doc=d.id WHERE d.workspace=2"
            )
        }
        self.assertEqual(versions_ws1, {"studio-concepts-2"})
        self.assertEqual(versions_ws2, {"studio-concepts-1"})
        rebuilt_ws2 = rebuild_embeddings(self.db, workspace=2)
        self.assertGreater(rebuilt_ws2, 0)
        self.assertEqual(rebuild_embeddings(self.db), 0)
