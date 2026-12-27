"""Measure each model in its own process. No user database or network required."""
import argparse
import json
import platform
import sys
from subprocess import check_output

import psutil

import evaluate
import search
from local import connect

# Additional topics outside the studio synonym vocabulary, never used for tuning.
PROBES = [
    ("Bicycles must be left in the courtyard.", "Where can I park my bike?"),
    ("Pets are prohibited in the auditorium.", "Can dogs enter the theatre?"),
    ("The invoice must be settled within thirty days.", "How long do we have to pay the bill?"),
    ("Visitors must show photo identification.", "Do guests need an ID card?"),
    ("An interpreter will translate the keynote into French.", "Which language is the speech translated to?"),
    ("Elevators are beside the reception desk.", "Where are the lifts near the lobby?"),
]


def measure(name):
    if name == "minilm":
        from sentence_encoder import SentenceEncoder
        model = SentenceEncoder()
    else:
        model = search.ConceptEncoder()
    run = evaluate.run(encoder=model)
    db = connect()
    search.initialize(db, seed=False)
    db.execute("INSERT INTO workspace(name) VALUES('Probes')")
    for n, (text, _) in enumerate(PROBES):
        search.add(db, 1, str(n), "", "2020-01-01", text, encoder=model)
    ranks = []
    for n, (_, query) in enumerate(PROBES):
        hits = search.search(db, 1, query, "semantic", model)
        ranks.append(next((i for i, h in enumerate(hits, 1) if h["title"] == str(n)), 0))
    db.close()
    test = run["results"]["test"]["semantic"]
    return dict(version=model.version, cpu=platform.processor(), python=platform.python_version(),
                rss_mib=round(psutil.Process().memory_info().rss / 2**20, 1),
                bytes_per_vector=model.dim*4, test=test,
                top_one={kind:sum(c["semantic"] == 1 for c in run["cases"]
                                  if c["split"] == "test" and c["kind"] == kind)
                         for kind in ("literal", "paraphrase")}, probe_ranks=ranks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--worker", choices=["concept", "minilm"])
    args = parser.parse_args()
    if args.worker:
        print(json.dumps(measure(args.worker)))
    else:
        results = {name:json.loads(check_output([sys.executable, __file__, "--worker", name]))
                   for name in ("concept", "minilm")}
        print(json.dumps(results, indent=2))
