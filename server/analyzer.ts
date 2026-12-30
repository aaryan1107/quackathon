import {encode} from "gpt-tokenizer";
import * as cheerio from "cheerio";

export interface WarningItem {
  code: "limited_source" | "chart" | "table" | "prompt_injection" | "login_wall" | "stale_content" | "blank_shell" | "video_unextracted";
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
  return encode(text).length;
}

export function isDirectVideoOrSocialUrl(url: string): boolean {
  return /(?:instagram\.com\/(?:reel|reels|p|tv)\/|youtube\.com\/(?:watch|shorts|embed)|youtu\.be\/|tiktok\.com\/|x\.com\/[^/]+\/status\/|twitter\.com\/[^/]+\/status\/|vimeo\.com\/)/i.test(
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
    if (!rows.length) return;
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
    if (!/^https?:\/\//i.test(url) || seen.has(url)) return;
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

