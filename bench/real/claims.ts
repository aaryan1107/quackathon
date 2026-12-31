// Scores Verify's experimental reading of other wording on claims.json. Needs: scripts/neural-install.py meaning
//   QUACK_MEANING=on node --import tsx bench/real/claims.ts
import { readFileSync } from "node:fs";
import { meaning } from "../../server/neural.js";
import { readMeaning, verify } from "../../server/verdict.js";

const model = meaning();
if (!model) throw new Error("Set QUACK_MEANING=on and install the model first.");
const { cases } = JSON.parse(readFileSync(new URL("claims.json", import.meta.url), "utf8"));
const counts: Record<string, Record<string, number>> = {};
const started = performance.now();
let asked = 0;
for (const [text, kinds] of cases)
  for (const [kind, claims] of Object.entries<string[]>(kinds))
    for (const claim of claims) {
      const rows = [{ text, source: "https://page.example" }];
      const { relation } = await readMeaning(claim, rows, model, AbortSignal.timeout(60_000));
      const row = (counts[kind] ??= { rules: 0, supports: 0, contradicts: 0, unclear: 0 });
      row[relation]++;
      row.rules += Number(verify(claim, rows).verdict === (kind === "against" ? "CONTRADICTED" : "SUPPORTED"));
      asked++;
    }
console.table(counts);
console.log(`${Math.round((performance.now() - started) / asked)} ms a claim, including loading the model`);
process.exit();
