"""Build Pages from fictional records only. Never open STUDIO_DB."""
import json
import shutil
from contextlib import closing
from pathlib import Path

import search
from local import connect

out = Path("_site")
out.mkdir(exist_ok=True)
for asset in ("work.js","work.css","app.js", "changes.js", "base.css", "common.js", "style.css", "logo.svg",
              "font.css", "OFL.txt", "news-normal.woff2", "news-italic.woff2",
              "Newsreader-OFL.txt", "books.webp"):
    shutil.copy(Path("web") / asset, out / asset)
shutil.copy("demo.js", out)
with closing(connect()) as db:
    search.initialize(db)
    seed = dict(
        clients=[dict(r) for r in db.execute("SELECT * FROM workspace ORDER BY id")],
        records=[dict(r) for r in db.execute("SELECT " + search.META + ",r.body" + search.JOIN)],
        groups=search.SYNONYMS, stop=sorted(search.STOP),
    )
(out / "seed.json").write_text(json.dumps(seed), encoding="utf8")
html = Path("web/index.html").read_text(encoding="utf8").replace("/web/", "./")
html = html.replace('<script defer src="./app.js">', '<script defer src="./demo.js"></script>\n  <script defer src="./app.js">')
html = html.replace("Local only", "Browser demo · Changes reset on reload").replace(
    '<div id="action">', '<button class="demo ghost small" onclick="aboutDemo()">Demo info</button><div id="action">')
html = html.replace('<body>', '<body><a class="cloud-entry" href="https://fieldwork-studio-hk.vercel.app/" '
                    'style="display:block;padding:7px 12px;background:#193a33;color:white;text-align:center;font:14px system-ui">'
                    'Sign in to save and share work in Fieldwork Studio ↗</a>')
(out / "index.html").write_text(html, encoding="utf8")
