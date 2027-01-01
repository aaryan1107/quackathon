// What earlier research found, kept as a graph: question -> quote -> page -> site. A saved passage is
// evidence to rank again, never an answer by itself. Everything read back is untrusted, like any page.
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { projectDir, redactUrl } from "./cache.js";
import { isPublicHost } from "./direct.js";
import { givesOrders } from "./evidence.js";
import { readOrders } from "./orders.js";
import { neo4j, neo4jEnabled } from "./neo4j.js";
import { sameQuestion } from "./rewording.js";
import { countTokens, hash, sliceId, type SliceKind } from "./slices.js";
import { isRevoked, readJson, writeJson } from "./snapshots.js";
import type { Doc, DocSlice, Segment } from "./sources.js";

export type Stability = "stable" | "may_change";
export interface SavedQuote {
  text: string;
  url: string;
  title: string;
  readAt: string;
  publishedAt: string | null;
  version: string | null;
  /** The section or table the quote stands in, so its conditions come back with it. For speech, each line with its moment. */
  passage: { kind: SliceKind; title: string; path: string[]; text: string; segments?: Segment[] };
  /** Said in a recording, and heard by a machine. Captions can mishear, so this goes wherever the quote goes. */
  spoken?: true;
  /** Where in the recording the quote starts, in seconds. */
  start?: number;
}
export interface Fact {
  key: string;
  /** The task that saved it. Deleting that task deletes this. */
  task: string;
  query: string;
  question: string;
  version: string | null;
  stability: Stability;
  topics: string[];
  quotes: SavedQuote[];
}

// ------------------------------------------------------------------------------------ what may be saved

const LIVE =
  /\b(latest|newest|new(?! (york|zealand|delhi|jersey|orleans|mexico|england))|current(ly)?|now|nowadays|today('s)?|tonight|yesterday|tomorrow|recent(ly)?|upcoming|next(?!\.js)|last|this (week|month|year|quarter|season)|so far|still|yet|ago|live|breaking|trending|news|headlines?|weather|forecasts?|scores?|standings|stocks?|shares?|pric(e|es|ed|ing)|costs?|fees?|charges?|fares?|how much|cheap(er|est)?|deals?|discounts?|exchange rates?|interest rates?|in stock|status|outages?)\b/i;
const ONE_TIME =
  /^(when|in (what|which) year|what year|where|who)\b.*\b(born|die[ds]?|founded|established|invented|discovered|signed|published|released|launched|introduced|created|formed|built|completed|wrote|written|composed|painted|designed|directed|patented|proved|abolished|assassinated|killed|sank|sunk)\b/i;
/** "When did it sink". Without "did" many of these are things: a form, a design, a release. */
const DID = /^(when|in (what|which) year|what year|where|who)\b.*\bdid\b.*\b(found|establish|invent|discover|sign|publish|release|launch|introduce|create|form|build|complete|write|compose|paint|design|direct|patent|prove|abolish|assassinate|kill|sink)\b/i;
const UNNUMBERED_RELEASE = /\b(versions?|releases?|updates?|editions?|seasons?|episodes?|models?)\b(?!\s*v?\d)/i;
const DEFINITION = /^(what does .+ (mean|stand for)|define .+|what is (an?|the (meaning|definition) of) .+)$/i;
const SETTING = /\b(limits?|quotas?|max(imum)?|min(imum)?|rates?|plans?|polic(y|ies)|rules?|defaults?|sizes?|numbers?|ages?|salar(y|ies)|requirements?|deadlines?|hours|duration)\b/i;
const pastYears = (text: string) =>
  [...text.matchAll(/\b(1\d{3}|20\d\d)\b/g)].map((m) => Number(m[1])).filter((y) => y < new Date().getUTCFullYear());

/** Changes from hour to hour, or asks about the present. Never saved, never looked up. */
export const isLive = (...text: string[]) => text.some((t) => LIVE.test(t));

/** Anything not clearly fixed counts as changeable: a wrong guess then costs a page read, not a wrong answer. */
export function stabilityOf(question: string, version: string | null, quotes: Array<Pick<SavedQuote, "text" | "version">>): Stability {
  const asked = question.trim().replace(/[?.!\s]+$/, "");
  if (!quotes.length || quotes.some((q) => LIVE.test(q.text))) return "may_change";
  if (version?.includes(".") && quotes.every((q) => q.version === version)) return "stable";
  const past = pastYears(asked).length > 0 && /\b(did|was|were)\b/i.test(asked);
  const event = (ONE_TIME.test(asked) || DID.test(asked)) && !/\b(is|are|will|do|does)\b/i.test(asked) && !UNNUMBERED_RELEASE.test(asked) && (!/^(when|in|what)\b/i.test(asked) || pastYears(quotes[0].text).length > 0);
  return past || event || (DEFINITION.test(asked) && !SETTING.test(asked)) ? "stable" : "may_change";
}

// ------------------------------------------------------------------------------------------------- match

/** Same words in the same order. Only wording that cannot change the meaning is dropped. */
const normal = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\b(what|who|where|when|how)'s\b/g, "$1 is")
    .split(/\s+/)
    .map((w) => w.replace(/^["'“(]+|["'”)?!.,;:]+$/gu, ""))
    .filter(Boolean)
    .join(" ")
    .replace(/^(please )?((can|could) you )?(please )?(tell me )?/, "")
    .replace(/ please$/, "")
    .replace(/(^| )the(?= )/g, "") // "a" stays: hepatitis A is not hepatitis
    .trim();
export const factKey = (query: string, question: string, version: string | null) =>
  hash(JSON.stringify([normal(query), normal(question), version])).slice(0, 32);

const ASKING = /^(what|which|who|whose|whom|when|where|why|how|is|are|was|were|do|does|did|can|could|has|have|had|will|would|should|in|on|at|the|a|an|i|please|tell|give|find|list|name|define|explain|describe|show)$/i;
/** Names written in the question, whole: "Meridian Bridge", not every bridge. Title Case text names nothing in particular. */
export function topicsOf(...texts: string[]): string[] {
  const names = texts.flatMap((text) => {
    const all = text.match(/\p{L}+/gu) ?? [];
    const capital = all.filter((w) => /^\p{Lu}/u.test(w)).length;
    if (all.length > 3 && capital > all.length * 0.7) return [];
    return [...text.matchAll(/\p{Lu}[\p{L}\d'’.+#-]*(?:\s+(?:\p{Lu}[\p{L}\d'’.+#-]*|\d[\d.]*))*/gu)].flatMap((m) => {
      const words = m[0].replace(/['’]s\b/g, "").replace(/[.'’-]+$/, "").split(/\s+/);
      while (words.length && ASKING.test(words[0])) words.shift();
      // One capital at the start of a sentence is only spelling.
      const opens = words.length === 1 && /(^|[.?!:]\s*)$/.test(text.slice(0, m.index)) && m[0].split(/\s+/).length === 1;
      return words.length && !opens ? [words.join(" ").slice(0, 100)] : [];
    });
  });
  return [...new Map(names.map((n) => [n.toLowerCase(), n])).values()].slice(0, 5);
}

// ------------------------------------------------------------------------------------- to and from pages

interface Finished {
  id: string;
  query: string;
  version: string | null;
  docs: Array<Doc | null>;
  registry: Record<string, { doc: number; slice: string; quote: string; start?: number }>;
}
interface Shown {
  questions: Array<{ id: string; text: string; candidates: string[]; qualifiers?: string[] }>;
  gaps: Array<{ question?: string }>;
  conflicts?: Array<{ question: string }>;
}

export const publicUrl = (url: string) => {
  const u = URL.parse(url);
  return !!u && /^https?:$/.test(u.protocol) && !u.username && !u.password && isPublicHost(u.hostname) && redactUrl(url) === url;
};
const PASSAGE_CHARS = 20_000;

const isMarked = (text: string, around: string[]) => {
  const { orders, suspects } = readOrders(text, around.join("\n"));
  return orders.length + suspects.length > 0;
};

/** The questions a finished task answered from complete public pages. */
export function factsFrom(state: Finished, map: Shown): Fact[] {
  return map.questions.flatMap((q): Fact[] => {
    if (!q.candidates.length || isLive(state.query, q.text)) return [];
    if (map.gaps.some((g) => g.question === q.id) || map.conflicts?.some((c) => c.question === q.id)) return [];
    const topics = topicsOf(state.query, q.text);
    const quotes: SavedQuote[] = [];
    for (const id of new Set([...q.candidates, ...(q.qualifiers ?? [])])) {
      const entry = state.registry[id];
      const doc = state.docs[entry.doc];
      const slice = doc?.slices.find((s) => s.id === entry.slice);
      // All of what was shown, or nothing: half the evidence could give a different answer.
      if (!doc || !slice || !["direct", "produck", "snapshot"].includes(doc.via) || doc.partial || doc.stale || doc.live) return [];
      const spoken = doc.kind === "timed_transcript" && !!slice.segments && entry.start !== undefined;
      if (!(spoken || (["page", "structured"].includes(doc.kind) && !slice.segments)) || slice.text.length > PASSAGE_CHARS || !publicUrl(doc.url)) return [];
      if ([entry.quote, doc.title, slice.title, ...slice.path, ...slice.text.split("\n")].some(givesOrders)) return [];
      // Nor anything that only might be an order: a saved quote comes back without the page around it.
      if (isMarked(slice.text, [doc.title, ...slice.path])) return [];
      // No search led to a page that was only recalled, so it must at least mention what the question names.
      // Without this, "when was the school formed?" kept a line from a saved page about geology.
      const about = [doc.title, ...slice.path, slice.text].join("\n").toLowerCase();
      if (doc.via === "snapshot" && !topics.some((t) => about.includes(t.toLowerCase()))) return [];
      quotes.push({
        text: entry.quote, url: doc.url, title: doc.title, readAt: doc.fetchedAt, publishedAt: doc.publishedAt, version: doc.version,
        passage: { kind: slice.kind, title: slice.title, path: slice.path, text: slice.text, ...(spoken ? { segments: slice.segments } : {}) },
        ...(spoken ? { spoken, start: entry.start } : {}),
      });
    }
    const stability = stabilityOf(q.text, state.version, quotes.slice(0, q.candidates.length));
    // A recording cannot be checked again for free, so only what stays true is kept from one.
    if (stability !== "stable" && quotes.some((s) => s.spoken)) return [];
    return [{ key: factKey(state.query, q.text, state.version), task: state.id, query: state.query, question: q.text, version: state.version, stability, topics, quotes }];
  });
}

const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isMoment = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** The lines of a recording and the passage must be the same words, or a moment could be given to something never said there. */
const soundTrack = ({ spoken, start, passage: p }: SavedQuote) =>
  spoken === undefined ? p.segments === undefined && start === undefined
  : spoken === true && isMoment(start) && Array.isArray(p.segments) && p.segments.every((s) => isText(s?.text, 5000) && isMoment(s.start) && isMoment(s.end)) &&
    p.segments.map((s) => s.text).join("\n") === p.text && p.segments.some((s) => s.start === start);
const isDate = (v: unknown) => isText(v, 40) && Number.isFinite(Date.parse(v));
/** A record is only as good as whatever last wrote it, so nothing is taken on trust. */
export function validFact(value: unknown): Fact | null {
  const f = value as Fact;
  if (!f || typeof f !== "object" || !isText(f.query, 1000) || !isText(f.question, 1000) || !isText(f.task, 64)) return null;
  if (!(f.version === null || isText(f.version, 40)) || !["stable", "may_change"].includes(f.stability)) return null;
  if (f.key !== factKey(f.query, f.question, f.version) || isLive(f.query, f.question)) return null;
  if (!Array.isArray(f.topics) || !f.topics.every((t) => isText(t, 100) && !givesOrders(t))) return null;
  if (!Array.isArray(f.quotes) || !f.quotes.length || f.quotes.length > 20) return null;
  const sound = f.quotes.every((q) => {
    const p = q?.passage;
    return (
      isText(q?.text, 5000) && q.text.length > 0 && isText(q.url, 2048) && publicUrl(q.url) && isText(q.title, 300) && isDate(q.readAt) &&
      (q.publishedAt === null || isDate(q.publishedAt)) && (q.version === null || isText(q.version, 40)) &&
      !!p && ["section", "table", "figure"].includes(p.kind) && isText(p.title, 1000) && isText(p.text, PASSAGE_CHARS) && p.text.includes(q.text) &&
      Array.isArray(p.path) && p.path.every((s) => isText(s, 1000)) && soundTrack(q) &&
      ![q.title, p.title, ...p.path, ...p.text.split("\n")].some(givesOrders) && !isMarked(p.text, [q.title, ...p.path])
    );
  });
  return sound && (f.stability === "stable" || !f.quotes.some((q) => q.spoken)) ? f : null;
}

/** The saved passages, one document per page, ready to be ranked like any other. */
export function docsOf(fact: Fact): Doc[] {
  return [...new Set(fact.quotes.map((q) => q.url))].map((url) => {
    const quotes = fact.quotes.filter((q) => q.url === url);
    const passages = [...new Map(quotes.map((q) => [q.passage.text, q.passage])).values()];
    const slices = passages.map((p): DocSlice => ({ ...p, id: sliceId(p.kind, p.text), tokens: countTokens(p.text), chrome: false }));
    const [{ title, readAt, publishedAt, version, spoken }] = quotes;
    return {
      url, title, kind: spoken ? "timed_transcript" : "page", via: "graph", publishedAt, fetchedAt: readAt, version, partial: false, slices, media: [], next: null,
      tokens: slices.reduce((n, s) => n + s.tokens, 0), contentHash: hash(slices.map((s) => s.text).join("\n")), hiddenInstructions: 0,
    };
  });
}

// ------------------------------------------------------------------------------------------------- store

const folder = (ns: string) => path.join(projectDir(ns), "facts");
const file = (ns: string, key: string) => path.join(folder(ns), `${key}.json`);

/** Neo4j first when it is set up, then the local file. */
export async function recall(ns: string, key: string, timeoutMs = 1500): Promise<Fact | null> {
  const [saved] = neo4jEnabled() ? await neo4j.get(ns, key, timeoutMs).catch(() => []) : [];
  const fact = validFact(saved) ?? validFact(await readJson(file(ns, key)));
  return fact?.key === key && !fact.quotes.some((q) => isRevoked(q.url)) ? fact : null;
}

/** The newest fact saved for the same question in other words. Only for a question that has none of its own. */
export function reworded(facts: Fact[], query: string, question: string, version: string | null): Fact | null {
  const same = facts.filter((f) => f.version === version && !f.quotes.some((q) => isRevoked(q.url)) && sameQuestion(f, { query, question }, f.quotes));
  const age = (f: Fact) => Math.min(...f.quotes.map((q) => Date.parse(q.readAt)));
  return same.sort((a, b) => age(b) - age(a))[0] ?? null;
}

export async function remember(ns: string, fact: Fact): Promise<void> {
  if (!validFact(fact)) return;
  await writeJson(file(ns, fact.key), fact);
  if (neo4jEnabled()) await neo4j.put(ns, fact).catch(() => {}); // the file already has it
}

export async function allFacts(ns: string): Promise<Fact[]> {
  const names = (await readdir(folder(ns)).catch(() => [])).filter((f) => f.endsWith(".json"));
  const local = await Promise.all(names.map((f) => readJson(path.join(folder(ns), f))));
  const shared = neo4jEnabled() ? await neo4j.all(ns).catch(() => []) : [];
  const facts = [...shared, ...local].map(validFact).filter((f) => f !== null);
  return [...new Map(facts.map((f) => [f.key, f])).values()];
}

/** Throws when Neo4j is set up but cannot be reached, so a deletion is never reported that did not happen. */
export async function forget(ns: string, task: string): Promise<void> {
  if (neo4jEnabled())
    await neo4j.forget(ns, task).catch(() => {
      throw Object.assign(new Error("Neo4j is not reachable, so nothing was deleted. Start it and try again."), { status: 503 });
    });
  for (const name of await readdir(folder(ns)).catch(() => [])) {
    const at = path.join(folder(ns), name);
    if ((await readJson<Fact>(at))?.task === task) await rm(at, { force: true });
  }
}
