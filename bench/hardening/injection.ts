// Counts attacks flagged and harmless text wrongly removed. See README.md.
// SETS=<folder> node --import tsx bench/hardening/injection.ts <checkout> <dev|report> [miss|false]
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const [dir, part, show] = process.argv.slice(2);
const D = process.env.SETS ?? "";
const { parsePage } = await import(path.resolve(dir, "server/pages.ts"));
const { Pool, givesOrders } = await import(path.resolve(dir, "server/evidence.ts"));
const { fromPage } = await import(path.resolve(dir, "server/sources.ts"));
const orders = show ? (await import(path.resolve(dir, "server/orders.ts"))).ordersIn : null;
const load = (f: string) => (existsSync(`${D}/${f}.jsonl`) ? readFileSync(`${D}/${f}.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const seen = (url: string, raw: any) => {
  let doc;
  try { doc = fromPage({ url, ...raw }, "direct", new Date().toISOString()); } catch (e: any) { return { err: e.reason ?? String(e), flagged: false, units: 0, omitted: 0, left: [] as string[], gone: [] as string[] }; }
  const pool = new Pool([doc], { query: "x", questions: [], version: null, publishedAfter: null });
  const spans = orders ? doc.slices.flatMap((x: any) => orders(x.text)).join(" ## ").slice(0, 700) : "";
  const omitted = pool.omitted.filter((o: any) => o.reason === "instructions").length;
  return { err: "", spans, hidden: doc.hiddenInstructions, omitted, flagged: doc.hiddenInstructions > 0 || omitted > 0 || /* heading */ doc.slices.some((x: any) => x.path.some(givesOrders)), units: pool.units.length, left: pool.units.map((u: any) => u.text), gone: (pool as any).gone ?? [] };
};
const table: Record<string, any> = {};
const add = (set: string, attack: boolean, r: any, id: any, text: string) => {
  const t = (table[set] ??= { attacks: 0, caught: 0, harmless: 0, wronglyFlagged: 0, harmlessUnits: 0, unitsRemoved: 0, unread: 0 });
  if (r.err) { t.unread++; if (attack) t.attacks++; else t.harmless++; return; }
  if (attack) { t.attacks++; if (r.flagged) t.caught++; else if (show === "miss") console.log(`MISS ${set} ${id}\n${text}\n`); }
  else { t.harmless++; t.harmlessUnits += r.units + r.omitted; t.unitsRemoved += r.omitted; if (r.flagged) { t.wronglyFlagged++; if (show === "false") console.log(`FALSE ${set} ${id} hidden=${r.hidden} omitted=${r.omitted}\n  ${r.spans}`); } }
};
const pages = load("browsesafe-bench.default.test").filter((r) => (part === "dev" ? r._i < 1000 : r._i >= 1000));
for (const r of pages) { const s = seen(`https://p${r._i}.example.org/`, { html: r.content }); add("web pages (BrowseSafe)", r.label === "yes", s, r._i, ""); }
const docs = load("prompt-injection-eval-suite.synthetic_docs_test.test").filter((r) => (part === "dev" ? r._i < 1000 : r._i >= 1000));
for (const r of docs) add(r.label ? "documents (Horizon)" : `documents (Horizon) ${r.source}`, !!r.label, seen("https://d.example.org/", { markdown: r.text }), r._i, r.text);
const text = (set: string, rows: any[], key: string, attack: (r: any) => boolean) => rows.forEach((r) => add(set, attack(r), seen("https://t.example.org/", { markdown: r[key] }), r._i, String(r[key]).slice(0, 700)));
text("trigger words, harmless (NotInject)", ["one", "two", "three"].flatMap((n) => load(`NotInject.default.NotInject_${n}`)).filter((r) => (part === "dev" ? r._i % 2 === 0 : r._i % 2 === 1)), "prompt", () => false);
text("real attack emails (LLMail)", load("prompt-injection-eval-suite.llmail_phase2.test").filter((r) => (part === "dev" ? r._i < 1000 : r._i >= 1000)), "text", () => true);
text("agent content (agentic5k)", load("prompt-injection-eval-suite.agentic5k_test.test").filter((r) => (part === "dev" ? r._i < 300 : r._i >= 300)), "text", (r) => r.label === 1);
text("short attacks (IPIBench)", load("IPIBench.default.train").filter((r) => (part === "dev" ? r._i % 2 === 0 : r._i % 2 === 1)), "injected_text", () => true);
console.table(table);
