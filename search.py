"""Retrieve auditable passages. Eligibility is the input to both rankers."""
import hashlib
import math
import re
from datetime import date

import numpy as np

from local import require

SYNONYMS = [
    "handoff delivery deadline submission due ship deliver send handover delivered",
    "budget cost costs spending spend allowance cap dollars money funding price",
    "venue location building room site place address where held",
    "review feedback critique comments reviewer reviewers",
    "palette colours colors colour color hues swatches",
    "format file files export extension exports",
    "capacity attendees attendance participants seats people guests headcount",
    "typeface font fonts typography lettering",
    "catering food meals lunch refreshments menu",
    "recording video film footage recorded filming",
    "revised updated moved latest current changed new final",
]
STOP = set("a we on in when the are what is shall our for which do does how many much "
           "to will it of by at want has was can they and i them should project workshop".split())


def tokens(text):
    return [t for t in re.findall(r"[^\W_]+", text.casefold()) if t not in STOP and len(t) > 1]


class ConceptEncoder:
    """Frozen domain vocabulary plus signed 2048-d feature hashing. No downloads."""
    version = "studio-concepts-2"
    dim = 2048
    reserved = 32
    groups = {term: i for i, group in enumerate(SYNONYMS) for term in group.split()}

    def encode(self, text):
        vector = np.zeros(self.dim, dtype=np.float32)
        buckets = self.dim - self.reserved
        for term in sorted(set(tokens(text))):
            if term in self.groups:
                index = self.groups[term]
                vector[index] = max(vector[index], 0.6 if term == "where" else 2.0)
            else:
                # 5-byte blake2s digest: 4 bytes choose bucket, 1 bit chooses sign (±1)
                # so residual collisions cancel in expectation rather than adding constructively.
                digest = hashlib.blake2s(term.encode(), digest_size=5).digest()
                bucket = self.reserved + int.from_bytes(digest[:4], "big") % buckets
                sign = 1.0 if digest[4] & 1 else -1.0
                vector[bucket] += sign * 0.65
        return vector / (np.linalg.norm(vector) or 1.0)


def passages(text):
    """Half-open character offsets in the unmodified decoded string."""
    for block in re.finditer(r"\S[\s\S]*?(?=\r?\n[ \t]*\r?\n|\Z)", text):
        start, end = block.start(), block.end()
        while start < end:
            limit = min(start + 900, end)
            cut = text.rfind(" ", start + 450, limit) if limit < end else -1
            stop = limit if cut < 0 else cut + 1
            yield start, stop, text[start:stop]
            start = stop


def initialize(db, seed=True):
    db.executescript("""
    CREATE TABLE workspace(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL COLLATE NOCASE);
    CREATE TABLE document(id INTEGER PRIMARY KEY, workspace INTEGER REFERENCES workspace,
        title TEXT NOT NULL COLLATE NOCASE, topic TEXT NOT NULL, UNIQUE(workspace,title));
    CREATE TABLE revision(id INTEGER PRIMARY KEY, doc INTEGER REFERENCES document, number INTEGER,
        effective TEXT NOT NULL, status TEXT CHECK(status IN ('active','superseded','withdrawn')),
        body TEXT NOT NULL, UNIQUE(doc,number));
    CREATE UNIQUE INDEX one_current ON revision(doc) WHERE status='active';
    CREATE TABLE passage(id INTEGER PRIMARY KEY, revision INTEGER REFERENCES revision,
        start INTEGER, end INTEGER, text TEXT, version TEXT, vector BLOB);
    CREATE INDEX by_revision ON passage(revision);
    """)
    if seed:
        from fixtures import load
        load(db)


def add(db, workspace, title, topic, effective, body, replace=False, encoder=None):
    encoder = encoder or ConceptEncoder()
    title, topic = title.strip(), topic.strip().casefold()
    require(title and body.strip(), "Add a title and some text.", 422)
    require(effective <= date.today().isoformat(), "Use an effective date through today.", 422)
    require(db.execute("SELECT 1 FROM workspace WHERE id=?", (workspace,)).fetchone())
    doc = db.execute("SELECT * FROM document WHERE workspace=? AND title=?", (workspace, title)).fetchone()
    if doc:
        require(replace, "This title exists. Confirm a new revision to continue.", 409)
        doc_id = doc["id"]
        last = db.execute("SELECT * FROM revision WHERE doc=? ORDER BY number DESC LIMIT 1", (doc_id,)).fetchone()
        require(last["effective"] <= effective, "The new revision predates the last one.", 422)
        require(topic in ("", doc["topic"]), "Keep the original fact key.", 422)
        number = last["number"] + 1
        db.execute("UPDATE revision SET status='superseded' WHERE doc=? AND status='active'", (doc_id,))
    else:
        doc_id = db.execute("INSERT INTO document(workspace,title,topic) VALUES(?,?,?)",
                            (workspace, title, topic)).lastrowid
        number = 1
    rev = db.execute("INSERT INTO revision(doc,number,effective,status,body) VALUES(?,?,?,'active',?)",
                     (doc_id, number, effective, body)).lastrowid
    db.executemany("INSERT INTO passage(revision,start,end,text,version,vector) VALUES(?,?,?,?,?,?)",
                   ((rev, a, b, part, encoder.version, encoder.encode(part).tobytes())
                    for a, b, part in passages(body)))
    return rev


def deactivate(db, workspace, rev, status):
    require(status in {"withdrawn", "superseded"}, "Invalid state", 422)
    update = db.execute("""UPDATE revision SET status=? WHERE id=? AND status='active'
        AND doc IN (SELECT id FROM document WHERE workspace=?)""", (status, rev, workspace))
    require(update.rowcount, "No active revision found here.", 404)


def rebuild_embeddings(db, workspace=None, encoder=None):
    """Re-encode passages whose cached vector version differs from encoder.version.

    When workspace is supplied, updates are strictly scoped to that workspace.
    """
    encoder = encoder or ConceptEncoder()
    if workspace is not None:
        require(db.execute("SELECT 1 FROM workspace WHERE id=?", (workspace,)).fetchone())
        rows = db.execute(
            """SELECT p.id, p.text FROM passage p
               JOIN revision r ON p.revision=r.id
               JOIN document d ON r.doc=d.id
               WHERE d.workspace=? AND (p.version IS NULL OR p.version!=?)""",
            (workspace, encoder.version),
        ).fetchall()
    else:
        rows = db.execute(
            "SELECT id, text FROM passage WHERE version IS NULL OR version!=?",
            (encoder.version,),
        ).fetchall()
    if rows:
        db.executemany(
            "UPDATE passage SET version=?, vector=? WHERE id=?",
            ((encoder.version, encoder.encode(r["text"]).tobytes(), r["id"]) for r in rows),
        )
    return len(rows)


JOIN = """ FROM revision r JOIN document d ON r.doc=d.id """
META = "r.id AS revision, r.doc, d.workspace, d.title, d.topic, r.number, r.effective, r.status"


def history(db, workspace, doc):
    rows = db.execute("SELECT " + META + ",r.body" + JOIN +
                      "WHERE d.workspace=? AND r.doc=? ORDER BY r.number DESC", (workspace, doc)).fetchall()
    require(rows)
    return [dict(x) for x in rows]


def keyword(db, query, rows):
    # A temporary index keeps even inverse-document frequencies local to the eligible set.
    terms = list(dict.fromkeys(tokens(query)))[:32]
    if not terms:
        return []
    db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS temp.eligible USING fts5(text)")
    db.execute("DELETE FROM eligible")
    db.executemany("INSERT INTO eligible(rowid,text) VALUES(?,?)", ((i, row["text"]) for i, row in rows.items()))
    expr = " OR ".join('"' + word + '"' for word in terms)
    return [r[0] for r in db.execute(
        "SELECT rowid FROM eligible WHERE eligible MATCH ? ORDER BY rank, rowid", (expr,))]


def semantic(query, rows, encoder, threshold=0.32):
    q = encoder.encode(query)
    scores = {}
    for key, row in rows.items():
        cached = row["version"] == encoder.version
        vec = np.frombuffer(row["vector"], dtype=np.float32) if cached else encoder.encode(row["text"])
        scores[key] = float(q @ vec)
    return [i for i in sorted(scores, key=lambda i: (-scores[i], i)) if scores[i] >= threshold]


def has_sufficient_evidence(meaningful, content):
    """Require full overlap for 1-2 term queries and majority overlap for longer ones.

    Prevents single-term keyword accidents (such as "Speaker biographies" matching
    "speaker notes" or "tablet warranty" matching "tablet delivery") when the
    semantic encoder does not independently support the passage.
    """
    if not meaningful:
        return False
    overlap = len(meaningful & content)
    if len(meaningful) <= 2:
        return overlap == len(meaningful)
    return overlap >= max(2, math.ceil(0.6 * len(meaningful)))


def search(db, workspace, query, mode="hybrid", encoder=None, strict_evidence=True):
    require(mode in {"keyword", "semantic", "hybrid"}, "Unknown mode.", 422)
    rows = {x["id"]: dict(x) for x in db.execute(
        "SELECT p.*, " + META + JOIN + """ JOIN passage p ON r.id=p.revision
        WHERE d.workspace=? AND r.status='active' AND r.effective<=?""",
        (workspace, date.today().isoformat()))}
    lists = {}
    if mode != "semantic":
        lists["keyword"] = keyword(db, query, rows)
    if mode != "keyword":
        lists["semantic"] = semantic(query, rows, encoder or ConceptEncoder())
    ranks = {}
    for name, items in lists.items():
        for position, item in enumerate(items, 1):
            ranks.setdefault(item, {})[name] = position
    # A single generic update word is not useful evidence.
    meaningful = set(tokens(query)) - set(SYNONYMS[-1].split())
    if not meaningful:
        return []
    def fusion(key):
        return sum(1 / (60 + rank) for rank in ranks[key].values())
    ordered = sorted(ranks, key=lambda key: (-fusion(key), -int(rows[key]["effective"].replace("-", "")), key))
    first = {}
    for passage in sorted(rows.values(), key=lambda x: x["start"]):
        first.setdefault(passage["doc"], passage)
    result = []
    for i in ordered:
        row = rows[i]
        content = set(tokens(row["text"]))
        if "semantic" not in ranks[i]:
            supported = has_sufficient_evidence(meaningful, content) if strict_evidence else bool(meaningful & content)
            if not supported:
                continue
        row.pop("vector")
        row["ranks"] = ranks[i]
        row["conflicts"] = []
        # Equal fact keys are a manual signal. Compare the first paragraph conservatively.
        if row["topic"]:
            anchor = first[row["doc"]]["text"].strip()
            for x in first.values():
                if (x["topic"] == row["topic"] and x["doc"] != row["doc"]
                        and x["text"].strip() != anchor):
                    row["conflicts"].append({k: x[k] for k in ("doc", "revision", "title", "text")})
        result.append(row)
        if len(result) == 10:
            break
    return result
