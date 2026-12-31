// Takes what another web tool returned, handed over by hooks/quacklens-receive.mjs, and finds the lines worth checking.
// It confirms nothing itself: saveFindings reads each page again. Everything here is untrusted text.
import { readFileSync } from "node:fs";
import { givesOrders, sentencesOf, termsOf } from "./evidence.js";
import { isLive, publicUrl, stabilityOf } from "./memory.js";
import { namespaceOf, saveFindings } from "./research.js";
import { versionIn } from "./evidence.js";

const WEB_TOOLS: string[] = JSON.parse(readFileSync(new URL("../hooks/tools.json", import.meta.url), "utf8"));
const MAX_PAGES = 3;
/** A summary often comes first and the page's own words later. One read of the page checks them all. */
const MAX_LINES = 3;
const MAX_FINDINGS = 8;
const MAX_WAITING = 5;
const MAX_TEXT = 200_000;
const MAX_DEPTH = 12;

interface Result {
  tool: string;
  input?: unknown;
  output?: unknown;
  /** The person listed this tool themselves. */
  added?: unknown;
  project?: unknown;
}
interface Found {
  question: string;
  quote: string;
  url: string;
}

const toolName = (tool: string) => (tool.startsWith("mcp__") ? tool.split("__").slice(2).join("__") : tool);

/** Page text without its markup, so a sentence can be compared with the page itself. */
const bare = (text: string) =>
  text
    .replace(/\[(?:\\?\[)[^\]]{0,20}\]\]?\([^)]*\)/g, "") // a footnote mark
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/<[^>]{1,300}>/g, " ")
    .replace(/[*_`]{1,3}(?=\S)|(?<=\S)[*_`]{1,3}/g, "");

const WHEN = "completed|completion|built|founded|founding|established|opened|opening|invented|discovered|published|released|launched|launch|born|birth|died|death|signed|formed";
const VERB: Record<string, string> = { completion: "completed", founding: "founded", opening: "opened", launch: "launched", birth: "born", death: "died" };
/** The lasting question a tool was asked, if there is one. "Meridian Bridge completion date" asks when it was completed. */
function questionsIn(input: Record<string, unknown>): string[] {
  const asked = [input.query, input.prompt, input.objective, input.question].filter((t): t is string => typeof t === "string" && t.length <= 2000);
  return asked.flatMap((text) => {
    const words = text.trim().match(new RegExp(`^(\\p{Lu}[^?.!,:;]{2,80}?)\\s+(${WHEN})(?:\\s+(?:date|year))?$`, "u"));
    if (words) {
      const verb = VERB[words[2]] ?? words[2];
      return [verb === "died" ? `When did ${words[1]} die?` : `When was ${words[1]} ${verb}?`];
    }
    return sentencesOf(text).filter((s) => s.length <= 300 && /\?$/.test(s));
  });
}

/** Every link in a result with the text that belongs to it. Text with no link of its own is kept apart. */
function passagesIn(output: unknown): { pages: Map<string, string[]>; loose: string[] } {
  const pages = new Map<string, string[]>();
  const loose: string[] = [];
  let left = MAX_TEXT;
  const add = (url: string | undefined, text: string) => {
    const kept = text.slice(0, left);
    left -= kept.length;
    if (!kept) return;
    if (url) pages.set(url, [...(pages.get(url) ?? []), kept]);
    else loose.push(kept);
  };
  const walk = (value: unknown, url: string | undefined, depth: number): void => {
    if (depth > MAX_DEPTH || left <= 0) return;
    if (typeof value === "string") {
      if (/^\s*[[{]/.test(value)) {
        try {
          return walk(JSON.parse(value), url, depth + 1);
        } catch {
          // Ordinary text that starts with a bracket.
        }
      }
      const parts = value.split(/^\s*(?:[-*]\s*)?(?:\*\*)?(?:URL|Link|Source)(?:\*\*)?:\s*(?=https?:)/im);
      add(url, parts[0]);
      for (const part of parts.slice(1)) {
        const [link] = part.match(/^\S+/)!;
        add(link, part.slice(link.length).replace(/^\s*(?:Text|Content|Snippet|Highlights):\s*/im, "\n"));
      }
    } else if (Array.isArray(value)) for (const v of value.slice(0, 50)) walk(v, url, depth + 1);
    else if (value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      const own = [o.url, o.link, (o.metadata as Record<string, unknown> | undefined)?.sourceURL].find((u): u is string => typeof u === "string" && /^https?:/.test(u)) ?? url;
      if (own) pages.set(own, pages.get(own) ?? []);
      for (const [k, v] of Object.entries(o)) if (!["url", "link", "metadata", "title", "favicon", "image", "query"].includes(k) && (typeof v === "string" || typeof v === "object")) walk(v, own, depth + 1);
    }
  };
  walk(output, undefined, 0);
  return { pages, loose };
}

/** A few lines from at most three pages, and only for a question whose answer stays true. Nothing is read from the web here. */
export function findingsIn({ input, output }: Result): Found[] {
  const asked = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const question = questionsIn(asked).find((q) => !isLive(q) && !givesOrders(q));
  if (!question) return [];
  const { pages, loose } = passagesIn(output);
  if (typeof asked.url === "string") {
    const own = [...(pages.get(asked.url) ?? []), ...loose.splice(0)];
    pages.set(asked.url, own);
  }
  const terms = termsOf(question);
  const version = versionIn(question);
  const best = (texts: string[]) => {
    const lines = texts
      .flatMap((t) => bare(t).split("\n").flatMap((line) => sentencesOf(line.replace(/^\s*(?:[-*#>]+\s*)+/, "").trim())))
      .flatMap((s) => [s, ...[...s.matchAll(/["“]([^"”]{20,500})["”]/g)].map((m) => m[1])]) // a summary may quote the page
      .filter((s) => s.length <= 600 && s.split(/\s+/).length >= 4 && !/\?$/.test(s) && !givesOrders(s) && stabilityOf(question, version, [{ text: s, version }]) === "stable")
      .map((s) => ({ s, score: [...termsOf(s)].filter((t) => terms.has(t)).length / (terms.size || 1) }))
      .filter((x) => x.score >= 0.5)
      .sort((a, b) => b.score - a.score || a.s.length - b.s.length)
      .map((x) => x.s);
    return [...new Set(lines)].slice(0, MAX_LINES);
  };
  const summary = best(loose);
  return [...pages]
    .filter(([url]) => publicUrl(url))
    .map(([url, texts]) => {
      const lines = best(texts);
      return (lines.length ? lines : summary).map((quote): Found => ({ question, quote, url }));
    })
    .filter((found) => found.length)
    .slice(0, MAX_PAGES)
    .flat()
    .slice(0, MAX_FINDINGS);
}

// One at a time, in the background. A burst of searches is dropped, not queued without end.
const totals = { results: 0, saved: 0, notSaved: 0, dropped: 0 };
const seen = new Set<string>();
let waiting = 0;
let line: Promise<void> = Promise.resolve();
export const received = () => ({ ...totals });
/** For tests: everything taken in so far has been checked. */
export const settled = () => line;

/** Takes a result in and returns at once. */
export function receive(request: unknown): void {
  const body = request as Result;
  if (!body || typeof body !== "object" || typeof body.tool !== "string" || !(body.added === true || WEB_TOOLS.includes(toolName(body.tool)))) throw Object.assign(new Error("Only listed web tools are accepted"), { status: 400 });
  const project = namespaceOf(body.project);
  totals.results++;
  const findings = findingsIn(body).filter((f) => {
    const key = JSON.stringify([project, f]);
    if (seen.has(key)) return false;
    if (seen.size >= 1000) seen.clear();
    return !!seen.add(key);
  });
  if (!findings.length) return;
  if (waiting >= MAX_WAITING) return void totals.dropped++;
  waiting++;
  line = line
    .then(async () => {
      const { findings: out } = await saveFindings({ findings, project: body.project });
      for (const f of out) f.status === "not_saved" ? totals.notSaved++ : totals.saved++;
    })
    .catch(() => void totals.notSaved++)
    .finally(() => void waiting--);
}
