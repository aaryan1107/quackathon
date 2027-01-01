// Turns whatever a source gave us (a page, an upload, a transcript, records) into one shape with
// addressable slices. Everything in here is untrusted text.
import { outdatedNotice, statedVersion, type Outdated } from "./age.js";
import { classifyMediaKind, isDirectVideoOrSocialUrl, type MediaSlice, type Picture } from "./analyzer.js";
import { cachedCall, CallError, DIRECT, redactUrl } from "./cache.js";
import type { DirectResponse } from "./direct.js";
import { canReadDirectly, isPublicHost } from "./direct.js";
import { isHiddenService } from "./guard.js";
import { ordersIn } from "./orders.js";
import { mediaKindOfUrl, mediaReaders, type MediaResponse, type Missing } from "./media.js";
import { transcript } from "./engine.js";
import { parsePage, readScrape, type RawPage } from "./pages.js";
import { countTokens, hash, sliceId, type Slice } from "./slices.js";

export interface Segment {
  text: string;
  start: number;
  end: number;
}
export interface DocSlice extends Slice {
  /** PDF page, when the source marks page breaks. */
  page?: number;
  segments?: Segment[];
}
export type DocKind = "page" | "structured" | "timed_transcript" | "transcript" | "page_description";

export interface Doc {
  url: string;
  title: string;
  kind: DocKind;
  via: "direct" | "produck" | "snapshot" | "upload" | "graph";
  /** The tool a caller says an upload came from. */
  tool?: string;
  publishedAt: string | null;
  /** Last changed, by the page's own account. */
  modifiedAt?: string;
  /** The page says it is about an old version, or that its subject is no longer maintained. */
  outdated?: Outdated;
  fetchedAt: string;
  version: string | null;
  language?: string;
  /** The source was cut short. */
  partial: boolean;
  /** Older than the caller's freshness limit, used because it could not be refreshed. */
  stale?: boolean;
  /** Changes by the minute, like a price or the weather. Never saved as a project snapshot or treated as a lasting fact. */
  live?: boolean;
  slices: DocSlice[];
  media: MediaSlice[];
  pictures?: Picture[];
  /** The page's own caption files and transcript pages. */
  transcripts?: string[];
  tokens: number;
  next: string | null;
  /** Position in a pagination chain, from 1. */
  chainPage?: number;
  contentHash: string;
  snapshotId?: string;
  hiddenInstructions: number;
  /** Parts of a recording or file that could not be read, such as its sound. */
  missing?: Missing[];
}

export type Input =
  | { kind: "url"; url: string }
  | { kind: "snapshot"; id: string }
  | { kind: "search_results"; results: Array<{ url: string; title?: string }>; dropped?: string[] }
  | Upload;

export interface Upload {
  kind: "html" | "markdown" | "text" | "pdf_text" | "transcript" | "structured";
  url: string;
  title?: string;
  content?: string;
  data?: unknown;
  segments?: Array<{ text: string; startSeconds?: number; endSeconds?: number }>;
  language?: string;
  publishedAt?: string;
  version?: string;
  truncated?: boolean;
  tool?: string;
}

/** Videos on other sites are not downloaded. Whoever holds the file can have it read here. */
export const LOCAL_COPY = ['{"kind":"file","path":"<the recording, in a QUACK_MEDIA_DIRS folder>"}'];
/** A source could not be read. The reason is a code: provider text is never passed on. */
export class ReadError extends Error {
  constructor(readonly reason: string, readonly needs?: string[]) {
    super(reason);
  }
}

export { statedVersion };

const isoDate = (value?: string | null) => value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;

function finish(doc: Omit<Doc, "contentHash" | "tokens" | "version"> & { version?: string | null }): Doc {
  return {
    ...doc,
    // Without a title of its own, a page is named by its address, minus any key in it.
    title: (doc.title === doc.url ? redactUrl(doc.url) : doc.title).slice(0, 200),
    version: doc.version ?? statedVersion(doc.url, doc.title),
    contentHash: hash(doc.slices.map((s) => s.text).join("\n")),
    tokens: doc.slices.reduce((n, s) => n + s.tokens, 0),
  };
}

const slice = (text: string, title: string, extra: Partial<DocSlice> = {}): DocSlice => ({
  id: sliceId("section", text),
  kind: "section",
  title,
  path: [],
  text,
  tokens: countTokens(text),
  chrome: false,
  ...extra,
});

/** Short text that opens with an error is a failed read that some tool saved, whatever its status code was. */
const ERROR_PAGE = /^\W*(error\W+)?((4\d\d|5\d\d)\b|too many requests|rate limit exceeded|service unavailable|bad gateway|gateway time-?out|internal server error|page not found|just a moment)/i;
const isErrorPage = (text: string) => ERROR_PAGE.test(text) && text.split(/\s+/).length < 60;

export function fromPage(raw: RawPage, via: Doc["via"], fetchedAt: string, fromApi = false): Doc {
  const page = parsePage(raw);
  const has = (code: string) => page.warnings.some((w) => w.code === code);
  if (has("login_wall")) throw new ReadError("access_restricted");
  // An API's own text was never a page, so it has no wall.
  // Without its frame, a check for bots can look like an empty page.
  if (!fromApi && page.blocked) throw new ReadError(["bot_check", "paywall", "cookie_wall"].find(has)!);
  if (page.warnings.some((w) => w.code === "too_complex")) throw new ReadError("too_complex");
  if (!page.slices.some((s) => !s.chrome) || page.warnings.some((w) => w.code === "blank_shell"))
    throw new ReadError("empty_page");
  if (!fromApi && isErrorPage(page.slices.filter((s) => !s.chrome).map((s) => s.text).join("\n"))) throw new ReadError("error_page");
  return finish({
    url: raw.url,
    title: page.title,
    kind: "page",
    via,
    publishedAt: page.date,
    ...(page.modified ? { modifiedAt: page.modified } : {}),
    ...(page.outdated ? { outdated: page.outdated } : {}),
    fetchedAt,
    partial: !!raw.partial || (!fromApi && (has("paywall") || has("needs_script") || (has("list_cut") && !page.next))),
    slices: page.slices,
    media: page.media,
    ...(page.pictures.length ? { pictures: page.pictures } : {}),
    ...(page.transcripts.length ? { transcripts: page.transcripts } : {}),
    next: page.next,
    hiddenInstructions: page.hidden.instructions,
  });
}

/** Records become a table, so a value is always quoted next to its field names. */
export function fromRecords(url: string, data: unknown, via: Doc["via"], fetchedAt: string, title = url): Doc {
  const rows = (Array.isArray(data) ? data : [data]).filter((r) => r && typeof r === "object").slice(0, 200) as Record<
    string,
    unknown
  >[];
  if (!rows.length) throw new ReadError("empty_page");
  const cell = (v: unknown) =>
    (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v)).replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 600);
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].slice(0, 20);
  const line = (values: string[]) => `| ${values.join(" | ")} |`;
  const text = [line(keys.map(cell)), line(keys.map(() => "---")), ...rows.map((r) => line(keys.map((k) => cell(r[k]))))].join("\n");
  return finish({
    url, title, kind: "structured", via, publishedAt: null, fetchedAt, partial: false, media: [], next: null, hiddenInstructions: 0,
    slices: [{ ...slice(text, title), id: sliceId("table", text), kind: "table" }],
  });
}

const clock = (t: string) => t.replace(",", ".").split(":").reduce((n, part) => n * 60 + Number(part), 0);
/** WebVTT and SRT. */
function parseCaptions(text: string): Segment[] {
  return text.split(/\r?\n\s*\r?\n/).flatMap((block) => {
    const lines = block.trim().split(/\r?\n/);
    const at = lines.findIndex((l) => l.includes("-->"));
    const time = lines[at]?.match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    const said = lines.slice(at + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    return time && said ? [{ text: said, start: clock(time[1]), end: clock(time[2]) }] : [];
  });
}

/**
 * Which lines are, or are part of, an order to an agent, when a line can end anywhere: in speech, captions and text read
 * off a picture. Neighbours are also read as one. Beside a line that is an order by itself, only one that runs on goes too.
 */
export function orderedLines(all: string[]): Set<number> {
  const bad = new Set<number>();
  for (let start = 0; start < all.length; start += 12) {
    const lines = all.slice(start, start + 14);
    // Most speech holds no order, and one look at the whole stretch tells.
    if (![" ", "\n"].some((between) => ordersIn(lines.join(between)).length)) continue;
    for (let size = 1; size <= 3; size++)
      for (let i = 0; i + size <= lines.length; i++) {
        const run = lines.slice(i, i + size);
        const text = run.join(" ");
        const known = run.some((_, k) => bad.has(start + i + k));
        if (known && (size > 2 || !/^\p{Ll}/u.test(run.at(-1)!))) continue;
        for (const order of ordersIn(text)) {
          const from = text.indexOf(order);
          let at = 0;
          run.forEach((line, k) => {
            if (at < from + order.length && at + line.length > from) bad.add(start + i + k);
            at += line.length + 1;
          });
        }
      }
  }
  return bad;
}
/** The tool name scripts/extract.ts gives to text it read from video frames. It only ever keeps lines apart. */
const FRAME_OCR = "local frame OCR";

/** Captions break mid-sentence. Join them until the sentence ends, a pause, or twenty seconds. */
function joinSegments(segments: Segment[]): Segment[] {
  const out: Segment[] = [];
  let open: Segment | null = null;
  for (const s of segments) {
    if (open && (s.start - open.end > 1.5 || s.end - open.start > 20)) open = null;
    if (open) {
      open.text += ` ${s.text}`;
      open.end = s.end;
    } else out.push((open = { ...s }));
    if (/[.?!]["')\]]?$/.test(s.text)) open = null;
  }
  return out;
}

function fromTranscript(
  meta: { url: string; title: string; language?: string; publishedAt?: string | null; tool?: string; partial?: boolean },
  segments: Segment[] | null,
  plain: string,
  via: Doc["via"],
  fetchedAt: string,
): Doc {
  const slices: DocSlice[] = [];
  if (segments) {
    const said = segments.map((s) => ({ ...s, text: s.text.replace(/\s+/g, " ").trim() })).filter((s) => s.text);
    // Text read from video frames comes one line or table row at a time. Joined, two rows would read as one fact.
    const lines = meta.tool === FRAME_OCR ? said : joinSegments(said);
    // About two minutes of speech per slice, so opening a quote shows its surroundings and no more.
    const bad = orderedLines(lines.map((s) => s.text));
    for (let i = 0, end = 0; i < lines.length; i = end) {
      end = i + 12;
      while (bad.has(end - 1) && bad.has(end)) end++; // an order cut in two would not be recognised
      const part = lines.slice(i, end);
      slices.push(slice(part.map((s) => s.text).join("\n"), meta.title, { segments: part }));
    }
  } else slices.push(...parsePage({ url: meta.url, markdown: plain, title: meta.title }).slices);
  if (!slices.length) throw new ReadError("speech_unavailable");
  const outdated = outdatedNotice(slices.map((s) => s.text).join("\n"), statedVersion(meta.url, meta.title));
  return finish({
    url: meta.url, title: meta.title, kind: segments ? "timed_transcript" : "transcript", via, tool: meta.tool,
    language: meta.language, publishedAt: isoDate(meta.publishedAt), fetchedAt, partial: !!meta.partial,
    ...(outdated ? { outdated } : {}), slices, media: [], next: null, hiddenInstructions: 0,
  });
}

/** True when a Markdown table stops in the middle of a row. */
function endsMidTable(content: string): boolean {
  const lines = content.trimEnd().split("\n");
  const last = lines.at(-1)!.trim();
  const above = lines.at(-2)?.trim() ?? "";
  return last.startsWith("|") && above.startsWith("|") && last.split("|").length < above.split("|").length;
}

export function fromUpload(input: Upload): Doc {
  const fetchedAt = new Date().toISOString();
  const { url, content = "" } = input;
  const title = input.title ?? url;
  let doc: Doc;
  if (input.kind === "structured") doc = fromRecords(url, input.data, "upload", fetchedAt, title);
  else if (input.kind === "transcript") {
    const timed = input.segments?.filter((s) => typeof s.startSeconds === "number") ?? [];
    const segments = input.segments
      ? timed.length === input.segments.length
        ? timed.map((s) => ({ text: s.text.trim(), start: s.startSeconds!, end: s.endSeconds ?? s.startSeconds! }))
        : null
      : parseCaptions(content);
    const plain = input.segments?.map((s) => s.text).join("\n") ?? content;
    doc = fromTranscript(
      { url, title, language: input.language, publishedAt: input.publishedAt, partial: input.truncated, tool: input.tool },
      segments?.length ? segments : null, plain, "upload", fetchedAt,
    );
  } else if (input.kind === "pdf_text") {
    const pages = content.split("\f").map((text) => parsePage({ url, markdown: text, title, literal: true }));
    const slices = pages.flatMap((p, i) => p.slices.map((s): DocSlice => ({ ...s, page: i + 1 })));
    if (!slices.length) throw new ReadError("empty_page");
    // A document says how old it is on its first page.
    const [{ date, modified, outdated }] = pages;
    doc = finish({
      url, title, kind: "page", via: "upload", publishedAt: date, ...(modified ? { modifiedAt: modified } : {}), ...(outdated ? { outdated } : {}), fetchedAt,
      partial: pages.some((p) => p.warnings.some((w) => w.code === "list_cut")), slices, media: [], next: null, hiddenInstructions: 0,
    });
  } else {
    const partial = !!input.truncated || (input.kind === "markdown" && endsMidTable(content));
    const raw = { url, title: input.title, partial };
    doc = fromPage(input.kind === "html" ? { ...raw, html: content } : { ...raw, markdown: content, literal: input.kind === "text" }, "upload", fetchedAt);
  }
  return {
    ...doc,
    tool: input.tool,
    language: input.language ?? doc.language,
    partial: doc.partial || !!input.truncated,
    publishedAt: isoDate(input.publishedAt) ?? doc.publishedAt,
    version: input.version ?? doc.version,
  };
}

/** A picture, PDF, recording or video, read on this machine for free. Null when the address turns out to be a page. */
async function readMediaFile(url: string, sameOriginOnly = false): Promise<Doc | null> {
  let at = url;
  // Podcast links often pass through several counters first.
  for (let hop = 0; hop <= 5; hop++) {
    if (isHiddenService(at)) throw new ReadError("hidden_service");
    if (!canReadDirectly(at) || (sameOriginOnly && new URL(at).origin !== new URL(url).origin)) throw new ReadError("redirect_refused");
    const call = await cachedCall(DIRECT, { query: { url: at, as: mediaReaders() } });
    const { location, body } = call.response as MediaResponse;
    if (location) {
      at = location;
      continue;
    }
    if (!body.reading) return null;
    const { parts, missing } = body.reading;
    if (!parts.length) throw new ReadError(missing[0]?.reason ?? "nothing_to_read", missing[0]?.needs);
    const docs = parts.map((p) => fromUpload({ ...p, url: cited(url, at) }));
    // One file is one source, whether its words were spoken or shown.
    return finish({
      ...docs[0], via: "direct", fetchedAt: call.fetchedAt, tool: docs.at(-1)!.tool, partial: docs.some((d) => d.partial),
      title: docs.map((d, i) => (i ? d.title.split(" · ")[0].toLowerCase() : docs.length > 1 ? d.title.split(" · ")[0] : d.title)).join(" and ") + (docs.length > 1 ? ` · ${docs[0].title.split(" · ").at(-1)}` : ""),
      slices: docs.flatMap((d) => d.slices.map((s) => (docs.length > 1 ? { ...s, path: [d.title.split(" · ")[0]] } : s))),
      ...(missing.length ? { missing } : {}),
      ...(docs.some((d) => d.outdated) ? { outdated: docs.find((d) => d.outdated)!.outdated } : {}),
    });
  }
  throw new ReadError("redirect_loop");
}

const SCRAPE = "firecrawl:post:/scrape";
const isPdf = (url: string) => /\.pdf$/i.test(URL.parse(url)?.pathname ?? "");

/** Failures a second route might not share. A refusal, a missing page or a spent budget is final. */
function recoverable(err: unknown): boolean {
  if (err instanceof ReadError) return ["empty_page", "error_page", "not_text", "source_failed"].includes(err.reason);
  if (!(err instanceof CallError)) return true;
  if (err.scope === "local") return err.kind === "replay_miss";
  return !(err.scope === "site" && err.status && err.status < 500);
}

/** A move within a site keeps the address that was asked for. Another site is named as itself, so it cannot borrow this one's name. */
const cited = (asked: string, final: string) => (new URL(asked).origin === new URL(final).origin ? asked : final);

async function readDirect(url: string, sameOriginOnly: boolean): Promise<Doc> {
  let at = url;
  for (let hop = 0; hop <= 3; hop++) {
    const call = await cachedCall(DIRECT, { query: { url: at } });
    const { location, body } = call.response as DirectResponse;
    if (location) {
      if (isHiddenService(location)) throw new ReadError("hidden_service");
      if (!canReadDirectly(location)) throw new ReadError("redirect_refused");
      if (sameOriginOnly && new URL(location).origin !== new URL(url).origin) throw new ReadError("redirect_refused");
      at = location;
      continue;
    }
    if (typeof body.html === "string")
      return { ...fromPage({ url: at, html: body.html, partial: body.truncated }, "direct", call.fetchedAt), url: cited(url, at) };
    if (typeof body.text !== "string") {
      const doc = body.type && mediaKindOfUrl(at, body.type) ? await readMediaFile(at, sameOriginOnly) : null;
      if (!doc) throw new ReadError("not_text");
      return { ...doc, url: cited(url, doc.url) };
    }
    if (/\.(vtt|srt)$/i.test(new URL(at).pathname) && body.text.includes("-->"))
      return { ...fromUpload({ kind: "transcript", url: cited(url, at), title: "Captions from the page", content: body.text, truncated: body.truncated }), via: "direct", fetchedAt: call.fetchedAt };
    if (/json$/.test(body.type ?? "")) {
      const data = JSON.parse(body.text);
      const list = Object.values(data ?? {}).find((v) => Array.isArray(v) && v.length && typeof v[0] === "object");
      const doc = fromRecords(cited(url, at), Array.isArray(data) ? data : (list ?? data), "direct", call.fetchedAt);
      const next = [data?.next, data?.next_url, data?.links?.next, data?.paging?.next].find((n) => typeof n === "string");
      const to = next ? URL.parse(next, at) : null;
      return { ...doc, next: to && to.origin === new URL(at).origin ? to.href : null };
    }
    return { ...fromPage({ url: at, markdown: body.text, partial: body.truncated }, "direct", call.fetchedAt), url: cited(url, at) };
  }
  throw new ReadError("redirect_loop");
}

async function readScraped(url: string): Promise<Doc> {
  // One representation: the hidden-text check needs HTML, and a PDF has none.
  const call = await cachedCall(SCRAPE, {
    body: { url, formats: [isPdf(url) ? "markdown" : "rawHtml"], onlyMainContent: false },
  });
  const { scrape, truncated } = readScrape(call.response);
  const status = scrape.metadata?.statusCode ?? 200;
  if (status === 401 || status === 403) throw new ReadError("access_restricted");
  if (status >= 400) throw new ReadError(status < 500 ? "page_missing" : "source_failed");
  const title = scrape.metadata?.title;
  const final = URL.parse(String(scrape.metadata?.url ?? ""));
  // The provider follows redirects itself, so where it ended up can only be checked afterwards.
  if (final && isHiddenService(final.href)) throw new ReadError("hidden_service");
  return fromPage(
    { url: final && isPublicHost(final.hostname) ? cited(url, final.href) : url, html: scrape.rawHtml, markdown: scrape.markdown, partial: truncated, title: Array.isArray(title) ? title[0] : title },
    "produck",
    call.fetchedAt,
  );
}

/** Without credits, or when the service fails, a PDF is still read on this machine. A refusal by the site stands. */
async function readPdfHere(url: string, failure: unknown): Promise<Doc> {
  const final = failure instanceof CallError ? ["call_budget", "deadline", "hidden_service", "private_address", "replay_miss"].includes(failure.kind) : failure instanceof ReadError && ["access_restricted", "page_missing", "hidden_service"].includes(failure.reason);
  if (final || !canReadDirectly(url)) throw failure;
  const doc = await readMediaFile(url).catch((err) => {
    if (err instanceof CallError && ["call_budget", "deadline"].includes(err.kind)) throw err;
    if (err instanceof ReadError && err.reason === "ocr_not_installed") throw err;
    throw failure;
  });
  if (!doc) throw failure;
  return doc;
}

/** The site first, then one recovery through Produck, unless only a free read is wanted. */
export async function readUrl(url: string, options: { sameOriginOnly?: boolean; free?: boolean } = {}): Promise<Doc> {
  if (options.free && (isDirectVideoOrSocialUrl(url) || mediaKindOfUrl(url) || !canReadDirectly(url))) throw new ReadError("needs_provider");
  if (isDirectVideoOrSocialUrl(url)) return readMedia(url, url);
  if (isPdf(url)) return readScraped(url).catch((err) => readPdfHere(url, err));
  if (!canReadDirectly(url)) return readScraped(url);
  if (mediaKindOfUrl(url)) {
    const doc = await readMediaFile(url, options.sameOriginOnly);
    if (doc) return doc;
  }
  let first: unknown;
  try {
    return await readDirect(url, !!options.sameOriginOnly);
  } catch (err) {
    if (options.free || !recoverable(err)) throw err;
    first = err;
  }
  try {
    return await readScraped(url);
  } catch (err) {
    // A route that was never tried says nothing about the page, so keep the reason that does.
    if (err instanceof CallError && err.scope === "local" && !["call_budget", "deadline"].includes(err.kind)) throw first;
    throw err;
  }
}

/** A link that opens a recording at one moment. */
export function momentLink(url: string, seconds: number): string {
  const t = Math.floor(seconds);
  return /youtu\.?be/.test(url) ? `${url}${url.includes("?") ? "&" : "?"}t=${t}s` : `${url}#t=${t}`;
}

export async function readMedia(url: string, title: string): Promise<Doc> {
  const got = await transcript({ mediaUrl: url, mediaKind: classifyMediaKind(url) }).catch((err) => {
    if (err?.status === 503) throw new ReadError("transcript_pending");
    if (err instanceof CallError) throw err;
    throw new ReadError("speech_unavailable", LOCAL_COPY);
  });
  const fetchedAt = new Date().toISOString();
  if (got.warnings.length)
    return finish({
      url, title, kind: "page_description", via: "produck", publishedAt: null, fetchedAt, partial: false,
      slices: [slice(got.content, title)], media: [], next: null, hiddenInstructions: 0,
    });
  const raw = got.videoMeta.segments;
  const timed = raw?.length && raw.every((s) => typeof s.offsetMs === "number");
  return fromTranscript(
    { url, title, language: got.videoMeta.language, partial: got.videoMeta.truncated },
    timed
      ? raw.map((s) => ({ text: s.text.trim(), start: s.offsetMs! / 1000, end: (s.offsetMs! + (s.durationMs ?? 0)) / 1000 }))
      : null,
    got.content,
    "produck",
    fetchedAt,
  );
}

/** Records a specialist API returned are evidence themselves; fetching their web pages would pay twice. */
export function fromSpecialist(engine: string, response: any, fetchedAt: string): Doc[] {
  const body = response?.body ?? response;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const doc = (url: string, title: string, markdown: string, publishedAt?: string) =>
    ({ ...fromPage({ url, title, markdown }, "produck", fetchedAt), kind: "structured" as const, title, publishedAt: isoDate(publishedAt) });
  if (engine === "osv")
    return (body.vulns ?? []).slice(0, 5).map((v: any) => {
      const fixed = (v.affected ?? []).flatMap((a: any) => a.ranges ?? []).flatMap((r: any) => r.events ?? []).map((e: any) => e.fixed).filter(Boolean);
      const title = text(v.summary) || String(v.id);
      return doc(
        `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`,
        title,
        [`# ${title}`, `Advisory ${v.id}${v.aliases?.length ? ` (${v.aliases.join(", ")})` : ""}.`, fixed.length ? `Fixed in version ${[...new Set(fixed)].join(", ")}.` : "", text(v.details)].filter(Boolean).join("\n\n"),
        v.published,
      );
    });
  if (engine === "github")
    return (body.items ?? []).slice(0, 3).map((r: any) =>
      doc(r.html_url, String(r.full_name), [`# ${r.full_name}`, text(r.description), `The repository has ${r.stargazers_count} stars and its main language is ${r.language}.`].filter(Boolean).join("\n\n"), r.updated_at),
    );
  if (engine === "gleif")
    return (body.data ?? []).slice(0, 3).map((r: any) => {
      const e = r.attributes?.entity ?? {};
      return doc(`https://search.gleif.org/#/record/${encodeURIComponent(r.id)}`, text(e.legalName?.name) || r.id, `# ${e.legalName?.name}\n\nThe legal entity identifier (LEI) of ${e.legalName?.name} is ${r.id}.\n\nThe legal entity status is ${e.status}, registered in ${e.jurisdiction}.`);
    });
  return (body.results ?? []).slice(0, 3).map((r: any) =>
    doc(r.doi || r.id, text(r.display_name), `# ${r.display_name}\n\nThis paper was published on ${r.publication_date} and has ${r.cited_by_count} citations.`, r.publication_date),
  );
}

const lines = (doc: Doc) =>
  doc.slices.filter((s) => !s.chrome).flatMap((s) => s.text.split("\n")).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l && !/^\|[\s|-]+$/.test(l));

/** A full copy may replace a cut-off one only if it repeats what the cut-off one said. */
export function sameVersion(cut: Doc, full: Doc): boolean {
  const kept = lines(cut).slice(0, -1); // the last line is where it was cut
  const whole = new Set(lines(full));
  return kept.length >= 2 && kept.filter((l) => whole.has(l)).length / kept.length >= 0.9;
}
