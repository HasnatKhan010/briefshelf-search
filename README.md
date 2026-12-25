# BriefShelf

[![CI](https://github.com/HasnatKhan010/briefshelf-search/actions/workflows/checks.yml/badge.svg)](https://github.com/HasnatKhan010/briefshelf-search/actions/workflows/checks.yml)
![Python 3.12](https://img.shields.io/badge/python-3.12-3776AB?logo=python&logoColor=white)
![SQLite FTS5](https://img.shields.io/badge/search-SQLite%20FTS5%20%2B%20RRF-003B57?logo=sqlite&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)

Find the current client decision and quote the passage that supports it.

**SQLite FTS5 · NumPy · FastAPI** · Local single-user application · Python 3.12

![BriefShelf main screen](docs/home.png)

[Product blueprint and learning issues](docs/BLUEPRINT.md) · [Measured results](docs/BENCHMARK.md) · [Machine-readable report](docs/results.json)

## Run locally

Open a terminal inside this repository. Create a virtual environment once.

```sh
python -m venv .venv
```

Activate with `source .venv/bin/activate` on macOS or Linux, or `.venv\Scripts\Activate.ps1` in Windows PowerShell. If your system uses `python3`, use it to create the environment.

```sh
python -m pip install -r requirements.txt
python -m uvicorn app:app --host 127.0.0.1 --port 8101
```

Open [the app](http://127.0.0.1:8101/) or inspect [the local API](http://127.0.0.1:8101/docs). Press Ctrl+C to stop. The app requires no API key or remote model. Installing dependencies normally requires internet access.

## Try it

1. Start with **Northline Studio** and the prefilled query. Read the highlighted 18 June handoff and open v1 to see the old date.
2. Switch to **Juniper Works**. The same question returns 24 June. Switch back, open v2 and select **Export passage**.
3. Search for “Review schedule”. Inspect the competing notes and retire the outdated source. To try revision import, use **New revision** on Workshop handoff, select [the replacement brief](samples/workshop-handoff.md), set a date after 21 May 2026 and confirm replacement.
4. Retire the current handoff. Try “handoff” in all three modes. The previous version stays out of search.

![Reviewing competing records](docs/conflict.png)

**Optional handoff** · Load the exported evidence JSON through **Attach evidence** in Tradeoff Lab. It carries one passage with client, title, revision and date. Treat the file as a snapshot. It cannot tell you whether the source has since been withdrawn.

## Learn from the code

Follow a query from `app.py` into `search.py`. Examine `fixtures.py` to see where the 60 labeled cases come from. Try replacing the concept vocabulary with your own. Keep SQLite FTS5 enabled.

**First exercise · Explain why “Speaker biographies” finds speaker notes. Compare direct keyword ranking with the concept encoder and measure the cost of stricter matching.**

Run these commands in the activated environment. Tests and evaluation use disposable data and leave your journal or library untouched.

```sh
python -m unittest discover -s tests -v
python evaluate.py
python evaluate.py --baseline  # reproduce original ungated keyword baseline
```

## License

Licensed under the [MIT License](LICENSE).

## Storage and limits

The first launch creates `data/studio.sqlite3`. Set `STUDIO_DB` to another new path before launch for a separate practice database. Stop the server before copying a database. The data folder is ignored by Git. A downloaded handoff is an independent copy and may contain private material.

This is a working learning project for one trusted local user with a small collection. Keep it on loopback. It has no account system, multi-user permissions, encrypted storage or deployment configuration. Results in this repository come from fictional examples. No user study has been run.
