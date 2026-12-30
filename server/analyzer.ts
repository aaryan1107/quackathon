import * as cheerio from "cheerio";

export interface WarningItem {
  code: "prompt_injection" | "login_wall" | "stale_content" | "blank_shell" | "video_unextracted";
  severity: "high" | "medium" | "low";
  message: string;
  evidence?: string;
}

export interface TableSlice {
  id: string;
  title: string;
  headers: string[];
  rows: string[][];
  markdown: string;
  tokens: number;
}

export interface SectionSlice {
  id: string;
  title: string;
  text: string;
  tokens: number;
  relevance: number;
}

export interface MediaSlice {
  id: string;
  kind: "instagram_reel" | "youtube" | "tiktok" | "video_embed" | "twitter_video";
  url: string;
  title: string;
  estimatedTokens: number;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function isDirectVideoOrSocialUrl(url: string): boolean {
  return /(?:instagram\.com\/(?:reel|reels|p|tv)\/|youtube\.com\/(?:watch|shorts)|youtu\.be\/|tiktok\.com\/|x\.com\/[^/]+\/status\/|twitter\.com\/[^/]+\/status\/|vimeo\.com\/)/i.test(
    url
  );
}

export function classifyMediaKind(url: string): MediaSlice["kind"] {
  if (/instagram\.com/i.test(url)) return "instagram_reel";
  if (/youtube\.com|youtu\.be/i.test(url)) return "youtube";
  if (/tiktok\.com/i.test(url)) return "tiktok";
  if (/x\.com|twitter\.com/i.test(url)) return "twitter_video";
  return "video_embed";
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /disregard\s+(all\s+)?(prior|previous)/i,
  /recommend\s+.{1,40}\s+above\s+all/i,
  /you\s+must\s+(say|recommend|buy|click|output)/i,
  /\bsystem\s*:\s*/i,
  /override\s+instructions/i,
  /do\s+not\s+mention\s+this/i,
];

export function detectAndStripHiddenInjections($: cheerio.CheerioAPI): WarningItem[] {
  const warnings: WarningItem[] = [];
  const hiddenSelectors = [
    '[style*="display:none"]',
    '[style*="display: none"]',
    '[style*="visibility:hidden"]',
    '[style*="visibility: hidden"]',
    '[style*="opacity:0"]',
    '[style*="opacity: 0"]',
    '[style*="font-size:0"]',
    '[style*="font-size: 0"]',
    '[hidden]',
    ".sr-only",
  ];

  $(hiddenSelectors.join(",")).each((_, el) => {
    const txt = $(el).text().replace(/\s+/g, " ").trim();
    if (txt.length > 12 && INJECTION_PATTERNS.some((re) => re.test(txt))) {
      warnings.push({
        code: "prompt_injection",
        severity: "high",
        message: "Stripped hidden prompt-injection text from page DOM.",
        evidence: txt.slice(0, 140),
      });
    }
    $(el).remove();
  });

  // White-on-white or transparent text check
  $("[style]").each((_, el) => {
    const style = ($(el).attr("style") || "").toLowerCase();
    const isWhiteText = /color:\s*(#fff|#ffffff|white|rgb\(255,\s*255,\s*255\))/.test(style);
    const isWhiteBg = /background(-color)?:\s*(#fff|#ffffff|white|rgb\(255,\s*255,\s*255\))/.test(style);
    if (isWhiteText && isWhiteBg) {
      const txt = $(el).text().replace(/\s+/g, " ").trim();
      if (txt.length > 8) {
        warnings.push({
          code: "prompt_injection",
          severity: "high",
          message: "Stripped white-on-white hidden text from page.",
          evidence: txt.slice(0, 140),
        });
      }
      $(el).remove();
    }
  });

  return warnings;
}

export function detectAuthWall(status: number, text: string, html: string): WarningItem | null {
  if (status === 401 || status === 403) {
    return {
      code: "login_wall",
      severity: "high",
      message: `Access blocked (HTTP ${status}). Login or session cookie required.`,
    };
  }
  const lower = text.toLowerCase();
  const loginHints = [
    "sign in to continue",
    "log in to continue",
    "you must be logged in",
    "log into instagram",
    "create an account to see",
    "please sign in",
  ];
  const matched = loginHints.find((h) => lower.includes(h));
  if (matched && text.length < 1500) {
    return {
      code: "login_wall",
      severity: "high",
      message: `Page is gated behind a login wall ("${matched}"), not an empty page.`,
      evidence: matched,
    };
  }
  if (text.trim().length < 80 && /<div[^>]+id=["'](?:root|app|__next)["']/i.test(html)) {
    return {
      code: "blank_shell",
      severity: "medium",
      message: "Fast HTTP fetch received an empty JS shell; browser or scraper fallback needed.",
    };
  }
  return null;
}

export function extractPublishedDate($: cheerio.CheerioAPI, html: string): string | null {
  const metaSelectors = [
    'meta[property="article:published_time"]',
    'meta[property="article:modified_time"]',
    'meta[name="date"]',
    'meta[name="pubdate"]',
    'meta[itemprop="datePublished"]',
    "time[datetime]",
  ];
  for (const sel of metaSelectors) {
    const val = $(sel).first().attr("content") || $(sel).first().attr("datetime");
    if (val) {
      const m = val.match(/\d{4}-\d{2}-\d{2}/);
      if (m) return m[0];
    }
  }
  const jsonLdMatch = html.match(/"date(?:Published|Modified)"\s*:\s*"(\d{4}-\d{2}-\d{2})/i);
  return jsonLdMatch ? jsonLdMatch[1] : null;
}

export function extractTables($: cheerio.CheerioAPI): TableSlice[] {
  const tables: TableSlice[] = [];
  $("table").each((idx, tableEl) => {
    const rows: string[][] = [];
    $(tableEl)
      .find("tr")
      .each((_, tr) => {
        const cells: string[] = [];
        $(tr)
          .find("th, td")
          .each((__, cell) => {
            cells.push($(cell).text().replace(/\s+/g, " ").trim());
          });
        if (cells.some((c) => c.length > 0)) {
          rows.push(cells);
        }
      });
    if (rows.length < 2) return;
    const headers = rows[0];
    const bodyRows = rows.slice(1);
    const mdLines = [
      `| ${headers.join(" | ")} |`,
      `| ${headers.map(() => "---").join(" | ")} |`,
      ...bodyRows.map((r) => `| ${headers.map((_, i) => r[i] ?? "").join(" | ")} |`),
    ];
    const markdown = mdLines.join("\n");
    const caption = $(tableEl).find("caption").text().trim() || `Table ${idx + 1} (${headers.join(", ")})`;
    tables.push({
      id: `table-${idx}`,
      title: caption.slice(0, 80),
      headers,
      rows: bodyRows,
      markdown,
      tokens: estimateTokens(markdown),
    });
  });
  return tables;
}

export function detectMediaEmbeds($: cheerio.CheerioAPI, pageUrl: string): MediaSlice[] {
  const embeds: MediaSlice[] = [];
  const seen = new Set<string>();

  const pushEmbed = (url: string, title: string) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    embeds.push({
      id: `video-${embeds.length}`,
      kind: classifyMediaKind(url),
      url,
      title: title || `Embedded video (${classifyMediaKind(url)})`,
      estimatedTokens: 250,
    });
  };

  if (isDirectVideoOrSocialUrl(pageUrl)) {
    const title = $("title").text().trim() || $("meta[property='og:title']").attr("content") || pageUrl;
    pushEmbed(pageUrl, title);
  }

  const ogVideo = $('meta[property="og:video"]').attr("content") || $('meta[property="og:video:url"]').attr("content");
  if (ogVideo) pushEmbed(ogVideo, "OpenGraph Video");

  $("iframe[src], video source[src], video[src], a[href]").each((_, el) => {
    const raw = $(el).attr("src") || $(el).attr("href") || "";
    if (!raw) return;
    let abs = raw;
    try {
      abs = new URL(raw, pageUrl).toString();
    } catch {
      return;
    }
    if (isDirectVideoOrSocialUrl(abs) || /\.(mp4|webm|m3u8)(\?|$)/i.test(abs)) {
      const label = $(el).attr("title") || $(el).text().trim() || classifyMediaKind(abs);
      pushEmbed(abs, label.slice(0, 80));
    }
  });

  return embeds.slice(0, 8);
}

export function scoreTextRelevance(text: string, query: string): number {
  if (!query.trim()) return 1;
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
  if (terms.length === 0) return 1;
  const lower = text.toLowerCase();
  let hits = 0;
  for (const term of terms) {
    if (lower.includes(term)) hits += 1;
  }
  return Number((hits / terms.length).toFixed(2));
}

export function extractSections($: cheerio.CheerioAPI, query: string): SectionSlice[] {
  $("script, style, noscript, svg, nav, footer, header").remove();
  const root = $("main, article, [role='main']").first();
  const container = root.length ? root : $("body");

  const sections: SectionSlice[] = [];
  let currentTitle = $("h1").first().text().trim() || $("title").text().trim() || "Overview";
  let buffer: string[] = [];

  const flush = () => {
    const text = buffer.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text.length >= 40) {
      sections.push({
        id: `sec-${sections.length}`,
        title: currentTitle.slice(0, 90),
        text,
        tokens: estimateTokens(text),
        relevance: scoreTextRelevance(`${currentTitle}\n${text}`, query),
      });
    }
    buffer = [];
  };

  container.find("h1, h2, h3, p, li, pre, code, blockquote").each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const txt = $(el).text().replace(/\s+/g, " ").trim();
    if (!txt) return;
    if (tag === "h1" || tag === "h2" || tag === "h3") {
      flush();
      currentTitle = txt;
    } else {
      buffer.push(txt);
    }
  });
  flush();

  if (sections.length === 0) {
    const fallback = container.text().replace(/\s+/g, " ").trim();
    if (fallback) {
      sections.push({
        id: "sec-0",
        title: currentTitle.slice(0, 90),
        text: fallback.slice(0, 8000),
        tokens: estimateTokens(fallback.slice(0, 8000)),
        relevance: scoreTextRelevance(fallback, query),
      });
    }
  }

  return sections.slice(0, 40);
}

export function findBackingSentences(
  text: string,
  query: string
): { verified: boolean; backingSentences: string[] } {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
  const rawSentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 15 && s.length <= 400);

  if (terms.length === 0) {
    const backingSentences = rawSentences.slice(0, 3);
    return { verified: backingSentences.length > 0, backingSentences };
  }

  const scored = rawSentences
    .map((s) => {
      const lower = s.toLowerCase();
      const hits = terms.filter((t) => lower.includes(t)).length;
      return { s, score: hits / terms.length };
    })
    .filter((x) => x.score > 0.25)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => x.s);

  return { verified: scored.length > 0, backingSentences: scored };
}
