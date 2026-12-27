"""Rebuild a private, deterministic benchmark. No access to the app database."""
import argparse
import json
import platform
import statistics
from time import perf_counter

import numpy as np
import fixtures
import search
from local import connect


def run(strict_evidence=True, encoder=None):
    db = connect()
    search.initialize(db, seed=False)
    fixtures.load(db, conflicts=False)
    cases = list(fixtures.labels(db))
    corpus = {t: db.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
              for t in ("document", "revision", "passage")}
    encoder = encoder or search.ConceptEncoder()
    search.rebuild_embeddings(db, encoder=encoder)
    output = {"seed": fixtures.SEED, "strict_evidence": strict_evidence,
              "encoder_version": encoder.version,
              "corpus": corpus, "machine": platform.machine(),
              "python": platform.python_version(), "cases": cases, "results": {}}
    modes = ("keyword", "semantic", "hybrid")
    for split in ("dev", "test"):
        group = [c for c in cases if c["split"] == split]
        output["results"][split] = {}
        for mode in modes:
            ranks, timings, misses = [], [], []
            stale = withdrawn = crossing = false_answers = 0
            for c in group:
                start = perf_counter()
                rows = search.search(db, c["workspace"], c["query"], mode, encoder,
                                     strict_evidence=strict_evidence)
                timings.append((perf_counter() - start) * 1000)
                for r in rows:
                    stale += r["status"] == "superseded"
                    withdrawn += r["status"] == "withdrawn"
                    crossing += r["workspace"] != c["workspace"]
                rank = next((i for i, r in enumerate(rows, 1) if r["id"] in c["gold"]), 0)
                c[mode] = rank
                c[mode + "_retrieved"] = [r["id"] for r in rows]
                if c["gold"]:
                    ranks.append(rank)
                    if rank != 1:
                        misses.append(c["query"])
                else:
                    false_answers += bool(rows)
            output["results"][split][mode] = {
                "answerable": len(ranks), "absent": len(group)-len(ranks),
                "hit@5": round(statistics.mean(0 < i <= 5 for i in ranks), 3),
                "mrr@10": round(statistics.mean(1/i if i else 0 for i in ranks), 3),
                "false_answers": false_answers, "stale": stale, "withdrawn": withdrawn,
                "wrong_workspace": crossing,
                "median_ms": round(statistics.median(timings), 3),
                "p95_ms": round(float(np.percentile(timings, 95)), 3),
                "not_first": sorted(set(misses))}
            assert not (stale or withdrawn or crossing)
    db.close()
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run the reproducible BriefShelf retrieval benchmark.")
    parser.add_argument("--baseline", action="store_true",
                        help="Disable strict keyword evidence gating to reproduce the original baseline.")
    parser.add_argument("--encoder", choices=["concept", "minilm"], default="concept")
    args = parser.parse_args()
    model = None
    if args.encoder == "minilm":
        from sentence_encoder import SentenceEncoder
        model = SentenceEncoder()
    print(json.dumps(run(strict_evidence=not args.baseline, encoder=model), indent=2))
