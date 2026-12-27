"""Build Pages from fictional records only. Never open STUDIO_DB."""
import json
import shutil
from contextlib import closing
from pathlib import Path

import search
from local import connect

out = Path("_site")
out.mkdir(exist_ok=True)
for asset in ("app.js", "changes.js", "base.css", "common.js", "style.css", "logo.svg"):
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
html = html.replace("Local only", "Browser demo").replace("<main ", """
  <div class="demo"><div class="wrap row spread">
    <span>Fictional clients · Changes reset on reload</span>
    <a href="https://github.com/HasnatKhan010/briefshelf-search#run-locally">Run locally</a>
  </div></div>
  <main """)
(out / "index.html").write_text(html, encoding="utf8")
