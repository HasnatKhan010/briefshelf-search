"""Bundle allowlisted static builds of all three repositories, excluding QA captures."""
from pathlib import Path
import shutil

root = Path(__file__).resolve().parent
public = root / 'public'
public.mkdir(exist_ok=True)
for source in (root / 'client').iterdir():
    if source.is_file():
        shutil.copy(source, public / source.name)
shutil.copy(root / 'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js', public / 'passkey.js')
for app, repo in [('tasks','briefshelf-search'),('planner','tradeoff-lab'),('proofs','design-pick-ranker')]:
    src = root.parents[1] / repo / '_site'
    dest = public / app
    dest.mkdir(exist_ok=True)
    html = (src/'index.html').read_text(encoding='utf8')
    for file in src.iterdir():
        if file.name in ('seed.json','books.webp','OFL.txt','Newsreader-OFL.txt','news-normal.woff2','news-italic.woff2') or (
            file.suffix in ('.css','.js','.svg') and './'+file.name+'"' in html):
            shutil.copy(file,dest/file.name)
    html = html.replace('</head>', '<link rel="stylesheet" href="/cloud.css"></head>')
    html = html.replace('  <script defer src="./work.js">','  <script defer src="/cloud.js"></script>\n  <script defer src="./work.js">')
    html = html.replace('Demo · Resets on reload','Shared workspace').replace('Browser demo · Changes reset on reload','Shared workspace')
    if '<a class="cloud-entry"' in html:
        html = html.split('<a class="cloud-entry"',1)[0]+html.split('<a class="cloud-entry"',1)[1].split('</a>',1)[1]
    assert '/cloud.js' in html
    (dest/'index.html').write_text(html,encoding='utf8')
