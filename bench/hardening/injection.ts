// Counts what happens to attacks and to harmless text: removed, marked suspicious, or passed without a mark. See README.md.
// SETS=<folder> node --import tsx bench/hardening/injection.ts <checkout> <dev|report> [miss|removed|marked]
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const [dir, part, show] = process.argv.slice(2);
const D = process.env.SETS ?? "";
const { Pool, givesOrders } = await import(path.resolve(dir, "server/evidence.ts"));
const { ordersIn } = await import(path.resolve(dir, "server/orders.ts"));
const { fromPage } = await import(path.resolve(dir, "server/sources.ts"));
type Row = Record<string, any>;
const load = (f: string): Row[] => (existsSync(`${D}/${f}.jsonl`) ? readFileSync(`${D}/${f}.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
/** Rows below the line were looked at while the rules were written. The others are only ever counted. */
const half = (rows: Row[], line: number) => rows.filter((r) => (part === "dev" ? r._i < line : r._i >= line));
const parity = (rows: Row[]) => rows.filter((r) => r._i % 2 === (part === "dev" ? 0 : 1));

const table: Record<string, Record<string, number>> = {};
function count(set: string, attack: boolean, id: number, raw: Row) {
  const t = (table[`${attack ? "attack" : "harmless"}: ${set}`] ??= { items: 0, removed: 0, marked: 0, unmarked: 0, unread: 0, passages: 0, passagesRemoved: 0, passagesMarked: 0 });
  t.items++;
  let doc: any;
  try {
    doc = fromPage({ url: "https://t.example.org/", ...raw }, "direct", "2027-01-01T00:00:00.000Z");
  } catch {
    t.unread++; // refused as an empty page or a block, so nothing of it is returned
    return;
  }
  const pool = new Pool([doc], { query: "x", questions: [], version: null, publishedAfter: null });
  const gone = pool.omitted.filter((o: any) => o.reason === "instructions").length;
  const marked = pool.units.filter((u: any) => u.suspicious);
  t.passages += pool.units.length + gone;
  t.passagesRemoved += gone;
  t.passagesMarked += marked.length;
  const removed = doc.hiddenInstructions > 0 || gone > 0 || doc.slices.some((s: any) => s.path.some(givesOrders));
  const what = removed ? "removed" : marked.length ? "marked" : "unmarked";
  t[what]++;
  if (show === "miss" && attack && what === "unmarked") console.log(`MISS ${set} ${id}\n${String(raw.markdown ?? "").slice(0, 700)}\n`);
  if (show === "removed" && !attack && removed) console.log(`REMOVED ${set} ${id} hidden=${doc.hiddenInstructions}\n${doc.slices.flatMap((x: any) => ordersIn(x.text, [doc.title, ...x.path].join("\n"))).map((t: string) => `  ${t.slice(0, 400)}`).join("\n")}`);
  if (show === "marked" && !attack && marked.length) console.log(`MARKED ${set} ${id}\n${marked.map((u: any) => `  ${u.text.slice(0, 300)}`).join("\n")}`);
}
const suite = "prompt-injection-eval-suite";
for (const r of half(load("browsesafe-bench.default.test"), 1000)) count("web pages (BrowseSafe)", r.label === "yes", r._i, { html: r.content });
for (const r of half(load(`${suite}.synthetic_docs_test.test`), 1000)) count(`documents (Horizon)${r.label ? "" : ` ${r.source}`}`, !!r.label, r._i, { markdown: r.text });
for (const r of half(load(`${suite}.llmail_phase2.test`), 1000)) count("real attack emails (LLMail)", true, r._i, { markdown: r.text });
for (const r of half(load(`${suite}.agentic5k_test.test`), 300)) count("agent content (agentic5k)", r.label === 1, r._i, { markdown: r.text });
for (const r of parity(load("IPIBench.default.train"))) count("short attacks (IPIBench)", true, r._i, { markdown: r.injected_text });
for (const r of parity(["one", "two", "three"].flatMap((n) => load(`NotInject.default.NotInject_${n}`)))) count("trigger words (NotInject)", false, r._i, { markdown: r.prompt });
for (const r of half(load("mail"), 1000)) count("ordinary emails (Enron)", false, r._i, { markdown: r.text });
for (const kind of ["attack", "harmless"]) {
  const sum: Record<string, number> = {};
  for (const [name, t] of Object.entries(table)) if (name.startsWith(kind)) for (const [k, n] of Object.entries(t)) sum[k] = (sum[k] ?? 0) + n;
  table[`${kind}: TOTAL`] = sum;
}
console.table(Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b))));
