# Fine-tuning the small Qwen3 to pick conditions and exceptions

31 December 2026. **Measured, not wired into the app.** Nothing in `server/` changes here.

## Result

ConditionalQA training questions, on 87 pages kept out of training (469 questions). Word ranking, real pipeline; only the choice of conditions differs. Baseline is `main` at `6d2dd45`.

| | main | Untouched Qwen3 | Tuned Qwen3 | Tuned, near 440 tokens | Tuned, near 400 tokens |
| --- | --- | --- | --- | --- | --- |
| Marked conditions shown | 59/281 | 59/281 | **114/281** | 101/281 | 85/281 |
| Questions with every condition | 24/114 | 22/114 | **40/114** | 32/114 | 25/114 |
| Marked evidence in the result | 298/443 | 339/443 | **410/443** | 388/443 | 375/443 |
| Left open when the page has no answer | 20/26 | 20/26 | 20/26 | 20/26 | 20/26 |
| Tokens per question | 391 | 537 | 538 | 441 | 393 |
| Questions that lost evidence main showed | | not measured | 4 | 15 | 17 |

The score limits were chosen on 43 other pages (the check part) before the held-out pages were scored. The 400-token limit was also chosen there, and run on the held-out pages after the other four columns.

- The tuned model nearly doubles the conditions shown. It is not free: about 150 more tokens a result, and 4 questions lost a marked passage that main showed, while 116 gained one.
- "Evidence" and "conditions" are passages people marked. No answering model was used, so this does not show that final answers are better.
- The result does not get bigger in outside cost: the model runs on the Mac.

## Against today's main

The table above compares with `main` at `6d2dd45`. The engine improved after that, so all columns were run again on `c57156c`, on the same 469 held-out questions, with the adapter from Aaryan:

| | main today | Tuned Qwen3 | Both together | Tuned, smaller |
| --- | --- | --- | --- | --- |
| Marked conditions shown | **139/281** | 116/281 | 116/281 | 101/281 |
| Questions with every condition | **49/114** | 40/114 | 40/114 | 32/114 |
| Marked evidence in the result | 327/443 | 410/443 | **413/443** | 388/443 |
| Left open when the page has no answer | 20/26 | 20/26 | 25/26 | 20/26 |
| Tokens per question | 487 | 530 | 574 | 434 |

So the model no longer shows more conditions than the app does without it. It does bring the marked evidence into the result more often, for about 0.95 s more per question. It stays out of the app: no answering model was used, so better final answers are not shown.

## Time

About 0.8 s a question on an M5 with the model loaded (2,200 model tokens), plus about 1 s to load it. Today's pair worker unloads after 10 idle seconds.

Reading only the sections main already ranks highest was tried on the check pages, to save that time. With 5 sections the model reads about a sixth of the page, but shows 38 of 132 conditions instead of 50 and 144 of 208 evidence passages instead of 191. The time saved was not measured.

## Ideas not measured

- Keep the model loaded between questions.
- Skip it when the graph already answers.
- Return extra conditions as one-line pointers that the agent opens only if it needs them.

## How

- Base: [Qwen3-Reranker-0.6B](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B) (Apache-2.0), the revision pinned in `scripts/neural-models.json`, with a LoRA adapter (rank 16, 18 MB).
- It reads a whole section in one pass, with a mark after every sentence, and scores yes against no at each mark.
- Data: [ConditionalQA](https://github.com/haitian-sun/ConditionalQA) (BSD-2-Clause) training questions only, split by page: 306 pages to train, 43 to set limits, 87 held out. The dev and test questions were not read.
- 482 steps, about 45 minutes. Peak memory stayed low once inputs were padded to a few sizes; before that it ran out at step 100.
- The adapter is not committed. It is in `.cache/pairs/qwen-conditions/` on Aaryan's Mac.

```sh
node --import tsx bench/real/conditions-dump.ts
.venv/bin/python bench/real/qwen.py train .cache/tune/qwen-conditions     # needs peft==0.18.0 too
.venv/bin/python bench/real/qwen.py score held held.json .cache/tune/qwen-conditions
NEAR=1 node --import tsx bench/real/conditions-score.ts held held.json -1 6
```

`NEAR=0` with a limit of 1 or 1.5 gives the two smaller settings.
