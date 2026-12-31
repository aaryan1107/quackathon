# Implementation sequence

Keep the Node 24 research API, MCP tools, workbench and frozen evaluations. Extend main additively so removing the new routes restores prior clients. No changes to independent labels or automatic promotion. Target 31 Dec 19:30 IST internally. The [site](https://hack.produck.dev/quack) says 24h after kickoff, the kickoff deck says 1 Jan 20:00 IST. Confirm before relying on an extension.

1. Repair baseline parser work accounting and rerun the failing test. Reuse parameterized loopback Neo4j execution. No migration of existing QLQuestion nodes.
2. In parallel, normalize source-linked operational records into versioned capability and evidence nodes, implement public entity → relationship → source traversal, and install optional local pair scoring. Reject invalid references, preserve originals, test repeated import, temporal boundaries and provenance. Keep full-text copies local for offline operation.
3. Compose Search, Verify, Intelligence and integrated research around {query, claims, evidence, maxCalls}. Return evidence with source and acquisition time, gaps, verdicts and measured trace. Deterministic scope, network, deadlines and concurrency govern all model recommendations. Prefer a fixed public API over unconstrained model URLs. Reserve paid tools for existing explicit workflows.
4. Add schema-constrained Qwen planning and embedding retrieval over bounded operational candidates. Prefer installed Ollama over another resident runtime. Serialize heavy stages. Test invalid outputs, fallback, zero-call recall and unsupported claims. Preserve disagreement and avoid automatic identity merges.
5. Connect HTTP, MCP and React after contracts stabilize. Test through real local endpoints, browser and build. Benchmark lexical, dense, hybrid, graph and adaptive paths with cold and repeated inputs. Separate model tokens, source tokens, calls, latency, memory and unknown costs.
6. Release only after tests, replay, visible provenance, related-query reuse, selective missing-fact acquisition and measured unsupported-claim checks. Defer promotion and training until independent quality and cost gates pass.

| Risk | Control |
|---|---|
| Coincident IDs or false aliases | Namespace and retain sources, refuse ambiguous matches |
| Stale or injected evidence | Expiry, data-only context, fixed adapters and no learned permissions |
| Model memory or download failures | Bounded local execution, explicit unavailable state and deterministic fallback |
| Scope leakage | Single local operator, no tenant claims, public facts separate from uploads |
| Hidden benchmark regressions | Preserve baseline commands and publish failures separately |
