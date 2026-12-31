# QuackLens local architecture

The existing Research workbench remains the general web and document flow. Its request budget, draft checker, memory and page tools remain compatible. Search, Verify, Intelligence and Integrated use one additional orchestration boundary in server/adaptive.ts. Each is accessible at POST /api/adaptive/{mode}, via the same-named hash in the workbench and through quacklens_{mode} on stdio MCP. GET /api/adaptive/status lists the corpus revision, local models and provider switches.

| Stage | Decision | Owning source |
|---|---|---|
| Input | Strict query, up to eight short evidence rows and eight claims. Verify never fetches. Supplied passages limit the request to those passages. | adaptive.ts, verdict.ts |
| L0 | Inspect up to two explicit questions before public acquisition. Prefer fresh scoped edges. Report partial inverse lists. | knowledge.ts |
| L1 | Rank operational references or supplied passages with the optional local embedder. Supplied passages use the Research ranker, with embedding similarity when it is on. See `supplied.ts`. | corpus.ts, planning.ts |
| L2 | A bounded advisory plan can prioritize the caller's explicit questions. A fixed parser owns keys, providers and destinations. Issue only missing lookups. | planning.ts, knowledge.ts |
| L3 | Not used by the product. The pair reranker gave the same first passage as the simpler ranker on 96 real questions, so it now runs only in the benchmarks. | neural.ts, bench/supplied.ts |
| L4 | Check up to 16 split statements against all rows, attach local entailment scores for up to two unresolved claims. Unsupported hypotheses stay open. | verdict.ts, adaptive.ts |
| Output | Return untrusted plan, operational references, numbered evidence, alignment indices, gaps and trace. API indices are zero-based. UI numbering starts at one. | Adaptive.tsx, app.ts, mcp.ts |

Levels reflect the highest executed stage. They are not a mandatory sequence. Predicate templates render structured JSON facts as sentences. A rendered relation is not a verbatim quotation. The model can misstate a fact even in a schema-valid plan. The first smoke test put an unverified year into its description of evidence. Never cite the plan.

## Storage

- Operational capability and verification records are versioned QLOperation nodes connected by QL_REFERENCE and QL_EDITION_OF. Only up to six source-linked candidates are retrieved. Up to three enter the planner. Their licensing and truth are not presumed.
- The public knowledge projection links QLPublicSnapshot to QLPublicEntity, then QL_PUBLIC_FACT to QLPublicValue and DENOTES to a related entity. Digests, acquisition time, expiry and the original provider URL anchor each read. Traversal uses scoped, locally validated records cross-checked against Neo4j. See [knowledge](KNOWLEDGE.md).
- The existing evidence store links QLQuestion, quotes, pages and sites. Public structured snapshots and operational evidence are separate. There is no automatic promotion of a model verdict, a user upload or a web claim into the operational catalog. Cross-domain joins happen in the response. A unified bitemporal claim ledger remains open.

## Model choice

The installed Ollama runtime supports local structured chat and embeddings. The [Qwen3-4B card](https://huggingface.co/Qwen/Qwen3-4B) and [embedding card](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B) list Apache 2.0. The tested [4B download](https://ollama.com/library/qwen3:4b) was about 2.5 GB and the embedding download 639 MB. These are artifact sizes. The demo sets OLLAMA_MAX_LOADED_MODELS=1, inducing visible swap latency. The separate Python runtime keeps at most one active pair worker. See [pair profiles](NEURAL.md).

[MLX LM](https://github.com/ml-explore/mlx-lm) offers Apple Silicon inference and fine-tuning. Ollama already supplied a local service and kept model deployment separate from Node. No direct MLX latency comparison was made. QUACK_PLANNER can select another installed compatible local tag. [Nemotron Nano 9B v2](https://huggingface.co/nvidia/NVIDIA-Nemotron-Nano-9B-v2) uses the NVIDIA Open Model License. Neither it nor Qwen3-8B was measured. No fine-tuning took place.

## Client design

The existing Instrument Sans controls, Source Serif evidence, green actions and warm gap treatment remain shared with Research. The [Refero research notebook example](https://styles.refero.design/style/dc541737-8bf2-4b31-b729-0352f696e82f) informed the quiet dividers and text-led evidence column. The result stays beside the form on desktop and below on phones. Native disclosures separate execution details from evidence.
