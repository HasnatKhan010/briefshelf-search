"""Saved searches and durable change notifications within the writer transaction."""
import json
from contextlib import contextmanager

import search
from local import require


def migrate(db):
    db.execute("""CREATE TABLE IF NOT EXISTS watch(
        id INTEGER PRIMARY KEY, workspace INTEGER NOT NULL REFERENCES workspace,
        query TEXT NOT NULL, mode TEXT NOT NULL, UNIQUE(workspace,query,mode))""")
    db.execute("""CREATE TABLE IF NOT EXISTS change_event(
        id INTEGER PRIMARY KEY, workspace INTEGER NOT NULL REFERENCES workspace,
        query TEXT NOT NULL, mode TEXT NOT NULL, kind TEXT NOT NULL,
        previous TEXT NOT NULL, latest TEXT NOT NULL,
        created TEXT DEFAULT CURRENT_TIMESTAMP, acknowledged INTEGER DEFAULT 0)""")


def watches(db, ws):
    return [dict(r) for r in db.execute("SELECT * FROM watch WHERE workspace=? ORDER BY id", (ws,))]


def inbox(db, ws):
    events = []
    for row in db.execute("SELECT * FROM change_event WHERE workspace=? ORDER BY id DESC", (ws,)):
        event = dict(row)
        for k in ("previous", "latest"):
            event[k] = json.loads(event[k])
        events.append(event)
    return {"queries": watches(db, ws), "events": events}


def save(db, ws, query, mode):
    query = query.strip()
    require(query, "Enter a question.", 422)
    require(db.execute("SELECT 1 FROM workspace WHERE id=?", (ws,)).fetchone())
    db.execute("INSERT OR IGNORE INTO watch(workspace,query,mode) VALUES(?,?,?)", (ws, query, mode))


def update(db, ws, action, key):
    sql = {"ack": "UPDATE change_event SET acknowledged=1",
           "remove": "DELETE FROM watch"}[action]
    require(db.execute(sql + " WHERE workspace=? AND id=?", (ws, key)).rowcount)


def snapshot(db, ws, watch, encoder):
    hits = search.search(db, ws, watch["query"], watch["mode"], encoder)
    if hits:
        return {k: hits[0][k] for k in ("doc", "revision", "title", "number", "text", "conflicts")}


@contextmanager
def track(db, ws, encoder, removed=None):
    before = [(w, snapshot(db, ws, w, encoder)) for w in watches(db, ws)]
    yield
    for watch, old in before:
        new = snapshot(db, ws, watch, encoder)
        if new == old:
            continue
        kind = "Source changed"
        if not new or (old and old["revision"] == removed):
            kind = "Source removed"
        elif not old:
            kind = "New match"
        db.execute("""INSERT INTO change_event(workspace,query,mode,kind,previous,latest)
                      VALUES(?,?,?,?,?,?)""", (ws, watch["query"], watch["mode"], kind,
                                              json.dumps(old), json.dumps(new)))
