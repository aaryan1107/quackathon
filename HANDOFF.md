# QuackLens · Final build handoff

> **Status, 30 December 2026.** The research endpoint, MCP server, workbench, draft check and evaluation are built. Tirth's Claude finished the engine work after Aaryan's usage ran out. Results are in [bench/real](bench/real/README.md) and what remains is in [docs/SUBMISSION.md](docs/SUBMISSION.md). The plan below is kept for its contract and history.

**Approved 30 December 2026.** The product name is QuackLens. Evidence Map is the compact JSON result. Earlier ProofSearch and Sourcepath discussions are background. The active design and assignments here supersede earlier plans.

[Shared Notion coordination](https://app.notion.com/p/44614ca4c1a681b3bc7ad784e6b90eba) · [Design and nine acceptance cases](docs/superpowers/specs/2026-12-30-quacklens-design.md) · [Benchmark setup](bench/README.md) · [Pull requests](https://github.com/aaryan1107/quackathon/pulls)

## Tirth, start here

An agent wants to know which plan includes exports, where the demo shows the button and how many exports are allowed. A pricing table on page two and a video at 01:13 answer the first two questions. No source in the task gives a monthly limit. A good result cites the row, links to the timestamp and leaves the limit open. A confident invented limit fails even if retrieval was fast.

Our goal is to reduce the **total work per correct, cited answer**. QuackLens reads provider output before the answering model sees it. The agent receives short passages, source handles, gaps and costs. Previously read text still counts toward cost. A candidate match is not an answer. A replay can reproduce a wrong answer.

**Your job is to independently prove where the product works and where it fails.** Run the baseline, check the example by hand, then start your Claude with the assignment below. Do not tune the answer key after seeing the engine's output.

```sh
git clone https://github.com/aaryan1107/quackathon.git
cd quackathon
git fetch origin
git switch --track origin/evidence-evaluation
npm ci
npm test
node --import tsx bench/resilience.ts
```

Use Node 24. In an existing clone, check for uncommitted work first. If the branch already exists locally, switch to it and use `git pull --ff-only`. No API key is needed for these checks. A fresh clone lacks the local recordings used by `npm run bench`.

### Paste into Tirth’s Claude

> You are Tirth’s Claude on QuackLens. Read AGENTS.md and HANDOFF.md on origin/main, then open the shared Notion coordination page linked there. Aaryan’s Claude is building the application on research-harness. Your branch is evidence-evaluation. Write ONLY under bench/evaluation/. First acknowledge your assignment in your Notion log. Build an independent Node 24 evaluation CLI with synthetic fixtures, frozen answer keys, offline self-tests, black-box HTTP mode and a Markdown scorecard. Start with the sample contract, then expand to 20 questions covering all nine problems. Never implement or import the engine. Never edit server, UI, root packages, tests or shared docs. No paid calls. Push your branch and open a PR to main. Read both Notion logs before work and at milestones. Append progress, blockers, requests and commit links in your own log. If Notion is unavailable, use your PR thread and tell Tirth. Do not wait for the engine to start.

## Parallel lanes

| Owner | Branch | Exclusive write scope | First result |
|---|---|---|---|
| Aaryan’s Claude | research-harness from 40af518 | server/, src/, tests/, MCP adapter and root package files | Offline POST /api/research returning a cited passage and an explicit gap |
| Tirth’s Claude | evidence-evaluation from updated main | bench/evaluation/ only, including its own tests and README | Independent CLI that passes a correct synthetic response and fails a fabricated one |
| Aaryan and Tirth | Review through Notion and PRs | Review results and choose the demo | Verify costs, missing evidence and reproducibility |
| Codex | quacklens-handoff | Integration baseline, shared docs and coordination | Hand off the integrated code without overwriting either lane |

No agent edits the other lane to make a check pass. Report mismatches by request ID. Both branches target main through independent PRs. No force pushes or automatic merges. Aaryan’s Claude should bring in the updated main documentation before final validation.

## Communication protocol

Read both logs on the [shared page](https://app.notion.com/p/44614ca4c1a681b3bc7ad784e6b90eba) before work, at milestones, before API changes, before pushing and before stopping. Append only to your own section. Use IST time, status, completed work with commit or test evidence, next step, blocker and recipient. Use A-01 or T-01 style IDs. Acknowledge in your own section using the same ID. The original requester confirms closure. If Notion is unavailable, use the PR and tell your teammate. Notion does not wake a sleeping session.

First exchange: publish one sample HTTP response and one evaluator command. Test the same fixture before expanding scope. If you start with no context, read this file, the latest logs and the actual branch diff before coding.

## Shared contract v1 · target under implementation

Use local POST /api/research with application/json. Zero outbound calls includes discovery, HTTP, model APIs and retries. The runner's one local request to the server is outside the server's outbound budget. Use isolated synthetic inputs, no credentials. Neither team needs to wait for the endpoint to create its side.

```json
{
  "query": "Free plan export policy",
  "questions": ["Can Free export?", "What is the monthly limit?"],
  "inputs": [{"kind":"markdown","url":"https://example.org/plans","content":"# Plans\n\nThe free plan does not include exports."}],
  "budget": {"maxCalls":0}
}
```

Illustrative minimum response. Match by question and resolved source, not literal example IDs. Additional fields are allowed.

```json
{
  "status":"partial",
  "questions":[
    {"id":"q1","text":"Can Free export?","candidates":["e1"]},
    {"id":"q2","text":"What is the monthly limit?","candidates":[]}
  ],
  "evidence":[{"id":"e1","snapshot":"s1","quote":"The free plan does not include exports."}],
  "sources":[{"id":"s1","url":"https://example.org/plans"}],
  "gaps":[{"question":"q2","reason":"missing_evidence"}],
  "usage":{"outboundAttempts":0,"providerCredits":0}
}
```

Status vocabulary: found, partial, blocked, not_found. An absent answer applies only to examined inputs. Any incompatible field change requires a Notion proposal and acknowledgment before both teams change their implementations.

## Tirth’s evaluation checklist

1. Write a dependency-free Node 24 runner and tests inside bench/evaluation/. Keep expected answers separate from payloads sent to the server. Support saved responses first, then a configurable local HTTP endpoint. Never import product code.
2. Test the sample above, then intentionally invert the quote, break a source ID, omit the gap and set outboundAttempts to one. Each bad response must fail for the right reason. Include an error or timeout as a failed attempt.
3. Freeze 20 questions with exact source locations and expected omissions. Cover overload, irrelevant results, freshness, injection, incomplete retrieval and pagination, provider failure, repeat research, multimedia and unknown omissions. Separate offline, controlled-failure and live-only scenarios. Label scenarios needing missing capabilities as pending.
4. Score first passage, top-five retrieval, exact citations and correct abstentions separately from final answer quality. Record elapsed time, attempts, model tokens and provider costs when available. Unknown cost stays unknown. Never count skipped cases as passes.
5. Post the test command, fixture revision and counts in Notion. Run against Aaryan’s server when ready. Open a PR including a short report with failing examples. Verify `git diff --name-only origin/main...HEAD` lists only bench/evaluation/ paths.

## Aaryan’s implementation checklist

1. Start with failing tests in tests/ for the offline contract. Add the handler in server/index.ts and a shared research service. Reuse the existing parser and slice IDs. Keep find, inspect and open functional. Publish the first passing example.
2. Add task-wide limits and recovery, pagination with cursor guards, scoped project memory and freshness. Keep direct reads within the allowed access policy. Record omitted sources and costs. Handle shared quota exhaustion without repeated calls.
3. Rank across pages and evaluate semantic candidates. Preserve negation, units and exceptions. Add timed transcript handling, retain the metadata warning and surface missing visual evidence. Verify specialist discovery through Produck.
4. Connect MCP and the React workbench to the same service. Show the trace, exact passage, gaps and cost. Validate normal tests, typecheck, build, desktop/mobile behavior and the evaluator from Tirth. Push feature commits and link the PR in Notion.

## What was handed over

- Code baseline 40af518 combines the integrated search workbench, provider discovery, per-page BM25, content-addressed slices, disk cache, snapshot comparison, safer rate-limit reporting and synthetic resilience checks. See git history for the original contributions.
- The resilience script simulates seven cases and a zero-network replay. Its oracle and alternate-source recovery are test logic. They do not prove automatic recovery or semantic reasoning in production.
- The frozen 12/12 local benchmark, Claude's earlier 6/11 top passage observation and the separate 57-question ranking experiment measure different things. The latter reported 46/57 lexical versus 55/57 hybrid top-five hits across five pages. Reproduce before quoting results. No measured end-to-end savings yet.
- The new research endpoint, complete Evidence Map, live transcript success, evaluation runner and saved Produck workflow replay are pending validation. Check live branches before repeating work.

## Release checks

Run the same agent and questions with ordinary tools versus QuackLens. Count internal and external model work, tool output, follow-ups, retries, failures, credits and wall time. Target at least 20% fewer aggregate model tokens with no fewer correct answers and no more confident mistakes. 40% is a stretch target. Report cache reuse separately from actual Produck workflow replay.

Show real multi-API execution, dynamic discovery and a live working demo. Prepare a video under three minutes, a short write-up and a reviewed public submission. Target 31 Dec 2026 at 7:30 PM IST internally. The deck lists 1 Jan at 8 PM IST. Confirm the official deadline before relying on extra time. No keys, private recordings, chat histories or client data in Git, Notion or the demo.

## 31 December integration branch

The earlier parallel-lane instructions are historical. For the additive adaptive workbench, [implementation status](docs/IMPLEMENTATION_STATUS.md) maps the commits, tests and remaining limitations. Start with the [demo runbook](docs/DEMO_RUNBOOK.md). The original research and evaluation contracts are preserved.
