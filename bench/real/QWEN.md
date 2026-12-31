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

## Time

About 0.8 s a question on an M5 with the model loaded (2,200 model tokens), plus about 1 s to load it. Today's pair worker unloads after 10 idle seconds.

Reading only the sections main already ranks highest was tried on the check pages, to save that time. With 5 sections the model reads about a sixth of the page, but shows 38 of 132 conditions instead of 50 and 144 of 208 evidence passages instead of 191. The time saved was not measured.

## Ideas not measured

- Keep the model loaded between questions.
- Skip it when the graph already answers.
- Return extra conditions as one-line pointers that the agent opens only if it needs them.

## Use the tuned model

You need `quacklens-qwen-conditions.zip` from Aaryan (17 MB, SHA-256 `95f34ff9a4200990c1ff8b7e533827eb8e6fa11a6de52ac739c81fed455c16ea`), Python 3.12, uv and about 1.3 GB free for the base model. It was tested on an M5 Mac, on the GPU and on the CPU. Windows and Linux were not tested.

```sh
git fetch origin && git checkout claude/project-thread-ke5k4x
uv venv .venv --python 3.12
uv pip install --python .venv/bin/python torch==2.9.1 transformers==4.57.6 sentencepiece==0.2.1 peft==0.18.0

# the base model, pinned (1.2 GB)
R=e61197ed45024b0ed8a2d74b80b4d909f1255473
mkdir -p .cache/pairs/$R
for f in config.json tokenizer_config.json tokenizer.json model.safetensors; do
  curl --proto '=https' -fL --retry 3 -C - -o .cache/pairs/$R/$f https://huggingface.co/Qwen/Qwen3-Reranker-0.6B/resolve/$R/$f
done

# the adapter
unzip quacklens-qwen-conditions.zip -d .cache/pairs
```

Put the page in a text file, one sentence or list item per line. A line starting with `# ` names the section of the lines below it.

```sh
.venv/bin/python bench/real/qwen.py ask .cache/pairs/quacklens-qwen-conditions "Can I get a refund on a custom sofa?" page.txt
```

It prints up to six lines scoring -1 or higher, best first. The score is yes against no, not a probability. On a five-line test page it put "This does not apply if the item was made to order." first.

## How

- Base: [Qwen3-Reranker-0.6B](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B) (Apache-2.0), the revision pinned in `scripts/neural-models.json`, with a LoRA adapter (rank 16, 18 MB).
- It reads a whole section in one pass, with a mark after every sentence, and scores yes against no at each mark.
- Data: [ConditionalQA](https://github.com/haitian-sun/ConditionalQA) (BSD-2-Clause) training questions only, split by page: 306 pages to train, 43 to set limits, 87 held out. The dev and test questions were not read.
- 482 steps, about 45 minutes. Peak memory stayed low once inputs were padded to a few sizes; before that it ran out at step 100.
- The adapter is not committed. Aaryan has it as `quacklens-qwen-conditions.zip`.

```sh
git clone --depth 1 https://github.com/haitian-sun/ConditionalQA .cache/agent/ConditionalQA
node --import tsx bench/real/conditions-dump.ts
.venv/bin/python bench/real/qwen.py train .cache/tune/qwen-conditions     # needs peft==0.18.0 too
.venv/bin/python bench/real/qwen.py score held held.json .cache/pairs/quacklens-qwen-conditions
NEAR=1 node --import tsx bench/real/conditions-score.ts held held.json -1 6
```

`NEAR=0` with a limit of 1 or 1.5 gives the two smaller settings.
