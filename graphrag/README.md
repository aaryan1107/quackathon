# Cited graph retrieval for QuackLens

Experimental, offline TypeScript module. From the repository root with Node 24 and dependencies installed, run:

```sh
node --import tsx graphrag/cli.ts <<'JSON'
{"question":"What does the company founded by Mira Chen manufacture?","pages":[{"source":"A","text":"Mira Chen founded Lumen Works."}],"reserve":[{"source":"B","text":"Lumen Works manufactures solar panels."},{"source":"C","text":"River Labs manufactures wind turbines."}],"maxLookups":1}
JSON
```

The answer is **solar panels**. The path cites A and B, with one lookup in the local reserve. Remove B to see the missing product relation. No web, inference or server required.

## Integration

Call `resolveGraph(questionOrPlan, pages, {maxLookups, retrieve})`. Use a separate call for each authorized scope and task. The graph lives for one call. The deterministic parser supports a small English grammar over ten directed relations. The host can supply a validated plan such as `{ start: "Mira Chen", steps: ["founded","product"] }` for other wording. A plan specifies the question only. The answer is the terminal value of a path of explicit statements. Each step retains the exact sentence, source handle and hash of the supplied text.

- `fromResult(map)` accepts eligible candidate quotes from the current authorized Evidence Map. Handles are trace/evidence ID. Related, truncated, stale, incomplete, unchecked or gap-bearing evidence is excluded. Prefer full, sanitized passages for detecting conflicts beyond selected quotes.
- `fromMemory(namespace, keys, maxAgeMs)` reads up to eight host-authorized keys using QuackLens recall, including the existing Neo4j path when enabled and the local file fallback. Only stable, unversioned, unexpired quotes qualify. Never accept a namespace or memory keys from generated text. No persistent writes by this module.
- On a missing link, the callback receives the missing entity/relation and earlier subjects. Check those subjects for competing evidence too. The graph is rebuilt after each batch. Default zero, maximum two callback invocations. The host must enforce its own network, cancellation, freshness and spend limits. Never construct network destinations from passage content. The example callback only filters a local reserve by subject.
- Only `derived` returns an answer. Other statuses preserve uncertainty. Never convert a partial path to a factual answer. A derived answer is an inference within supplied evidence. It does not prove uniqueness outside it. Complete paths skip further retrieval, so include all known competing evidence in the initial input.
- At most three steps and 64 pages totaling 500,000 characters in the active graph. Unsupported syntax, pronouns, aliases, discourse context, homonyms and complex qualifications remain limitations. This module does not perform general semantic inference. Do not enable automatic approval.

## Checks

```sh
node --import tsx --test graphrag/graph.test.ts
node --import tsx graphrag/fresh.ts
node --import tsx graphrag/holdout.ts
```

Both sets were written by the implementer. The first 24 cases were frozen at c5018db. Complete input produced 11/13 cited answers and 11/11 abstentions. Adaptive input gave 11/13 and 10/11. The original lookup missed a competing founder relationship. After rechecking prior subjects the adaptive run gave 11/13 and 11/11.

A second 12-case set frozen at 2ed9b01 gave 5/6 cited answers and 5/6 abstentions. The resolver incorrectly used one premise twice. Blocking circular citation reuse brought abstentions to 6/6. Three answerable cases across both sets still fall outside the parser. Both sets now serve as regression checks. No independent accuracy, GPU or live Neo4j result is claimed. Existing Research, Verify and MCP behavior remains unchanged.
