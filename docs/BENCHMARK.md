# Retrieval benchmark

Run `python evaluate.py` from this repository (or `python evaluate.py --baseline` to reproduce the original ungated keyword baseline). Seed 731 creates two clients, 22 documents, 42 revisions and 46 passages in memory. A separate conflict fixture is used in the UI and tests. The score set has exactly one gold passage per answerable query.

The 60 cases are 10 topics × 2 workspaces × 3 query types. The same topic, including both workspaces and all revisions, stays in one partition. Four topics supply 24 development cases. The remaining 36 are the test set. All three modes receive identical queries. The fixed vocabulary was designed for this domain, so treat these as regression checks.

## Test results (evidence-gated default vs original baseline)

| Ranker | Setting | Hit@5 | MRR@10 | False matches (12 absent) | Median ms | p95 ms |
|---|---|---:|---:|---:|---:|---:|
| keyword | baseline (`--baseline`) | 54.2% | 0.542 | 2 | 0.504 | 0.599 |
| keyword | gated (default) | 50.0% | 0.500 | 0 | 0.586 | 0.823 |
| semantic | baseline / gated | 100.0% | 1.000 | 0 | 0.271 | 0.491 |
| hybrid | baseline (`--baseline`) | 100.0% | 1.000 | 2 | 0.601 | 0.860 |
| hybrid | gated (default) | 100.0% | 1.000 | 0 | 0.801 | 1.203 |

Both ranking metrics use the 24 answerable questions. Hit@5 counts a relevant passage among the first five. MRR@10 averages the reciprocal of its first rank, giving zero for a miss. Each absent case returning any result counts once as a false match. All three modes had **zero wrong-workspace, superseded or withdrawn results** in both partitions.

Timing covers one in-process query per case on AMD64 Windows with Python 3.12.10 (the gated run matches [results.json](results.json)). It includes building the temporary keyword index. Network, UI and ingestion time are excluded. At this size, interpreter overhead and host load dominate the measurement.

## What changed with evidence gating

`search.has_sufficient_evidence` requires unbacked keyword matches (passages not independently returned by the semantic arm) to cover all meaningful query terms for 1–2 word queries, and at least `max(2, ceil(0.6 × n))` terms for longer queries:

- **Eliminated false matches:** “Speaker biographies” previously matched “speaker notes” in both workspaces via a single shared term (`2 → 0` false matches in both `keyword` and `hybrid`).
- **Measured recall tradeoff:** In `keyword` mode alone, “Which file extension?” in workspace 2 lost its hit (`54.2% → 50.0%` Hit@5) because only “file” appeared in the passage. In `hybrid` mode, the semantic arm kept it at rank #1 (`100.0%` Hit@5, `1.000` MRR@10).

## Unseen-topic confirmation suite & encoder limitation

`tests/test_search.py` adds 12 confirmation queries across six unseen topics (6 answerable + 6 single-term hard negatives such as “tablet warranty” vs “tablet delivery”):

- **Keyword mode:** 6/6 valid hits retained; false matches dropped from >0 (baseline) to **0/6** (gated).
- **Semantic / hybrid limitation found:** Two absent queries still cleared the `0.32` cosine threshold on the 4-token passage `"Printing invoice for the workshop handbook is $240."`:
  - `"printing schedule"` matched on a single shared residual token (`dot = 0.354`).
  - `"allergen doctor"` triggered a residual hash collision between `"allergen"` and `"240"` on bucket `438` (`dot = 0.354`).

That failure is intentionally preserved in the test suite as a regression marker for a follow-up encoder upgrade (larger/signed hashing or a pinned local sentence encoder).

The [full run](results.json) includes the gold passage IDs, ranked IDs, first relevant rank and development split. In the JSON a rank of zero means no gold match, so consult the retrieved IDs to distinguish false answers from abstentions. Repeat with new topics and additional hard negatives before choosing a new default.
