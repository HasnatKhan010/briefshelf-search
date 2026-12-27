# 01 / BriefShelf · Product and engineering plan

## The product bet

A freelance producer preparing a delivery email has six minutes and two clients with nearly identical project names. They need to quote the right version. Success means finding the line, seeing which revision replaced it and carrying only that line into the next decision.

**Signature interaction** · Ask “When is the revised handoff?” and open v1 while v2 stays visible in the result list. Switch clients without changing the query. The answer changes from 18 June to 24 June. The important design choice is that the evidence stays inspectable.

**What makes it worth building** · Treat time, withdrawal and scope as part of the product. A convincing answer from the wrong source is a failure. Keep generated summaries outside the first release.

## Screens and states

| Surface | Normal path | Edge case to demonstrate |
|---|---|---|
| Search | Choose a workspace, type a question, compare three modes | Empty workspace or no match offers a path to Documents |
| Results | Inspect excerpt, rank positions, date and revision | Same fact key and different opening paragraphs show a conflict |
| Source preview | Highlight the original characters and inspect history | Old versions remain readable and cannot be exported as the current result |
| Documents | Import UTF-8 text or Markdown, or paste text | Adding an existing title requires explicit revision confirmation |
| Retire | Withdraw or mark superseded | A previous draft never silently becomes current |

The green active state is separate from the yellow passage highlight. Conflict messages include both sources and an action. Different prose may express the same fact. Only the reviewer can decide that one record is obsolete. Open its current revision, select **Retire** and confirm. The tool does not infer contradictions from arbitrary text.

## Trace one request

1. `app.py` validates a workspace ID and query. `local.py` opens a short SQLite transaction for that request.
2. `search.py` joins `workspace → document → revision → passage` via document ownership. The eligible set contains only active revisions effective by today. A partial unique index permits one active revision per logical document.
3. Keyword mode creates a temporary FTS5 index over that set. BM25 statistics cannot be influenced by another workspace. Rebuilding it is an intentional small-corpus tradeoff.
4. Semantic mode defaults to `ConceptEncoder`. It maps studio synonyms to shared coordinates and hashes residual words into a signed 2,048-dimensional vector. An optional local MiniLM model encodes 384 dimensions. Both use L2 normalization and a 0.32 cosine threshold. See the [measured comparison](BENCHMARK.md#optional-sentence-encoder).
5. Hybrid mode gives each passage a contribution of `1 / (60 + rank)` per list it appears in. A first-place keyword result and a second-place semantic result score about 0.0325 together. Scores are for ordering, not confidence.
6. Each passage retains `[start, end)` character offsets in decoded source text. Revisions have immutable bodies. A new revision gets new passages. The API returns history only through the owning workspace.

**Data boundary** · This is one person's local database. A workspace selector is useful for retrieval isolation. It cannot authenticate different people. Retiring a source removes it from search and preserves its history. Handoff files are dated copies and stay unchanged after retirement.

## Rebuild it to learn

Use a practice branch. Read the test before opening the corresponding solution. Run `python -m unittest discover -s tests -v` after each change.

| Issue | Build it yourself | Done when |
|---|---|---|
| BS-01 · Data | Create two workspaces, two versions each and one withdrawn doc. Write the eligibility SQL on paper first. | Each workspace returns its own current row and withdrawal leaves zero rows for that document. |
| BS-02 · Text | Recreate `passages` with blank-line and size boundaries. | A Unicode string, CRLF file and paragraph over 900 characters round-trip by offset. |
| BS-03 · Retrieval | Implement FTS5 and then a tiny encoder with three synonyms. | “Submission” retrieves a handoff that the literal query misses. Show the actual rank positions. |
| BS-04 · Product | Make the client switch preserve the question. Add conflict and retirement paths. | The review fixture shows both records until one is retired. No old date reappears. |
| BS-05 · Measurement | Recreate the grouped benchmark from `fixtures.py`. | You can explain a false match, reproduce each count and identify the slowest retrieval path. |

## Completed release exercises through v1.1.0

**First exercise · Reject weak matches.** Query “Speaker biographies”. Keyword search finds speaker notes. Design a two-word evidence check on new development questions such as “tablet warranty” versus “tablet delivery”. Keep the original results as a baseline. Add at least twelve new questions from unseen topics for confirmation. Report both false matches and lost correct hits.

**Portfolio feature · Decision change log.** Add a line-level comparison between chosen revisions. Store saved queries by workspace and re-run them when a document changes. Show a local inbox with the previous quote, new quote and link to each revision. Require acknowledgment. Test that a withdrawn replacement creates a “source removed” event and never restores a draft.

**Research step · A stronger encoder.** Implement the same `version` and `encode(text)` interface using a separately obtained local sentence encoder. Return a normalized float32 vector. Pin a revision and record redistribution terms. Rebuild embeddings on version change and compare memory, latency, literal lookup and unseen paraphrases. Keep the concept encoder as the cheap baseline.

## Review questions

- Why would a global top five followed by a workspace filter lose valid records?
- Which changes preserve offsets, and why would normalizing line endings in the stored body break the highlight?
- What happens to recall when every query term is mandatory?
