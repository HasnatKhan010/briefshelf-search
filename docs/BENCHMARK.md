# Retrieval benchmark

Run `python evaluate.py` from this repository. Seed 731 creates two clients, 22 documents, 42 revisions and 46 passages in memory. A separate conflict fixture is used in the UI and tests. The score set has exactly one gold passage per answerable query.

The 60 cases are 10 topics × 2 workspaces × 3 query types. The same topic, including both workspaces and all revisions, stays in one partition. Four topics supply 24 development cases. The remaining 36 are the test set. All three modes receive identical queries. The fixed vocabulary was designed for this domain, so treat these as regression checks.

## Test results

| Ranker | Hit@5 | MRR@10 | False matches on 12 absent cases | Median ms | p95 ms |
|---|---:|---:|---:|---:|---:|
| keyword | 54.2% | 0.542 | 2 | 0.258 | 0.560 |
| semantic | 100.0% | 1.000 | 0 | 0.088 | 0.156 |
| hybrid | 100.0% | 1.000 | 2 | 0.325 | 0.481 |

Both ranking metrics use the 24 answerable questions. Hit@5 counts a relevant passage among the first five. MRR@10 averages the reciprocal of its first rank, giving zero for a miss. Each absent case returning any result counts once as a false match. All three modes had **zero wrong-workspace, superseded or withdrawn results** in both partitions.

Timing covers one in-process query per case on a virtualized x86-64 AMD EPYC 9V74 CPU with Python 3.12.16. It includes building the temporary keyword index. Network, UI and ingestion time are excluded. At this size, interpreter overhead and host load can dominate the measurement.

## Inspect a failure

“Submission deadline” retrieves the handoff through the domain vocabulary. Literal keyword search misses it. “Speaker biographies” matches “speaker notes” in both workspaces. The keyword arm admits a single shared term, which means fusion also passes along two weak matches. The semantic-only threshold rejects both. On these examples fusion offers no gain over the concept baseline. Neither score establishes performance on arbitrary client notes.

The [full run](results.json) includes the gold passage IDs, ranked IDs, first relevant rank and development split. In the JSON a rank of zero means no gold match, so consult the retrieved IDs to distinguish false answers from abstentions. Repeat with new topics and additional hard negatives before choosing a new default.
