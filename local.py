"""Small local web shell. Each repository owns its database and assets."""
import os
import sqlite3
from contextlib import closing, asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

BASE = Path(__file__).resolve().parent
DB = Path(os.environ.get("STUDIO_DB", BASE / "data" / "studio.sqlite3"))


def connect(path=":memory:"):
    db = sqlite3.connect(path, timeout=8, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def database():
    with closing(connect(DB)) as db, db:
        # Serialise local mutations including check-then-write sequences.
        db.execute("BEGIN IMMEDIATE")
        yield db


def require(condition, message="Record not found", status=404):
    if not condition:
        raise HTTPException(status, message)


def application(title, initialize, upgrade):
    @asynccontextmanager
    async def lifespan(app):
        DB.parent.mkdir(parents=True, exist_ok=True)
        with closing(connect(DB)) as db, db:
            if db.execute("PRAGMA user_version").fetchone()[0] == 0:
                initialize(db)
                db.execute("PRAGMA user_version=1")
            upgrade(db)
        yield

    app = FastAPI(title=title, lifespan=lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        if request.method not in {"GET", "HEAD"}:
            origin = request.headers.get("origin")
            if origin and origin != str(request.base_url).rstrip("/"):
                return JSONResponse({"detail": "Open the app locally."}, 403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(sqlite3.IntegrityError)
    async def conflict(request, exc):
        return JSONResponse({"detail": "That entry already exists or is no longer valid."}, 409)

    @app.get("/", include_in_schema=False)
    def home():
        return FileResponse(BASE / "web/index.html")

    app.mount("/web", StaticFiles(directory=BASE / "web"), name="web")
    return app
