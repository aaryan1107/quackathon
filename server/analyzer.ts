import { createHash } from "node:crypto";
import * as cheerio from "cheerio";

export interface WarningItem {
  code:
    | "chart" | "table" | "limited_source" | "stale_content"
    | "prompt_injection"
    | "hidden_text"
    | "login_wall"
    | "bot_check" | "cookie_wall" | "paywall"
    | "blank_shell"| "too_complex"
    | "http_error"
    | "empty_page"
    | "partial_page" | "list_cut"
    | "needs_script"
    | "video_unextracted";
  severity: "high" | "medium" | "low";
  message: string;
}

export interface MediaSlice {
  id: string;
  kind: "instagram_reel" | "youtube" | "tiktok" | "video_embed" | "twitter_video" | "audio";
  url: string;
  title: string;
}

export const mediaId = (url: string) => `video-${createHash("sha256").update(url).digest("hex").slice(0, 12)}`;

export function isDirectVideoOrSocialUrl(url: string): boolean {
  return /(?:instagram\.com\/(?:reel|reels|p|tv)\/|youtube\.com\/(?:watch|shorts|embed)|youtu\.be\/|tiktok\.com\/|x\.com\/[^/]+\/status\/|twitter\.com\/[^/]+\/status\/|vimeo\.com\/)/i.test(
    url
  );
}

const AUDIO = /\.(mp3|m4a|wav|ogg|oga|opus|flac|aac)(\?|$)/i;
export function classifyMediaKind(url: string): MediaSlice["kind"] {
  if (/instagram\.com/i.test(url)) return "instagram_reel";
  if (/youtube\.com|youtu\.be/i.test(url)) return "youtube";
  if (/tiktok\.com/i.test(url)) return "tiktok";
  if (/x\.com|twitter\.com/i.test(url)) return "twitter_video";
  if (AUDIO.test(url)) return "audio";
  return "video_embed";
}

// A page can load normally and still hold only a wall. Checking what was read, and not just its status code,
// follows the idea of content validation in hermes-sift (MIT, github.com/Pressimize/hermes-sift). No code was copied.
const WALLS: { code: "bot_check" | "cookie_wall" | "paywall"; says: RegExp; message: string }[] = [
  {
    code: "bot_check",
    says: /\b(verify(ing)? (that )?you are (a )?human|are you (a )?(human|robot)|(confirm|prove) (that )?you('re| are) (not a (ro)?bot|(a )?human)|i'?m not a robot|checking (your browser|if the site connection is secure)|complete the (captcha|security check)|unusual traffic from your|(enable|turn on) javascript and cookies to continue|press (and|&) hold to confirm|pardon our interruption|(sorry, )?you have been blocked|request unsuccessful\. incapsula|client challenge|attention required! \| cloudflare|you don't have permission to access .{1,200} on this server)\b|^\W*just a moment\b/i,
    message: "The site answered with a check for bots instead of the page.",
  },
  {
    code: "paywall",
    says: /\b(subscribe (now )?to (continue|keep|read|unlock)|(continue|keep) reading (with|by) (a )?subscri|(this|the full) (article|story|content) is (only )?(for|available to) (paying |paid )?(subscribers|members)|subscribers? only (article|story|content)|you('ve| have) (reached|read|used) (your|all|the) (\w+ ){0,4}(free|monthly) (\w+ )?(articles?|stories|limit)|to (read|unlock) (the (full|rest)|this) (\w+ )?(article|story)?,? ?(subscribe|become a member))/i,
    message: "The rest of the page is behind a paywall.",
  },
  {
    code: "cookie_wall",
    says: /\b(accept|consent to|agree to|allow|enable) (\w+ ){0,3}cookies? (to|before|in order to) (continue|proceed|access|view|read|enter|use)\b|\bbefore you continue to\b|^\W*(we|this (web)?site) (and our (\d+ )?partners )?(uses?|stores?) (\w+ ){0,3}cookies\b/i,
    message: "The site shows only a cookie notice until it is accepted.",
  },
];
/** The wall is all there is, or it is where a preview stops. A long page that merely mentions one is a page. */
export function detectWall(text: string): (WarningItem & { preview: boolean }) | null {
  const body = text.trim();
  const short = body.split(/\s+/).length < 120;
  for (const { code, says, message } of WALLS) {
    if (short && says.test(body)) return { code, severity: "high", message, preview: false };
    if (code === "paywall" && says.test(body.slice(-400))) return { code, severity: "high", message, preview: true };
  }
  return null;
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
  // The whole page is a request to switch scripts on.
  if (text.trim().length < 400 && /\b(?:enable|turn on|activate|requires?|need) javascript\b|\bjavascript (?:is |must be |has to be )?(?:disabled|required|enabled|turned off|not enabled)\b/i.test(text)) {
    return { code: "blank_shell", severity: "medium", message: "The page needs JavaScript; its content never rendered." };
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

export interface Picture {
  url: string;
  /** What the page says it shows. */
  label: string;
}
/** Pictures the page presents as content. Its words may be worth reading when a question is about a picture. */
export function detectPictures($: cheerio.CheerioAPI, pageUrl: string): Picture[] {
  const found = new Map<string, Picture>();
  $("figure img, main img, article img, img[alt]").each((_, el) => {
    const img = $(el);
    if (Number(img.attr("width")) < 200 && !img.attr("srcset")) return; // an icon
    const sizes = (img.attr("srcset") ?? "").split(/,\s+/).map((s) => s.trim().split(/\s+/)).filter(([u, size]) => u && /^[\d.]+[wx]$/.test(size ?? ""));
    // Small copies are hard to read, so the largest one is taken.
    const largest = sizes.sort((a, b) => parseFloat(b[1]) - parseFloat(a[1]))[0]?.[0];
    const url = URL.parse(largest || img.attr("src") || img.attr("data-src") || "", pageUrl);
    if (!url || url.protocol !== "https:" || !/\.(png|jpe?g|webp|gif)$/i.test(url.pathname)) return;
    const label = [img.attr("alt"), img.closest("figure").find("figcaption").first().text(), url.pathname.split("/").at(-1)!.replace(/(%[0-9a-f]{2}|[-_.])+/gi, " ")]
      .filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!found.has(url.href)) found.set(url.href, { url: url.href, label });
  });
  return [...found.values()].slice(0, 20);
}

const TRANSCRIPT = /^\W*(?:(?:read|view|see|open|download|get|show|the|a|full|complete|episode|video|audio|podcast|interview|text|english) )*transcript\b(?! (?:request|service|fee|order))/i;
/** What the page itself wrote down of its recordings: caption files and links to a transcript. Better than any listening. */
export function detectTranscripts($: cheerio.CheerioAPI, pageUrl: string): string[] {
  const tracks = $("video track[src], audio track[src]").toArray().filter((t) => /^(captions|subtitles)?$/i.test($(t).attr("kind") ?? ""));
  const english = tracks.filter((t) => /^en\b/i.test($(t).attr("srclang") ?? ""));
  const links = $("a[href]").toArray().filter((a) => /\.(vtt|srt)$/i.test(URL.parse($(a).attr("href")!, pageUrl)?.pathname ?? "") || TRANSCRIPT.test($(a).text()));
  const here = pageUrl.split("#")[0];
  const found = [...(english.length ? english : tracks.slice(0, 1)).map((t) => $(t).attr("src")!), ...links.map((a) => $(a).attr("href")!)]
    .map((href) => URL.parse(href, pageUrl))
    .filter((url) => url?.protocol === "https:" && url.href.split("#")[0] !== here)
    .map((url) => url!.href.split("#")[0]);
  return [...new Set(found)].slice(0, 8);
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
      title: title || (classifyMediaKind(url) === "audio" ? "Embedded audio" : `Embedded video (${classifyMediaKind(url)})`),
    });
  };

  if (isDirectVideoOrSocialUrl(pageUrl)) {
    const title = $("title").text().trim() || $("meta[property='og:title']").attr("content") || pageUrl;
    pushEmbed(pageUrl, title);
  }

  const ogVideo = $('meta[property="og:video"]').attr("content") || $('meta[property="og:video:url"]').attr("content");
  if (ogVideo) pushEmbed(ogVideo, "OpenGraph Video");

  $("iframe[src], video source[src], video[src], audio source[src], audio[src], a[href]").each((_, el) => {
    const raw = $(el).attr("src") || $(el).attr("href") || "";
    if (!raw) return;
    let abs = raw;
    try {
      abs = new URL(raw, pageUrl).toString();
    } catch {
      return;
    }
    if (isDirectVideoOrSocialUrl(abs) || /\.(mp4|webm|m3u8)(\?|$)/i.test(abs) || AUDIO.test(abs)) {
      const label = $(el).attr("title") || $(el).text().trim() || classifyMediaKind(abs);
      pushEmbed(abs, label.slice(0, 80));
    }
  });

  return embeds.slice(0, 8);
}
