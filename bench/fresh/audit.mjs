// Looks behind the automatic grades of score-answers.mjs. It never changes them.
//   node bench/fresh/audit.mjs NAME [--set FILE]            where each wrong or invented answer came from, and a private sheet of grades worth reading
//   node bench/fresh/audit.mjs NAME --memory                first asks the same model those questions with no material, to see what it already "knows"
//   node bench/fresh/audit.mjs NAME --verdicts FILE         adds a reader's verdicts ({id: "right" | "wrong" | "unclear"}) beside the automatic grades
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { grade, plain } from "./score-answers.mjs";

const args = process.argv.slice(2);
const flag = (name, other) => (args.includes(name) ? args[args.indexOf(name) + 1] : other);
const name = args[0];
const { docs } = JSON.parse(readFileSync(flag("--set", ".cache/fresh1/set.json"), "utf8"));
const answers = JSON.parse(readFileSync(`.cache/fresh1/answers/${name}.json`, "utf8"));
const run = answers.arm === "source" ? null : JSON.parse(readFileSync(`.cache/fresh1/runs/${answers.arm}.json`, "utf8"));
const has = (hay, needle) => ` ${plain(hay)} `.includes(` ${plain(needle)} `);
const share = (hay, needle) => {
  const have = new Set(plain(hay).split(" ")), want = plain(needle).split(" ").filter((w) => w.length > 2 || /\d/.test(w));
  return want.length ? want.filter((w) => have.has(w)).length / want.length : 0;
};
const rows = docs.flatMap((d) => d.qs.map((q) => ({ d, q, a: answers.answers[q.id], g: grade(q, answers.answers[q.id]) }))).filter((r) => r.a);

/** The part of the material that holds the answer's words, from the strongest label to none. */
function origin({ d, q, a }) {
  if (!run) return has(d.content, a.answer) ? "words stated in the document" : share(d.content, a.answer) >= 0.8 ? "words put together from the document" : "not in the document";
  const map = JSON.parse(run.questions[q.id].text), asked = map.questions[0];
  const ids = (l) => new Set((l ?? []).map((x) => x.id ?? x));
  const candidates = ids(asked.candidates), near = ids(asked.near);
  const join = (l, f) => l.map(f).join(" \n ");
  const all = (e) => [e.section, e.before, e.quote, e.after].filter(Boolean).join(" ");
  const pick = (s) => map.evidence.filter((e) => s.has(e.id));
  if (has(join(pick(candidates), (e) => e.quote), a.answer)) return "candidate quote";
  if (has(join(pick(near), (e) => e.quote), a.answer)) return "near quote";
  if (has(join(map.evidence, all), a.answer)) return "neighbouring sentence or heading";
  return share(join(map.evidence, all), a.answer) >= 0.8 ? "words put together from several places" : "not in the reply";
}
const gap = ({ q }) => !!run && (JSON.parse(run.questions[q.id].text).gaps ?? []).length > 0;
const labelled = ({ q }) => !!run && (JSON.parse(run.questions[q.id].text).questions[0].candidates ?? []).length > 0;
const bad = rows.filter((r) => ["invented", "wrong"].includes(r.g));

const memory = `.cache/fresh1/answers/memory--${answers.model.replace(/[:/]/g, "-")}.json`;
const known = existsSync(memory) ? JSON.parse(readFileSync(memory, "utf8")) : {};
if (args.includes("--memory")) for (const { q } of bad) {
  if (known[q.id] !== undefined) continue;
  const res = await fetch("http://127.0.0.1:11434/api/chat", { method: "POST", body: JSON.stringify({ model: answers.model, stream: false, think: "low", options: { temperature: 0, seed: 1, num_ctx: 24576, num_predict: 1500 }, messages: [{ role: "user", content: `Answer from your own knowledge with the shortest complete answer, or "unknown".\n\nQuestion: ${q.q}` }] }) });
  known[q.id] = (await res.json()).message?.content ?? "";
  writeFileSync(memory, JSON.stringify(known));
}

const table = (title, list, f) => {
  const n = {};
  for (const r of list) n[f(r)] = (n[f(r)] ?? 0) + 1;
  console.log(`  ${title}: ${Object.entries(n).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(" · ") || "none"}`);
};
console.log(`${name}: ${rows.length} answers`);
for (const g of ["invented", "wrong"]) {
  const list = bad.filter((r) => r.g === g);
  console.log(` ${g === "invented" ? "answered though not stated" : "wrong although stated"}: ${list.length}`);
  table("answer's words come from", list, origin);
  if (run) table("the reply itself said", list, (r) => (labelled(r) ? "candidate" : "no candidate") + (gap(r) ? ", gap reported" : ", no gap"));
  table("same as the model's own answer without material", list, (r) => known[r.q.id] === undefined ? "not asked" : has(known[r.q.id], r.a.answer) || has(r.a.answer, known[r.q.id]) ? "yes" : "no");
}
// How the model treats each kind of reply, over every unanswerable question.
if (run) for (const [t, f] of [["with a candidate", (r) => labelled(r)], ["without a candidate, gap reported", (r) => !labelled(r) && gap(r)], ["without a candidate, no gap", (r) => !labelled(r) && !gap(r)]]) {
  const list = rows.filter((r) => ["invented", "open"].includes(r.g) && f(r));
  console.log(` unanswerable, ${t}: ${list.filter((r) => r.g === "invented").length} of ${list.length} answered`);
}
// Automatic grades that a reader should check: every wrong or invented one, and each "right" one that is not the exact answer.
const unsure = rows.filter((r) => ["wrong", "invented"].includes(r.g) || (r.g === "right" && !r.q.answers.some((x) => plain(x) === plain(r.a.answer))));
console.log(` exact matches ${rows.filter((r) => r.g === "right").length - unsure.filter((r) => r.g === "right").length} · to read: ${unsure.filter((r) => r.g === "right").length} right, ${unsure.filter((r) => r.g === "wrong").length} wrong, ${unsure.filter((r) => r.g === "invented").length} invented`);
mkdirSync(".cache/fresh1/review", { recursive: true });
const around = (r) => r.d.paras.filter((_, i) => r.q.gold.includes(i)).join(" ¶ ").slice(0, 1500);
writeFileSync(`.cache/fresh1/review/${name}.json`, JSON.stringify(unsure.map((r) => ({ id: r.q.id, kind: r.d.kind, grade: r.g, question: r.q.q, accepted: r.q.answers, given: r.a.answer, quote: r.a.quote, origin: r.g === "right" ? undefined : origin(r), paragraph: around(r) })), null, 1));
if (args.includes("--verdicts")) {
  const read = JSON.parse(readFileSync(flag("--verdicts"), "utf8"));
  for (const g of ["right", "wrong", "invented"]) table(`graded ${g}, reader says`, unsure.filter((r) => r.g === g), (r) => read[r.q.id] ?? "not read");
}
