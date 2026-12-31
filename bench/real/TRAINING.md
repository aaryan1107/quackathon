# Training on public questions

QuackLens ranks passages with a small linear model: 18 measurements per passage, such as how rare the shared words are and whether the lines beside it help. A second one of the same size doubts weak "found" results on long pages and shows them as near matches instead. The weights are in [`server/weights.json`](../../server/weights.json). No language model was trained.

| Data | Source | Licence | Train / check / held out |
| --- | --- | --- | --- |
| Wikipedia questions | [SQuAD 2.0 on Hugging Face](https://huggingface.co/datasets/rajpurkar/squad_v2), training split | CC BY-SA 4.0 | 90 / 30 / 40 articles |
| Slack questions | [QAConv](https://github.com/salesforce/QAConv), its public Python and Racket help channels, names replaced | CC0 (the dataset) | 120 / 40 / 90 pages |

A hash chose the parts, and no page is in two of them. The code was frozen at `65bb5ae` before the held-out parts were scored. One later fix, for messages cut off mid-word, left those scores unchanged. The text is downloaded to `.cache/` and is not in this repository.

```sh
python3 bench/real/train_data.py                             # needs pyarrow
node --import tsx bench/real/train.ts                        # under a minute, one core
node --import tsx bench/real/tune.ts slack sealed            # or: wiki, and train or check
```

## Held-out results

Word ranking only, one question per request.

| | Before (`7aa3a96`) | Now |
| --- | --- | --- |
| **Slack:** answer is in the result | 259/360 (72%) | **292/360 (81%)** |
| **Slack:** question written to have no answer is left open | 69/94 | 70/94 |
| **Slack:** question from another page is left open | 297/302 | 300/302 |
| **Slack:** tokens returned, against 6,454 in the page | 324 | 386 |
| **Wikipedia:** answer is in the result | 137/160 (86%) | 141/160 (88%) |
| **Wikipedia:** question without an answer is left open | 121/160 (76%) | 128/160 (80%) |
| **Wikipedia:** tokens returned, against 4,508 in the page | 465 | 448 |
| **The older 14 sealed articles:** answer is in the result | 51/56 | 51/56 |
| **The older 14 sealed articles:** left open | 42/56 | 48/56 |

- Most of the Slack gain is not from training. Showing the messages on either side, a hand-written rule, took it from 259 to 285. Training added the last 7.
- The Wikipedia gain of 4 answers is small enough to be chance.
- It is more careful, so it says "found" less often. The right passage was among the candidates 109 times instead of 120 on Slack, and 53 instead of 58 on Wikipedia. Those passages are still shown, as near matches.
- Tables and timed transcripts were not in the training data, so the doubt is not used on them.

## Against Firecrawl

24 questions on 12 live Wikipedia pages of about 20,000 tokens, 31 December 2026: 12 with an answer and 12 without. Both tools got the same page address and question.

| | QuackLens | Firecrawl page highlights | Firecrawl search excerpts |
| --- | --- | --- | --- |
| Answer is in the text | 10/12 | 9/12 | 4/12 |
| Says nothing was found, for a question without an answer | 10/12 | 7/12 | not offered |
| Tokens per question | 436 | **47** | 593 |

- Page highlights use a language model on Firecrawl's side to pick sentences. They are about nine times shorter. QuackLens uses no model and reads the saved page at no cost.
- QuackLens "says nothing was found" means no candidate. It still returns near matches, marked as unconfirmed.
- Search excerpts can only be compared where the search returned the page, which was 10 of 24 questions. Missing pages count as misses in the first row.
- This is a small sample. One or two questions either way is chance.
- At least two questions are unfair to one side. The live page does give a year for a question marked as having no answer. Highlights named a real successor to Everton's manager, but not the one in the answer key.
- No answering model was used, so this does not show which tool leads to better final answers.
- It used about 79 Firecrawl credits by its own billing lines: 71 for the results above and 8 for trials and reading its documentation.

## Shorter results: what was tried

A Firecrawl highlight is about 50 to 65 tokens and a QuackLens result about 450. The goal was one or two sentences per answer, without losing an answer, an exception or a denial.

**Taken out again: leaving weak passages out.** The version in commit `fc9399e` left out near matches and neighbouring sentences that scored far below the best passage. It never left out exceptions, denials, candidates or disagreements. The limits were chosen on the train and check parts.

| Compared with the full result | Tuning parts, 2,345 questions | Held-out parts, 1,076 questions |
| --- | --- | --- |
| Answers lost | 0 of 1,120 | **1 of 520** |
| Exceptions or denials lost | 0 | 0 |
| Tokens, Wikipedia | about 460 to 374 | 448 to 353 |
| Tokens, Slack | about 400 to 365 | 386 to 349 |

The rule set beforehand was to keep it only if no answer was lost, so it is not in use. Changing the limits after seeing the held-out miss would have been tuning on held-out data. Simply returning the best one or two sentences was much worse: on Wikipedia training questions, one passage with its neighbours kept 270 of 360 answers and two kept 299, against 324 for the full result.

**Kept: `detail: "brief"`.** (Later it also left out question text and repeated flags. See the evaluation report of 31 December 2026.) The quotes are identical. Only usage figures that are zero or usual are left out, which saves about 32 tokens a result. The number of outside calls and any simulation are always reported. Agents get this form by default through MCP. The HTTP default is unchanged, and `open_evidence` still gives the full section.

24 fresh questions on 12 other live Wikipedia pages of about 23,000 tokens, 31 December 2026:

| | QuackLens, full | QuackLens, brief | Taken out: weak passages left out | Firecrawl page highlights |
| --- | --- | --- | --- | --- |
| Answer is in the text | 8/12 | 8/12 | 8/12 | 8/12 |
| Says nothing was found, for a question without an answer | 10/12 | 10/12 | 10/12 | 5/12 |
| Tokens per question | 449 | 417 | 371 | **65** |

- Answers are a tie, and Firecrawl is still about six times shorter.
- Three of the four misses are the same questions for both. For one of them the live page now gives a different date from the answer key, and both tools quote it.
- The sample is small, and no answering model was used. It cost 24 Firecrawl credits.
