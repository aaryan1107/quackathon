# Unseen documents, through the real MCP server

Questions and claim pairs that people outside this project wrote and labelled, on documents no other set here uses. Our side assembled and scored them, so this is **not** the independent evaluation.

| Set | Contents | SHA-256 |
| --- | --- | --- |
| `fresh1` | 100 answerable and 100 unanswerable questions over 87 documents, 50 true and 100 wrong claim pairs | `80de4b44987827c4eb69dea6c7e56430abed79268ad81bcf08bf9690a12893df` |
| `fresh2` | 60 answerable and 50 unanswerable questions, research papers only, for models trained on SQuAD | `6d417130cb00cb37639b226d63d52775f4f645f3be1ed91c74932347002d133e` |
| `fresh3` | **scored once, now used:** 140 answerable and 100 unanswerable questions over 214 documents (174 research papers, 40 IBM support pages), 50 true and 100 wrong claim pairs | `fc2e9b7f5d1a768507f3047218ed782ffee3a9b265fd1ed632d698bd2fa91878` |
| `fresh4` | **scored once, now used:** 160 answerable and 90 unanswerable questions over 221 documents (181 research papers, 40 IBM support pages), 50 true and 100 wrong claim pairs | `2f335a365cf89a7bc199dc3d95e9ae88771ff1d40e1f65267f5eabb9859f4382` |
| `fresh5` | **scored once, now used:** 300 true and 600 wrong claim pairs (450 PAWS, 450 VitaminC) | `afab4144aa7b5e6da92a2a7c6d1beb9ce8d5db70edede33b713ef20b1a7a2800` |
| `fresh6` | **scored once, now used:** 123 papers from the QASPER test and dev parts, 120 answerable and 91 unanswerable questions: 31 marked by annotators, 60 borrowed | `92569327ca81dc8f8c9a36530912c2b01dbce5456349a1e825521d93ba27155c` |

`fresh3` shares no document, claim pair or Wikipedia page with the other two. One claim sentence appears in both, with other evidence. Most of its paper questions were labelled by one annotator, where the other sets need two. Its support pages have answerable questions only.

Plan for `fresh3`, written before its first score: one run of the release commit with its local models on, and one of the main version it replaces, with its readers on and with words only. The main numbers are recall, reach, false candidates and precision over all 240 questions, with papers and support pages also shown apart, and Verify on the 150 pairs. A run is repeated only if the machine failed, and then both are reported. No later engine version is scored on it.

The one score, 1 January 2027, on a quiet GPU:

| `fresh3` | `35f4eaa` words only | `35f4eaa` readers on | `189c0ee` readers and search on |
| --- | ---: | ---: | ---: |
| Right candidate | 8/140 | 15/140 | 21/140 |
| Right evidence anywhere in the reply | 41/140 | 47/140 | 56/140 |
| Unanswerable questions given a candidate | 24/100 | 17/100 | 18/100 |
| Candidates that were right | 8/134 | 15/85 | 21/101 |
| True rewordings recognised by Verify | 1/50 | 1/50 | 1/50 |
| Wrong claims passed as supported | 0/100 | 0/100 | 0/100 |
| Failed requests | 9 | 9 | 9 |

The readers were trained on SQuAD 2.0 by their publisher, and no question here comes from it. The gain over words only is larger than chance (p = 0.001 for right candidates, 0.004 for evidence). The gain over the readers alone may be chance (p = 0.11 and 0.06). On `fresh1` and `fresh2` the release had looked better, with 3 false candidates in 90 on papers. Those sets had been scored several times by then, so this table is the one to quote. The 9 failures are questions over 300 characters, which the product refuses.

Sources: [SQuAD 2.0](https://huggingface.co/datasets/rajpurkar/squad_v2) training articles no earlier set uses (CC BY-SA 4.0), [QASPER](https://allenai.org/data/qasper) (CC BY 4.0), [TechQA](https://huggingface.co/datasets/nvidia/TechQA-RAG-Eval) (Apache 2.0), [PAWS](https://github.com/google-research-datasets/paws) and [VitaminC](https://github.com/TalSchuster/VitaminC). A private salt picks everything. Questions, keys, the salt and all replies stay in `.cache/`, so **the build script alone cannot recreate the sets**.

```sh
node --import tsx bench/fresh/run.ts LABEL --server DIR            # every question through that checkout's MCP server
node bench/fresh/score.mjs LABEL                                   # retrieval and Verify
node bench/fresh/answer.mjs gpt-oss:20b source                     # a local Ollama model answers from the whole source
node bench/fresh/answer.mjs gpt-oss:20b LABEL                      # and from the saved MCP replies
node bench/fresh/score-answers.mjs LABEL--gpt-oss-20b
node bench/fresh/audit.mjs LABEL--gpt-oss-20b                      # where wrong answers came from, and which grades to read
```

- **Definitions** were fixed before the first scored run. A right candidate is a candidate quote that lies in a marked paragraph and contains a marked answer. Candidate precision counts every candidate on all questions.
- On the old development set the runner gives the known 16/48, 46/48 and 2/48.
- Every run starts with an empty cache folder. Failed requests are counted apart and never as an abstention.
- **Not covered:** pricing tables, policies, transcripts, conflicting pages and missing conditions. Public labels contain some noise, and a model may have seen these texts in training.
- **Choosing the answering setup.** The first setup, `strict-low`, refused 66 of 100 answerable questions even with the whole document, so it measures the model's caution more than the material. Its results are kept. The replacement is chosen on 48 development questions with whole documents only, before it sees a fresh question or a QuackLens reply: most questions handled correctly (right answers plus right refusals), then fewer invented answers, then less time. Every version is then answered with that one setup. The `plain` setups were dropped on development data, because most of their replies were not JSON. The `json` setups are the same instructions with the reply form spelled out. A reply that cannot be read counts as a failure. Handled correctly, of 48: `strict-medium` 29, `strict-low` 27, `json-low` 27, `json-medium` 23. So `strict-medium` is used.
- A reply where the local readers did not run is counted as unavailable, not as an abstention.
- An answer given to a question the document does not answer is reported on its own. It is not the same number as a false candidate, which is only what the map labels.
- `audit.mjs` never changes a grade. Verdicts from reading the answers are printed beside the automatic ones, with who read them.
- Answers are graded by word overlap, not by a person. The harness makes one `research` call per question, so tool choice by an agent is not tested.

### Plan for `fresh4`, written before any score

`fresh4` is drawn like `fresh3` from papers and support pages that no earlier set uses. One claim sentence also appears in `fresh3`, with other evidence. Questions over 300 characters are left out, because the product refuses them, so its failures cannot be compared with those of `fresh3`.

- One session on a quiet GPU scores `35f4eaa` with words only and with its readers, `189c0ee`, and the next engine version that is named. Nobody sees a score of an older version first.
- The main comparison is the new version against `189c0ee`, question by question: right candidates, then unanswerable questions given a candidate. Papers and support pages are also shown apart.
- A run is repeated only if the machine failed, and then both are reported. No later version is scored on it.
- `practice` is not a test. It holds 125 answerable and 21 unanswerable questions from 122 papers of the same collection that no locked set uses, and engine work may read and tune on it. So on papers `fresh4` shows how the engine does on new papers of a kind it has practised on. The support pages are a kind it has not.

### Plan for final answers on `fresh3`, written before the first one

The saved replies of `189c0ee` and `35f4eaa` (readers on, then words only) from the one score above are given to the same local answering model with the same `strict-medium` setup. Counted apart: right answers, questions answered although the source does not say, and failed requests. The main comparison is `189c0ee` against `35f4eaa` with its readers, question by question. The engine was frozen before the set was first scored, and no answer on this set has been made before.

### Plan for `fresh5`, written before any score

`fresh5` tests one thing: may a wording check change a Verify verdict? It shares no pair, sentence or Wikipedia page with the earlier sets or with `practice-claims`, which engine work may read and tune on and which is drawn the same way.

- It is scored once, on one named version, with main `35f4eaa` beside it. Counted: true pairs recognised, wrong pairs passed, and how many pairs the check could not read.
- The check may change a verdict only if no wrong pair of the 600 passes, by the public labels as they are. If some pass, the check stays separate from the verdict. A label that looks wrong on reading is reported, but does not change this rule.
- 0 of 600 still allows a true rate of up to about 0.5%, and only for short pairs of this kind.

### Result of the final answers on `fresh3`

| Same local answering model, automatic grades | `35f4eaa`, readers on | `189c0ee` |
| --- | ---: | ---: |
| Right | 34/131 | 40/130 |
| Wrong, though the source says it | 27/131 | 42/130 |
| Answered, though labelled as not in the source | 22/100 | 24/98 |
| Failed requests | 9 | 12 |

Question by question `189c0ee` gains 10 right answers and loses 4, which may be chance (p = 0.18). Invented answers: 10 more, 7 fewer. 9 failures on each side are questions over 300 characters. The words-only arm in the plan was not run yet, because the GPU was needed for the release.

Claude then read all wrong and invented answers, knowing which version gave each. No person has. Many labels here come from one annotator and are wrong: 12 of 22 and 13 of 24 "invented" answers are stated in the paper, which leaves 6 and 7 real errors. Counting answers that are right on reading, and taking out one that was graded right by mistake, gives 42/131 and 53/130. That reading was not blind, so it is a hint and not a result.

On `fresh1` and `fresh2`, which had been used before, the same comparison gave 39/100 and 62/98.

For `fresh4` the answers will be read without showing which version they come from.

### Result on `fresh4` and `fresh5`

One session on 1 January 2027, 11:54 to 12:24 IST, quiet GPU, no failed request. The new version is `7c62370`.

| `fresh4`, 160 answerable and 90 unanswerable | `35f4eaa` words only | `35f4eaa` readers on | `189c0ee` | `7c62370` |
| --- | ---: | ---: | ---: | ---: |
| Right candidate | 14/160 | 19/160 | 21/160 | 38/160 |
| Right evidence anywhere in the reply | 58/160 | 59/160 | 69/160 | 90/160 |
| Unanswerable questions given a candidate | 26/90 | 15/90 | 20/90 | 28/90 |
| Candidates that were right | 14/132 | 19/107 | 21/103 | 39/181 |
| Papers only, right candidate | 12/120 | 16/120 | 18/120 | 34/120 |
| Papers only, right evidence | 45/120 | 47/120 | 54/120 | 73/120 |
| Support pages only, right evidence | 13/40 | 12/40 | 15/40 | 17/40 |
| Wrong claims passed as supported, of 100 | 0 | 0 | 0 | 0 |
| Tokens per reply | 378 | 369 | 364 | 471 |
| Median time | 0.04 s | 0.5 s | 1.9 s | 3.9 s |

- Against `189c0ee` the new version gains 19 right candidates and loses 2, and gains 27 on evidence and loses 6 (both p below 0.001).
- It also offers more candidates on unanswerable questions: 12 more and 4 fewer than `189c0ee` (p = 0.08), 15 more and 2 fewer than `35f4eaa` with its readers (p = 0.002). Read without showing the version, 17 of 28 are real errors, against 11 of 20 and 8 of 15. In the others the quote answers the question or may do so.
- Nearly all of the gain is on papers, a kind the search model was tuned on. On support pages it is 17/40 against 15/40.
- The search step did not finish in time for 5 of 250 questions. Most documents here have one question, so most times include reading a new page.

| `fresh5`, 300 true and 600 wrong claim pairs | `35f4eaa` | `7c62370` | `7c62370`, new rule off |
| --- | ---: | ---: | ---: |
| True pairs recognised | 7/300 | 12/300 | 7/300 |
| Wrong pairs passed as supported | 0/600 | 0/600 | 0/600 |

The new rule adds 5 true pairs and no wrong one, so it meets the condition in the plan and may change a verdict.

**Correction.** This section first said that every version passes 1 of 600 wrong pairs here and 2 of 100 in `fresh4`. That was an error in `score.mjs`, not in Verify. Verify splits a claim of several sentences and judges each part, and the scorer read only the first verdict. In all three pairs Verify had refused the changed part. Now a claim counts as supported only when every part is. All runs on all sets were counted again: no number of recognised true pairs changes, and no version passes a wrong pair.

### Result of the final answers on `fresh4`

Same answering model and setup as on `fresh3`. Two versions only: the runs for `189c0ee` and for words only were dropped to free the GPU. 4 of 250 answers from `35f4eaa` were cut off and count as failed.

| `fresh4` | `35f4eaa` readers on | `7c62370` |
| --- | ---: | ---: |
| Right, automatic | 40/156 | 64/160 |
| Right, after reading | 57/156 | 91/160 |
| Refused although the answer was there | 80/156 | 31/160 |
| Answered although the key says it is missing | 11/90 | 30/90 |
| ... of these, real errors after reading | 3 | 8 |
| ... unclear | 3 | 14 |
| ... the paper does state it | 5 | 8 |
| Prompt tokens, seconds per answer | 833, 12.7 | 961, 14.4 |

- On the 156 questions both answered, the new version gains 27 right answers and loses 4 (p below 0.001). After reading it is 38 and 6.
- On missing answers it is worse: 22 more and 3 fewer (p below 0.001). Real errors alone are 7 more and 2 fewer (p = 0.18), and with the unclear ones 17 more and 1 fewer (p below 0.001).
- 16 of its 30 answers to missing questions had a candidate. The other 14 were labelled `not_found`, and the model answered anyway, nearly always from a passage shown as near.
- One reader judged all wrong and invented answers from both versions in random order, without the version names. The reader had seen retrieval results on this set before, and is part of this project.

### Plan for `fresh6`, written before the score

Locked on 1 January 2027 at about 14:25 IST, for one score of the last version of the day, next to `7c62370` and `35f4eaa` with its readers.

- It has papers only, 123 from the QASPER test and dev parts. By title, none is in an earlier set or in the list of every paper that engine work has read (697 titles, with QASA, PeerQA and COVID-QA).
- The 91 unanswerable questions are two groups, and they are reported apart. For 31 every annotator said that the paper has no answer. The other 60 are borrowed from a similar paper and name something this paper never mentions. Nobody has checked those 60, so the 31 count for more, but they are too few to prove a small gain.
- The last version is expected to offer fewer false candidates. It counts as better only if false candidates fall against `7c62370` with a paired sign test below 0.05 on all 91, and right candidates and evidence do not fall by more than 5 of 120 each. Any other result is reported as not proven.
- Whatever the result is, no version is changed after it and scored on this set again.
- The last version is `8e9544a`. It replaced `8e572ce` at 15:29 IST, one minute into the run and before any reply was saved or read, so the run was started again. Added before the run, at about 15:30: final answers are also made for the 91 unanswerable questions, from `8e9544a` and from `35f4eaa` with its readers, in that order, with the same model and setup as before. Only these 91, because time is short. The answers are read in random order without the version names.

### Result on `fresh6`

One session on 1 January 2027, 15:30 to 15:41 IST, no failed request. The last version is `8e9544a`.

| `fresh6`, 120 answerable and 91 unanswerable | `35f4eaa` readers on | `7c62370` | `8e9544a` |
| --- | ---: | ---: | ---: |
| Right candidate | 34/120 | 42/120 | 37/120 |
| Right evidence anywhere in the reply | 71/120 | 83/120 | 86/120 |
| Unanswerable questions given a candidate | 12/91 | 13/91 | 8/91 |
| ... marked by annotators | 8/31 | 7/31 | 6/31 |
| ... borrowed | 4/60 | 6/60 | 2/60 |
| Candidates that were right | 37/95 | 46/132 | 41/111 |
| Tokens per reply | 387 | 467 | 494 |
| Median time | 1.3 s | 0.9 s | 0.8 s |

- **By the rule written before the score, the last version is not proven better than `7c62370`.** False candidates fall by 5 and none is added, but p = 0.063, not below 0.05. Right candidates fall by 5, which is just within the limit, and evidence rises by 3.
- Against `35f4eaa` it finds the right evidence more often: 23 gained and 8 lost (p = 0.011). Right candidates (13 gained, 10 lost) and false candidates (2 more, 6 fewer) are not proven different.
- The times were not the same in an earlier session, where `35f4eaa` took 0.5 s and `7c62370` 3.9 s. They depend on what else the Mac does, so they don't show which version is faster.

Final answers on the 91 unanswerable questions, same answering model and setup, no failed answer:

| | `35f4eaa` readers on | `8e9544a` |
| --- | ---: | ---: |
| Answered although the key says it is missing | 13/91 | 21/91 |
| ... real errors after reading | 4 | 7 |
| ... unclear | 5 | 6 |
| ... the paper does state it | 4 | 8 |

The last version leads to more such answers: 10 more and 2 fewer (p = 0.039). For real errors alone it is 4 more and 1 fewer, which proves nothing (p = 0.38). 17 of its 21 answers came without a candidate, from near passages, although the reply now warns that they are only related. One reader judged them in random order without the version names, and is part of this project. Final answers to the 120 answerable questions were not run.
