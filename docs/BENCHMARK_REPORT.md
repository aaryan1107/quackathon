# Benchmark report · 31 Dec 2026

Apple Silicon M5, 24 GiB, Node 24. No promotion. This experiment does not establish lower cost per correct answer. Model choice must be retested on a larger independently labeled set.

## Ranking experiment

Run `node --env-file=.env --import tsx bench/adaptive.ts --live` with the corpus, local models and public lookup enabled. Omit --live to skip external requests. Six synthetic development questions each have three short passages and one manually designated positive. Each pass reads the same 109 source tokens. Top one retrieval is not answer correctness. There was no generative answering step.

| Strategy | Top 1 first / repeat | Model tokens per pass | First ms | Repeat ms |
|---|---|---:|---:|---:|
| A · original linear weights with isolated passage features | 2/6 · 2/6 | 0 | 3 | <1 |
| B · Qwen3 embeddings | 6/6 · 6/6 | 245 | 1385 | 268 |
| C · reciprocal rank fusion with MiniLM | 5/6 · 5/6 | 513 | 2345 | 296 |
| D · operational context, Qwen planning and hybrid ranking | 4/6 · 4/6 | 3649 | 41919 | 43341 |
| E · adaptive Search on supplied passages | 4/6 · 4/6 | 245 | 891 | 317 |

All ranking passes used zero provider calls. D rewrites the reranking question only. E skipped expensive planning and reranking for these small pools. A lacks article context and is not the full legacy pipeline. Runs share a process, graph and OS caches. First means first pass per strategy. There is no guaranteed hardware cold start. The Node process high-water mark reached 188432 KiB, excluding Ollama, Python, Neo4j and GPU allocations. Total system peak is unknown. Model tokens sum runtime counters across distinct tokenizers. No price equivalence is implied.

The separate synthetic verification control matched 5/6 labels. Both insufficient cases stayed open, the numeric mismatch was caught and the missing condition was flagged. Zero unsupported positives on these cases. It missed the paraphrase linking “Ada established Lark” to “Lark was founded by Ada.” This small set cannot support calibration or source-independence claims.

## Measured live graph path

An isolated run used a fresh operator scope. The DBpedia TerraPower record supplied the founder. The requested 1991 assertion had no matching evidence. The engine supported the former and left the latter open. Acquisition used Qwen embeddings, Qwen3-4B planning and MiniLM entailment. No model output became a fact.

| Request | External calls | Model tokens | Evidence tokens | ms |
|---|---:|---:|---:|---:|
| First acquisition | 1 | 797 | 9 | 18006 |
| Repeat | 0 | 0 | 9 | 12 |
| Paraphrase | 0 | 0 | 9 | 6 |
| Inverse founder lookup | 0 | 0 | 9 | 5 |
| Founder → company → industry | 0 | 0 | 17 | 4 |

These isolated timings predate the final Neo4j read cross-check. A separate HTTP run with that check took 27276 ms on initial acquisition and 14 ms each for the paraphrase and two-hop query. A mixed request reused the founder and made just one Wikidata Q42 call in 9005 ms using 867 model tokens. The inverse list is explicitly incomplete. Remote latency varies. DBpedia timed out on initial Microsoft probes and a later attempt took 15605 ms. Financial cost for public requests was not supplied. No paid inference was used.

## Compatibility and independent work

- Original frozen-input benchmark initially scored 11/12 in both passes with missing public HTML. After refreshing seven fixed HTML controls and reusing a recorded PDF, the cold pass reached 12/12 in 456 ms with 30 fixture loads. Disk replay reached 12/12 in 379 ms with zero fixture loads. Stable results. Synthetic resilience replay passed seven cases with zero replay calls. See [setup](../bench/README.md).
- The local development article set was available. `node --import tsx bench/real/retrieval.ts development` on 96 questions surfaced the answer 46/48 times, selected it as a candidate only 16/48 times and left 43/48 unanswerable questions open. Average returned map 451 tokens vs 4852 source tokens per question. No answering model ran.
- The historical ConditionalQA result in [agent controls](../bench/agent/README.md) was 7/46 complete condition sets. No new independent condition score is claimed. Tirth's evaluation fixtures were neither imported nor changed.
- These runs used one local benchmark invocation for each pair of passes. No official agent turn count, saved Produck workflow replay, portal score or paid direct-provider comparison was measured. Earlier proposed fourteen checks and the current twelve executable controls are separate. Health and plugin connectivity do not establish eligibility.
