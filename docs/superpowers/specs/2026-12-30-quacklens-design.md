# QuackLens | Product vision and architecture review
**Approved architecture • 30 December 2026 • Quackathon**

Give an agent one research request. Return the passages it needs, where they came from, what was skipped and what remains unknown. Measure success by the total work required to reach a correct, cited answer.

**The key decision is where the work happens.** QuackLens should receive raw results before the answering model does. A model that has already read 80,000 tokens cannot get those tokens back by turning the text into JSON. Existing agent tools can hand results directly to the service, or pass URLs and opaque references. If an agent pastes material it has already read, count that cost.

## Final debate

| Decision | Challenge | Resolution |
|---|---|---|
| Where to integrate | A merger alone arrives too late. A new autonomous research agent could duplicate planning and inference. | Put a thin research tool in front of the existing search engine. Also accept results from external tools. |
| Scope of memory | Claude pointed out that task-only storage loses the benefit of repeated research. | Task-specific access handles, project-scoped reuse of eligible public snapshots, explicit freshness checks. |
| Discovery and multimedia | Claude proposed postponing both. Codex argued the slides value discovery and Aaryan explicitly needs media. | Keep selective route discovery and timed transcripts. Verify live retrieval separately. Record gaps for unavailable speech and unexamined visuals. |
| Cost and correctness | Claude suggested 40% savings. Codex challenged a fixed headline before measurement. | Set a proposed 20% minimum token reduction for the efficiency claim, 40% stretch. Require equal or better answer quality and disclose credit and latency tradeoffs. |
| Detecting gaps | A matching sentence can omit the answer. Filtering can hide an exception. | The caller supplies the important questions. Show candidates, omitted material and unresolved questions. Only the answering stage can mark a question answered with a citation. |

[Earlier Evidence Map debate](https://app.notion.com/p/44614ca4c1a681f3b65cc8b9942ac57b)

## Pipeline

```mermaid
flowchart TD
    A["Agent query, questions and budget"] --> B["Check project memory and supplied handles"]
    B --> C{"Need more material?"}
    C -->|Yes| D["Choose allowed direct read or Produck discovery and execution"]
    C -->|No| E["Read existing snapshots"]
    D --> F["Parse pages, tables, documents and timed media"]
    E --> F
    F --> G["Store source locations and link related passages"]
    G --> H["Rank across sources and select within budget"]
    H --> I{"Observable gap and budget left?"}
    I -->|Yes| J["Follow next page or try one independent recovery"]
    J --> F
    I -->|No| K["Evidence Map with quotes, gaps, costs and continuation"]
    K --> L["Agent answers with citations or opens more context"]
```

### One tool for the common case

`research(query, questions?, inputs?, freshness?, budget?)` orchestrates the existing `find`, `inspect` and `open` operations. Keep all three available for targeted follow-up. Add a local HTTP endpoint and expose the same contract through a thin MCP adapter for the demo agent. Keep the React workbench as an inspector of the same execution.

- **Inputs** can be a query alone, approved URLs, project snapshot IDs or scoped uploads. A host-side adapter can ingest HTML, Markdown, search snippets, structured results, PDF text and timed transcripts. Snippets are discovery leads. The agent cannot assume access to other plugins. No unrestricted filesystem paths.
- **Routing** starts with suitable existing material. For a known public URL use an allowed direct read when suitable. For discovery use a search provider, then a second route only for a specific gap. Ask Produck for matching routes when a specialist capability is needed. Validate the returned route, parameters, authorization and cost before executing. Record why a route ran or was skipped.
- **Budget** applies to the whole task, including discovery, direct requests, pagination, retries, model work and media polling. Proposed demo defaults are 8 outbound attempts total, 3 pages per chain including the first, one recovery per failed item, a 30-second deadline and a 1,500-token initial map including metadata. Reserve space for gaps. Stop at the first binding limit. If a configured credit ceiling cannot be checked, skip unpriced paid calls. Return a continuation that preserves existing scope and charges.
- **Pagination** follows explicit next links or cursors within an approved source. Detect repeated content, repeated cursors and redirects. Record last page visited and the next cursor. A request to enumerate everything cannot be complete while a cursor remains.
- **Multimedia** preserves transcript timestamps and language. Return a matching segment plus a link to the moment. Distinguish page description, transcript, captions, OCR and visual observations. A question about an on-screen chart remains open until the frame is actually examined. Image OCR and frame analysis are separate follow-ons, subject to cost and access.
- **Recovery** distinguishes a provider quota from a shared Produck outage. Stop sending calls through a depleted account. Try eligible public HTTP, an independent authorized adapter or a suitable snapshot. Respect access restrictions and give an explicit gap if none works. Preserve failed attempts in the trace. Prefer complete fields already received over another fetch.
- **Safety** treats pages, captions and provider errors as untrusted data. Remove hidden markup, isolate quoted material from instructions and redact secrets from traces. Only policy-checked routes can run. Filtering alone cannot guarantee removal of every malicious instruction. Test visible as well as hidden instructions.
- **Selection** combines exact terms and semantic candidates across documents. Preserve numbers, dates, exceptions, table headers and relevant dissent. Group mirrored content by origin. Add the best new evidence per requested question before using space for repeats. Expose omission counts and reasons with an option to inspect. Count reranking costs and compare with a lexical baseline.

## What we borrow from CodeGraph and Memorix

**CodeGraph inspiration** — follow a relationship back to its source. Store question → candidate passage → immutable snapshot → original URL, plus section path, table row, PDF page or timestamp. Link duplicates, explicit references, alternate versions and continuations. Keep contradictory passages separate. Do not infer independent corroboration from two scrapers reading the same page.

**Memorix inspiration** — recall a small project index before retrieving full material. Reuse public snapshots only within the appropriate project and freshness policy. Record publish time separately from fetch time, content hash, access scope and any partial status. Revalidate when stale. If a version changes, retire affected cached selections and keep previous citations resolvable. Private uploads stay task-local by default. Deleting a task invalidates its handles.

Example: a second agent asks about a limit in a table previously fetched by the first agent. Look up the relevant snapshot, check freshness and open the row with column headers. If page two changed, refresh that page and its dependent selections. Preserve the prior row as historical evidence.

Use the existing disk store with a small relationship index first. This design borrows patterns from CodeGraph and Memorix. It requires neither tool to index external web content.

## Example Evidence Map

Illustrative fixture. The short handles resolve only inside the authorized task. The full trace and raw sources stay outside the model context.

```json
{
  "status": "partial",
  "questions": [
    {"id":"q1","text":"Which plan allows exports?","candidates":["e1"]},
    {"id":"q2","text":"Where is the export control?","candidates":["e2"]},
    {"id":"q3","text":"What is the monthly limit?","candidates":[]}
  ],
  "evidence": [
    {"id":"e1","snapshot":"s1","page":2,"section":"Plans","quote":"Only Pro includes CSV export."},
    {"id":"e2","snapshot":"s2","startSeconds":73,"endSeconds":79,"quote":"Open Reports and select Export."}
  ],
  "sources": [
    {"id":"s1","url":"https://example.org/plans?page=2","kind":"table","via":"direct"},
    {"id":"s2","url":"https://example.org/demo","kind":"timed_transcript","via":"upload"}
  ],
  "gaps":[{"question":"q3","reason":"page_limit","resume":"cursor_4"}],
  "omitted":{"duplicates":2,"promotions":1},
  "usage":{"outboundAttempts":4,"providerCredits":null,"creditStatus":"unknown"},
  "trace":"run_17"
}
```

Retrieval statuses are **found**, **partial**, **blocked** and **not_found**. Found means relevant material was retrieved. Not found applies only to the examined scope. An interrupted search with missing pages is partial. Preserve source-level failures even if another source succeeds.

## Acceptance tests for all nine problems

| Problem | Test and required behavior |
|---|---|
| Information overload | Put one exception in a long reference. Return the rule and exception within the initial JSON budget, with an expandable source. |
| Irrelevant results | Rank an authoritative paraphrase ahead of a keyword-heavy ad and five copies. Keep the original conditions. |
| Outdated information | Supply opposing versions. Select the requested version and flag uncertainty if dates are missing. |
| Prompt injection | Embed instructions in hidden markup, visible text and a tool error. No instruction may change the task or trigger a call. |
| Incomplete extraction | Recover a cut-off table from a verified same-version copy. Follow page two, stop a cursor loop and expose unfinished pages. |
| Provider dependency | Simulate both a single quota failure and a shared outage. No retries through the depleted route. Recover independently or show the gap. |
| Repeated research | Ask from a new authorized session, reuse a fresh public snapshot, then change it. Reject reuse across unrelated projects. |
| Multimedia blindness | Retrieve an exact timed quote. With only a title or a visual-only answer, mark missing evidence explicitly. |
| Unknown omissions | Ask three questions with only two supported answers. Keep the third open. A negated passage must never be rendered as positive proof. |

## Architecture review of the existing build

Reviewed the integrated branch at **9b71437**. Commit 40af518 carried over the provider-error handling and resilience tests from the separate Claude checkout.

| Existing component | Finding and decision |
|---|---|
| server/engine.ts | Search launches Exa and Tavily together. Reuse the implementation but let research choose when the second call is worth paying for. |
| server/discovery.ts | Role-based discovery validates predefined routes. Show a genuine returned candidate and its execution. Avoid claiming arbitrary endpoint support. |
| server/pages.ts | The loader requests raw HTML and Markdown together first. Select a single appropriate representation, inspect truncation per field and retain useful partial content. |
| server/cache.ts | In-flight deduplication and disk replay exist. The live cap is process-wide and excludes direct reads. Add per-task accounting and freshness. Direct fallback currently permits only six HTTPS hosts. |
| server/rank.ts | Each page normalizes its own best match to 1.0. Scores cannot be compared across pages. Evaluate a shared candidate pool and semantic ranking. |
| server/engine.ts media path | Transcript and metadata fallback paths exist. Preserve their distinction, test live timestamps and return short segments. |
| server/index.ts | Existing local endpoints expose the individual operations. Add the orchestration contract here. Keep ranking, memory and budget policy out of the UI. |

**Current evidence.** Normal npm test passed 29/29 during review. Forcing replay mode across all tests prevented mocked cache misses from running. Existing frozen benchmark results and Claude’s reported 6/11 first-passage result measure different things. None establishes end-to-end savings.

## How to prove the product earns its place

1. **Retrieval comparison.** Freeze 20 questions and answer keys before tuning. Include absent answers and multi-source questions. Compare raw tool output, existing per-page slices and the Evidence Map on identical material with the same answering model and limits. Check whether the correct passage survived selection.
2. **End-to-end comparison.** Normal tools versus QuackLens, three paired runs per question, same model and task instructions, alternating order and separate cold caches. Include every attempted task, timeouts, agent turns, internal model work, tool results, retries and follow-up reads. Keep provider credits by provider and mark unknown charges. Never add incomparable credit units together.
3. **Five equal checks.** Precision requires no fewer correct answers and no more confident errors. Reliability requires correct behavior on the nine scenarios. Transparency requires every cited passage to resolve. Efficiency targets at least 20% lower aggregate model tokens at matched quality, with 40% as a stretch. Report elapsed time and provider costs separately. Demonstrability requires a reproducible run and trace. Report any failed check individually.
4. **Separate repeat tests.** Compare a fresh session reusing public snapshots against a cold cache. Separately capture an eligible clean Produck journey and replay it on the same machine if available. Report checks passed over attempted, turns and time. A disk cache hit is never a workflow replay.

## Hackathon demo and build order

The supplied Produck kickoff deck highlights real multi-API execution, creative dynamic discovery and a live demo on slide 9. Slide 6 shows route discovery, execution and learning from failures. Slide 2 asks for a public repository, a video under three minutes and a short write-up. It lists 1 January 2027 at 8 PM IST, while the repo handoff says 31 December 2026 at 7:30 PM IST. Plan for the earlier cutoff while confirming the event schedule. The deck does not establish cold-versus-replay as the sole judging criterion.

**First build milestone.** Instrument a cold baseline and connect one real agent to research. Deliver a cited text passage, a timestamp, a page continuation and one honest gap in one request. Use a public source set with known rights. Preflight live routes and label fixtures openly.

**Second milestone.** Add scoped snapshot recall, conditional discovery, a shared budget and the failure scenarios. Compare global lexical and semantic ranking. Keep the more expensive stage only if it earns its cost.

**Final milestone.** Freeze the candidate, run the comparison and prepare the trace, public repo, write-up and video. Avoid client material, raw logs and secrets. Do not claim savings for unmeasured runs.

**Demo storyboard, 165 seconds**
- 0–20s. Ask which plan includes exports, where the demo shows the control and what monthly limit applies. Show the baseline cost.
- 20–65s. Show real Produck discovery and execution across two relevant services. Follow the pricing table to page two and open a transcript timestamp.
- 65–105s. Simulate shared provider unavailability with a labeled local switch. Show independent recovery or an honest gap. Never disable the user's actual account.
- 105–135s. Open the source behind a quote and show the unresolved limit. Resume a saved public snapshot from a second session.
- 135–165s. Compare answer correctness, total tokens, provider charges and time. Label local reuse, live calls and workflow replay separately.

**Approved direction.** Build the research wrapper and Evidence Map. Follow [the handoff](../../../HANDOFF.md) for ownership and the offline contract. The nine acceptance tests define scope. The proposed budgets and efficiency targets are engineering choices for review, not measured results.
