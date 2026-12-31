import { discover, specialistHits, type Specialist } from "./discovery.js";
import type { ProduckPayload } from "./produck.js";
import { replacements } from "./versions.js";
import { cacheDir } from "./cache.js";
import { hash, sliceId, type Slice } from "./slices.js";
import { sanitizeMarkdown } from "./sanitize.js";
import { scrapeBody, transcriptBody } from "./produck.js";
import { mkdir, rename, writeFile, readFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import {
  classifyMediaKind,
  isDirectVideoOrSocialUrl,
  mediaId,
  type MediaSlice,
  type WarningItem,
} from "./analyzer.js";
import { cachedCall } from "./cache.js";
import { givesOrders } from "./evidence.js";
import { isHiddenService, refuseHidden } from "./guard.js";
import { loadPage } from "./pages.js";
import { extractProduckBody } from "./produck.js";
import { backingSentences, isNegated, relevance } from "./rank.js";
import { countTokens, type SliceKind } from "./slices.js";

export type AgentRole = "general" | "engineering" | "sales" | "security";
export type Freshness = "any" | "day" | "week" | "month" | "year";

export type Engine = "exa" | "tavily" | Specialist;

export interface FindResult {
  url: string;
  title: string;
  date: string | null;
  trustScore: number;
  whyItFits: string;
  engines: Engine[];
  hasVideoHint: boolean;
}

export interface InspectOutlineItem {
  slice_id: string;
  kind: SliceKind | "video";
  title: string;
  path: string[];
  mediaUrl?: string;
  mediaKind?: MediaSlice["kind"];
  /** Null for a video: its length is unknown until the transcript is fetched. */
  tokens: number | null;
  relevance: number;
}

export interface InspectResult {
  url: string;
  title: string;
  date: string | null;
  fetchedAt: string | null;
  sources: string[];
  cached: boolean;
  latencyMs: number;
  /** How long the original fetch took, also when this answer came from the cache. */
  networkMs: number;
  fullPageTokens: number;
  blocked: boolean;
  warnings: WarningItem[];
  outline: InspectOutlineItem[];
  /** Slices on the page that the outline leaves out. */
  omitted: number;
}

export interface OpenResult {
  url: string;
  slice_id: string;
  kind: SliceKind | "video";
  title: string;
  path: string[];
  content: string;
  /** Sentences copied verbatim from content that match the query. Empty when none does. */
  backing: string[];
  /** verified means the words occur verbatim. A negated match is quoted but never verified. */
  provenance: { verified: boolean; negated: boolean; backingSentences: string[] };
  structuredTable?: { headers: string[]; rows: string[][] };
  videoMeta?: {
    mediaUrl: string;
    mediaKind: MediaSlice["kind"];
    language?: string;
    segments?: { text: string; offsetMs?: number; durationMs?: number }[];
    /** The end of a long recording is missing. */
    truncated?: true;
  };
  sliceTokens: number;
  /** Null for a video, which has no page to compare with. */
  fullPageTokens: number | null;
  savingsPct: number | null;
  warnings: WarningItem[];
}

export class SliceNotFound extends Error {
  constructor(
    readonly slice_id: string,
    readonly nearest: Array<{ slice_id: string; title: string }>,
  ) {
    super(`No slice ${slice_id} on this page. It may have changed since it was inspected.`);
  }
}

const ROLE_QUERY_AUGMENT: Record<AgentRole, string> = {
  general: "",
  engineering: "documentation API reference rate limits changelog github",
  sales: "pricing plans per seat enterprise cost",
  security: "security advisory CVE breach SOC2 trust compliance",
};

const SPAM_DOMAIN_PATTERNS = [
  /top10|best-.*-list|review-?hub|affiliate|coupon|versus\.com|g2\.com\/compare/i,
  /medium\.com\/@.*best-/i,
];

export function computeTrustAndReason(
  url: string,
  title: string,
  role: AgentRole,
  date: string | null,
): { trustScore: number; whyItFits: string } {
  let score = 0.72;
  const reasons: string[] = [];
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    host = url;
  }

  if (/^(docs\.|developer\.|api\.|github\.com|trust\.|security\.)/i.test(host)) {
    score += 0.18;
    reasons.push("primary/official technical source");
  }
  if (/\/(docs|pricing|security|trust|changelog|api|reference)\b/i.test(url)) {
    score += 0.08;
  }
  if (SPAM_DOMAIN_PATTERNS.some((re) => re.test(url) || re.test(title))) {
    score -= 0.35;
    reasons.push("penalized possible listicle/affiliate pattern");
  }

  if (role === "engineering" && /(docs|api|github|reference|changelog|sdk)/i.test(url + " " + title)) {
    score += 0.08;
    reasons.push("matches engineering intent");
  } else if (role === "sales" && /(pricing|plans|enterprise|seat|cost)/i.test(url + " " + title)) {
    score += 0.08;
    reasons.push("matches pricing/sales intent");
  } else if (role === "security" && /(security|cve|breach|trust|compliance|soc2)/i.test(url + " " + title)) {
    score += 0.08;
    reasons.push("matches security/compliance intent");
  }

  if (date) {
    const year = Number(date.slice(0, 4));
    if (year >= 2025) {
      score += 0.05;
      reasons.push(`recent (${date})`);
    } else if (year <= 2023) {
      score -= 0.1;
      reasons.push(`older source (${date})`);
    }
  }

  if (reasons.length === 0) reasons.push(`relevant on ${host}`);
  return {
    trustScore: Number(Math.max(0.1, Math.min(0.99, score)).toFixed(2)),
    whyItFits: reasons.join("; "),
  };
}

/** Start of day, not "now": a timestamp to the millisecond would never hit the cache twice. */
function freshnessToStartDate(freshness: Freshness): string | undefined {
  if (freshness === "any") return undefined;
  const start = new Date(process.env.QUACK_AS_OF || Date.now());
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - { day: 1, week: 7, month: 30, year: 365 }[freshness]);
  return start.toISOString();
}

/** The exact page, for storage and budgets. Only tracking tags are dropped, because anything else can change the content. */
export function pageId(url: string): string {
  const u = URL.parse(url);
  if (!u) return url;
  for (const p of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/.test(p)) u.searchParams.delete(p);
  if (!u.hash.startsWith("#/")) u.hash = "";
  return u.href;
}

/** One page, however each engine writes its address. For spotting duplicates only. */
export function pageKey(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname === "search.gleif.org") return u.href;
    for (const p of [...u.searchParams.keys()]) if (/^(utm_|ref$|fbclid|gclid)/.test(p)) u.searchParams.delete(p);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}${u.search}`;
  } catch {
    return url;
  }
}

export interface FindSource {
  route: string;
  ok: boolean;
  cached: boolean;
  networkMs: number;
  results: number;
  error?: string;
  /** Links left out because they lead to the dark web. */
  dropped?: number;
  /** Routes the Produck catalogue offered, before the allow-list was applied. */
  offered?: string[];
}

export interface FindResponse {
  query: string;
  role: AgentRole;
  freshness: Freshness;
  latencyMs: number;
  sources: FindSource[];
  results: FindResult[];
}

interface Hit {
  url?: string;
  title?: string;
  publishedDate?: string;
  published_date?: string;
}

/** Standard reciprocal rank fusion constant: a first place in one engine is not worth ten second places. */
const RRF_K = 60;

export async function find(params: {
  query: string;
  role?: AgentRole;
  freshness?: Freshness;
  discover?: boolean;
  /** Which web searches to run. Both by default. */
  engines?: Array<"exa" | "tavily">;
}): Promise<FindResponse> {
  const started = Date.now();
  if (
    (params.role && !Object.hasOwn(ROLE_QUERY_AUGMENT, params.role)) ||
    (params.freshness && !["any", "day", "week", "month", "year"].includes(params.freshness))
  )
    throw Object.assign(Error("Invalid role or freshness"), { status: 400 });
  const role: AgentRole = params.role || "general";
  const freshness: Freshness = params.freshness || "any";
  const query = `${params.query} ${ROLE_QUERY_AUGMENT[role]}`.trim();
  const startPublishedDate = freshnessToStartDate(freshness);

  const calls: Array<{ engine: Engine; route: string; body?: Record<string, unknown>; payload?: ProduckPayload }> =
    [
      {
        engine: "exa",
        route: "exa:post:/search",
        body: { query, ...(startPublishedDate ? { startPublishedDate } : {}) },
      },
      {
        engine: "tavily",
        route: "tavily:post:/search",
        body: { query, max_results: 6, ...(freshness !== "any" ? { time_range: freshness } : {}) },
      },
    ].filter((c) => !params.engines || params.engines.includes(c.engine as "exa")) as typeof calls;
  const sources: FindSource[] = [];
  const extra = params.discover && freshness === "any" ? await discover(role, params.query, sources) : undefined;
  if (extra) calls.push(extra);
  const settled = await Promise.allSettled(calls.map((c) => cachedCall(c.route, c.payload ?? { body: c.body })));
  const merged = new Map<
    string,
    { url: string; title: string; date: string | null; engines: Engine[]; fused: number }
  >();
  settled.forEach((outcome, i) => {
    const { engine, route } = calls[i];
    if (outcome.status === "rejected") {
      sources.push({
        route,
        ok: false,
        cached: false,
        networkMs: 0,
        results: 0,
        error: /\b429\b/.test(String(outcome.reason)) ? "Provider rate limited" : "Provider unavailable or cache miss",
      });
      return;
    }
    const hits: Hit[] =
      engine !== "exa" && engine !== "tavily"
        ? specialistHits(engine, outcome.value.response)
        : (extractProduckBody<{ results?: Hit[] }>(outcome.value.response).results ?? []);
    const dropped = hits.filter((hit) => hit.url && isHiddenService(hit.url)).length;
    sources.push({
      route,
      ok: true,
      cached: outcome.value.cached,
      networkMs: outcome.value.networkMs,
      results: hits.length,
      ...(dropped ? { dropped } : {}),
    });
    hits.forEach((hit, rank) => {
      if (!hit.url || !/^https?:\/\//i.test(hit.url) || isHiddenService(hit.url)) return;
      const key = pageKey(hit.url);
      const date = (hit.publishedDate ?? hit.published_date)?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
      const entry = merged.get(key) ?? { url: hit.url, title: hit.title || hit.url, date, engines: [], fused: 0 };
      if (!entry.engines.includes(engine)) {
        entry.engines.push(engine);
        entry.fused += 1 / (RRF_K + rank + 1);
      }
      entry.date ??= date;
      merged.set(key, entry);
    });
  });
  if (settled.every((s) => s.status === "rejected"))
    throw new Error(`Search failed: ${sources.map((s) => s.error).join("; ")}`, {
      cause: (settled[0] as PromiseRejectedResult).reason,
    });

  // The engines' order leads. Trust scales it, so it settles near-ties and sinks spam without
  // lifting an irrelevant page off the bottom.
  const results = [...merged.values()]
    .map((entry) => ({ entry, ...computeTrustAndReason(entry.url, entry.title, role, entry.date) }))
    .map((r) =>
      replacements[r.entry.url]
        ? {
            ...r,
            trustScore: r.trustScore * 0.5,
            whyItFits: r.whyItFits + " · superseded by " + replacements[r.entry.url],
          }
        : r,
    )
    .sort((a, b) => b.entry.fused * b.trustScore - a.entry.fused * a.trustScore)
    .slice(0, 8)
    .map(({ entry, trustScore, whyItFits }) => ({
      url: entry.url,
      // A hostile title says nothing about the page, so the page stays and only its title is withheld.
      title: givesOrders(entry.title) ? (URL.parse(entry.url)?.hostname ?? "") : entry.title,
      date: entry.date,
      trustScore,
      whyItFits: `${givesOrders(entry.title) ? "title withheld: it gives orders to an agent; " : ""}${entry.engines.length > 1 ? "found by multiple engines; " : ""}${whyItFits}`,
      engines: entry.engines,
      hasVideoHint: isDirectVideoOrSocialUrl(entry.url),
    }));

  return { query: params.query, role, freshness, latencyMs: Date.now() - started, sources, results };
}

export function normalize(input: string) {
  const u = URL.parse(input);
  if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password)
    throw Object.assign(Error("Expected HTTP(S) URL"), { status: 400 });
  u.hash = "";
  return u.href;
}

const folder = (url: string) => join(cacheDir(), "pages", hash(url));
async function save(file: string, value: unknown) {
  const tmp = file + "." + crypto.randomUUID();
  await writeFile(tmp, JSON.stringify(value));
  await rename(tmp, file);
}

export async function inspect({
  url: input,
  query = "",
  all = false,
}: {
  url: string;
  query?: string;
  all?: boolean;
}) {
  refuseHidden(input);
  const url = normalize(input),
    started = performance.now(),
    dir = folder(url);
  await mkdir(dir, { recursive: true });
  const direct = isDirectVideoOrSocialUrl(url);
  const { page, sources, fetchedAt, networkMs, cached } = direct
    ? {
        page: {
          title: "Video",
          date: null,
          blocked: false,
          warnings: [] as WarningItem[],
          fullPageTokens: 0,
          slices: [] as Slice[],
          media: [{ url, id: mediaId(url), kind: classifyMediaKind(url), title: "Spoken transcript" }],
        },
        sources: [],
        fetchedAt: null,
        networkMs: 0,
        cached: false,
      }
    : await loadPage(url);
  const warnings = page.warnings;
  if (direct)
    warnings.push({ code: "video_unextracted", severity: "low", message: "Open to request the transcript." });
  if (replacements[url])
    warnings.push({ code: "stale_content", severity: "medium", message: "Superseded by " + replacements[url] });
  if (page.slices.some((s) => s.kind === "table"))
    warnings.push({ code: "table", severity: "low", message: "Structured table available." });
  if (page.slices.some((s) => s.kind === "figure"))
    warnings.push({
      code: "chart",
      severity: "low",
      message: "Figure present. Only explicit DOM labels are extracted.",
    });
  const scores = relevance(page.slices, query);
  const ranked: InspectOutlineItem[] = [];
  if (!page.blocked)
    for (const s of page.slices) {
      await save(join(dir, s.id), s);
      ranked.push({
        slice_id: s.id,
        kind: s.kind,
        title: s.title,
        path: s.path,
        tokens: s.tokens,
        relevance: scores.get(s.id) ?? 0,
      });
    }
  if (query) ranked.sort((a, b) => b.relevance - a.relevance);
  const videos: InspectOutlineItem[] = page.blocked
    ? []
    : page.media.map((m) => ({
        slice_id: m.id,
        kind: "video",
        title: m.title,
        path: [],
        tokens: null,
        relevance: 0,
        mediaUrl: m.url,
        mediaKind: m.kind,
      }));
  const result: InspectResult = {
    url,
    title: page.title,
    date: page.date,
    fetchedAt,
    sources,
    networkMs,
    cached,
    fullPageTokens: page.fullPageTokens,
    blocked: page.blocked,
    warnings,
    latencyMs: Math.round(performance.now() - started),
    outline: [...ranked, ...videos],
    omitted: 0,
  };
  await save(join(dir, "outline.json"), result);
  const limit = all ? ranked.length : 20;
  return {
    ...result,
    status: page.blocked ? "blocked" : result.outline.length ? "ok" : "empty",
    outline: [...ranked.slice(0, limit), ...videos],
    omitted: Math.max(0, ranked.length - limit),
  };
}
function tableData(text: string) {
  const rows = text
    .split("\n")
    .filter((l) => /^\s*\|/.test(l) && !/^[-:|\s]+$/.test(l))
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, "")
        .split(/(?<!\\)\|/)
        .map((v) => v.trim().replaceAll("\\|", "|")),
    );
  if (rows.length) return { headers: rows[0], rows: rows.slice(1) };
}
export async function transcript(item: Pick<InspectOutlineItem, "mediaUrl" | "mediaKind">) {
  const url = normalize(item.mediaUrl!);
  const videoMeta: NonNullable<OpenResult["videoMeta"]> = { mediaUrl: url, mediaKind: item.mediaKind! };
  // The site's own captions with timestamps. Without mode=native the provider answers 502.
  const raw = await cachedCall("supadata:get:/transcript", { query: { url, text: false, mode: "native" } }).catch(
    () => null,
  );
  let data = transcriptBody(raw?.response);
  if (data.truncated) {
    // Longer segments leave room for about twice as much speech in one reply.
    const longer = await cachedCall("supadata:get:/transcript", { query: { url, text: false, mode: "native", chunkSize: 400 } }).catch(() => null);
    const more = transcriptBody(longer?.response);
    if (more.content?.length) data = more;
    if (data.truncated) videoMeta.truncated = true;
  }
  if (typeof data.jobId === "string" && !data.content) {
    const catalog = await cachedCall("produck:search", {
      body: { provider: "supadata", query: "transcript job status" },
    }).catch(() => null);
    const route = "supadata:get:/transcript/{jobId}";
    if (
      (catalog?.response as any)?.candidates?.some(
        (c: any) => c.routeId === route && ["public", "instant", "connected"].includes(c.auth_status),
      )
    ) {
      const poll = await cachedCall(route, { path_params: { jobId: data.jobId } }).catch(() => null);
      const result = extractProduckBody<any>(poll?.response);
      if (result?.content) data = result;
    }
  }
  if (data.jobId && !data.content)
    throw Object.assign(Error("Transcript queued. No completed transcript available."), { status: 503 });
  if (Array.isArray(data.content)) {
    videoMeta.segments = data.content.map((s: any) => ({
      text: s.text,
      offsetMs: s.offset,
      durationMs: s.duration,
    }));
  }
  videoMeta.language = data.lang;
  const text = videoMeta.segments?.map((s) => s.text).join(" ") ?? data.content;
  if (typeof text === "string" && text.trim()) return { content: text, videoMeta, warnings: [] };
  const fallback = await cachedCall("firecrawl:post:/scrape", {
    body: { url, formats: ["markdown"], onlyMainContent: true },
  });
  const envelope = fallback.response as { body_truncated?: boolean; body?: unknown };
  // For truncated video metadata, expose only a complete first heading.
  const heading =
    envelope.body_truncated && typeof envelope.body === "string"
      ? envelope.body.match(/^\{"data":\{"markdown":"# ([^"\\]{1,200})\\n/)?.[1]
      : null;
  const page = heading ? { markdown: heading } : scrapeBody(fallback.response);
  const content = sanitizeMarkdown(page?.data?.markdown ?? page?.markdown ?? "")
    .text.trim()
    .slice(0, 4000);
  if (!content) throw Object.assign(Error("Transcript and page context unavailable"), { status: 502 });
  const warnings: WarningItem[] = [
    {
      code: "video_unextracted",
      severity: "medium",
      message: "Transcript unavailable. Showing Firecrawl page context only.",
    },
  ];
  return { content, videoMeta, warnings };
}

export async function open({
  url: input,
  slice_id,
  query = "",
}: {
  url: string;
  slice_id: string;
  query?: string;
}): Promise<OpenResult> {
  const url = normalize(input),
    dir = folder(url);
  const page: InspectResult | null = await readFile(join(dir, "outline.json"), "utf8")
    .then((v) => JSON.parse(v))
    .catch(() => null);
  const item = page?.outline.find((o) => o.slice_id === slice_id);
  if (!page || !item || !/^(sec|table|fig|video)-[a-f0-9]{12}$/.test(slice_id)) {
    const nearest = (page?.outline ?? []).slice(0, 3).map(({ slice_id, title }) => ({ slice_id, title }));
    throw Object.assign(new SliceNotFound(slice_id, nearest), {
      status: 404,
      available: nearest.map((n) => n.slice_id),
    });
  }
  let payload: Pick<OpenResult, "content" | "structuredTable" | "videoMeta" | "warnings">;
  if (item.kind === "video") payload = await transcript(item);
  else {
    const s: Slice = JSON.parse(await readFile(join(dir, slice_id), "utf8"));
    if (sliceId(s.kind, s.text) !== slice_id) throw Error("Invalid slice digest");
    payload = {
      content: s.text,
      structuredTable: s.kind === "table" ? tableData(s.text) : undefined,
      warnings: page.warnings,
    };
  }
  const sliceTokens = countTokens(payload.content);
  const fullPageTokens =
    item.kind === "video" || page.warnings.some((w) => w.code === "partial_page") ? null : page.fullPageTokens;
  await appendFile(
    join(cacheDir(), "opens.jsonl"),
    JSON.stringify({ urlHash: hash(url), slice_id, sliceTokens, fullPageTokens, at: new Date().toISOString() }) +
      "\n",
  );
  const backing = payload.warnings.some((w) => w.code === "partial_page")
    ? []
    : item.kind === "video" && payload.warnings.length
      ? []
      : backingSentences(payload.content, [page.title, ...item.path, item.title], query);
  const negated = !isNegated(query) && backing.some(isNegated);
  return {
    path: item.path,
    backing,
    url,
    slice_id,
    kind: item.kind,
    title: item.title,
    ...payload,
    sliceTokens,
    fullPageTokens,
    savingsPct: fullPageTokens === null ? null : Math.round(100 * (1 - sliceTokens / Math.max(1, fullPageTokens))),
    provenance: { verified: !!backing.length && !negated, negated, backingSentences: backing },
  };
}
