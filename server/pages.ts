// url -> sliced page. Every fetch goes through Firecrawl on Produck, by way of the disk cache.
import * as cheerio from "cheerio";
import {
  detectAuthWall, detectWall,
  detectMediaEmbeds,
  detectPictures,
  detectTranscripts,
  type Picture,
  type MediaSlice,
  type WarningItem,
} from "./analyzer.js";
import { outdatedNotice, pageDates, statedVersion, type Outdated } from "./age.js";
import { scrapeBody } from "./produck.js";
import { cachedCall, DIRECT } from "./cache.js";
import { refuseHidden } from "./guard.js";
import { emptyReport, sanitizeHtml, sanitizeMarkdown, tooComplex, type HiddenReport } from "./sanitize.js";
import { countTokens, sliceHtml, sliceMarkdown, type Slice } from "./slices.js";

export interface RawPage {
  url: string;
  html?: string;
  markdown?: string;
  status?: number;
  title?: string;
  /** Plain text: symbols in it are content, not formatting. */
  literal?: boolean;
  /** The source was cut short and the rest could not be fetched. */
  partial?: boolean;
}

export interface Page {
  url: string;
  title: string;
  date: string | null;
  modified: string | null;
  /** The page says it has been replaced, or that its subject is no longer maintained. */
  outdated: Outdated | null;
  format: "html" | "markdown";
  /** Tokens in everything a reader could see on the page: the price of not slicing. */
  fullPageTokens: number;
  blocked: boolean;
  hidden: HiddenReport;
  warnings: WarningItem[];
  slices: Slice[];
  media: MediaSlice[];
  pictures: Picture[];
  transcripts: string[];
  /** The page's own visible link to its next page, on the same origin. */
  next: string | null;
}

const NEXT_TEXT = /^[‹«←<]?\s*(?:(?:go to |view )?(?:the )?next(?: page| \d+| results| posts| entries)?|older(?: posts| entries| articles| stories)?|more results|siguiente|página siguiente|suivante?|page suivante|nächste(?: seite)?|weiter|avanti|pagina successiva|próxim[ao](?: página)?|volgende|次へ|次のページ|下一页|下一頁|다음)\s*(?:[›»→>⟩❯]|&raquo;)*$|^[›»❯]$/i;
/** "Showing 1-25 of 312 results": how much of a list this page holds, by its own count. */
const SHOWING = /\b(?:showing|displaying|viewing|results?|items?|entries)\s+(?:results |items |entries |records )?(\d[\d,]*)\s*(?:-|–|—|to|through)\s*(\d[\d,]*)\s+(?:of|out of)\s+(?:about |over |approximately )?(\d[\d,]*)\b/i;
/** "Total of 731 entries: 1-50 51-100", and a line that reads "Page 1 of 12". */
const TOTAL_OF = /\b(\d[\d,]*)\s+(?:entries|results|items|records)\s*:\s*(\d[\d,]*)\s*[-–]\s*(\d[\d,]*)\b/i;
const PAGE_OF = /^\W*page\s+(\d+)\s+of\s+(\d+)\W*$/im;
/** A few loose words and no sentence, on a page with scripts: the content is put there by a script that never ran. */
function needsScript($: cheerio.CheerioAPI, article: string): boolean {
  const words = article.split(/\s+/).filter(Boolean).length;
  return words < 40 && !/[\p{L}\d][.!?]["')\]]?(?:\s|$)/u.test(article) && $("script").toArray().some((s) => /\b(?:fetch|ajax|getJSON|XMLHttpRequest|document\.write|innerHTML|append|createElement|render)\b/.test($(s).text()));
}
/** True when the page shows only part of its list. What is missing may be one click away or need a script. */
function listCut(text: string): boolean {
  const [, from, to, all] = (text.match(SHOWING) ?? []).map((n) => Number(n.replaceAll(",", "")));
  const [, whole, first, last] = (text.match(TOTAL_OF) ?? []).map((n) => Number(n.replaceAll(",", "")));
  const [, page, pages] = (text.match(PAGE_OF) ?? []).map(Number);
  return (!!all && from <= to && to < all) || (!!whole && first <= last && last < whole) || (!!pages && page < pages);
}
function sameOrigin(href: string | undefined, url: string): string | null {
  const to = href ? URL.parse(href, url) : null;
  const from = URL.parse(url);
  if (!to || !from || to.origin !== from.origin || to.username || to.password) return null;
  to.hash = "";
  from.hash = "";
  return to.href === from.href ? null : to.href;
}

/** Runs after hidden elements are gone: a link nobody can see must not cause a request. */
function nextLink($: cheerio.CheerioAPI, url: string): string | null {
  const marked = $('link[rel~="next"], a[rel~="next"]').toArray();
  const labelled = $("a[href]")
    .toArray()
    .filter((a) => NEXT_TEXT.test($(a).attr("aria-label")?.trim() || $(a).text().trim()));
  for (const el of [...marked, ...labelled]) {
    const href = sameOrigin($(el).attr("href"), url);
    if (href) return href;
  }
  return null;
}

function nextMarkdownLink(md: string, url: string): string | null {
  for (const [, text, href] of md.matchAll(/\[([^\]]{1,40})\]\(([^)\s]{1,2000})\)/g)) {
    const found = NEXT_TEXT.test(text.trim()) ? sameOrigin(href, url) : null;
    if (found) return found;
  }
  return null;
}

/** Counts only. Quoting what was removed would hand the order to the agent. */
function hiddenWarning(hidden: HiddenReport): WarningItem[] {
  const how = Object.entries(hidden.removed)
    .map(([technique, n]) => `${technique} ${n}`)
    .join(", ");
  if (hidden.instructions) {
    return [
      {
        code: "prompt_injection",
        severity: "high",
        message: `Removed ${hidden.instructions} hidden instruction${hidden.instructions > 1 ? "s" : ""} aimed at agents (hidden text by technique: ${how}).`,
      },
    ];
  }
  if (!hidden.total) return [];
  return [
    {
      code: "hidden_text",
      severity: "low",
      message: `Removed ${hidden.total} hidden elements holding text (${how}).`,
    },
  ];
}

/** Pure: no network, so planted benchmark pages take the same path as real ones. */
export function parsePage(raw: RawPage): Page {
  const status = raw.status ?? 200;
  let refused = !!raw.html && tooComplex(raw.html);
  let html = refused ? "" : (raw.html ?? "");
  let format: Page["format"] = "html";
  let $ = cheerio.load(html);
  const report = sanitizeHtml($);
  if (!report) {
    refused = true;
    html = "";
    $ = cheerio.load(html);
  }
  let hidden = report ?? emptyReport();
  let title =
    $("title").first().text().replace(/\s+/g, " ").trim() || raw.title || $("h1").first().text().trim() || raw.url;
  const media = html ? detectMediaEmbeds($, raw.url) : [];
  const pictures = html ? detectPictures($, raw.url) : [];
  const transcripts = html ? detectTranscripts($, raw.url) : [];
  let slices = html ? sliceHtml($, title) : [];
  let next = html ? nextLink($, raw.url) : null;

  // PDFs have no HTML, and a page rendered by JavaScript may only have content in the Markdown.
  // When the page's own styles could not be resolved, neither copy is known to be free of hidden text.
  if (raw.markdown && report && !slices.some((s) => !s.chrome)) {
    const cleaned = sanitizeMarkdown(raw.markdown);
    const fromMarkdown = sliceMarkdown(cleaned.text, title, raw.literal);
    if (fromMarkdown.length) {
      format = "markdown";
      slices = fromMarkdown;
      hidden = cleaned.report;
      next ??= nextMarkdownLink(cleaned.text, raw.url);
      if (title === raw.url) title = slices[0].path[0] ?? title;
    }
  }

  const article = slices
    .filter((s) => !s.chrome)
    .map((s) => s.text)
    .join("\n");
  const visible = slices.map((s) => s.text).join("\n");
  const { published: date, modified } = pageDates($, visible);
  const warnings = hiddenWarning(hidden);
  const wall = detectAuthWall(status, article, format === "html" ? html : "");
  const barred = wall ? null : detectWall(article);
  if (wall) warnings.push(wall);
  else if (barred) warnings.push({ code: barred.code, severity: barred.severity, message: barred.message });
  else if (status >= 400)
    warnings.push({ code: "http_error", severity: "high", message: `The site answered HTTP ${status}.` });
  else if (refused && !slices.length)
    warnings.push({ code: "too_complex", severity: "high", message: "The page has far more nested tags than a normal page, so it was not read." });
  else if (!slices.length)
    warnings.push({
      code: "empty_page",
      severity: "high",
      message: "The page loaded but holds no readable text.",
    });
  if (raw.partial || barred?.preview) {
    warnings.push({
      code: "partial_page",
      severity: "high",
      message:
        "Only the first part of this page could be fetched. Something missing here may still be on the page.",
    });
  }
  if (!warnings.some((w) => w.code === "partial_page") && listCut(visible))
    warnings.push({ code: "list_cut", severity: "medium", message: "The page shows only part of its list." });
  if (html && !wall && !barred && slices.length && needsScript($, article))
    warnings.push({ code: "needs_script", severity: "medium", message: "The page fills itself in with JavaScript, and that part was not read." });
  if (media.length) {
    warnings.push({
      code: "video_unextracted",
      severity: "low",
      message: `${media.length} video link(s) found. Open a video slice for its transcript.`,
    });
  }

  return {
    url: raw.url,
    title,
    date,
    modified,
    outdated: outdatedNotice(visible, statedVersion(raw.url, title), title) ?? outdatedNotice(article, statedVersion(raw.url, title), title),
    format,
    fullPageTokens: countTokens(slices.map((s) => s.text).join("\n")),
    blocked: wall?.code === "login_wall" || (!!barred && !barred.preview),
    hidden,
    warnings,
    slices,
    media,
    pictures,
    transcripts,
    next,
  };
}

export interface LoadedPage {
  page: Page;
  /** Routes that supplied the content, in the order they were called. */
  sources: string[];
  fetchedAt: string;
  networkMs: number;
  cached: boolean;
}

interface Scrape {
  rawHtml?: string;
  markdown?: string;
  metadata?: { statusCode?: number; title?: string | string[]; /** Where the scraper ended up. */ url?: string };
}

/**
 * Produck cuts any provider response at 50,000 characters and then hands the body over as a string of
 * broken JSON. Markdown comes first in it, so that much can be read back.
 */
export function readScrape(response: unknown): { scrape: Scrape; truncated: boolean } {
  const { body, body_truncated } = response as { body?: unknown; body_truncated?: boolean };
  if (typeof body !== "string") {
    const b = (body ?? {}) as Scrape & { data?: Scrape };
    return { scrape: b.data ?? b, truncated: false };
  }
  if (!body_truncated) return { scrape: (JSON.parse(body) as { data: Scrape }).data, truncated: false };
  const field = (name: string) => {
    const literal = body.match(new RegExp(`"${name}":"((?:[^"\\\\]|\\\\(?:u[0-9a-fA-F]{4}|[^u]))*)`))?.[1] ?? "";
    return JSON.parse(`"${literal}"`) as string;
  };
  const markdown = field("markdown");
  return { scrape: markdown ? { markdown } : { markdown, rawHtml: field("rawHtml") || undefined }, truncated: true };
}

const SCRAPE = "firecrawl:post:/scrape";

export async function loadPage(url: string): Promise<LoadedPage> {
  const call = await cachedCall(SCRAPE, {
    body: { url, formats: ["rawHtml", "markdown"], onlyMainContent: false },
  });
  const { scrape, truncated } = readScrape(call.response);
  refuseHidden(String((scrape.metadata as { url?: unknown } | undefined)?.url ?? ""));
  if (truncated && !scrape.markdown?.trim()) throw Error("Incomplete scrape");
  if (
    !truncated &&
    typeof scrape.rawHtml !== "string" &&
    typeof scrape.markdown !== "string" &&
    ![401, 403].includes(scrape.metadata?.statusCode ?? 0)
  )
    throw Error("No page content");
  const title = scrape.metadata?.title;
  const raw: RawPage = {
    url,
    html: scrape.rawHtml,
    markdown: scrape.markdown,
    status: scrape.metadata?.statusCode,
    title: Array.isArray(title) ? title[0] : title,
  };
  const loaded = { sources: [SCRAPE], fetchedAt: call.fetchedAt, networkMs: call.networkMs, cached: call.cached };
  if (truncated && /\.pdf$/i.test(new URL(url).pathname)) {
    const complete = scrapeBody(call.response);
    raw.markdown = complete.markdown;
    raw.status = complete.metadata.statusCode;
    const page = parsePage(raw);
    page.warnings.push({
      code: "limited_source",
      severity: "medium",
      message: "Complete Markdown only. HTML was truncated.",
    });
    return { ...loaded, page };
  }
  if (
    truncated &&
    typeof (call.response as any).body === "string" &&
    (call.response as any).body.includes(',"rawHtml":')
  ) {
    const complete = scrapeBody(call.response);
    raw.status = complete.metadata.statusCode;
    if ((raw.status ?? 0) >= 400) return { ...loaded, page: parsePage(raw) };
  }
  if (!truncated) return { ...loaded, page: parsePage(raw) };

  // Too big for Produck. The site itself has the whole page, with the HTML the hidden-text check needs.
  try {
    const direct = await cachedCall(DIRECT, { query: { url } });
    const { html } = (direct.response as { body: { html: string } }).body;
    const page = parsePage({ url, html });
    if (!page.blocked && page.slices.some((s) => !s.chrome)) {
      return {
        page,
        sources: [SCRAPE, DIRECT],
        fetchedAt: direct.fetchedAt,
        networkMs: call.networkMs + direct.networkMs,
        cached: call.cached && direct.cached,
      };
    }
  } catch {
    // Refused, timed out or not HTML: fall through to the part Produck did return, and say it is a part.
  }
  return { ...loaded, page: parsePage({ ...raw, partial: true }) };
}
