// Downloads public question sets and picks questions by hash, so nobody chooses the easy ones.
//   node bench/agent/questions.mjs
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const SETS = {
  // FreshQA, release of 21 April 2026, Apache-2.0
  fresh: "https://docs.google.com/spreadsheets/d/1_8mi-yuK30mvoDJu1KQXD6ODem7MKMcIgVAwDSzJkjM/export?format=csv",
  // FRAMES, Apache-2.0
  multi: "https://huggingface.co/datasets/google/frames-benchmark/resolve/01448f9500f3a1d19d442c74b5c0f18b63bc7abc/test.tsv",
};
const hash = (s) => createHash("sha256").update(s).digest("hex");

/** CSV or TSV with quoted fields. Lines above the header are skipped. */
export function parse(text, sep, first) {
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const row = rows.at(-1);
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') (row[row.length - 1] += '"'), i++;
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === sep) row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  const start = rows.findIndex((r) => r.includes(first));
  const head = rows[start];
  return rows.slice(start + 1).filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

/** Answers that change go out of date: in the pilot the April 2026 key was already wrong about one. */
export const fixed = (r) => r.fact_type === "never-changing" && r.false_premise === "FALSE";

const get = async (kind) => {
  const res = await fetch(SETS[kind]);
  if (!res.ok) throw Error(`${kind}: ${res.status}`);
  return res.text();
};
const pick = (kind, rows) =>
  rows
    .map((r) => ({ id: `${kind}-${hash(r.q).slice(0, 10)}`, kind, ...r }))
    .sort((a, b) => (hash(`quacklens-agent:${a.id}`) < hash(`quacklens-agent:${b.id}`) ? -1 : 1));

if (import.meta.main) {
  const fact = pick("fact", parse(await get("fresh"), ",", "question").filter(fixed).map((r) => ({ q: r.question, answer: Object.keys(r).filter((k) => k.startsWith("answer_") && r[k]).map((k) => r[k]).join(" OR ") })));
  const multi = pick("multi", parse(await get("multi"), "\t", "Prompt").map((r) => ({ q: r.Prompt, answer: r.Answer })));
  console.log("available", { fact: fact.length, multi: multi.length });
  // multi[0] was used in the pilot, so it is never scored. "screen" is answered from memory first, and score.mjs --keep
  // makes the scored set from the questions the model could not answer that way.
  const picked = { lookup: fact.slice(0, 20), screen: multi.slice(1, 97) };
  const dir = new URL("../../.cache/agent/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  for (const [name, qs] of Object.entries(picked)) {
    writeFileSync(new URL(`${name}.json`, dir), JSON.stringify(qs, null, 1));
    console.log(name, qs.length, hash(JSON.stringify(qs)));
  }
}
