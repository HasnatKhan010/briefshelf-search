# Retrieval benchmark

Run `python evaluate.py` from this repository (or `python evaluate.py --baseline` to reproduce the original ungated keyword baseline). Seed 731 creates two clients, 22 documents, 42 revisions and 46 passages in memory. A separate conflict fixture is used in the UI and tests. The score set has exactly one gold passage per answerable query.

The 60 cases are 10 topics × 2 workspaces × 3 query types. The same topic, including both workspaces and all revisions, stays in one partition. Four topics supply 24 development cases. The remaining 36 are the test set. All three modes receive identical queries. The fixed vocabulary was designed for this domain, so treat these as regression checks.

## Test results (`studio-concepts-2`, evidence-gated default)

| Ranker | Setting | Hit@5 | MRR@10 | False matches (12 absent) | Median ms | p95 ms |
|---|---|---:|---:|---:|---:|---:|
| keyword | baseline (`--baseline`, PR #1 run) | 54.2% | 0.542 | 2 | 0.504 | 0.599 |
| keyword | gated (default) | 50.0% | 0.500 | 0 | 1.111 | 1.598 |
| semantic | `studio-concepts-2` (2048-d signed) | 100.0% | 1.000 | 0 | 0.842 | 1.428 |
| hybrid | baseline (`--baseline`, PR #1 run) | 100.0% | 1.000 | 2 | 0.601 | 0.860 |
| hybrid | gated + `studio-concepts-2` | 100.0% | 1.000 | 0 | 1.510 | 2.763 |

Both ranking metrics use the 24 answerable questions. Hit@5 counts a relevant passage among the first five. MRR@10 averages the reciprocal of its first rank, giving zero for a miss. Each absent case returning any result counts once as a false match. All three modes had **zero wrong-workspace, superseded or withdrawn results** in both partitions.

Timing covers one in-process query per case on AMD64 Windows with Python 3.12.10 (the gated `studio-concepts-2` run matches [results.json](results.json)). It includes building the temporary keyword index. Network, UI and ingestion time are excluded. At this size, interpreter overhead and host load dominate the measurement.

## Optional sentence encoder

The v1.1.0 comparison uses semantic mode at the same 0.32 threshold for each model. Both ranked the labelled passage first for all 12 literal and 12 paraphrased test queries. Neither returned a wrong-workspace, superseded or withdrawn result. MiniLM matched speaker notes for “Speaker biographies” in both workspaces.

| Model | New paraphrases at rank 1 | False matches / 12 absent | Median / p95 ms | Process RSS | Bytes per cached vector |
|---|---:|---:|---:|---:|---:|
| Concept v2 | 0/6 | 0 | 0.229 / 0.356 | 59.8 MiB | 8,192 |
| MiniLM | 6/6 | 2 | 4.113 / 5.386 | 179.8 MiB | 1,536 |

Run `python compare_encoders.py` after [model setup](../README.md#optional-local-sentence-encoder). Each model runs in a separate process. Timings cover the 36 test queries after cache rebuild. RSS is a single post-run sample including Python, dependencies and the model. The six additional probes use a separate six-document corpus covering topics such as visitor ID and bicycle parking. These small synthetic samples cannot predict general accuracy. [Raw measurements and CPU](encoders.json) · [Probe text and scoring](../compare_encoders.py)

The [pinned all-MiniLM-L6-v2 model](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/tree/1110a243fdf4706b3f48f1d95db1a4f5529b4d41) runs with ONNX Runtime on CPU, two intra-op threads, 256-token truncation, attention-mask mean pooling and float32 L2 normalization. Text beyond the limit does not contribute to the embedding. The [model card](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) identifies Apache-2.0. Model files are downloaded separately and excluded from this MIT repository. If redistributing them, follow [Apache 2.0 section 4](https://www.apache.org/licenses/LICENSE-2.0#redistribution), including the license, applicable notices and change disclosures.

## What changed across PRs

### PR #1 · Keyword evidence gating
`search.has_sufficient_evidence` requires unbacked keyword matches (passages not independently returned by the semantic arm) to cover all meaningful query terms for 1–2 word queries, and at least `max(2, ceil(0.6 × n))` terms for longer queries:

- **Eliminated false matches:** “Speaker biographies” previously matched “speaker notes” in both workspaces via a single shared term (`2 → 0` false matches in both `keyword` and `hybrid`).
- **Measured recall tradeoff:** In `keyword` mode alone, “Which file extension?” in workspace 2 lost its hit (`54.2% → 50.0%` Hit@5) because only “file” appeared in the passage. In `hybrid` mode, the semantic arm kept it at rank #1 (`100.0%` Hit@5, `1.000` MRR@10).

### PR #2 · Signed 2048-d residual hashing (`studio-concepts-2`)
`ConceptEncoder` moved from 512-d unsigned hashing (480 buckets) to 2048-d **signed** feature hashing (2016 buckets, 5-byte `blake2s` with `±1` sign bit and `+=` accumulation) and added `search.rebuild_embeddings(db, workspace=...)` for safe, workspace-scoped cache upgrades:

| Diagnostic pair | `studio-concepts-1` (512-d unsigned) | `studio-concepts-2` (2048-d signed) | Threshold (`0.32`) |
|---|---:|---:|---|
| `"allergen doctor"` vs `"Printing invoice ... $240."` | `0.354` (bucket `438` collision) | `0.000` (best doc: `0.267` on Allergen sheet) | False match → **rejected** |
| `"Insurance provider"` vs speaker notes | `0.289` (hidden collision) | `0.000` | Cleared |
| `"printing schedule"` vs `"Printing invoice ... $240."` | `0.354` (1-of-2 real word overlap) | `0.354` (1-of-2 real word overlap) | Still above `0.32` |
| Minimum gold score (60-query benchmark) | `0.572` | `0.572` | Unchanged |
| Minimum answerable score (unseen 12-query suite) | `0.455` | `0.455` | Unchanged |

- **Unseen-topic confirmation suite (`tests/test_search.py`):** 6/6 valid hits retained in both `keyword` and `hybrid`; `keyword` false matches = **0/6**; `semantic` / `hybrid` false matches dropped from **2/6 → 1/6**.
- **Versioned cache safety:** Passages cached under `studio-concepts-1` (512-d) are automatically re-encoded in memory when queried with `studio-concepts-2` (2048-d), avoiding shape-mismatch errors until `rebuild_embeddings()` refreshes them on disk.
- **Storage & latency tradeoff:** Each cached passage vector grows from 2 KB to 8 KB (`float32`), and in-process median latency remains under 2 ms on this small corpus.
- **Remaining limitation:** `"printing schedule"` still clears `0.32` on the 4-token `"Printing invoice ... $240."` document via genuine single-term lexical overlap (not a hash collision). Addressing that without tuning on held-out topics motivates evaluating a pinned local sentence encoder in a future PR.

The [full run](results.json) includes the gold passage IDs, ranked IDs, first relevant rank and development split. In the JSON a rank of zero means no gold match, so consult the retrieved IDs to distinguish false answers from abstentions. Repeat with new topics and additional hard negatives before choosing a new default.
