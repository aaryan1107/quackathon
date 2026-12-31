# QuackLens release check · 31 December 2026

This checks the revised three-engine design and integrated workflow on dc6462f against main 72903a9. The best-supported demo is a short cited answer, a related question answered from stored evidence, and a missing fact left open. Keep the current release available for recording while the candidate is reviewed.

## What the product does

| Goal | Evidence and remaining gap |
| --- | --- |
| Search | Research maps passages, nearby conditions, quotes and gaps. The first adaptive suite still misses an exception and ranks an unrelated duration above a warranty. |
| Verify | Full-sentence equivalences cover obligation, permission, zero price, upper bounds and annual rates. Numeric operators and questions get explicit safeguards. Two valid rewordings still abstain in the adaptive suites. Similarity alone cannot establish entailment. |
| Intelligence | A local check found 961 operational records, eight modules, 291 sources and a matching Neo4j count. These inform planning only. Retrieval still has fixed provider rules. The optional Qwen3 4B planner can prioritize two unresolved questions competing for one call. General autonomous planning and a trained compute predictor remain open. |
| Integrated MCP | Twelve stdio tools. Supplied evidence blocks external lookup. A fresh complete graph hit skips another fetch. The HTTP trace distinguishes estimates from measured use. Intelligence retains operational context. Factual replies omit that context. |
| Growing graph | A scoped local Neo4j test grew from two to four public fact relationships. Direct and two-hop questions reused facts with zero outbound calls. Public lookup reads file snapshots with an optional Neo4j mirror. A related list may be incomplete. Historical snapshots and opt-in logs grow without a global quota. See [graph details](KNOWLEDGE.md). |
| Multimedia | Local video sampling cuts off at 12 frames or ten minutes, with a 24 MB input cap. Timestamped OCR and supplied captions reached Research. One two-frame color transition took Qwen3-VL 13.99 seconds and 2,224 model tokens. Its text is an unverified observation. No automatic speech recognition, hosted ingestion or general video comprehension claim. See [extraction](EXTRACTION.md). |
| Produck and hosting | Catalog health returned 55 services and OpenAlex discovery returned four routes. Execution inside the recording agent still needs a live rehearsal. The earlier saved workflow used different pages, so its elapsed times cannot establish speedup. The public website presents the project. A hosted backend with persistent storage, authenticated MCP transport and private Ollama remains to be deployed and tested. |

## Results and limits

| Check | Main | Candidate |
| --- | ---: | ---: |
| Adaptive first suite, models off | 25/32 | 29/32 |
| Adaptive second suite, models off | 22/24 | 23/24 |
| Core and near misses | 19/20 and 23/24 | 19/20 and 23/24 |
| Development false candidates on unanswerables | 5/48 | 2/48 |
| Answerable evidence reach and candidate quote recall | 46/48 and 16/48 | 46/48 and 16/48 |

These are development comparisons. Cases were inspected during debugging. The core and near-miss runs abstained correctly on 20/20 absent answers and resolved 26/26 returned citations. They missed a return age and a scan duration. Draft checking caught 9/9 omissions, five via rereading, with 0/3 false warnings. Controlled failures passed 9/9. The unit suite passed 327 tests including Neo4j, with 37 separate evaluation and agent tests. Type checking, build and resilience checks passed. Four scorecards still exit nonzero on incomplete scores.

With optional models requested the two suites scored 28/31 and 23/24. One no-model fixture is excluded. The traces showed Qwen embeddings and MiniLM entailment, 1,151 and 793 total metered tokens respectively. These runs did not exercise the generative planner. Keep models optional.

The last recorded [answering experiment](../bench/real/README.md) at c57156c reported 97/112 and 6/56 false answers with 73% fewer source tokens. No new final-answer experiment ran here. The development [candidate rate](ABSTENTION.md) measures retrieval only.

## Compute and storage

Run `node --import tsx bench/mcp-efficiency.ts` with the operational corpus active. Same Mac, Node 24, four synthetic Verify inputs repeated 25 times, stdio through local HTTP, no inference or external lookup. One paired run gave the following results.

| Metric | Main | Candidate |
| --- | ---: | ---: |
| Connect, list tools and first call | 163 ms | 163 ms |
| Warm median / p95 | 1.00 / 1.70 ms | 0.44 / 1.29 ms |
| Mean reply text tokens | 272.5 | 70.75 |
| Unique expected verdicts | 3/4 | 4/4 |

The tool list itself costs 2,668 tokenizer tokens. Timings exclude client reasoning and remote service latency. Use HTTP trace.estimate for pending questions, maximum external calls, supplied text tokens and possible model stages. Compare with trace.calls, models, modelTokens, sourceTokens and elapsedMs. The estimate follows graph probing and gives an upper bound on calls, with no prediction of GPU seconds or reliable provider bills.

Tracked files were 2.08 MB before this report. The built site was 564 KiB. The 1.5 GiB development directory included 540 MiB Python environment, 240 MiB Node dependencies and 431 MiB pair models. Neo4j databases and transactions used 3.6 and 2.5 MiB respectively. The corpus occupied 1.2 MiB. Ollama's separate model sizes were 2.50 GB planner, 0.64 GB embedding and 6.19 GB optional vision. Disk sizes do not measure peak memory.

A synthetic 131-company test stored 31,482 payload bytes. Oldest direct hits went from 0/30 to 30/30. Twelve existing local snapshot files totaled 5,911 payload bytes but their directory used 48 KiB. At the latter average, 100,000 snapshots imply about 49 MB raw JSON before filesystem blocks, graph, indexes, logs and backups. Sample sizes are small. Filenames are still enumerated, with 128 reads per lookup for recent history. Measure at 1k, 10k and 100k snapshots before promising bounded growth. Index latest eligible records per scope and entity, compact duplicate content and rotate logs while retaining cited versions.

## Decision for the next 22 hours

1. First three hours. Freeze a reference commit. Rehearse live Claude Code via Produck and save a labeled fallback. Check the actual recording against every claim.
2. Hours 3–9. Have an independent evaluator freeze fresh paraphrases, absent answers, similar names and missing qualifiers. Score final answers separately from evidence retrieval. Proposed target of at most two incorrect answers per 100 unanswerable questions with no reduction in correct answerable results versus the reference.
3. Hours 9–14. Test a real presentation with a visual-only fact and a caption-only fact. Check the timestamp, crop, OCR and refusal when evidence is missing. Measure latency and disk growth with a warm graph and after restart.
4. Hours 14–18. If an approved host already exists, test an isolated authenticated backend, persistent volume, private Neo4j and private Ollama with a local MCP bridge. Verify restart, isolation and timeout behavior. Keep the working demo available.
5. Reserve four hours for recording, verifying submission links and uploading. Confirm the organizer deadline before spending the buffer.

Defer further LoRA. On the [469-question rerun](../bench/real/QWEN.md), tuned Qwen improved evidence from 327/443 to 410/443 but lost conditions from 139/281 to 116/281. Combining both improved abstention from 20/26 to 25/26, with 574 versus 487 tokens and about 0.95 s extra. Revisit only after a fresh end-to-end comparison, with independent pages, hard negatives and a separate check for lost conditions.
