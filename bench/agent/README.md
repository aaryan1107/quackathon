# Does QuackLens help an agent?

The same agent answers the same question with its own web tools and with QuackLens. Written on 31 December 2026, before any scored run. The scored set and settings below were committed before the scored run started.

## Rules, fixed before the scored run

- **Agent:** headless Claude Code with Sonnet 5.6, no user settings, plugins or skills. One arm has WebSearch and WebFetch, the other has only the QuackLens tools. Both get the same prompt.
- **Questions:** FRAMES, which needs facts from several pages, in an order set by hash. The model first answers from memory with no tools. The scored set is the first 24 questions it does not get right that way. Neither compared arm affects the choice. Pilot questions are never scored.
- **Cold start:** every QuackLens attempt gets a new server and an empty cache.
- **Settings:** main at `3f122b8`, word ranking only, no local model, Produck apps off, at most 20 provider calls per question and about 150 in all.
- **Attempts:** one per question and arm. A finished attempt is never repeated. A crash or an answer in the wrong form counts as not right.
- **Grading:** Haiku 5.5 sees the question, the answer key and one answer, and is not told which arm wrote it. Grades are saved once.
- **Main results:** right answers, wrong answers stated as fact, and tokens processed, which includes cached input and the small model behind WebFetch. Also time, list-price cost and calls through Produck.
- **Test:** two-sided exact sign test on the questions only one arm got right. With 24 questions, only a large difference can show. No clear difference does not mean the arms are equal.
- **Limits:** a run stops at its cap on Produck calls, or when 85% of the Claude 5-hour window is used, and then finishes the pairs under way. Only questions that every arm attempted are counted.
- **Stopped run:** a run on `f7d23b2` was stopped after two pairs, because the engine was about to change. Its answers were not graded, and every question is asked again.
- Results that go against QuackLens are reported too.

## Pilots, on `8746bad`

Nine attempts per arm over eight different questions (four SimpleQA Verified, two FreshQA with recent facts, one with a false premise, and one FRAMES question used twice).

| | Ordinary tools | QuackLens |
| --- | --- | --- |
| Tokens processed | 657,640 | 270,472 |
| List-price cost | $0.50 | $0.38 |
| Seconds, median | 18 | 29 |
| Calls through Produck | 0 | 30 |

QuackLens was slower. The second pilot was graded: both arms got 3 of 4, and so did the model from memory. The first pilot was only compared with the answer key by eye.

What the pilots changed:

- FreshQA's April 2026 key says WHO made 2 emergency declarations in five years. All three arms said 3, naming one from 2026, so the key looks out of date. Questions with changing answers were dropped.
- The model answered 31 of the first 48 FRAMES questions from memory (64 of all 96 screened), so an unscreened run would mostly measure what it already knows. That is why the questions are screened.

## Rules and exceptions, offline

`conditions.ts` checks whether the passages people marked in ConditionalQA reach the agent. On 150 training questions, with word ranking only:

| | |
| --- | --- |
| A marked evidence passage is in the result | 77/141 |
| Every marked condition is in the result | 7/46 |
| Not marked found, when the page has no answer | 7/9 |
| Tokens per question | 338 returned, 1,506 in the page |

This is a weak spot: the conditions on an answer usually do not reach the agent. The 285 `dev` questions have not been run and are kept for the final code.

## Running it

```bash
node bench/agent/questions.mjs
node bench/agent/run.mjs screen screen --arms none
node bench/agent/score.mjs screen screen --keep agent 24
node bench/agent/run.mjs agent <run name> --arms ordinary,quacklens --most-calls 150
node bench/agent/score.mjs agent <run name>
node --env-file=.env --import tsx bench/agent/lookup.ts lookup <run name> 60
node --test bench/agent/agent.test.mjs
```

`run.mjs` and `lookup.ts` make live calls. `lookup.ts` uses no agent: it asks QuackLens each never-changing FreshQA fact twice, and compares the first request with the repeat. Questions, traces and answers stay in `.cache/agent/`, which is not committed.

| Set | Questions | SHA-256 |
| --- | --- | --- |
| `lookup` | 20 | `1ff35f202fd4198987fd46dd3bab09c3eb285e3dce36e751a090fab67d3275aa` |
| `screen` | 96 | `143786c276987b8928fb4df228ed7187b23164b8213ad33c0cd221bc064d30d8` |
| `agent`, the scored set | 24 | `c1fe170374ada654b0d0ffb4d94e5e943c1b95be7693244309f728df5d89d171` |

## Sources

None of these are copied into the repo.

- [FRAMES](https://huggingface.co/datasets/google/frames-benchmark), Apache-2.0, pinned revision
- [FreshQA](https://github.com/freshllms/freshqa), Apache-2.0, release of 21 April 2026
- [ConditionalQA](https://github.com/haitian-sun/ConditionalQA), BSD-2-Clause
- [SimpleQA Verified](https://huggingface.co/datasets/google/simpleqa-verified), pilot only
