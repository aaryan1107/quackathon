# Integration handoff

Branch adaptive-intelligence extends a63912e. Start with [demo](DEMO_RUNBOOK.md), [architecture](MASTER_ARCHITECTURE.md), [security](SECURITY_MODEL.md) and [measurements](BENCHMARK_REPORT.md).

| Commit | Result |
|---|---|
| 17658e0 | Assessment and plan before implementation |
| b47e2cf | Refuse expensive sibling selectors before parser work |
| 9cda8e7 | Corpus and loopback Neo4j importer, [961 records](CORPUS_INGESTION_REPORT.md) |
| 0890c92, 8f521f2 | Five public adapters, time-limited graph recall, digest validation and source revocation |
| 067ec8c | [Local PDF, image OCR and transcript conversion](EXTRACTION.md) |
| 2379132 | [Pair scoring](NEURAL.md), measured compact profile |
| 32bdbd2 | Adaptive orchestration, Qwen planning, seven textual verdicts, HTTP and MCP |
| dc0bf1a | Workbench and local cache protection |
| b1b0944 | Development datasets and strategy comparisons |

187/187 tests passed with the existing Neo4j integration test enabled on an isolated database. TypeScript, production build and whitespace checks passed. Chromium exercised Verify and switched through the new views at 390 and 1360 px with no horizontal overflow. The local service catalog reported 55 services. No agent workflow was submitted.

## Remaining limitations

- Search routes fixed public identifiers and a subset of English questions. General search, document reading and paid provider integrations remain on the original Research path. Adaptive fallback has a zero-credit ceiling. Unsupported adapters and live prices are not simulated.
- Verification uses conservative text alignment and advisory model scores. Arbitrary prose decomposition, citation entailment, independent-source counting, numerical equivalence and contradiction resolution remain partial. Claims do not authorize extra network calls. Submit an explicit second question to acquire a missing field.
- There is no production identity system, general learned entity linker, reversible cross-provider merge ledger, full historical query API or global resource scheduler. Do not expose the server to other users. Raw media transcription requires external captions. Public API success does not establish source truth.
- `node --import tsx scripts/datasets.ts` generates 18 synthetic development rows across eight JSONL tasks in .cache/development. Outcomes are unreviewed and separate. No supervised training, LoRA, weight updates or independent promotion. No evidence that the larger pair profile, Nemotron, or another inference runtime improves results.
- The original site and kickoff deck disagree on timing. The internal target is 31 Dec 19:30 IST. Verify the submission portal before relying on the later date. No video, deployment, automatic merge or submission.
