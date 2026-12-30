# QuackLens evaluation

Checks whether `POST /api/research` returns the right passages, cites them exactly and leaves unsupported questions open. It talks to the server only over HTTP and never imports product code. It has no dependencies. Use Node 24 or later, from the repository root.

```sh
# Self-tests. No server and no network.
node --test bench/evaluation/test/*.test.mjs

# One saved response. The good one exits 0 and the fabricated one exits 1.
node bench/evaluation/run.mjs --responses bench/evaluation/responses/sample-good.json --case c01-handoff-sample
node bench/evaluation/run.mjs --responses bench/evaluation/responses/sample-fabricated.json --case c01-handoff-sample

# A local server.
node bench/evaluation/run.mjs --url http://127.0.0.1:3001/api/research --out scorecard.md --save responses.json
```

The runner refuses any address that is not on this machine. Each request is tried once. Exit codes: 0 all passed, 1 something failed, 2 could not run.

## Fixtures

All pages, companies and numbers are made up.

- `fixtures/requests.json` holds what is sent: `{id, steps: [{project, query, questions, inputs, budget, freshness?}]}`. The case id is not sent. `$A` becomes a new project name on every run. Only the last step is scored, but every step must succeed with zero outbound calls.
- `fixtures/keys.json` holds the answers and is never sent. `answer` is a list of facts, each with one or more accepted passages (`url` and `spans`). `answer: null` means the sources do not contain the answer.
- `fixtures/pending.json` lists scenarios that need fault injection or live calls. They are never counted as passes.
- `fixtures/FREEZE.json` holds the revision and file hashes. The runner stops if a fixture has changed. To correct a key, record a new revision and the reason. Do not change a key to match an engine's output.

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

## Limits

- Outbound attempts, credits and token counts are the server's own report. To check the first independently, run the server with its network blocked.
- Quotes are compared after removing Markdown symbols and extra spaces. Words, digits, units and capital letters must match.
- The 1,500-token limit on the long-reference case is estimated as four characters per token.
- This measures retrieval. It does not measure the final answer, total agent tokens or savings.
