"""Two fictional clients with the same vocabulary. One topic is one split unit."""
import random
from search import add

SEED = 731
CLIENTS = ["Northline Studio", "Juniper Works"]
# fact key, title, two client-specific values, direct, paraphrase and unanswerable queries
CASES = [
    ("deadline", "Workshop handoff", "18 June", "24 June", "When is the revised handoff?", "Submission deadline", "Parking permits"),
    ("budget", "Production budget", "$350", "$520", "Production budget", "How much can we spend?", "Travel reimbursement"),
    ("palette", "Brand colours", "ink and fern", "rust and sand", "Brand colours", "Which hues?", "Table dimensions"),
    ("typeface", "Title typography", "a geometric sans", "a narrow serif", "Title typography", "Which font?", "Invoice number"),
    ("review", "Review schedule", "Tuesday morning", "Thursday afternoon", "Review schedule", "When is feedback due?", "Speaker biographies"),
    ("venue", "Workshop venue", "the East Hall", "Studio 14", "Workshop venue", "Which building?", "Wifi password"),
    ("attendance", "Room capacity", "48", "80", "Room capacity", "How many guests?", "Refund policy"),
    ("catering", "Catering note", "a vegetarian buffet", "packed lunches", "Catering note", "Meal menu", "Insurance provider"),
    ("recording", "Recording plan", "slides only", "the full stage", "Recording plan", "What do we film?", "Guest badges"),
    ("format", "Export format", "a PDF", "a Keynote file", "Export format", "Which file extension?", "Emergency contacts"),
]


def load(db, seed=SEED, conflicts=True):
    rng = random.Random(seed)
    for n, client in enumerate(CLIENTS):
        ws = db.execute("INSERT INTO workspace(name) VALUES(?)", (client,)).lastrowid
        for key, title, *values in rng.sample(CASES, len(CASES)):
            value = values[n]
            previous = f"{title} is pending approval."
            current = f"{title} is confirmed as {value}."
            if key == "deadline":
                previous = f"The original workshop handoff was set for {12 + n} June."
                current = (f"The revised handoff for the workshop deck is {value}. "
                           "Send the final slides to the client by 4 pm.\n\n"
                           "Include the speaker notes and the editable cover artwork.\n\n"
                           "Mira will confirm receipt with the studio lead.")
            add(db, ws, title, key, "2026-05-03", previous)
            add(db, ws, title, key, "2026-05-21", current, replace=True)
        draft = add(db, ws, "Cancelled plan", "", "2026-04-01",
                    "Parking permits, travel reimbursement and wifi password. Handoff is 1 June.")
        db.execute("UPDATE revision SET status='withdrawn' WHERE id=?", (draft,))
        if n == 0 and conflicts:
            add(db, ws, "Producer’s review note", "review", "2026-05-22",
                "Review schedule is confirmed as Wednesday morning.")


def labels(db):
    for ws in (1, 2):
        for idx, (key, title, _, _, *queries) in enumerate(CASES):
            gold = [r[0] for r in db.execute("""SELECT p.id FROM passage p
                JOIN revision r ON p.revision=r.id JOIN document d ON d.id=r.doc
                WHERE d.workspace=? AND d.topic=? AND r.number=2 AND p.start=0""", (ws, key))]
            assert len(gold) == 1
            for kind, q in zip(("literal", "paraphrase", "absent"), queries):
                yield dict(workspace=ws, group=key, split="dev" if idx in (1, 3, 6, 8) else "test",
                           kind=kind, query=q, gold=[] if kind == "absent" else gold)
