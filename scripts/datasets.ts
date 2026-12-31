// Generate disjoint synthetic development examples, never hold-out keys or model-ready approval labels.
import { mkdir, writeFile } from "node:fs/promises";
const dir = ".cache/development";
await mkdir(dir, { recursive: true, mode: 0o700 });
const rows = {
  routing: [
    ["Wikidata: Q42", "wikidata"],
    ["OpenAlex: 10.1234/example", "openalex"],
    ["Unknown target", "abstain"],
  ],
  compute: [
    [{ freshEdge: true }, 0],
    [{ need: "semantic passage match" }, 1],
    [{ need: "contradiction review" }, 4],
  ],
  decomposition: [
    ["Who founded Axle and when?", ["Who founded Axle?", "When was Axle founded?"]],
    ["What industry is Lumen in?", ["What industry is Lumen in?"]],
  ],
  ranking: [
    [{ query: "Who designed the Kite?", texts: ["Kite is blue.", "Mara designed the Kite."] }, 1],
    [{ query: "What is the limit?", texts: ["The limit is 30.", "Terms apply."] }, 0],
  ],
  verification: [
    [{ claim: "Solo costs $7.", source: "Solo costs $8." }, "CONTRADICTED"],
    [{ claim: "Solo has offline mode.", source: "Solo has offline mode only if prepaid." }, "PARTIALLY_SUPPORTED"],
  ],
  freshness: [
    ["Current share price", "dynamic"],
    ["Date of incorporation", "static"],
  ],
  recovery: [
    ["429 quota exhausted", "stop and record quota"],
    ["Malformed evidence", "quarantine"],
  ],
  stopping: [
    [{ required: 2, supported: 1, callsLeft: 0 }, "stop with gap"],
    [{ required: 2, supported: 2, callsLeft: 1 }, "stop"],
  ],
};
for (const [task, examples] of Object.entries(rows)) {
  await writeFile(
    dir + "/" + task + ".jsonl",
    examples
      .map(([input, label], index) =>
        JSON.stringify({
          id: task + "-" + index,
          task,
          input,
          label,
          split: "development",
          synthetic: true,
          independentlyVerified: false,
          trainingEligible: false,
        }),
      )
      .join("\n") + "\n",
    { mode: 0o600 },
  );
}
