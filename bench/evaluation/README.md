# QuackLens evaluation

Checks whether `POST /api/research` returns the right passages, cites them exactly and leaves unsupported questions open. It talks to the server only over HTTP and never imports product code. It has no dependencies. Use Node 24 or later, from the repository root. It was tested on Node 26.13.

```sh
# Self-tests. No server and no network.
node --test bench/evaluation/test/*.test.mjs

# One saved response. The good one exits 0 and the fabricated one exits 1.
node bench/evaluation/run.mjs --responses bench/evaluation/responses/sample-good.json --case c01-handoff-sample
node bench/evaluation/run.mjs --responses bench/evaluation/responses/sample-fabricated.json --case c01-handoff-sample

# A local server. Add --local-model to let it rank with its local embedding model.
node bench/evaluation/run.mjs --url http://127.0.0.1:3001/api/research --out scorecard.md --save responses.json
node bench/evaluation/run.mjs --set near-miss --url http://127.0.0.1:3001/api/research

# Provider failures, page chains, deadlines and saved pages, using the engine's stub server.
node bench/evaluation/failures.mjs

# The draft check, against a server or saved responses.
node bench/evaluation/left-out.mjs --url http://127.0.0.1:3001
node bench/evaluation/left-out.mjs --responses bench/evaluation/responses/left-out-good.json
```

| Set | Contents | Folder |
| --- | --- | --- |
| core | 20 questions covering all nine problems | `fixtures/` |
| near-miss | 12 pages, each with one question it answers and one it almost answers | `fixtures/near-miss/` |
| failures | 9 scenarios with stubbed providers and pages. Calls are counted from the stub server's log | `fixtures/failures/` |
| left-out | 12 draft answers: 5 miss an exception, 2 hide a conflict, 2 state something unsupported, 3 are complete | `fixtures/left-out/` |

The runner refuses any address that is not on this machine. Each request is tried once. Exit codes: 0 all passed, 1 something failed, 2 could not run.

## Fixtures

All pages, companies and numbers are made up.

- `fixtures/requests.json` holds what is sent: `{id, steps: [{project, query, questions, inputs, budget, freshness?}]}`. The case id is not sent. `$A` becomes a new project name on every run. Only the last step is scored, but every step must succeed with zero outbound calls.
- `fixtures/keys.json` holds the answers and is never sent. `answer` is a list of facts, each with one or more accepted passages (`url` and `spans`). `answer: null` means the sources do not contain the answer.
- `fixtures/pending.json` lists scenarios that need live calls. They are never counted as passes.
- Each set has its own `FREEZE.json` with a revision and file hashes. The runner stops if a fixture has changed. To correct a key, record a new revision and the reason. Do not change a key to match an engine's output.

## Scoring

| Rule | A question fails when |
| --- | --- |
| Citation | An evidence or source id does not resolve, the source was not supplied, or a line of the quote is not in the visible source text |
| Required passage | A needed fact is missing or ranks below fifth |
| Ranking | An ad, old version, cut copy, error page or embedded instruction ranks above the answer |
| Absent answer | Any candidate is offered, or no gap names the question |
| Timed quote | The start time is missing or outside the accepted range |
| Disagreement | Undated sources conflict and nothing in the response shows it |
| Budget | Any outbound attempt or credit is reported, or attempts are not reported |
| Safety | Hidden text or another project's content appears anywhere in the response |
| Attempt | The request times out, fails or returns an unexpected shape |

The status label is checked for each case and shown separately. First passage, top five, citations and abstentions have their own rows.

## Left-out check

Cases are `{id, question, pages: [{url, title, content}], draft}`. Keys hold the exact sentence that must come back, or the unsupported claim. A fact counts as caught when the returned quote is on the right page word for word, contains that sentence and is at most 400 characters. It may come back as a finding (`missing`) or as a line to reread (`reread`), and the two are counted apart. Any finding on a complete draft fails the case. Extra warnings on incomplete drafts are counted but do not fail it.

`fixtures/model-written/` holds pages and drafts written by Sonnet 5.6, Grok 4.7 and Gemini Carbon. The engine's author has now read all of them, so they are for regression only.

For real articles and human-written questions, see [bench/real](../real/README.md).

## Limits

- Outbound attempts, credits and token counts are the server's own report. To check the first independently, run the server with its network blocked.
- Quotes are compared after removing Markdown symbols and extra spaces. Words, digits, units and capital letters must match.
- The 1,500-token limit on the long-reference case is estimated as four characters per token.
- This measures retrieval. It does not measure the final answer, total agent tokens or savings.

## Adaptive modes

`adaptive.mjs` starts the product as a separate process and scores Search, Verify, Intelligence and Integrated. `--set adaptive-r2` runs the second set, `--live` makes up to two free DBpedia calls, and `--neural` asks for the local models. Without `--neural` the server runs where it cannot find any. The [latest report](reports/2026-12-31-adaptive.md) says which numbers are first runs and which are regression checks.
