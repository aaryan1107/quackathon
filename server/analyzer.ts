import { createHash } from "node:crypto";
import * as cheerio from "cheerio";

export interface WarningItem {
  code:
    | "chart" | "table" | "limited_source" | "stale_content"
    | "prompt_injection"
    | "hidden_text"
    | "login_wall"
    | "blank_shell"| "too_complex"
    | "http_error"
    | "empty_page"
    | "partial_page"
    | "video_unextracted";
  severity: "high" | "medium" | "low";
  message: string;
}

export interface MediaSlice {
  id: string;
  kind: "instagram_reel" | "youtube" | "tiktok" | "video_embed" | "twitter_video";
  url: string;
  title: string;
}

export const mediaId = (url: string) => `video-${createHash("sha256").update(url).digest("hex").slice(0, 12)}`;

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
    };
  }
  if (text.trim().length < 80 && /<div[^>]+id=["'](?:root|app|__next)["']/i.test(html)) {
    return {
      code: "blank_shell",
      severity: "medium",
      message: "The page is an empty JavaScript shell; its content never rendered.",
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

export function detectMediaEmbeds($: cheerio.CheerioAPI, pageUrl: string): MediaSlice[] {
  const embeds: MediaSlice[] = [];
  const seen = new Set<string>();

  const pushEmbed = (url: string, title: string) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    embeds.push({
      id: mediaId(url),
      kind: classifyMediaKind(url),
      url,
      title: title || `Embedded video (${classifyMediaKind(url)})`,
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
