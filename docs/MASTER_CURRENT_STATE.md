# Assessment before implementation · 31 December 2026

Fetched github.com/aaryan1107/quackathon at a63912e. No open PR at inspection. PR 12 added agent controls, 13 exposed memory and 14 added Produck apps (fc17af2 excludes their replies from memory). Desktop codex/graph-routing at 7aa3a96 has overlapping, uncommitted graph and policy changes. Gemini and Claude have separate worktrees. Preserve all three. Work here starts from main.

| Capability | Status | Evidence and limit |
|---|---|---|
| Local research and retrieval | IMPLEMENTED_AND_VERIFIED | server/research.ts research, openEvidence and server/engine.ts find, inspect, open. Offline suite exercises saved pages, incomplete reads and regression cases. |
| Live discovery and app routing | IMPLEMENTED_UNVERIFIED | server/discovery.ts discover, apis.ts askApi, apps.ts, produck.ts. Fixtures do not establish current quota or availability. |
| Passage ranking | PARTIALLY_IMPLEMENTED | server/learned.ts featuresFor, learnedScore and semantic.ts embed. Linear relevance and optional Ollama similarity cannot produce an acquisition plan. |
| Draft checking | PARTIALLY_IMPLEMENTED | server/check.ts compare, figuresIn and research.ts checkDraft. Candidate alignment cannot establish entailment. |
| Memory | PARTIALLY_IMPLEMENTED | server/memory.ts factKey, recall, topicsOf, remember and neo4j.ts PUT. Exact question plus topics and quotes, optional HTTP mirror. No general entity traversal in main. |
| Local workbench | IMPLEMENTED_UNVERIFIED | src/Research.tsx, server/app.ts createApp and mcp.ts build. No interactive checks in this baseline. |
| Safety | PARTIALLY_IMPLEMENTED | server/direct.ts public address tests pass. Host and JSON checks in app.ts do not authenticate tenants. sanitize.ts sibling selectors exceeded budget before refusal. |
| Replay | SIMULATED | bench/resilience.ts seven synthetic replays, zero replay calls. |
| Paid comparison | BLOCKED | No live spending assumed. Ignored recordings are outside this worktree. |
| Dedicated planner, operational graph, neural verifier | MISSING | No such runtime in package.json or main. Desktop zip contains loose files including duplicates and expanded revisions. |

Node 24 npm ci, npm test 149 passed, one skipped, one failure (honest-results.test.ts:182, sibling selector 6820 ms vs 5000 ms). TypeScript and Vite passed. README's 73% reduction concerns source tokens on 112 questions only. bench/real/README.md reports 98–99 vs 98–101 correct and five unanswerable guesses. bench/agent/README.md pilot used 270472 vs 657640 tokens but 29 vs 18 seconds and 30 vs zero Produck calls. These are historical, not reproduced.

Vision, coordination, review and competition inform the design. Earlier ProofSearch, Sourcepath and handoff lanes predate merged research. Retain evidence gaps and context checks. Graph savings depend on workload. Refusal policy must distinguish a forbidden destination from an unavailable provider.
