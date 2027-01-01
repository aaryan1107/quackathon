// Scores saved replies against the locked keys. Definitions were posted before the first scored run.
//   node bench/fresh/score.mjs LABEL [--set FILE] [--json]
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const flag = (name, other) => (args.includes(name) ? args[args.indexOf(name) + 1] : other);
const { docs, pairs } = JSON.parse(readFileSync(flag("--set", ".cache/fresh1/set.json"), "utf8"));
const run = JSON.parse(readFileSync(`.cache/fresh1/runs/${args[0]}.json`, "utf8"));
const plain = (s) => s.toLowerCase().replace(/[|*`#>]/g, " ").replace(/\s+/g, " ").trim();
const share = (a, b) => `${a}/${b}`;
const at = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(p * list.length))] ?? 0;

function score(kinds) {
  const n = { answerable: 0, recall: 0, reach: 0, unanswerable: 0, falseCandidate: 0, borrowed: 0, borrowedFalse: 0, candidates: 0, supported: 0, loose: 0, quotes: 0, verbatim: 0, opened: 0, failed: [], read: 0, searched: 0, says: {}, tokens: [], ms: [] };
  for (const d of docs) {
    if (!kinds.includes(d.kind)) continue;
    const page = plain(d.content);
    for (const q of d.qs) {
      const r = run.questions[q.id];
      n[q.answers.length ? "answerable" : "unanswerable"]++;
      if (!r || r.failed) { n.failed.push(q.id); continue; }
      n.tokens.push(r.tokens);
      n.ms.push(r.ms);
      const map = JSON.parse(r.text);
      n.read += +(map.usage?.read === true);
      n.searched += +(map.usage?.ranking === "hybrid");
      const label = map.questions?.[0]?.answer;
      if (label) { const side = (n.says[q.answers.length ? "answerable" : "unanswerable"] ??= {}); side[label] = (side[label] ?? 0) + 1; }
      const evidence = map.evidence ?? [], ids = new Set(map.questions?.[0]?.candidates ?? []);
      const gold = q.gold.map((i) => plain(d.paras[i]));
      const says = (t) => !!t && q.answers.some((a) => plain(t).includes(plain(a)));
      const states = (t) => says(t) && gold.some((g) => g.includes(plain(t)));
      const picked = evidence.filter((e) => ids.has(e.id));
      n.candidates += picked.length;
      n.supported += picked.filter((e) => states(e.quote)).length;
      n.loose += picked.filter((e) => says(e.quote)).length;
      for (const e of evidence) {
        n.quotes++;
        n.verbatim += +page.includes(plain(e.quote));
        const back = r.opened.find((o) => o.id === e.id);
        n.opened += +(!!back && !back.failed && Object.values(JSON.parse(back.text)).some((v) => typeof v === "string" && plain(v).includes(plain(e.quote))));
      }
      if (q.answers.length) {
        n.recall += +picked.some((e) => states(e.quote));
        n.reach += +evidence.some((e) => [e.quote, e.before, e.after].some(states));
      } else {
        n.falseCandidate += +(picked.length > 0);
        // Borrowed from another paper, and not checked by an annotator. Counted in the total and also on their own.
        if (q.borrowed) n.borrowed++, (n.borrowedFalse += +(picked.length > 0));
      }
    }
  }
  return n;
}
function claims(source) {
  const n = { true: 0, recognised: 0, wrong: 0, falselySupported: 0, partly: 0, contradicted: 0, refuted: 0, reading: {}, failed: 0, ms: [], tokens: [] };
  for (const p of pairs) {
    if (source && p.source !== source) continue;
    const r = run.pairs[p.id];
    if (!r || r.failed) { n.failed++; continue; }
    // Verify splits a claim of several sentences and judges each part. A claim passes only when every part does.
    const parts = JSON.parse(r.text).verdicts, first = parts[0], every = parts.every((x) => x.verdict === first.verdict);
    const v = every ? first.verdict : parts.some((x) => x.verdict === "CONTRADICTED") ? "CONTRADICTED" : parts.some((x) => /SUPPORTED/.test(x.verdict)) ? "PARTIALLY_SUPPORTED" : "INSUFFICIENT_EVIDENCE";
    // An experimental second opinion that some versions add. It never changes the verdict, so it is counted on its own.
    const says = first.reading?.relation ?? "none", seen = (n.reading[p.label] ??= {});
    seen[says] = (seen[says] ?? 0) + 1;
    n.refuted += +(p.label === "refuted");
    n.ms.push(r.ms), n.tokens.push(r.tokens);
    if (p.label === "same") n.true++, (n.recognised += +(v === "SUPPORTED"));
    else n.wrong++, (n.falselySupported += +(v === "SUPPORTED")), (n.partly += +(v === "PARTIALLY_SUPPORTED")), (n.contradicted += +(v === "CONTRADICTED"));
  }
  return n;
}
const mean = (l) => Math.round(l.reduce((a, b) => a + b, 0) / (l.length || 1));
console.log(`${run.label}: ${run.commit}${run.dirty ? " with uncommitted changes" : ""}, ${run.neural ? "local models on" : "words only"}, peak server memory ${run.peakMB} MB`);
const kinds = !Object.keys(run.questions).length ? [] : [...new Set(docs.map((d) => d.kind))];
for (const k of kinds.length > 1 ? [kinds, ...kinds.map((x) => [x])] : kinds.map((x) => [x])) {
  const n = score(k);
  console.log(`[${k.join(" + ")}] candidate recall ${share(n.recall, n.answerable)} · reach ${share(n.reach, n.answerable)} · false candidates ${share(n.falseCandidate, n.unanswerable)}${n.borrowed ? ` (annotated ${share(n.falseCandidate - n.borrowedFalse, n.unanswerable - n.borrowed)}, borrowed ${share(n.borrowedFalse, n.borrowed)})` : ""} · precision ${share(n.supported, n.candidates)} (answer text anywhere ${n.loose}) · verbatim ${share(n.verbatim, n.quotes)} · reopened ${share(n.opened, n.quotes)} · failed ${n.failed.length}${run.neural ? ` · readers ran ${share(n.read, n.answerable + n.unanswerable)} · search ran ${share(n.searched, n.answerable + n.unanswerable)}` : ""} · tokens ${mean(n.tokens)} · ms p50 ${at(n.ms, 0.5).toFixed(0)} p95 ${at(n.ms, 0.95).toFixed(0)}`);
  if (Object.keys(n.says).length) console.log(`    labels: ${Object.entries(n.says).map(([k, v]) => `${k} ${Object.entries(v).map(([a, b]) => `${a} ${b}`).join(", ")}`).join(" · ")}`);
}
if (Object.keys(run.pairs).length) for (const s of ["", ...new Set(pairs.map((p) => p.source))]) {
  const n = claims(s);
  console.log(`[${s || "all pairs"}] recognised ${share(n.recognised, n.true)} · falsely supported ${share(n.falselySupported, n.wrong)} · partly ${n.partly} · contradicted ${n.contradicted} · failed ${n.failed} · tokens ${mean(n.tokens)} · ms p50 ${at(n.ms, 0.5).toFixed(1)}`);
  if (Object.values(n.reading).some((x) => Object.keys(x).some((k) => k !== "none"))) console.log(`    wording check only: ${Object.entries(n.reading).map(([k, v]) => `${k} pairs ${Object.entries(v).map(([a, b]) => `${a} ${b}`).join(", ")}`).join(" · ")}`);
}
