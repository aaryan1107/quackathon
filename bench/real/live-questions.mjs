// Picks one answerable and one unanswerable question for each of the first 12 held-out articles whose answer is still
// on today's Wikipedia page, and saves those pages. Run train_data.py first.
//   node bench/real/live-questions.mjs [folder] [folder of a set already used, whose articles are skipped]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../../.cache/tune/", import.meta.url));
const [folder = "live", usedFolder] = process.argv.slice(2);
mkdirSync(`${dir}${folder}`, { recursive: true });
const used = new Set(usedFolder ? JSON.parse(readFileSync(`${dir}${usedFolder}/questions.json`, "utf8")).map((q) => q.title) : []);
const plain = (s) => s.toLowerCase().replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const keys = (q) => q.split(/\W+/).filter((w) => w.length > 4).map((w) => w.toLowerCase());
const chosen = [];
for (const p of JSON.parse(readFileSync(`${dir}wiki-sealed.json`, "utf8"))) {
  if (chosen.length === 24) break;
  if (used.has(p.title)) continue;
  const slug = encodeURIComponent(p.title.replaceAll(" ", "_"));
  const [url, file] = [`https://en.wikipedia.org/wiki/${slug}`, `${dir}${folder}/${slug}.html`];
  if (!existsSync(file)) {
    const res = await fetch(url, { headers: { "user-agent": "research-benchmark/1.0" } });
    if (!res.ok) continue;
    writeFileSync(file, await res.text());
    await new Promise((r) => setTimeout(r, 700));
  }
  const page = plain(readFileSync(file, "utf8").replace(/<(script|style)[\s\S]*?<\/\1>/g, " "));
  const there = (q) => q.answers.some((a) => a.length > 3 && page.includes(plain(a))) && keys(q.q).filter((w) => page.includes(w)).length >= keys(q.q).length * 0.7;
  const yes = p.qs.find((q) => q.answers.length && there(q));
  if (yes) for (const q of [yes, p.qs.find((x) => !x.answers.length)]) chosen.push({ title: p.title, url, file, q: q.q, answers: q.answers });
}
writeFileSync(`${dir}${folder}/questions.json`, JSON.stringify(chosen, null, 1));
console.log(`${chosen.length} questions`);
