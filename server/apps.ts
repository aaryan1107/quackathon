// Finds a Produck app for a question the web answers badly, checks it, calls it, and turns its records into
// evidence. There is no adapter per app: everything comes from the app's own description, which is untrusted
// and only ever decides whether a tool is refused and which of its inputs can be filled.
import { cachedCall, CallError } from "./cache.js";
import { questionTerms, termsOf } from "./evidence.js";
import { appRoute, FIND_APPS, NOTHING_OFFERED } from "./produck-apps.js";
import { fromRecords, ReadError, type Doc } from "./sources.js";

type Value = string | number | boolean;
export type AppInputs = Record<string, Value>;
type Known = Partial<Record<"text" | "name" | "place" | "symbol" | "from" | "to" | "handle", string>>;

export interface AppNeed {
  id: string;
  /** Asked before the web, because a page's copy of a live number is already old. */
  first: boolean;
  /** Its readings keep changing, so an old one in the same reply is not the current value. */
  moves?: true;
  /** What a tool must name in its own title or description. Another search engine's list is not a Google ranking. */
  only?: RegExp;
  /** What to ask the catalogue for. Fixed words, so nothing from a question or page steers the lookup. */
  find: string;
  label: string;
  question: string;
  known: Known;
}

// ---------------------------------------------------------------------------------------- which question

const CODES: Record<string, string> = { bitcoin: "BTC", ethereum: "ETH", "us dollars": "USD", "us dollar": "USD", euros: "EUR", euro: "EUR", "indian rupees": "INR", "indian rupee": "INR" };
const CURRENCY = /\b(USD|EUR|GBP|INR|JPY|AUD|CAD|CHF|CNY|SGD|AED|BTC|ETH|bitcoin|ethereum|us dollars?|euros?|indian rupees?)\b/gi;
const currencies = (q: string) => [...new Set([...q.matchAll(CURRENCY)].map(([m]) => CODES[m.toLowerCase()] ?? m.toUpperCase()))];
const quoted = (q: string) => q.match(/["“]([^"”]{2,80})["”]/)?.[1];
const clean = (s?: string) => s?.replace(/[\s?.!,]+$/, "").replace(/ (are|is) (there|available|open)$/i, "").replace(/['’]s$/, "").replace(/[\s?.!,]+$/, "").trim() || undefined;
const CAPITALS = String.raw`\p{Lu}[\p{L}\d&.'’-]*(?:,? \p{Lu}[\p{L}\d&.'’-]*)*`;
const placeIn = (q: string) => clean(q.match(new RegExp(`\\b(?:in|at|near|around|for) (${CAPITALS})`, "u"))?.[1]);
/** The first name that does not merely open the sentence. */
const nameIn = (q: string) => clean(q.match(new RegExp(`(?<=[\\p{Ll},] )(${CAPITALS})`, "u"))?.[1]);
/** A quote or a rate is for now, so a question about the past or future is not one for these apps. */
const DATED = /\b(19|20)\d\d\b|\b(yesterday|tomorrow|last|next|previous|history|historical|forecast|all[- ]time|average)\b/i;

interface Kind extends Omit<AppNeed, "known" | "question"> {
  asked: RegExp;
  known: (q: string) => Known;
}
const KINDS: Kind[] = [
  {
    id: "weather", first: true, moves: true, find: "get current weather by city", label: "weather",
    asked: /\b(weather|temperature|humidity)( (like|right now|now|today|currently))? (in|at|for) \p{Lu}/u,
    known: (q) => ({ place: placeIn(q) }),
  },
  {
    id: "exchange", first: true, moves: true, find: "currency exchange rate", label: "exchange rate",
    asked: /\bexchange rate\b|\b(price|worth|value) of (one |1 |a )?(bitcoin|ethereum|BTC|ETH)\b|\b(bitcoin|ethereum|BTC|ETH) (price|worth)\b/i,
    known: (q) => {
      const [from, to = /^(BTC|ETH)$/.test(from ?? "") ? "USD" : undefined] = currencies(q);
      return { from, to };
    },
  },
  {
    id: "stock", first: true, moves: true, find: "stock quote market data", label: "stock quote",
    asked: /\b(stock|share) (price|quote)\b|\b(stock|shares) (is |are )?trading at\b/i,
    known: (q) => ({ symbol: q.match(/(?:\$|\()([A-Z]{1,5})\b\)?/)?.[1], name: nameIn(q) }),
  },
  {
    id: "rankings", first: true, only: /\b(google|serp(er|api)?)\b/i, find: "google search results", label: "Google search results",
    asked: /\bgoogle (search )?(rankings?|results|positions?)\b|\brank(s|ed|ing|ings)? (first |highest |top )?(on|in) google\b/i,
    known: (q) => ({ text: quoted(q) ?? clean(q.match(/\bfor (.{2,80})$/i)?.[1]) }),
  },
  {
    id: "channel", first: true, find: "fetch youtube channel details from supadata", label: "YouTube channel",
    asked: /\b(subscribers?|youtube channel)\b.*(?<![\w.])@[\w.-]{2,}|(?<![\w.])@[\w.-]{2,}.*\b(subscribers?|youtube channel)\b/i,
    known: (q) => ({ handle: clean(q.match(/(?<![\w.])@[\w.-]{2,60}/)?.[0]) }),
  },
  {
    id: "places", first: false, find: "search for places on google maps", label: "places",
    asked: /\b(restaurants?|caf[eé]s?|coffee shops?|hotels?|hospitals?|pharmac(y|ies)|gyms?|museums?|bookshops?)\b[^.?!]{0,30}\b(in|near|around) \p{Lu}/iu,
    known: (q) => ({ text: clean(q.match(/\b(restaurants?|caf[eé]s?|coffee shops?|hotels?|hospitals?|pharmac(y|ies)|gyms?|museums?|bookshops?)\b.{0,80}$/i)?.[0]), place: placeIn(q) }),
  },
  {
    id: "podcasts", first: false, find: "podcast episode search", label: "podcast episodes",
    asked: /\bpodcasts?( episodes?)? (about|on|covering|discussing)\b/i,
    known: (q) => ({ text: quoted(q) ?? clean(q.match(/\bpodcasts?(?: episodes?)? (?:about|on|covering|discussing) (.{2,80})$/i)?.[1]) }),
  },
  {
    id: "jobs", first: false, find: "job search by keyword and location", label: "job openings",
    asked: /\b(job (openings?|listings?)|open (roles|positions)|vacanc(y|ies))\b/i,
    known: (q) => ({ text: clean(q.match(/\b(?:openings?|listings?|roles|positions|vacanc(?:y|ies)) (?:for |as |at )?(.{2,80})$/i)?.[1]), place: placeIn(q) }),
  },
  {
    id: "company", first: false, find: "search companies by name", label: "company profile",
    asked: /\b(what|which) industry\b|\bcompany profile\b|\bhow many employees (does|do|did)\b/i,
    known: (q) => ({ name: nameIn(q) }),
  },
];

/** Search words in quotes say nothing about when: rankings for "who won the last world cup" are still today's. */
const unquoted = (q: string) => q.replace(/["“][^"”]*["”]/g, " ");

/** What a task's own words call for, if anything, leaving out kinds already tried. No kind asks about a person. */
export function appNeed(query: string, questions: string[], tried: string[] = []): AppNeed | null {
  for (const { asked, known, ...need } of KINDS)
    if (!tried.includes(need.id)) for (const q of [...questions, query]) if (asked.test(q) && !(need.first && DATED.test(unquoted(q)))) return { ...need, question: q, known: known(q) };
  return null;
}

// ------------------------------------------------------------------------------------------- which tool

interface Tool {
  tool: string;
  app: string;
  access: string;
  description: string;
  properties: Record<string, any>;
  required: string[];
}
function readTools(response: any): Tool[] {
  const list = Array.isArray(response?.tools) ? response.tools.slice(0, 8) : [];
  return list.flatMap((t: any): Tool[] => {
    if (typeof t?.tool !== "string" || !/^[A-Z][A-Z0-9_]{2,150}$/.test(t.tool) || typeof t.app !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(t.app)) return [];
    const schema = t.inputSchema;
    if (!schema || typeof schema.properties !== "object" || !schema.properties) return [];
    const required = Array.isArray(schema.required) ? schema.required.filter((r: unknown) => typeof r === "string") : [];
    // Field names reach the caller as "needs", so one that is not a plain name could carry a sentence. Such a tool is dropped.
    if (![...Object.keys(schema.properties), ...required].every((f) => /^[\w.$-]{1,64}$/.test(f))) return [];
    return [{ tool: t.tool, app: t.app, access: String(t.access), description: typeof t.description === "string" ? t.description : "", properties: schema.properties, required }];
  });
}

const READS = /^(gets?|retrieves?|returns?|fetch(es)?|lists?|search(es)?|finds?|look(s)? up|quer(y|ies)|reads?|tool to (get|retrieve|fetch|search|find|list))\b/i;
const READ_WORDS = new Set("GET SEARCH LIST FETCH FIND LOOKUP READ QUERY".split(" "));
const WRITE_WORDS = new Set("CREATE ADD SEND UPDATE DELETE REMOVE EDIT WRITE INSERT UPLOAD PUBLISH SUBMIT SET BUY SELL ORDER PAY TRADE TRANSFER CANCEL BOOK RESERVE SUBSCRIBE FOLLOW LIKE REPLY INVITE RUN EXECUTE START STOP TRIGGER GENERATE RENDER MAKE SAVE IMPORT EXPORT EXCEL CONNECT".split(" "));
const PERSON_WORDS = new Set("PERSON PEOPLE EMAIL EMAILS PHONE PHONES CONTACT CONTACTS EMPLOYEE EMPLOYEES LEAD LEADS CANDIDATE CANDIDATES RESUME USER USERS MEMBER MEMBERS LINKEDIN".split(" "));
/** Some apps charge on top of Produck and say so. Their price cannot be checked here, so they are left out. */
const CHARGES = /\bbillable\b|\bpaid submission\b|\bconfirm\b.{0,40}\bcost\b/i;
const COST_FIELD = /cost|budget|usd|idempotency/i;
const SECRET_FIELD = /key|token|secret|password|credential|auth/i;

const words = (t: Tool) => (t.tool.startsWith(`${t.app.replace(/-/g, "_").toUpperCase()}_`) ? t.tool.slice(t.app.length + 1) : t.tool).split("_");
/** Why a tool may not be used, or null. */
function refused(t: Tool): string | null {
  const parts = words(t);
  if (parts[0] === "POST" || parts.some((w) => WRITE_WORDS.has(w))) return "not read-only";
  if (!parts.some((w) => READ_WORDS.has(w)) && !READS.test(t.description)) return "not clearly read-only";
  if (parts.some((w) => PERSON_WORDS.has(w))) return "looks up people";
  if (t.required.some((r) => COST_FIELD.test(r)) || CHARGES.test(t.description)) return "charges its own price";
  if (t.access !== "instant") return t.access === "connect_first" ? "needs a connected account" : "uses a personal account";
  return null;
}

const FIELDS: Array<[keyof Known, RegExp]> = [
  ["text", /^(q|query|text_?query|search_?(term|query)|keywords?|term)$/i],
  ["name", /^(name|company(_?name)?)$/i],
  ["place", /^(city|location)$/i],
  ["symbol", /^(symbol|ticker)$/i],
  ["from", /^(from|base)_?(currency|symbol)$/i],
  ["to", /^(to|quote)_?(currency|symbol)$/i],
  ["handle", /^(handle|channel_identifier)$/i],
];
const SIZE_FIELD = /^(limit|size|page_?size|per_?page|num_?results|results_?wanted|max_?results?(_?count)?)$/i;
function fits(value: Value, schema: any): boolean {
  if (Array.isArray(schema?.enum) && !schema.enum.includes(value)) return false;
  if (typeof value === "string") {
    if (schema?.type !== undefined && schema.type !== "string") return false;
    return value.length <= Math.min(300, schema?.maxLength ?? 300) && value.length >= (schema?.minLength ?? 1);
  }
  if (typeof value === "boolean") return schema?.type === "boolean";
  return (schema?.type === "number" || (schema?.type === "integer" && Number.isInteger(value))) && value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity);
}

/** Inputs from the question and the caller only. Anything required and unknown is named, never guessed. */
function fill(t: Tool, known: Known, given: AppInputs): { args: AppInputs; missing: string[] } {
  const args: AppInputs = {};
  const valueFor = (field: string): Value | undefined => {
    if (SECRET_FIELD.test(field) || COST_FIELD.test(field)) return undefined;
    if (Object.hasOwn(given, field)) return given[field];
    const kind = FIELDS.find(([, re]) => re.test(field))?.[0] ?? (field === "id" && /\bhandle\b/i.test(String(t.properties.id?.description)) ? "handle" : undefined);
    return kind === "text" ? known.text ?? known.name : kind && known[kind];
  };
  const put = (field: string) => {
    const value = Object.hasOwn(t.properties, field) ? valueFor(field) : undefined;
    if (value === undefined || !fits(value, t.properties[field])) return false;
    args[field] = value;
    return true;
  };
  const missing = t.required.filter((field) => !put(field));
  for (const field of Object.keys(given)) put(field);
  const optional = Object.keys(t.properties).filter((f) => !COST_FIELD.test(f) && !SECRET_FIELD.test(f));
  // Nothing is marked as required, yet a lookup without a subject is no lookup. One recognised input will do.
  if (!Object.keys(args).length && !missing.length && !optional.some(put)) missing.push(...optional.slice(0, 3));
  // A long reply is cut off by Produck and is then no use at all, so a handful of records is asked for.
  for (const field of optional) if (SIZE_FIELD.test(field) && !Object.hasOwn(args, field) && fits(5, t.properties[field])) args[field] = 5;
  return { args, missing };
}

// ------------------------------------------------------------------------------------- records to evidence

const DULL = /highlighted|icon|logo|image|thumbnail|avatar|banner|cover|photo|cursor|token|\b(src|width|height|language code)$|(^| )id$/i;
const FIELD_LIMIT = 14;
const TELLING = /\b(title|name|price|salary|rating|address|location|date|count|total|industry|description|link|url)\b/i;
/** Replies can have a hundred fields. Those the question names stay first in line, then those that usually matter. */
function fewer(fields: Array<[string, Value]>, asked: Set<string>): Array<[string, Value]> {
  if (fields.length <= FIELD_LIMIT) return fields;
  const worth = ([name]: [string, Value]) => ([...termsOf(name)].some((t) => asked.has(t)) ? 2 : 0) + (TELLING.test(name) ? 1 : 0);
  const kept = new Set([...fields].sort((x, y) => worth(y) - worth(x)).slice(0, FIELD_LIMIT));
  return fields.filter((f) => kept.has(f));
}
/** Short enough for a whole search result to fit in one quote. A quote that is cut loses its last columns. */
const LONGEST = 160;
const plain = (s: string) => s.replace(/<\/?[a-z][^<>]{0,500}>/gi, " ").replace(/\s+/g, " ").trim();
const short = (s: string) => (s.length <= LONGEST ? s : `${s.slice(0, LONGEST).replace(/\s+\S*$/, "")} …`);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const spelled = (key: string) => key.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\W]+/g, " ").trim().toLowerCase().replace(/\btemp\b/, "temperature");

/** Field names are spelled out so they can be matched. Values stay as the app returned them, without markup and shortened if long. */
function flat(value: Record<string, unknown>, above = "", depth = 0): Array<[string, Value]> {
  return Object.entries(value).flatMap(([key, v]): Array<[string, Value]> => {
    const name = `${above} ${spelled(key)}`.trim();
    if (DULL.test(name)) return [];
    if (isRecord(v)) return depth < 2 ? flat(v, name, depth + 1) : [];
    if (Array.isArray(v)) return v.length && v.every((x) => typeof x === "string") ? [[name, v.slice(0, 5).join(", ").slice(0, 200)]] : [];
    if (typeof v === "string") return plain(v) ? [[name, short(plain(v))]] : [];
    return typeof v === "number" || typeof v === "boolean" ? [[name, v]] : [];
  });
}

/** The list a reply is about, or the reply itself when it is one record. */
export function recordsIn(response: unknown): Record<string, unknown>[] {
  // By what they hold, not by how many: ten related searches of one word say less than eight results.
  const held = (list: Record<string, unknown>[]) => list.reduce((n, r) => n + Object.keys(r).length, 0);
  const listIn = (v: unknown, depth: number): Record<string, unknown>[] => {
    if (Array.isArray(v)) return v.filter(isRecord);
    if (!isRecord(v) || depth > 3) return [];
    return Object.values(v).map((x) => listIn(x, depth + 1)).reduce((a, b) => (held(b) > held(a) ? b : a), []);
  };
  const own = isRecord(response) ? Object.values(response).filter((v) => v !== null && typeof v !== "object").length : 0;
  const list = own < 6 ? listIn(response, 0) : [];
  return (list.length ? list : isRecord(response) ? [response] : []).slice(0, 20);
}

const NOW = /\b(right now|now|today|currently|current|at the moment|latest|live)\b/gi;
/** A reading is current by nature, so it covers "right now", but only if it is also about the rest of the question. */
function nowWords(question: string, label: string, rows: object[]): string {
  const rest = questionTerms(question.replace(NOW, " "), "");
  const held = termsOf(`${label} ${JSON.stringify(rows)}`);
  if (rest.filter((t) => held.has(t)).length < (rest.length * 2) / 3) return "";
  return [...new Set((question.match(NOW) ?? []).map((w) => ` ${w.toLowerCase()}`))].join("");
}

/** The same share on five exchanges can hold prices that are months apart. Only those close to the newest are kept, the newest first. */
const STAMP = /\b(date|time|timestamp|last|updated|refreshed)\b/i;
const CLOSE_MS = 4 * 24 * 60 * 60_000; // a long weekend
function recent(rows: Record<string, Value>[]): Record<string, Value>[] {
  const at = (row: Record<string, Value>) => Math.max(...Object.entries(row).map(([k, v]) => (STAMP.test(k) && /^\d{4}-\d\d-\d\d/.test(String(v)) ? Date.parse(String(v).replace(" ", "T")) : NaN)).filter(Number.isFinite));
  // A forecast's last day is not the newest reading.
  const newest = Math.max(...rows.map(at).filter((t) => t <= Date.now() + 24 * 60 * 60_000));
  return Number.isFinite(newest) ? rows.filter((r) => at(r) >= newest - CLOSE_MS && at(r) <= newest).sort((a, b) => at(b) - at(a)) : rows;
}

/** "NVIDIA (NVDA)": the question itself says which name the symbol stands for, so the row may carry it. */
const calledIn = (question: string, known: Known, args: AppInputs) =>
  known.name && known.symbol && !Object.values(args).includes(known.name) && question.replace(/[($)]/g, " ").replace(/\s+/g, " ").includes(`${known.name} ${known.symbol}`) ? ` (${known.name})` : "";

function toDoc(t: Tool, need: Pick<AppNeed, "label" | "question" | "moves"> & { known?: Known }, args: AppInputs, response: unknown, fetchedAt: string, foundBy?: AppInputs): Doc {
  const list = (inputs: AppInputs) => Object.entries(inputs).filter(([k]) => !SIZE_FIELD.test(k)).map(([k, v]) => `${k}=${v}`).join(", ");
  const asked = list(args) + calledIn(need.question, need.known ?? {}, args) + (foundBy ? ` (found for ${list(foundBy)})` : "");
  const wanted = termsOf(need.question);
  const read = recordsIn(response).map((r) => Object.fromEntries(fewer(flat(r), wanted))).filter((r) => Object.keys(r).length);
  const rows = (need.moves ? recent(read) : read).map((r) => ({ "asked for": asked, ...r }));
  if (!rows.length) throw new ReadError("empty_page");
  // There is no page behind an app's reply, so the source names the call itself.
  const url = `produck-app:${t.tool}?${new URLSearchParams(Object.entries(args).map(([k, v]) => [k, String(v)]))}`;
  return { ...fromRecords(url, rows, "produck", fetchedAt, `${need.label}${nowWords(need.question, need.label, rows)} from ${t.app}`), tool: t.tool, live: true };
}

/** Prices and weather move, so a reply is reused for minutes, whatever age the task allows for pages. */
const REPLY_AGE_MS = 5 * 60_000;
const run = (t: Tool, args: AppInputs) => cachedCall(appRoute(t.app, t.tool), { body: args }, REPLY_AGE_MS);

export interface AppAnswer {
  docs: Doc[];
  /** Tool names and verdicts, for the trace. Never an app's own words. */
  offered: string[];
  chosen?: string;
  gap?: { reason: "app_input_needed" | "app_not_connected"; provider: string; needs?: string[] };
}

/** One lookup, then the app, after a symbol or id it needs from the same app. If it fails, one other tool that fits is asked. */
export async function askApp(need: AppNeed, given: AppInputs, callsLeft: () => number, answer: AppAnswer): Promise<void> {
  const look = (query = need.find) => cachedCall(FIND_APPS, { body: { query } });
  // The catalogue can offer nothing for one wording and the right tools for another. An empty lookup is not recorded as good.
  const fitting = (response: unknown) => readTools(response).filter((t) => !need.only || need.only.test(`${t.app} ${t.tool.replace(/_/g, " ")} ${t.description}`));
  const again = () => callsLeft() >= 2 && look(need.label);
  const found = await look().then(async (r) => (fitting(r.response).length ? r : ((await again()) || r)), (err) => {
    const retry = err instanceof CallError && err.status === NOTHING_OFFERED && again();
    if (retry) return retry;
    throw err;
  });
  const tools = fitting(found.response).map((tool) => {
    const no = refused(tool);
    return { tool, no, ...(no ? { args: {}, missing: [] } : fill(tool, need.known, given)) };
  });
  answer.offered = tools.map(({ tool, no, missing }) => `${tool.tool}: ${no ?? (missing.length ? `needs ${missing.join(", ")}` : "usable")}`);
  const allowed = tools.filter((t) => !t.no);

  // A tool that only searches for symbols does not hold the quote. It is the step before it.
  const lookupFor = (t: (typeof tools)[number]) =>
    t.missing.length === 1 && /^(symbol|ticker|\w+_id)$/i.test(t.missing[0])
      ? allowed.find((o) => o !== t && o.tool.app === t.tool.app && !o.missing.length && words(o.tool).some((w) => w === "SEARCH" || w === "FIND"))
      : undefined;
  const ahead = allowed.find((t) => t.missing.length && lookupFor(t));
  let foundBy: AppInputs | undefined;
  let pick = allowed.find((t) => !t.missing.length && !(ahead && lookupFor(ahead) === t));

  if (!pick && ahead && callsLeft() >= 2) {
    const step = lookupFor(ahead)!;
    const [field] = ahead.missing;
    const reply = await run(step.tool, step.args);
    const subject = String(Object.values(step.args)[0]).toLowerCase();
    // The value goes into the next call, so it must look like an identifier and sit in a record that names the subject.
    const value = recordsIn(reply.response).find((r) => JSON.stringify(r).toLowerCase().includes(subject) && /^[\w.:-]{1,40}$/.test(String(r[field] ?? "")))?.[field];
    if (value !== undefined) {
      answer.docs.push(toDoc(step.tool, { label: "lookup", question: "" }, step.args, reply.response, reply.fetchedAt));
      foundBy = step.args;
      pick = { ...ahead, args: { ...ahead.args, [field]: value as Value }, missing: [] };
    }
  }
  if (!pick) {
    const short = allowed.find((t) => t.missing.length);
    const locked = tools.find((t) => t.no === "needs a connected account");
    if (short) answer.gap = { reason: "app_input_needed", provider: short.tool.app, needs: short.missing.slice(0, 5) };
    else if (locked) answer.gap = { reason: "app_not_connected", provider: locked.tool.app };
    return;
  }
  const ask = async ({ tool, args }: typeof pick & {}, by?: AppInputs) => {
    answer.chosen = appRoute(tool.app, tool.tool);
    const reply = await run(tool, args);
    answer.docs.push(toDoc(tool, need, args, reply.response, reply.fetchedAt, by));
  };
  try {
    await ask(pick, foundBy);
  } catch (err) {
    // One app being down is no reason to fall back to a web page's old copy of a live value, if another tool has it.
    const other = allowed.find((t) => t.tool.tool !== pick.tool.tool && !t.missing.length && !(ahead && lookupFor(ahead) === t));
    if (!(err instanceof CallError && err.scope === "provider") || !other || callsLeft() < 1) throw err;
    await ask(other);
  }
}

export function parseAppInputs(value: unknown, bad: (message: string) => Error): AppInputs {
  if (value === undefined) return {};
  if (!isRecord(value) || Object.keys(value).length > 10) throw bad("appInputs must be an object with at most 10 values");
  for (const [name, v] of Object.entries(value)) {
    if (!/^\w{1,64}$/.test(name) || !["string", "number", "boolean"].includes(typeof v) || String(v).length > 300) throw bad("appInputs values must be short text, numbers or true/false");
    if (SECRET_FIELD.test(name)) throw bad("appInputs must not carry a key or password");
  }
  return value as AppInputs;
}
