import { replacements } from "./versions.js";
import { cachedCall, cacheDir } from "./cache.js";
import { parse, hash, type Slice } from "./slices.js";
import { sanitizeMarkdown } from "./sanitize.js";
import { mkdir, rename, writeFile, readFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { extractProduckBody, scrapeBody } from "./produck.js";
import {
  classifyMediaKind,
  estimateTokens,
  isDirectVideoOrSocialUrl,
  type MediaSlice,
  type WarningItem,
} from "./analyzer.js";
export type AgentRole = "general" | "engineering" | "sales" | "security";
export type Freshness = "any" | "day" | "week" | "month" | "year";

export interface FindResult {
  url: string;
  title: string;
  date: string | null;
  trustScore: number;
  whyItFits: string;
  sourceEngine: "exa" | "tavily";
  hasVideoHint: boolean;
}

export interface InspectOutlineItem {
  slice_id: string;
  kind: "section" | "table" | "video";
  title: string;
  tokens: number;
  relevance: number;
  mediaUrl?: string;
  mediaKind?: MediaSlice["kind"];
}

export interface InspectResult {
  url: string;
  title: string;
  date: string | null;
  fetchMode: "fast_http" | "firecrawl" | "direct_media";
  latencyMs: number;
  fullPageTokens: number;
  blocked: boolean;
  warnings: WarningItem[];
  outline: InspectOutlineItem[];
}

export interface OpenResult {
  url: string;
  slice_id: string;
  kind: "section" | "table" | "video";
  title: string;
  content: string;
  structuredTable?: { headers: string[]; rows: string[][] };
  videoMeta?: {
    mediaUrl: string;
    mediaKind: MediaSlice["kind"];
    language?: string;
    segments?: Array<{ text: string; offsetMs?: number; durationMs?: number }>;
  };
  fullPageTokens: number;
  sliceTokens: number;
  savingsPct: number;
  provenance: {
    verified: boolean;
    backingSentences: string[];
  };
  warnings: WarningItem[];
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

function freshnessToStartDate(freshness: Freshness): string | undefined {
  if (freshness === "any") return undefined;
  const now = new Date();
  const days = freshness === "day" ? 1 : freshness === "week" ? 7 : freshness === "month" ? 30 : 365;
  now.setUTCDate(now.getUTCDate() - days);
  return now.toISOString();
}

export async function find(params: { query: string; role?: AgentRole; freshness?: Freshness }): Promise<{
  query: string;
  role: AgentRole;
  freshness: Freshness;
  latencyMs: number;
  trace: { route: string; state: string }[];
  results: FindResult[];
}> {
  const started = Date.now();
  if (
    (params.role && !Object.hasOwn(ROLE_QUERY_AUGMENT, params.role)) ||
    (params.freshness && !["any", "day", "week", "month", "year"].includes(params.freshness))
  )
    throw Object.assign(Error("Invalid role or freshness"), { status: 400 });
  const role: AgentRole = params.role || "general";
  const freshness: Freshness = params.freshness || "any";
  const augmented = ROLE_QUERY_AUGMENT[role] ? `${params.query} ${ROLE_QUERY_AUGMENT[role]}` : params.query;
  const startPublishedDate = freshnessToStartDate(freshness);

  const [exaRes, tavilyRes] = await Promise.allSettled([
    cachedCall("exa:post:/search", {
      body: {
        query: augmented,
        ...(startPublishedDate ? { startPublishedDate } : {}),
      },
    }),
    cachedCall("tavily:post:/search", {
      body: {
        query: augmented,
        max_results: 6,
        ...(freshness !== "any" ? { time_range: freshness } : {}),
      },
    }),
  ]);

  const seen = new Set<string>();
  const merged: FindResult[] = [];

  if (exaRes.status === "fulfilled") {
    const body = extractProduckBody<{ results?: Array<Record<string, unknown>> }>(exaRes.value.response);
    for (const item of body.results || []) {
      const url = String(item.url || "");
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      const title = String(item.title || url);
      const rawDate = item.publishedDate ? String(item.publishedDate).slice(0, 10) : null;
      const { trustScore, whyItFits } = computeTrustAndReason(url, title, role, rawDate);
      merged.push({
        url,
        title,
        date: rawDate,
        trustScore,
        whyItFits,
        sourceEngine: "exa",
        hasVideoHint: isDirectVideoOrSocialUrl(url),
      });
    }
  }

  if (tavilyRes.status === "fulfilled") {
    const body = extractProduckBody<{ results?: Array<Record<string, unknown>> }>(tavilyRes.value.response);
    for (const item of body.results || []) {
      const url = String(item.url || "");
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      const title = String(item.title || url);
      const rawDate = item.published_date ? String(item.published_date).slice(0, 10) : null;
      const { trustScore, whyItFits } = computeTrustAndReason(url, title, role, rawDate);
      merged.push({
        url,
        title,
        date: rawDate,
        trustScore,
        whyItFits,
        sourceEngine: "tavily",
        hasVideoHint: isDirectVideoOrSocialUrl(url),
      });
    }
  }

  if (merged.length === 0 && exaRes.status === "rejected" && tavilyRes.status === "rejected") {
    throw new Error(`Both search providers failed: ${exaRes.reason}`);
  }

  const positions = { exa: 0, tavily: 0 };
  const rank = new Map(
    merged.map((item) => {
      if (replacements[item.url]) {
        item.whyItFits += " · superseded by " + replacements[item.url];
        item.trustScore = Math.max(0, item.trustScore - 0.5);
      }
      return [item, positions[item.sourceEngine]++];
    }),
  );
  merged.sort((a, b) => b.trustScore - a.trustScore + 0.04 * (rank.get(a)! - rank.get(b)!));

  return {
    query: params.query,
    role,
    freshness,
    latencyMs: Date.now() - started,
    trace: [exaRes, tavilyRes].map((r, i) => ({
      route: i ? "tavily" : "exa",
      state: r.status === "rejected" ? "failed" : r.value.cached ? "cached" : "live",
    })),
    results: merged.slice(0, 8),
  };
}

function normalize(input: string) {
  const u = URL.parse(input);
  if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password)
    throw Object.assign(Error("Expected HTTP(S) URL"), { status: 400 });
  u.hash = "";
  return u.href;
}

const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
function backing(content: string, query: string) {
  const terms = words(query).filter(
    (t) =>
      !/^(what|is|the|how|many|much|a|an|are|does|for|of|in|on|to|can|i|which|who|when|where|do|and|please)$/.test(
        t,
      ),
  );
  const match =
    terms.length &&
    content.split(/\n|(?<=[.!?])\s+/u).find((line) => {
      const w = words(line);
      return !line.endsWith("?") && w.length > terms.length && terms.every((t) => w.includes(t));
    });
  return { verified: Boolean(match), backingSentences: match ? [match] : [] };
}

export function bm25(docs: string[], query: string) {
  const lists = docs.map(words);
  const avg = lists.reduce((n, w) => n + w.length, 0) / lists.length || 1;
  const scores = lists.map(() => 0);
  for (const term of new Set(words(query))) {
    const counts = lists.map((w) => w.filter((x) => x === term).length);
    const df = counts.filter(Boolean).length;
    counts.forEach((tf, i) => {
      scores[i] +=
        (Math.log((lists.length + 1) / (df + 0.5)) * tf * 2.2) /
        (tf + 1.2 * (0.25 + (0.75 * lists[i].length) / avg));
    });
  }
  return scores;
}

const folder = (url: string) => join(cacheDir(), "pages", hash(url));
async function save(file: string, value: unknown) {
  const tmp = file + "." + crypto.randomUUID();
  await writeFile(tmp, JSON.stringify(value));
  await rename(tmp, file);
}

async function fetchPage(url: string) {
  if (isDirectVideoOrSocialUrl(url)) {
    const kind = classifyMediaKind(url);
    return {
      ...parse(url, ""),
      title: kind,
      warnings: [] as WarningItem[],
      media: [{ url, kind, title: "Spoken transcript", estimatedTokens: 0, id: "video-0" }],
    };
  }
  const raw = await cachedCall("firecrawl:post:/scrape", {
    body: { url, formats: ["rawHtml", "markdown"], onlyMainContent: false },
  });
  const data = scrapeBody(raw.response);
  const status = Number(data?.metadata?.statusCode ?? 200);
  if (status >= 400 && ![401, 403].includes(status)) throw Error("Page unavailable");
  let html = data?.rawHtml ?? data?.html;
  if (!html && data?.markdown) {
    const clean = sanitizeMarkdown(data.markdown);
    html = markdownHtml(clean.text);
  }
  if (typeof html !== "string" && ![401, 403].includes(status)) throw Error("No page content");
  const page = parse(url, html || "", status);
  if (replacements[url])
    page.warnings.push({
      code: "stale_content",
      severity: "medium",
      message: "Superseded by " + replacements[url],
    });
  if (data.truncated)
    page.warnings.push({
      code: "limited_source",
      severity: "medium",
      message:
        "Router truncated HTML. Only complete Markdown available. Hidden styles and embedded media could not be checked.",
    });
  return page;
}

function markdownHtml(md: string) {
  const lines = md.replaceAll("&", "&amp;").replaceAll("<", "&lt;").split("\n");
  let table = false,
    html = "";
  for (const line of lines) {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^[-:|\s]+$/.test(line)) continue;
      if (!table) html += "<table>";
      table = true;
      html +=
        "<tr>" +
        line
          .trim()
          .slice(1, -1)
          .split("|")
          .map((c) => "<td>" + c + "</td>")
          .join("") +
        "</tr>";
    } else {
      if (table) html += "</table>";
      table = false;
      html += /^#+ /.test(line) ? "<h2>" + line.replace(/^#+ /, "") + "</h2>" : "<p>" + line + "</p>";
    }
  }
  return html + (table ? "</table>" : "");
}

export async function inspect({ url: input, query = "" }: { url: string; query?: string }) {
  const started = performance.now(),
    url = normalize(input);
  const { slices, media, ...info } = await fetchPage(url);
  const dir = folder(url);
  await mkdir(dir, { recursive: true });
  const fullPageTokens = slices.reduce((n, s) => n + s.tokens, 0);
  const scores = bm25(
    slices.map((s) => s.title + " " + s.content),
    query,
  );
  const outline: InspectOutlineItem[] = [];
  if (media.length)
    info.warnings.push({
      code: "video_unextracted",
      severity: "low",
      message: "Open a video to request its transcript.",
    });
  if (slices.some((s) => s.kind === "table"))
    info.warnings.push({ code: "table", severity: "low", message: "Structured table available." });
  for (const [i, s] of slices.entries()) {
    if (outline.some((o) => o.slice_id === s.slice_id)) continue;
    await save(join(dir, s.slice_id), s);
    outline.push({
      slice_id: s.slice_id,
      title: s.title.slice(0, 120),
      kind: s.kind,
      tokens: s.tokens,
      relevance: +scores[i].toFixed(3),
    });
  }
  for (const m of media)
    outline.push({
      slice_id: "video-" + hash(m.url),
      kind: "video",
      title: m.title,
      tokens: 0,
      relevance: 0,
      mediaUrl: m.url,
      mediaKind: m.kind,
    });
  outline.sort((a, b) => b.relevance - a.relevance);
  const page: InspectResult = {
    ...info,
    fullPageTokens,
    outline,
    fetchMode: isDirectVideoOrSocialUrl(url) ? "direct_media" : "firecrawl",
    latencyMs: Math.round(performance.now() - started),
  };
  await save(join(dir, "outline.json"), page);
  return { ...page, status: page.blocked ? "blocked" : outline.length ? "ok" : "empty" };
}

async function transcript(item: InspectOutlineItem) {
  const url = normalize(item.mediaUrl!);
  const videoMeta: NonNullable<OpenResult["videoMeta"]> = { mediaUrl: url, mediaKind: item.mediaKind! };
  const raw = await cachedCall("supadata:get:/transcript", { query: { url } }).catch(() => null);
  const data = extractProduckBody<any>(raw?.response) ?? {};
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
  if (!page || !item || !/^(slice|video)-[a-f0-9]{64}$/.test(slice_id))
    throw Object.assign(Error("Unknown slice. Inspect the URL first."), {
      status: 404,
      available: page?.outline.slice(0, 3).map((o) => o.slice_id) ?? [],
    });
  let payload: Pick<OpenResult, "content" | "structuredTable" | "videoMeta" | "warnings">;
  if (item.kind === "video") payload = await transcript(item);
  else {
    const s: Slice = JSON.parse(await readFile(join(dir, slice_id), "utf8"));
    if ("slice-" + hash(s.content) !== slice_id) throw Error("Invalid slice digest");
    payload = { content: s.content, structuredTable: s.structuredTable, warnings: page.warnings };
  }
  const sliceTokens = estimateTokens(payload.content);
  const fullPageTokens = item.kind === "video" ? sliceTokens : page.fullPageTokens;
  await appendFile(
    join(cacheDir(), "opens.jsonl"),
    JSON.stringify({ urlHash: hash(url), slice_id, sliceTokens, fullPageTokens, at: new Date().toISOString() }) +
      "\n",
  );
  return {
    url,
    slice_id,
    kind: item.kind,
    title: item.title,
    ...payload,
    sliceTokens,
    fullPageTokens,
    savingsPct: Math.round(100 * (1 - sliceTokens / Math.max(1, fullPageTokens))),
    provenance: backing(payload.content, item.kind === "video" && payload.warnings.length ? "" : query),
  };
}
