import type { AnyNode } from "domhandler";
import * as cheerio from "cheerio";
import { createHash } from "node:crypto";
import { sanitizeHtml } from "./sanitize.js";
export const hash = (v: string) => createHash("sha256").update(v).digest("hex");
import {
  estimateTokens,
  extractTables,
  detectAuthWall,
  extractPublishedDate,
  detectMediaEmbeds,
  type WarningItem,
  type MediaSlice,
} from "./analyzer.js";

export interface Slice {
  slice_id: string;
  title: string;
  content: string;
  tokens: number;
  kind: "section" | "table" | "video";
  structuredTable?: { headers: string[]; rows: string[][] };
  videoMeta?: { mediaUrl: string; mediaKind: MediaSlice["kind"]; segments: { text: string; offsetMs: number }[] };
}
export function slice(kind: Slice["kind"], title: string, content: string): Slice {
  return { kind, title, content, tokens: estimateTokens(content), slice_id: "slice-" + hash(content) };
}

export function parse(url: string, html: string, status = 200) {
  const $ = cheerio.load(html);
  const removed = sanitizeHtml($).total;
  const title = $("title").first().text().trim() || url;
  const warnings: WarningItem[] = [];
  if (removed)
    warnings.push({
      code: "prompt_injection",
      severity: "medium",
      message: removed + " hidden blocks/comments removed. Intent unknown.",
    });
  const wall = detectAuthWall(status, $("body").text().trim(), $.html());
  if (wall) warnings.push(wall);
  const media = detectMediaEmbeds($, url);
  const slices: Slice[] = [];
  const headings: string[] = [];
  let heading = "Overview",
    parts: string[] = [];
  function flush() {
    const text = parts
      .join("")
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n+ */g, "\n")
      .trim();
    if (text) slices.push(slice("section", heading, text));
    parts = [];
  }
  function visit(node: AnyNode) {
    if (node.type === "text") {
      parts.push(node.data);
      return;
    }
    if (node.type !== "tag") return;
    const n = $(node),
      name = node.name;
    if (/^h[1-6]$/.test(name)) {
      flush();
      headings.length = Number(name[1]) - 1;
      headings.push(n.text().trim() || "Untitled");
      heading = headings.filter(Boolean).join(" › ");
    }
    if (name === "table") {
      flush();
      const t = extractTables(cheerio.load($.html(node)))[0];
      const caption = n.find("caption").text().trim();
      if (t)
        slices.push({
          ...slice("table", caption || heading, [caption, t.markdown].filter(Boolean).join("\n")),
          structuredTable: { headers: t.headers, rows: t.rows },
        });
      return;
    }
    if (name === "figure") {
      flush();
      const content = n.find("figcaption").text().trim();
      const values = n
        .find("svg text, [data-value], img[alt], td, th")
        .toArray()
        .map((e) => $(e).attr("data-value") || $(e).attr("alt") || $(e).text());
      const body = [content, ...values].join("\n").trim() || n.text().trim();
      if (!n.find("svg text,[data-value],td,th").length)
        warnings.push({
          code: "chart",
          severity: "low",
          message: "Figure present, no structured data extracted.",
        });
      else warnings.push({ code: "chart", severity: "low", message: "Figure with DOM values available." });
      if (body) slices.push(slice("section", content || heading, body));
      return;
    }
    const block = /^(div|p|li|br|section|article|pre|h[1-6]|blockquote|hr|dt|dd)$/.test(name);
    if (block) parts.push("\n");
    n.contents().each((_, child) => visit(child));
    if (block) parts.push("\n");
  }
  if (wall?.code !== "login_wall") {
    $("body")
      .contents()
      .each((_, child) => visit(child));
    flush();
  }
  if (!wall && !slices.length && !media.length)
    warnings.push({ code: "blank_shell", severity: "medium", message: "No readable content" });
  return {
    url,
    title,
    date: extractPublishedDate($, $.html()),
    warnings,
    removed,
    blocked: wall?.code === "login_wall",
    slices,
    media: wall?.code === "login_wall" ? [] : media,
  };
}
