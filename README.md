<div align="center">

# BriefShelf

[Verify your recovery email](https://fieldwork-studio-hk.vercel.app/) in Account settings before using [Forgot password](https://fieldwork-studio-hk.vercel.app/?method=reset).

**[Open Fieldwork Studio](https://fieldwork-studio-hk.vercel.app/)** · [Workspace guide](https://github.com/HasnatKhan010/briefshelf-search/tree/main/cloud)

Sign in with a passkey or [username and password](https://fieldwork-studio-hk.vercel.app/?method=password), open BriefShelf, and wait for **Synced** before leaving. To collaborate, create a separate workspace under **New workspace → Manage team** and share a single-use invitation. Editors can change all three tools. The GitHub Pages demo is separate and resets on reload.

**Find the current client decision — and quote the exact passage that proves it.**

[![CI](https://github.com/HasnatKhan010/briefshelf-search/actions/workflows/checks.yml/badge.svg)](https://github.com/HasnatKhan010/briefshelf-search/actions/workflows/checks.yml)
![Python 3.12](https://img.shields.io/badge/python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/API-FastAPI-009688?logo=fastapi&logoColor=white)
![SQLite FTS5](https://img.shields.io/badge/search-SQLite%20FTS5%20%2B%20RRF-003B57?logo=sqlite&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)

**[Try the live demo](https://hasnatkhan010.github.io/briefshelf-search/)** · [Run locally](#run-locally) · [Product Blueprint](docs/BLUEPRINT.md) · [Benchmark Report](docs/BENCHMARK.md) · [Raw Results JSON](docs/results.json)

![BriefShelf main screen](docs/home.png)

</div>

---

## [Turn brief notes into a sourced checklist](https://hasnatkhan010.github.io/briefshelf-search/#tasks)

Import up to 40 TXT or Markdown files at once in **Tasks**. Filter active revisions for dates, money or action words, or search **All lines**. Select evidence, assign owners, set dates and download a Markdown checklist with revision and line references. Suggestions use English keywords and need human review. Shared fact keys require resolution first. In the sample demo and local application, export task edits before reloading.

## Shared collections

In the hosted account version, each team starts with an empty **General** collection. All client folders inside that team share the same access. Use separate teams when clients need different permissions. Members share sources, revision history, saved queries, the change inbox, task owners, deadlines and completion. Acknowledging a change clears it for the team. A new revision gets its own task list so an earlier sign-off cannot silently carry over. Search terms and the selected view stay local unless you explicitly save a query.

The hosted version uses the browser ranking engine. SQLite and MiniLM remain local options. To test the adapter against a temporary browser workspace, build the static demo and run `python cloud_adapter_check.py` with Playwright and Chromium installed.

## Try the handoff search

Press **/** from any tab to select the search field. Use the copy icon to copy the exact highlighted passage, or open **Reading view** to inspect the full source. Press **Esc** to return. The library, saved queries and revision history follow the selected workspace.

Open the [demo](https://hasnatkhan010.github.io/briefshelf-search/) and switch from **Northline Studio** to **Juniper Works**. The same question returns **18 June** and **24 June**. Search for **Review schedule** in Northline to compare conflicting sources.

| | Browser demo | Local app |
|---|---|---|
| Storage | Fictional data and in-memory edits. Reload to reset. | SQLite on your machine |
| Keyword ranking | Inverse document frequency | SQLite FTS5 BM25 |
| Semantic ranking | Sparse concept vectors | Signed 2,048-dimensional concepts or optional 384-dimensional MiniLM |
| Best for | Exploring the workflow with sample text | Persistent workspaces and reproducible evaluation |

The demo processes queries and document text in your tab. Use sample data on the public site. For local use, keep the app on loopback and protect the database file.

## Track a decision

1. Search for **handoff** and choose **Save query**. BriefShelf remembers the workspace, question and search mode.
2. Open **Compare** in revision history. Pick any two versions to see removed and added lines. For comparisons above one million line pairs, the viewer shows both full texts to bound memory use.
3. Create a new revision with a different handoff date. Open **Changes** to read the previous and current quotes. Select either source to inspect its exact revision.
4. Retire the top source. A **Source removed** event stays pending until you acknowledge it. Older drafts stay inactive. Removing a saved query stops future checks and keeps its history.

Imports and retirements rerun saved queries in that workspace. The inbox tracks the top passage, its revision and linked conflicts. It also records new matches for previously unanswered questions. Changes farther down the ranking do not trigger notifications. SQLite stores queries and snapshots alongside documents. In the demo, reloading clears them.

## How local search works

**BriefShelf treats scope, revision time, and withdrawal as first-class retrieval constraints:**
- **Strict workspace isolation** — eligibility filters run *before* BM25 indexing and vector scoring in every mode.
- **Immutable revisions & withdrawal** — retiring a revision removes it from search immediately; earlier drafts never silently revive.
- **Hybrid retrieval with RRF** — fuses local SQLite FTS5 keyword search with a zero-download `studio-concepts-2` (2048-d signed hashing) encoder via Reciprocal Rank Fusion.
- **Evidence gating** — rejects weak partial-overlap keyword matches (e.g., `"Speaker biographies"` ≠ `"speaker notes"`).
- **Exact character highlights** — every passage stores half-open `[start, end)` offsets into the original decoded text.
- **Conflict detection** — active documents sharing a fact key with differing opening passages surface side-by-side until a human retires one.

---

## Architecture & Request Flow

```mermaid
flowchart TD
    A["FastAPI search request"] --> E["Active passages in the selected workspace, effective today or earlier"]
    E --> K["SQLite FTS5 BM25"]
    E --> S["ConceptEncoder v2 cosine similarity"]
    K --> R["Reciprocal rank fusion"]
    S --> R
    R --> G["Check keyword evidence for hits without semantic support"]
    G --> C["Compare opening passages with matching fact keys"]
    C --> U["Source preview and revision history"]
```

Hybrid search adds `1 / (60 + rank)` for each list containing the passage. Ties favour the later effective date. The encoder uses a fixed English synonym list and hashed terms. It can miss unfamiliar paraphrases or return a passage with only partial overlap.

### Revision & Withdrawal Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Active_v1: Import document
    Active_v1 --> Superseded_v1: New revision confirmed
    Superseded_v1 --> Active_v2: Partial unique index\n(one active per doc)
    Active_v2 --> Withdrawn: Retire -> withdraw
    Withdrawn --> [*]: Excluded from search\n(v1 never revives)
    Superseded_v1 --> [*]: Readable in history only
```

---

## Measured Benchmark (`test` split · 24 answerable / 12 absent)

These are local regression measurements on fictional briefs with a domain-specific vocabulary. Reproducible on seed `731` (2 workspaces, 22 documents, 42 revisions, 46 passages). Zero **wrong-workspace**, **superseded**, or **withdrawn** hits across all modes.

```mermaid
xychart-beta
    title "Test Hit@5 (%) by Ranker"
    x-axis ["Keyword (base)", "Keyword (gated)", "Semantic v2", "Hybrid (base)", "Hybrid (gated+v2)"]
    y-axis "Hit@5 (%)" 0 --> 105
    bar [54.2, 50.0, 100.0, 100.0, 100.0]
```

| Ranker | Setting | Hit@5 | MRR@10 | False matches (12 absent) | Median ms | p95 ms |
|---|---|---:|---:|---:|---:|---:|
| `keyword` | historical baseline (PR #1) | 54.2% | 0.542 | 2 | 0.504 | 0.599 |
| `keyword` | gated (default) | 50.0% | 0.500 | **0** | 1.111 | 1.598 |
| `semantic` | `studio-concepts-2` (2048-d signed) | **100.0%** | **1.000** | **0** | 0.842 | 1.428 |
| `hybrid` | historical baseline (PR #1) | 100.0% | 1.000 | 2 | 0.601 | 0.860 |
| `hybrid` | gated + `studio-concepts-2` | **100.0%** | **1.000** | **0** | 1.510 | 2.763 |

### Encoder Upgrade Highlights (`studio-concepts-1` → `studio-concepts-2`)

- **Signed 2048-d hashing** (2,016 residual buckets, `±1` sign bit via 5-byte `blake2s`) eliminated the `"allergen"` ↔ `"240"` bucket collision (`0.354 → 0.000`) and the hidden `"Insurance provider"` ↔ speaker-notes collision (`0.289 → 0.000`).
- **Unseen 12-query confirmation suite:** 6/6 valid hits retained, keyword false matches **0/6**, semantic/hybrid false matches **2/6 → 1/6** (only `"printing schedule"` remains via genuine 1-of-2 word overlap on a 4-token doc).
- **Safe cache migration:** `rebuild_embeddings(db, workspace=...)` upgrades legacy 512-d `studio-concepts-1` BLOBs per workspace without shape mismatches.

See the full breakdown in [docs/BENCHMARK.md](docs/BENCHMARK.md).

---

## Run Locally

Tested with Python 3.12 and SQLite FTS5. No API key, cloud account, or external model download needed.

```sh
git clone https://github.com/HasnatKhan010/briefshelf-search.git
cd briefshelf-search
python -m venv .venv
```

Activate with `source .venv/bin/activate` (macOS/Linux) or `.venv\Scripts\Activate.ps1` (Windows PowerShell).

```sh
python -m pip install -r requirements.txt
python -m uvicorn app:app --host 127.0.0.1 --port 8101
```

Open **http://127.0.0.1:8101/** (or inspect **http://127.0.0.1:8101/docs**). Press `Ctrl+C` to stop.

### Optional local sentence encoder

The default installation works offline after dependency setup. To try MiniLM, stop the server, activate the same virtual environment and run these commands from the repository root.

```sh
python -m pip install -r requirements-encoder.txt
python sentence_encoder.py
```

The second command downloads and verifies the pinned tokenizer and ONNX model (about 91 MB) into ignored `data/minilm/`. Only setup requires network access. The app refuses missing or modified model files. Rerun setup to repair them.

In PowerShell, set `$env:BRIEFSHELF_ENCODER = "minilm"`. In Bash or Zsh, use `export BRIEFSHELF_ENCODER=minilm`. Start the server with the same uvicorn command above and check [the active encoder](http://127.0.0.1:8101/api/encoder).

Set the variable to `concept` and restart to switch back. Startup rebuilds outdated vectors across all workspaces, including historical revisions. Allow time for larger databases and use one server process per database. Switching models preserves the inbox and saved queries. Only subsequent document changes trigger new events.

MiniLM helped with unfamiliar paraphrases but returned two false matches on the seeded test set. See the [measurements and model license](docs/BENCHMARK.md#optional-sentence-encoder). GitHub Pages runs the lightweight browser demo and never loads the model.

### Tests & Benchmarks

```sh
python -m unittest discover -s tests -v
python evaluate.py             # default: evidence-gated + studio-concepts-2
python evaluate.py --baseline  # reproduce original ungated keyword baseline
python evaluate.py --encoder minilm  # optional model after setup
python compare_encoders.py           # both models in separate processes
```

---

### Browser checks and deployment

```sh
python -m pip install playwright
python -m playwright install chromium
python build_demo.py
python browser_check.py
```

[GitHub Actions](.github/workflows/pages.yml) builds the demo from an in-memory fixture and checks it at 1366 and 390 pixels. Only the main branch deploys to GitHub Pages. To preview locally, run `python -m http.server 8102 --bind 127.0.0.1 --directory _site` and visit http://127.0.0.1:8102/.

## Guided Walkthrough

1. Start in **Northline Studio** with the prefilled query (`"When is the revised handoff?"`). Read the highlighted **18 June** passage, then open **v1** to inspect the superseded date.
2. Switch to **Juniper Works** — the exact same query returns **24 June**. Switch back, open **v2**, and click **Export passage**.
3. Search for `"Review schedule"`. Compare the competing records and retire the outdated source. To test replacement import, click **New revision** on *Workshop handoff*, load [samples/workshop-handoff.md](samples/workshop-handoff.md), set a date after `2026-05-21`, and confirm.
4. Retire the current handoff and search `"handoff"` across all three modes — the previous version never reappears.

![Reviewing competing records](docs/conflict.png)

> **Optional suite handoff:** Exported `evidence.json` snapshots can be loaded via **Attach evidence** in [Tradeoff Lab](https://github.com/HasnatKhan010/tradeoff-lab) (part of the three-repo applied ML series alongside [Design Pick](https://github.com/HasnatKhan010/design-pick-ranker)). Treat exported JSON as a dated snapshot — it does not track later withdrawals.

---

## Repository Structure

```text
briefshelf-search/
├── app.py              # FastAPI routes and upload validation
├── search.py           # SQLite schema, FTS5, ConceptEncoder v2, RRF, evidence gate
├── fixtures.py         # Seeded 2-client corpus & 60 grouped benchmark queries
├── evaluate.py         # Deterministic benchmark runner (--baseline supported)
├── local.py            # Local-only SQLite/FastAPI shell & CSRF origin guard
├── tests/              # Unit & HTTP contract tests (isolation, gating, v2 rebuild)
├── web/                # Vanilla JS/CSS UI with character-exact highlights
├── samples/            # Sample .txt and .md briefs for manual testing
└── docs/               # BLUEPRINT.md, BENCHMARK.md, results.json, screenshots
```

---

## Storage, Scope & Roadmap

- **Storage:** First launch creates `data/studio.sqlite3` (ignored by Git). Override with `STUDIO_DB=/path/to/db.sqlite3` for a separate database.
- **Scope:** Local single-user learning and portfolio project. Keep bound to loopback (`127.0.0.1`). No auth, multi-user ACLs, encryption at rest, or user study yet.
- **Roadmap (from [docs/BLUEPRINT.md](docs/BLUEPRINT.md)):**
  - [x] Keyword evidence gating & unseen-topic confirmation suite (PR #1)
  - [x] Signed 2048-d `ConceptEncoder` v2 & workspace-scoped cache rebuild (PR #2)
  - [x] Decision change log (line-level revision diff, saved queries, withdrawal inbox)
  - [x] Optional pinned local sentence encoder adapter behind the same `encode()` interface

## License

The interface bundles [Public Sans](web/OFL.txt) and [Newsreader](web/Newsreader-OFL.txt) under the SIL Open Font License. The book illustration was generated for BriefShelf.

Licensed under the [MIT License](LICENSE).
