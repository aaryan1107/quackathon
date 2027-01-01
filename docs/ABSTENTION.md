# When QuackLens should leave a question open

## With the local readers, 1 January 2027

Research papers that no engine work had seen, scored by a separate runner. 100 answerable and 90 unanswerable questions.

| | Words only (`053fc3c`) | Two readers (`166d068`) | Readers and page search (`b2d5950`) |
| --- | ---: | ---: | ---: |
| Unanswerable question given a candidate | 15/90 | 4/90 | 5/90 |
| Right quote is a candidate | 14/100 | 21/100 | 25/100 |
| Right evidence is in the reply | 40/100 | 45/100 | 56/100 |
| Candidates that are right | 15/106 | 21/66 | 26/85 |

These are labels in the reply, not final answers from an agent. The questions and labels come from a public set, chosen by our side.

Every question carries `answer`: `candidate`, `unchecked_candidate` when the readers were asked for and did not finish, or `not_found`. A question left open has a gap with the reason, and `missing` names the kind of value nothing quoted states, such as a price.

**Tried as the judge and rejected:** Qwen3 0.6B, untuned and tuned on our pages (it says yes to most unanswerable questions), and two answer checkers trained on our practice pages (more false candidates than the readers).

The rest of this page describes the word rules, which decide when no local reader is installed.

## Word rules

On the cached development set, QuackLens offered a candidate for 2 of 48 unanswerable questions, down from 5 of 48. It still surfaced the answer somewhere in the evidence for 46 of 48 answerable questions. Only 16 of those 48 had the answer in a candidate quote. That distinction matters when an MCP client reads only the candidates.

| Development retrieval metric | Baseline 72903a9 | Local change |
| --- | ---: | ---: |
| Unanswerable questions left open | 43/48 | 46/48 |
| Answerable questions with answer in candidate quote | 16/48 | 16/48 |
| Answerable questions with answer in quote or surrounding text | 46/48 | 46/48 |
| Mean returned tokens per question | 535 | 521–522 |
| Mean article tokens per question | 4,852 | 4,852 |

## What changed

- Measurement questions ignore pronouns such as “one can see” while accepting “one metre” and “one can of paint”.
- Hyphenated sequences of three or more uppercase letters require the letters in order. X-Y-Z and Z-Y-X describe different configurations.
- A partial match scattered across semicolon-separated list items needs more than half the question terms together in one item, including context. Tables and recognized compound questions are exempt.

These checks restrict which passages become candidates. Related passages can still reach the reader. The two remaining false candidates involve a passage contradicting a question’s causal premise and a chemical symbol whose numeric suffix was separated by a space. A blanket rejection of spaced numbers could also reject legitimate measurements.

## Reproduce

From the platform directory with the existing development cache, run the following commands.

```sh
node --import tsx --test tests/abstention.test.ts tests/research.test.ts tests/honest-results.test.ts tests/closest.test.ts
node --import tsx bench/real/retrieval.ts development
```

This is a development result on 96 questions used for diagnosis. It measures word-based retrieval with no answering model and zero external calls. It cannot establish the final wrong-answer rate, model accuracy, held-out performance or live MCP latency. Before making a broader claim, independently score final answers and refusals on unseen questions with the client and model used in the demo.
