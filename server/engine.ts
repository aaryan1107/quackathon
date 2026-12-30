import { classifyMediaKind, isDirectVideoOrSocialUrl, mediaId, type MediaSlice, type WarningItem } from "./analyzer.js";
import { cachedCall } from "./cache.js";
import { loadPage } from "./pages.js";
import { extractProduckBody } from "./produck.js";
import { backingSentences, relevance } from "./rank.js";
import { countTokens, type SliceKind } from "./slices.js";

export type AgentRole = "general" | "engineering" | "sales" | "security";
export type Freshness = "any" | "day" | "week" | "month" | "year";

export type Engine = "exa" | "tavily";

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
  sliceTokens: number;
  /** Null for a video, which has no page to compare with. */
  fullPageTokens: number | null;
  savingsPct: number | null;
  warnings: WarningItem[];
}

export class SliceNotFound extends Error {
  constructor(readonly slice_id: string, readonly nearest: Array<{ slice_id: string; title: string }>) {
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

function computeTrustAndReason(
  url: string,
  title: string,
  role: AgentRole,
  date: string | null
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
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - { day: 1, week: 7, month: 30, year: 365 }[freshness]);
  return start.toISOString();
}

/** One page, however each engine writes its address. */
function pageKey(url: string): string {
  try {
    const u = new URL(url);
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

export async function find(params: { query: string; role?: AgentRole; freshness?: Freshness }): Promise<FindResponse> {
  const started = Date.now();
  const role: AgentRole = params.role || "general";
  const freshness: Freshness = params.freshness || "any";
  const query = `${params.query} ${ROLE_QUERY_AUGMENT[role]}`.trim();
  const startPublishedDate = freshnessToStartDate(freshness);

  const calls: Array<{ engine: Engine; route: string; body: Record<string, unknown> }> = [
    { engine: "exa", route: "exa:post:/search", body: { query, ...(startPublishedDate ? { startPublishedDate } : {}) } },
    {
      engine: "tavily",
      route: "tavily:post:/search",
      body: { query, max_results: 6, ...(freshness !== "any" ? { time_range: freshness } : {}) },
    },
  ];
  const settled = await Promise.allSettled(calls.map((c) => cachedCall(c.route, { body: c.body })));

  const sources: FindSource[] = [];
  const merged = new Map<string, { url: string; title: string; date: string | null; engines: Engine[]; fused: number }>();
  settled.forEach((outcome, i) => {
    const { engine, route } = calls[i];
    if (outcome.status === "rejected") {
      sources.push({ route, ok: false, cached: false, networkMs: 0, results: 0, error: String(outcome.reason?.message ?? outcome.reason) });
      return;
    }
    const hits = extractProduckBody<{ results?: Hit[] }>(outcome.value.response).results ?? [];
    sources.push({ route, ok: true, cached: outcome.value.cached, networkMs: outcome.value.networkMs, results: hits.length });
    hits.forEach((hit, rank) => {
      if (!hit.url) return;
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
  if (sources.every((s) => !s.ok)) throw new Error(`Both search providers failed: ${sources.map((s) => s.error).join("; ")}`);

  // The engines' order leads. Trust scales it, so it settles near-ties and sinks spam without
  // lifting an irrelevant page off the bottom.
  const results = [...merged.values()]
    .map((entry) => ({ entry, ...computeTrustAndReason(entry.url, entry.title, role, entry.date) }))
    .sort((a, b) => b.entry.fused * b.trustScore - a.entry.fused * a.trustScore)
    .slice(0, 8)
    .map(({ entry, trustScore, whyItFits }) => ({
      url: entry.url,
      title: entry.title,
      date: entry.date,
      trustScore,
      whyItFits: entry.engines.length > 1 ? `found by both engines; ${whyItFits}` : whyItFits,
      engines: entry.engines,
      hasVideoHint: isDirectVideoOrSocialUrl(entry.url),
    }));

  return { query: params.query, role, freshness, latencyMs: Date.now() - started, sources, results };
}

const OUTLINE_LIMIT = 20;

export async function inspect(params: { url: string; query?: string }): Promise<InspectResult> {
  const started = Date.now();
  const query = params.query ?? "";

  if (isDirectVideoOrSocialUrl(params.url)) {
    const kind = classifyMediaKind(params.url);
    return {
      url: params.url,
      title: `Video (${kind})`,
      date: null,
      fetchedAt: null,
      sources: [],
      cached: false,
      latencyMs: Date.now() - started,
      networkMs: 0,
      fullPageTokens: 0,
      blocked: false,
      warnings: [{ code: "video_unextracted", severity: "low", message: "This is a video. Open its slice to fetch the transcript." }],
      outline: [{ slice_id: mediaId(params.url), kind: "video", title: `Transcript (${kind})`, path: [], tokens: null, relevance: 1 }],
      omitted: 0,
    };
  }

  const { page, sources, fetchedAt, networkMs, cached } = await loadPage(params.url);
  const scores = relevance(page.slices, query);
  const ranked = page.slices.map((s) => ({
    slice_id: s.id,
    kind: s.kind,
    title: s.title,
    path: s.path,
    tokens: s.tokens,
    relevance: scores.get(s.id) ?? 0,
  }));
  // Without a query there is nothing to rank by, so the outline stays in reading order.
  if (query) ranked.sort((a, b) => b.relevance - a.relevance);
  const videos = page.media.map((m) => ({ slice_id: m.id, kind: "video" as const, title: m.title, path: [], tokens: null, relevance: 0 }));

  return {
    url: page.url,
    title: page.title,
    date: page.date,
    fetchedAt,
    sources,
    cached,
    latencyMs: Date.now() - started,
    networkMs,
    fullPageTokens: page.fullPageTokens,
    blocked: page.blocked,
    warnings: page.warnings,
    outline: [...ranked.slice(0, OUTLINE_LIMIT), ...videos],
    omitted: Math.max(0, ranked.length - OUTLINE_LIMIT),
  };
}

export async function open(params: { url: string; slice_id: string; query?: string }): Promise<OpenResult> {
  const query = params.query ?? "";

  if (isDirectVideoOrSocialUrl(params.url)) {
    const id = mediaId(params.url);
    const kind = classifyMediaKind(params.url);
    if (params.slice_id !== id) throw new SliceNotFound(params.slice_id, [{ slice_id: id, title: `Transcript (${kind})` }]);
    return openVideo(params.url, { id, kind, url: params.url, title: `Transcript (${kind})` }, query);
  }

  const { page } = await loadPage(params.url);
  const media = page.media.find((m) => m.id === params.slice_id);
  if (media) return openVideo(params.url, media, query);

  const slice = page.slices.find((s) => s.id === params.slice_id);
  if (!slice) {
    const scores = relevance(page.slices, query);
    const nearest = [...page.slices]
      .sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0))
      .slice(0, 3)
      .map((s) => ({ slice_id: s.id, title: s.title }));
    throw new SliceNotFound(params.slice_id, nearest);
  }

  return {
    url: page.url,
    slice_id: slice.id,
    kind: slice.kind,
    title: slice.title,
    path: slice.path,
    content: slice.text,
    backing: backingSentences(slice.text, [page.title, ...slice.path, slice.title], query),
    sliceTokens: slice.tokens,
    fullPageTokens: page.fullPageTokens,
    savingsPct: Number((100 * (1 - slice.tokens / page.fullPageTokens)).toFixed(1)),
    warnings: page.warnings,
  };
}

/** A transcript or an error. A scraped page shell is not a transcript, so there is no fallback to one. */
async function openVideo(pageUrl: string, media: MediaSlice, query: string): Promise<OpenResult> {
  const { response } = await cachedCall("supadata:get:/transcript", { query: { url: media.url } });
  const body = extractProduckBody<{ content?: string | Array<{ text: string }>; jobId?: string }>(response);
  const content = Array.isArray(body.content) ? body.content.map((s) => s.text).join("\n") : body.content;
  if (!content) {
    throw new Error(body.jobId ? "The transcript is still being generated; polling for it is not built yet." : "No transcript came back for this video.");
  }
  return {
    url: pageUrl,
    slice_id: media.id,
    kind: "video",
    title: media.title,
    path: [],
    content,
    backing: backingSentences(content, [media.title], query),
    sliceTokens: countTokens(content),
    fullPageTokens: null,
    savingsPct: null,
    warnings: [],
  };
}
