# Real articles, human-written questions

Uses [SQuAD 2.0](https://huggingface.co/datasets/rajpurkar/squad_v2) (CC BY-SA 4.0). Its paragraphs are joined back into 26 whole Wikipedia articles of about 5,000 tokens. For each article there are up to four questions with an answer and four written to look answerable when they are not. A hash picks the questions. The text is downloaded to `.cache/` and is not stored in this repository.

```sh
node bench/real/data.mjs                       # download once
node --import tsx bench/real/retrieval.ts      # no model, no network
node --import tsx bench/real/answers.ts        # 28 calls on your Claude plan
```

## Results on the 14 sealed articles, 112 questions

Twelve other articles were used for development. The sealed ones were first opened at commit `bc5bc6f`. Later fixes barely touch retrieval: the first table was rerun after the final review fixes with the same scores, and the answering models were last run at `f2957e5`.

**Does the answer reach the agent?** One question per request, word ranking only.

| | Before (`46fb870`) | Now |
| --- | --- | --- |
| Answer is in the result | 33/56 | **51/56** |
| Unanswerable question left open | 28/56 | **42/56** |
| Tokens returned, against 5,503 in the article | 239 | 458 |

**Does the agent answer as well?** Same model and questions. It gets either the whole article or one result for all eight questions.

| Answering model | Whole article | Before | Now |
| --- | --- | --- | --- |
| Sonnet 5.6, run 1 | 101/112 | 81/112 | **99/112** |
| Sonnet 5.6, run 2 | 98/112 | 81/112 | **98/112** |
| Sonnet 5.6, run 3 | 100/112 | not run | **98/112** |
| Sonnet 5.6, run 4, final commit | 100/112 | not run | **99/112** |
| Gemini Carbon | 102/112 | 84/112 | **97/112** |
| Source tokens per article | 5,504 | 927 | **1,475 (73% fewer)** |

**On the code of 1 January, 4:20 PM (after PR 59):** retrieval alone, words only, one question at a time: 498 source tokens a question against 5,503 in the article (91% fewer). The answer is in the result for 51/56, and 48/56 unanswerable questions are left open. The model answers were not run again.

**On the code of 1 January (`d638b42`, PR 46):** both sides were run once more with Sonnet 5.6. The whole article got 99/112 and answered 10 of 56 unanswerable questions. QuackLens got 96/112 with 1,461 source tokens (73% fewer) and answered 6 of 56. No call failed.

**On the code of 31 December, evening (`c57156c`):** one more Sonnet run with QuackLens only got 97/112 with 1,465 source tokens (73% fewer), and answered 6 of 56 unanswerable questions. The whole-article side was not run again. Retrieval alone: the answer is in the result for 51/56, and 48/56 unanswerable questions are left open, at 509 tokens a question.

In the four earlier runs with Sonnet, it answered 5 of 56 unanswerable questions each time. With the whole article it answered 8 to 10.

## What this does not show

- The result is close to the whole article, not better: 0 to 5 fewer correct answers per run. The handoff's target of "no fewer correct answers" is not fully met.
- Tokens are source text only. Prompts, instructions and the model's own output are not counted.
- For a page shorter than about 1,000 tokens, reading the page is cheaper.
- These are encyclopedia articles. Live web pages, provider costs and speed were not measured.
- Some questions marked unanswerable may be answered elsewhere in the article. That affects every column.
- Answers are graded by word overlap, not by a person.
