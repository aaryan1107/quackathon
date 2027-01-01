# Local pair scoring

The optional worker accepts one query or claim and up to eight short passages. It returns one score per passage and a non-padding token count. Ranking scores indicate relevance. Verification scores indicate model support for a claim given one passage. A low score alone cannot distinguish contradiction, missing context and irrelevant evidence. Scores grant no permissions and supply no training labels.

## Setup

Run at the repository root on the M5 with Python 3.12, uv, curl and Node 24.

```sh
uv venv .venv --python 3.12
uv pip install --python .venv/bin/python torch==2.9.1 transformers==4.57.6 sentencepiece==0.2.1
.venv/bin/python scripts/neural-install.py compact
node --import tsx scripts/neural-bench.ts
```

For the larger candidates run the following separately. The environment variable also selects the profile for the server process.

```sh
.venv/bin/python scripts/neural-install.py full
QUACK_PAIR_MODELS=full node --import tsx scripts/neural-bench.ts
```

The installer pins upstream revisions and checks downloaded weights against SHA-256 in [the registry](../scripts/neural-models.json). Rerun it to resume interrupted transfers. The ignored local model cache and virtual environment must be writable only by trusted operators. Health reports file presence. Run the smoke benchmark to check actual inference.

| Profile | Task | Upstream model card | License | Weights |
|---|---|---|---|---:|
| compact | Rank | [MS MARCO MiniLM-L6](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) | Apache-2.0 | 91 MB |
| compact | Verify | [NLI MiniLM2-L6](https://huggingface.co/cross-encoder/nli-MiniLM2-L6-H768) | Apache-2.0 | 328 MB |
| full | Rank | [Qwen3-Reranker-0.6B](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B) | Apache-2.0 | 1.19 GB |
| full | Verify | [MiniCheck-Flan-T5-Large](https://huggingface.co/lytang/MiniCheck-Flan-T5-Large) | MIT | 3.13 GB |

The compact English models reduce download size by about 90%. Their generic NLI and passage ranking objectives require separate evaluation on real claims, exceptions and multilingual queries. No quality advantage is assumed. The larger pair follows the Qwen model card and [MiniCheck reference scoring](https://github.com/Liyan06/MiniCheck/blob/main/minicheck/inference.py). Full verification uses the pinned PyTorch checkpoint with weights-only loading. Other profiles use safetensors.

## Runtime

Node sends JSON over private pipes to one local Transformers worker per server process. Inference uses local files only. Switching tasks or profiles replaces the worker. Ten idle seconds release it. The compact profile uses four CPU threads. Full prefers Apple Metal via PyTorch MPS when available. This keeps both model architectures in one runtime with access to class logits. Worker startup, model loading and scoring share the caller deadline with an additional 30 second ceiling. Busy, missing, cancelled, over-limit or malformed results fail explicitly so the caller can use deterministic checks.

Maximum query length is 1,024 UTF-16 code units and each passage is capped at 4,096. The worker rejects complete pairs above 512 tokens for compact and 1,024 for full. It does not silently drop a trailing claim or exception. Model token counts include framing and the MiniCheck decoder start token. They exclude padding. These are local input counts with zero paid API calls.

## Measured smoke check

On the M5 with 24 GiB, Python 3.12 and Node 24, the first local run of `scripts/neural-bench.ts` produced the following results. The script uses two synthetic development examples. Each cold measurement starts a fresh worker. Warm runs reuse that worker and repeat its input once.

| Compact task | Cold ms | Warm ms | Tokens per run | Scores in input order |
|---|---:|---:|---:|---|
| Rank two passages | 6,227 | 4 | 36 | 0.99992, 0.000015 |
| Check three premises | 1,727 | 10 | 47 | 0.98749, 0.000394, 0.000334 |

The positive passage scored highest in each case. Both the contradictory and unrelated premise scored near zero, which illustrates why low entailment alone cannot identify a contradiction. These two samples do not establish calibration, answer accuracy or comparative quality. The Qwen reranker and MiniCheck paths remain unmeasured. Their transfers were interrupted to prioritize runnable compact models on the available connection.

## Answer readers

Two extractive question-answering models read the best-ranked passages and score whether each one's own words answer the question, against the option that nothing there does. A passage becomes a candidate when the two scores and the closer look of the search step add up to enough, and the second, larger reader sees an answer at all (1 or more). Without the search step the two readers decide alone and each must lean towards an answer (above -2 for the first and 3 for the second). Research uses them when they are installed and the request allows a local model. Search uses them on supplied passages when the request sets `neural: true`.

```sh
.venv/bin/python scripts/neural-install.py reader     # 2 models, about 2.2 GB
```

| Reader | Upstream | License | Trained by its publisher on |
|---|---|---|---|
| first | [roberta-base-squad2](https://huggingface.co/deepset/roberta-base-squad2), deepset | CC BY 4.0 | SQuAD 2.0 training split |
| second | [deberta-v3-large-squad2](https://huggingface.co/deepset/deberta-v3-large-squad2), deepset | CC BY 4.0 | SQuAD 2.0 training split |

We did not train or change either model. The weights that add up the scores were fitted on our practice pages: COVID-QA, 69 PeerQA papers, 61 papers of the QASPER training part, SQuAD validation articles, encyclopedia and Slack check pages. The fit was checked on pages left out of it. Papers with the answering paragraph removed served as unanswerable examples. Any score on SQuAD training articles is flattered by that training, so those pages are not evidence of quality.

- **On and off:** `budget.localModel: false`, or `maxCalls: 0` without `localModel`, uses the word rules alone. `QUACK_READER=off` turns the readers off for the whole server. `usage.read: true` in a result means they decided.
- **Rules they cannot overrule:** a passage about another version, name, measure, count or number is never promoted. They do not turn down a passage for a yes or no question, or one that asks two things.
- **When they fail:** the readers get at most 12 seconds of a request. If they do not finish, the word rules decide, each affected question has a gap `answer_unchecked`, its label is `unchecked_candidate` instead of `candidate`, and the result is not kept for repeat questions. If they are not installed, the word rules decide and `usage.read` is absent.
- **Lifetime:** the worker is released after five idle minutes. Text stays on the machine.

## Search inside a page

Long papers often answer in other words than the question. When two models are installed and the request allows a local model, they put the passages of a page in order before the readers look at them. Three orders are added up by reciprocal rank: the word ranker's, which counts half, one by meaning, and a closer look at the best 40 of each, which counts double.

| Job | Model | Licence | Trained by its publisher on |
|---|---|---|---|
| meaning | [snowflake-arctic-embed-m-v1.5](https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v1.5), Snowflake | Apache-2.0 | a large public mix of web and question data, so it may have seen test pages |
| closer look | search-model-1, ours, made from [ms-marco-electra-base](https://huggingface.co/cross-encoder/ms-marco-electra-base) | Apache-2.0, as its base | MS MARCO. Then tuned by us, see below |

```sh
.venv/bin/python scripts/neural-install.py search
```

The closer look comes from a [release of this repository](https://github.com/aaryan1107/quackathon/releases/tag/search-model-1) (219 MB). The installer checks every file against its SHA-256 in the registry. We tuned it to find the sentence that answers a question, on public questions with marked answers:

| Training source | Licence |
|---|---|
| [QASPER](https://allenai.org/data/qasper), 203 papers of the training part | CC BY 4.0 |
| [COVID-QA](https://huggingface.co/datasets/deepset/covid_qa_deepset) | Apache-2.0 |
| [QASA](https://github.com/lgresearch/QASA) | MIT |

No paper of our locked question sets is among them. The locked sets also draw on QASPER, so a score on those papers shows unseen papers, not an unseen kind of question.

If the readers are installed and the search model is not, the reply says so with the gap `search_model_missing`.

The order never makes a passage a candidate by itself, but it picks the eight passages the readers look at, and the closer look counts in their score. The reply then shows up to four lines from different places on the page, also beside a candidate. Every page has a best passage, so lines that nothing but the order speaks for are dropped, and the question ends as `not_found`, when the closer look scores them all at -3 or lower. On practice pages that emptied no answerable question and 78 of 547 unanswerable ones. With the search models installed, the separate ranking by meaning through Ollama is not used. `QUACK_SEARCH=off` turns it off. It gets at most 6 seconds, and the word order stands if it fails. The reply then has the gap `search_incomplete` and is not kept for repeats. A caller that stops waiting does not stop the worker, so a slow first loading finishes and serves the next request. Vectors are kept in memory by content while the worker lives, for up to five idle minutes, and are not written to disk.

Measured with the real engine on 161 answerable and 60 unanswerable questions about papers kept out of tuning and fitting:

| | Before (`189c0ee`) | Now |
|---|---:|---:|
| Right quote is a candidate | 17/161 | 39/161 |
| Another quote is a candidate | 32/161 | 37/161 |
| Answering paragraph is in the reply | 70/161 | 111/161 |
| Exact answer text is in the reply, where it is marked | 33/95 | 58/95 |
| Unanswerable question given a candidate | 3/60 | 2/60 |
| Time per question, median on an M5, about two questions on each paper | 1.27 s | 0.86 s |

**Blind score of `7c62370`**, 160 answerable and 90 unanswerable questions no engine work had seen, scored once by the fresh-question thread:

| | `189c0ee` | `7c62370` |
|---|---:|---:|
| Right quote is a candidate | 21/160 | 38/160 |
| Right evidence is in the reply | 69/160 | 90/160 |
| Unanswerable question given a candidate | 20/90 | 28/90 |
| Candidates that are right | 21/103 | 39/181 |

Most candidates are still wrong, so every quote has to be read. Later commits differ from that score in three ways. Verify is stricter about word order, which was only replayed on pairs already used. The last two were chosen on held-back practice papers:

- The best passage becomes a candidate only when it is about as likely to answer as not. Others may follow it at the earlier, lower bar. In the stored scores of the held-back papers this changes right candidates from 73 to 57 of 325 and wrong ones from 47 to 26. The bar sits slightly under even odds (0.05 on the logistic scale), because at even odds a plain question on a known support-page check lost its answer.
- A reply that has only related lines for a question now says so in its notice. A local model (gpt-oss 20B) answered 80 practice questions from replies to papers whose answering paragraphs were cut out. It still answered 50 without the notice and 35 with it. On the 80 uncut papers it answered 57 and 52. Three of the six answers it gave up had the evidence in front of it. Some of the 35 may be fair, because a paper can state a fact twice.

A page is read once and kept for its next questions. On new pages with one question each, a blind run measured a median of 3.9 s, against 1.9 s before: 4.0 s for the first question on a page, 2.5 s after that, and 6.5 s on pages over 45,000 characters.

This is practice data from the same collection as the tuning papers, not a blind test. On other practice pages the new version marks the right quote for 99 of 120 encyclopedia questions, with a false candidate on 5 of 120 without an answer.

## Wording check in Verify, experimental

Off unless `QUACK_MEANING=on` and the request sets `neural: true`. For a claim the rules leave as `INSUFFICIENT_EVIDENCE`, [nli-deberta-v3-base](https://huggingface.co/cross-encoder/nli-deberta-v3-base) (Apache-2.0) reads the closest sentences, and fixed checks compare numbers, units, names, roles, conditions, certainty, obligation, quantity words and cause. The result is a separate `reading` on the verdict: `supports`, `contradicts` or `unclear`, with the quote and, when a check held it back, the difference. A sentence that has the same words in another order is held back, because a model often misses a swap of two names. **The verdict itself never changes.**

```sh
.venv/bin/python scripts/neural-install.py meaning
QUACK_MEANING=on node --import tsx bench/real/claims.ts
```

On 75 claims written by the engine's author for development: 9 of 24 reworded true claims read as support, against 0 by the rules alone, and 0 of 51 changed claims did. Without the word order check it was 23 of 24, but on public pairs that version also passed 85 of 403 changed claims. The checks were written while looking at these claims, so this shows only that the path works. The model alone passed 8 of 45 changed claims at the 0.9 mark, which is why it does not decide.

On public pairs of true and changed claims, the check still passes some changed claims: 3 of 197 in the held-back third, with 32 of 94 true rewordings recognized. So it stays off.

The rules themselves recognize a few more rewordings as SUPPORTED, without any model: the same words in the same order, where only small words, a spelling or the place of one date differ. `QUACK_REWORDED=off` turns only this rule off. On 900 unseen pairs, Verify with this rule recognized 12 of 300 true rewordings, 7 without it, and passed 0 of 600 wrong claims. In the held-back third that recognized 5 of 94 true rewordings and passed 0 of 197 wrong claims. In the two thirds used to write it, 16 of 206 and 0 of 403. Before, it was 9 of 206 and 1 of 403. Most free rewordings still end as INSUFFICIENT_EVIDENCE with the closest lines beside them.
