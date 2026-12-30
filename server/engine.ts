import * as cheerio from "cheerio";
import { callProduck, extractProduckBody } from "./produck.js";
import {
  classifyMediaKind,
  detectAndStripHiddenInjections,
  detectAuthWall,
  detectMediaEmbeds,
  estimateTokens,
  extractPublishedDate,
  extractSections,
  extractTables,
  findBackingSentences,
  isDirectVideoOrSocialUrl,
  MediaSlice,
  SectionSlice,
  TableSlice,
  WarningItem,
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

interface CachedPage {
  url: string;
  title: string;
  date: string | null;
  fetchMode: InspectResult["fetchMode"];
  fullPageTokens: number;
  blocked: boolean;
  warnings: WarningItem[];
  sections: SectionSlice[];
  tables: TableSlice[];
  media: MediaSlice[];
  cachedAt: number;
}

const pageCache = new Map<string, CachedPage>();
const CACHE_TTL_MS = 10 * 60 * 1000;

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

function freshnessToStartDate(freshness: Freshness): string | undefined {
  if (freshness === "any") return undefined;
  const now = new Date();
  const days = freshness === "day" ? 1 : freshness === "week" ? 7 : freshness === "month" ? 30 : 365;
  now.setUTCDate(now.getUTCDate() - days);
  return now.toISOString();
}

export async function find(params: {
  query: string;
  role?: AgentRole;
  freshness?: Freshness;
}): Promise<{ query: string; role: AgentRole; freshness: Freshness; latencyMs: number; results: FindResult[] }> {
  const started = Date.now();
  const role: AgentRole = params.role || "general";
  const freshness: Freshness = params.freshness || "any";
  const augmented = ROLE_QUERY_AUGMENT[role] ? `${params.query} ${ROLE_QUERY_AUGMENT[role]}` : params.query;
  const startPublishedDate = freshnessToStartDate(freshness);

  const [exaRes, tavilyRes] = await Promise.allSettled([
    callProduck("exa:post:/search", {
      body: {
        query: augmented,
        ...(startPublishedDate ? { startPublishedDate } : {}),
      },
    }),
    callProduck("tavily:post:/search", {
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
    const body = extractProduckBody<{ results?: Array<Record<string, unknown>> }>(exaRes.value);
    for (const item of body.results || []) {
      const url = String(item.url || "");
      if (!url || seen.has(url)) continue;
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
    const body = extractProduckBody<{ results?: Array<Record<string, unknown>> }>(tavilyRes.value);
    for (const item of body.results || []) {
      const url = String(item.url || "");
      if (!url || seen.has(url)) continue;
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

  merged.sort((a, b) => b.trustScore - a.trustScore);

  return {
    query: params.query,
    role,
    freshness,
    latencyMs: Date.now() - started,
    results: merged.slice(0, 8),
  };
}

async function fetchAndParsePage(url: string, query: string): Promise<CachedPage> {
  if (isDirectVideoOrSocialUrl(url)) {
    const kind = classifyMediaKind(url);
    return {
      url,
      title: `Video / Social Media (${kind})`,
      date: null,
      fetchMode: "direct_media",
      fullPageTokens: 1200,
      blocked: false,
      warnings: [
        {
          code: "video_unextracted",
          severity: "low",
          message: `Detected ${kind} URL. Open slice "video-0" to extract spoken transcript via Supadata.`,
        },
      ],
      sections: [],
      tables: [],
      media: [
        {
          id: "video-0",
          kind,
          url,
          title: `Spoken Transcript & Context (${kind})`,
          estimatedTokens: 350,
        },
      ],
      cachedAt: Date.now(),
    };
  }

  let html = "";
  let status = 200;
  let fetchMode: CachedPage["fetchMode"] = "fast_http";

  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "QuackLens-AgentSearch/1.0 (+https://github.com/aaryan1107/quackathon)",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(8000),
    });
    status = res.status;
    html = await res.text();
  } catch {
    html = "";
  }

  const $initial = cheerio.load(html || "<html><body></body></html>");
  const initialText = $initial("body").text().replace(/\s+/g, " ").trim();
  const authOrShell = detectAuthWall(status, initialText, html);

  // Fallback to Firecrawl if fast HTTP hit an empty JS shell or failed
  if ((!html || authOrShell?.code === "blank_shell") && status < 400) {
    try {
      const fcRaw = await callProduck("firecrawl:post:/scrape", {
        body: {
          url,
          formats: ["html", "markdown"],
          onlyMainContent: true,
        },
      });
      const fcBody = extractProduckBody<{
        data?: { html?: string; markdown?: string; metadata?: Record<string, unknown> };
        html?: string;
        markdown?: string;
      }>(fcRaw);
      const fcHtml = fcBody.data?.html || fcBody.html || "";
      if (fcHtml) {
        html = fcHtml;
        fetchMode = "firecrawl";
      }
    } catch {
      // Keep initial fast HTTP result if Firecrawl fails
    }
  }

  const $ = cheerio.load(html || "<html><body></body></html>");
  const warnings: WarningItem[] = [];

  const injectionWarnings = detectAndStripHiddenInjections($);
  warnings.push(...injectionWarnings);

  const visibleText = $("body").text().replace(/\s+/g, " ").trim();
  const fullPageTokens = estimateTokens(visibleText || html);

  const finalAuth = detectAuthWall(status, visibleText, html);
  const blocked = finalAuth?.code === "login_wall";
  if (finalAuth) warnings.push(finalAuth);

  const date = extractPublishedDate($, html);
  const title = $("title").first().text().trim() || $("h1").first().text().trim() || url;
  const tables = extractTables($);
  const media = detectMediaEmbeds($, url);
  const sections = extractSections($, query);

  if (media.length > 0) {
    warnings.push({
      code: "video_unextracted",
      severity: "low",
      message: `Detected ${media.length} embedded video/social link(s). Open video-0 to extract spoken context.`,
    });
  }

  const cached: CachedPage = {
    url,
    title,
    date,
    fetchMode,
    fullPageTokens,
    blocked,
    warnings,
    sections,
    tables,
    media,
    cachedAt: Date.now(),
  };

  pageCache.set(url, cached);
  return cached;
}

export async function inspect(params: { url: string; query?: string }): Promise<InspectResult> {
  const started = Date.now();
  const query = params.query || "";
  const page = await fetchAndParsePage(params.url, query);

  const outline: InspectOutlineItem[] = [
    ...page.media.map((m) => ({
      slice_id: m.id,
      kind: "video" as const,
      title: m.title,
      tokens: m.estimatedTokens,
      relevance: 1,
      mediaUrl: m.url,
      mediaKind: m.kind,
    })),
    ...page.tables.map((t) => ({
      slice_id: t.id,
      kind: "table" as const,
      title: t.title,
      tokens: t.tokens,
      relevance: 0.9,
    })),
    ...page.sections.map((s) => ({
      slice_id: s.id,
      kind: "section" as const,
      title: s.title,
      tokens: s.tokens,
      relevance: s.relevance,
    })),
  ];

  outline.sort((a, b) => b.relevance - a.relevance);

  return {
    url: page.url,
    title: page.title,
    date: page.date,
    fetchMode: page.fetchMode,
    latencyMs: Date.now() - started,
    fullPageTokens: page.fullPageTokens,
    blocked: page.blocked,
    warnings: page.warnings,
    outline: outline.slice(0, 20),
  };
}

export async function open(params: {
  url: string;
  slice_id: string;
  query?: string;
}): Promise<OpenResult> {
  const query = params.query || "";
  const cached = pageCache.get(params.url);
  const page =
    cached && Date.now() - cached.cachedAt < CACHE_TTL_MS
      ? cached
      : await fetchAndParsePage(params.url, query);

  if (params.slice_id.startsWith("video-")) {
    const media = page.media.find((m) => m.id === params.slice_id) || page.media[0];
    if (!media) {
      throw new Error(`Video slice ${params.slice_id} not found on ${params.url}`);
    }
    const raw = await callProduck<{ status?: number; body?: Record<string, unknown> }>("supadata:get:/transcript", {
      query: { url: media.url },
    });
    const body = extractProduckBody<{
      content?: string | Array<{ text: string; offset?: number; duration?: number }>;
      lang?: string;
      jobId?: string;
      error?: string;
    }>(raw);

    let fullTranscript = "";
    let segments: Array<{ text: string; offsetMs?: number; durationMs?: number }> = [];
    const extraWarnings = [...page.warnings];

    if (typeof body.content === "string") {
      fullTranscript = body.content;
    } else if (Array.isArray(body.content)) {
      segments = body.content.map((seg) => ({
        text: seg.text,
        offsetMs: seg.offset,
        durationMs: seg.duration,
      }));
      fullTranscript = body.content.map((s) => s.text).join(" ");
    } else if (body.jobId) {
      fullTranscript = `Transcript job queued on Supadata (jobId: ${body.jobId}). Retry in a few seconds.`;
    } else {
      // Fallback to Firecrawl page/metadata extraction if Supadata upstream returns an error
      try {
        const fcRaw = await callProduck("firecrawl:post:/scrape", {
          body: { url: media.url, formats: ["markdown"], onlyMainContent: true },
        });
        const fcBody = extractProduckBody<{ data?: { markdown?: string }; markdown?: string }>(fcRaw);
        const md = (fcBody.data?.markdown || fcBody.markdown || "").trim();
        if (md) {
          fullTranscript = md.slice(0, 4000);
          extraWarnings.push({
            code: "video_unextracted",
            severity: "medium",
            message: `Supadata transcript unavailable (${body.error || raw.status || "upstream error"}); fell back to page/metadata context via Firecrawl.`,
          });
        }
      } catch {
        // Ignore fallback error
      }
      if (!fullTranscript) {
        fullTranscript = `Transcript unavailable (${body.error || `HTTP ${raw.status ?? "error"}`}).`;
      }
    }

    const sliceTokens = estimateTokens(fullTranscript);
    const provenance = findBackingSentences(fullTranscript, query);
    const savingsPct = Math.max(
      0,
      Math.round(((page.fullPageTokens - sliceTokens) / Math.max(page.fullPageTokens, sliceTokens, 1)) * 100)
    );

    return {
      url: page.url,
      slice_id: media.id,
      kind: "video",
      title: media.title,
      content: fullTranscript,
      videoMeta: {
        mediaUrl: media.url,
        mediaKind: media.kind,
        language: body.lang,
        segments: segments.slice(0, 40),
      },
      fullPageTokens: page.fullPageTokens,
      sliceTokens,
      savingsPct,
      provenance,
      warnings: extraWarnings,
    };
  }

  if (params.slice_id.startsWith("table-")) {
    const table = page.tables.find((t) => t.id === params.slice_id);
    if (!table) {
      throw new Error(`Table slice ${params.slice_id} not found on ${params.url}`);
    }
    const provenance = findBackingSentences(table.markdown, query);
    const savingsPct = Math.max(
      0,
      Math.round(((page.fullPageTokens - table.tokens) / Math.max(page.fullPageTokens, 1)) * 100)
    );
    return {
      url: page.url,
      slice_id: table.id,
      kind: "table",
      title: table.title,
      content: table.markdown,
      structuredTable: { headers: table.headers, rows: table.rows },
      fullPageTokens: page.fullPageTokens,
      sliceTokens: table.tokens,
      savingsPct,
      provenance,
      warnings: page.warnings,
    };
  }

  const section = page.sections.find((s) => s.id === params.slice_id) || page.sections[0];
  if (!section) {
    throw new Error(`Section slice ${params.slice_id} not found on ${params.url}`);
  }
  const provenance = findBackingSentences(section.text, query);
  const savingsPct = Math.max(
    0,
    Math.round(((page.fullPageTokens - section.tokens) / Math.max(page.fullPageTokens, 1)) * 100)
  );
  return {
    url: page.url,
    slice_id: section.id,
    kind: "section",
    title: section.title,
    content: section.text,
    fullPageTokens: page.fullPageTokens,
    sliceTokens: section.tokens,
    savingsPct,
    provenance,
    warnings: page.warnings,
  };
}
