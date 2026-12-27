from datetime import date
from typing import Literal

from fastapi import Depends, File, Form, UploadFile
from pydantic import BaseModel, Field
import search
from local import application, database, require

app = application("BriefShelf", search.initialize)


class Workspace(BaseModel):
    name: str = Field(min_length=1, max_length=64)


@app.get("/api/workspaces")
def list_clients(db=Depends(database)):
    return [dict(x) for x in db.execute("SELECT * FROM workspace ORDER BY id")]


@app.post("/api/workspaces")
def create(data: Workspace, db=Depends(database)):
    require(data.name.strip(), "Name your workspace.", 422)
    return {"id": db.execute("INSERT INTO workspace(name) VALUES(?)", (data.name.strip(),)).lastrowid}


@app.get("/api/{ws}/documents")
def documents(ws: int, db=Depends(database)):
    rows = db.execute("SELECT " + search.META + search.JOIN +
                      "WHERE d.workspace=? AND r.number=(SELECT MAX(number) FROM revision WHERE doc=d.id) "
                      "ORDER BY r.effective DESC,d.title", (ws,))
    return [dict(x) for x in rows]


@app.get("/api/{ws}/documents/{doc}")
def source(ws: int, doc: int, db=Depends(database)):
    return search.history(db, ws, doc)


@app.post("/api/{ws}/documents")
def import_file(ws: int, title: str = Form(max_length=120), topic: str = Form("", max_length=48),
                effective: date = Form(), replace: bool = Form(False), body: str = Form(""),
                file: UploadFile | None = File(None), db=Depends(database)):
    if file and file.filename:
        require(file.filename.lower().endswith((".txt", ".md")), "Use a .txt or .md file.", 422)
        try:
            raw = file.file.read(250001)
            require(len(raw) <= 250000, "Use text up to 250 KB.", 422)
            body = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            require(False, "Use UTF-8 text.", 422)
    require(len(body.encode()) <= 250000 and "\x00" not in body, "Use text up to 250 KB.", 422)
    rev = search.add(db, ws, title, topic, effective.isoformat(), body, replace)
    return {"revision": rev}


@app.post("/api/{ws}/revisions/{rev}/{status}")
def retire(ws: int, rev: int, status: Literal["withdrawn", "superseded"], db=Depends(database)):
    search.deactivate(db, ws, rev, status)
    return {"status": status}


@app.get("/api/{ws}/search")
def find(ws: int, q: str, mode: str = "hybrid", db=Depends(database)):
    require(len(q) <= 500, "Use a shorter query.", 422)
    return search.search(db, ws, q, mode)
