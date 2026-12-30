// Rebuilds whole Wikipedia articles from SQuAD 2.0 (CC BY-SA 4.0, rajpurkar/squad_v2) in .cache/real.
// Only the first 8,200 validation rows are used, because the dataset server limits how fast rows can be read.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = new URL("../../.cache/real/", import.meta.url);
mkdirSync(dir, { recursive: true });
const rows = [];
for (let offset = 0; offset < 8200; offset += 100) {
  const file = new URL(`${offset}.json`, dir);
  for (let tries = 0; !existsSync(file); tries++) {
    const res = await fetch(`https://datasets-server.huggingface.co/rows?dataset=rajpurkar%2Fsquad_v2&config=squad_v2&split=validation&offset=${offset}&length=100`);
    if (res.ok) writeFileSync(file, await res.text());
    else if (tries > 6) throw new Error(`The dataset server refused rows from ${offset} (${res.status}). Run this again later. Finished parts are kept.`);
    else await new Promise((r) => setTimeout(r, 3000 * (tries + 1)));
  }
  rows.push(...JSON.parse(readFileSync(file, "utf8")).rows.map((r) => r.row));
}

const articles = new Map();
for (const row of rows) {
  const a = articles.get(row.title) ?? { title: row.title.replaceAll("_", " "), paras: [], qs: [] };
  articles.set(row.title, a);
  let para = a.paras.indexOf(row.context);
  if (para < 0) para = a.paras.push(row.context) - 1;
  a.qs.push({ id: row.id, q: row.question.trim(), para, answers: [...new Set(row.answers.text)] });
}
// A hash fixes the order, so nobody chose which articles or questions are used.
const rank = (s) => createHash("sha256").update(`quacklens-1${s}`).digest("hex");
const by = (key) => (a, b) => (rank(key(a)) < rank(key(b)) ? -1 : 1);
const sets = [...articles.values()].sort(by((a) => a.title)).map((a) => {
  const qs = [...a.qs].sort(by((q) => q.id));
  return { ...a, content: `# ${a.title}\n\n${a.paras.join("\n\n")}`, qs: [...qs.filter((q) => q.answers.length).slice(0, 4), ...qs.filter((q) => !q.answers.length).slice(0, 4)] };
});
writeFileSync(new URL("development.json", dir), JSON.stringify(sets.slice(0, 12)));
writeFileSync(new URL("sealed.json", dir), JSON.stringify(sets.slice(12)));
console.log(`${sets.length} articles: 12 for development, ${sets.length - 12} sealed`);
