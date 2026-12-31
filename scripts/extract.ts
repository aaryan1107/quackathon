// Local, operator-invoked converter. No network calls or shell interpolation.
import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync } from "node:fs";
import { resolve, extname, basename } from "node:path";
import { createHash } from "node:crypto";
import { load } from "cheerio";

const deadline = Date.now() + 45_000;
function command(program: string, args: string[], input?: Buffer) {
  if (Date.now() >= deadline) throw Error("deadline");
  return execFileSync(program, args, {
    input,
    timeout: Math.min(15000, deadline - Date.now()),
    maxBuffer: 16_000_000,
    stdio: ["pipe", "pipe", "pipe"],
  });
}
type Line = { text: string; box: number[] };
type Page = { page: number; method: string; lines: Line[] };
function ocr(image: Buffer): Line[] {
  const tsv = command("tesseract", ["stdin", "stdout", "-l", "eng", "tsv"], image).toString();
  return tsv.split("\n").flatMap((line) => {
    const fields = line.split("\t");
    const [x, y, w, h] = fields.slice(6, 10).map(Number);
    return fields[0] === "5" && fields[11]?.trim() ? [{ text: fields[11], box: [x, y, x + w, y + h] }] : [];
  });
}
function convert() {
  const [file, url, query, flag] = process.argv.slice(2);
  if (
    !file ||
    !url ||
    !query?.trim() ||
    query.length > 1000 ||
    !/^https?:$/.test(new URL(url).protocol) ||
    new URL(url).username ||
    new URL(url).password ||
    url.length > 2048
  )
    throw Error("usage");
  const path = resolve(file),
    ext = extname(path).toLowerCase();
  const formats: Record<string, string> = {
    ".pdf": "pdf_text",
    ".html": "html",
    ".md": "markdown",
    ".txt": "text",
    ".vtt": "transcript",
    ".srt": "transcript",
    ".png": "text",
    ".jpg": "text",
    ".jpeg": "text",
  };
  const kind = formats[ext];
  const image = [".png", ".jpg", ".jpeg"].includes(ext);
  if (!kind || (image && flag !== "--ocr")) throw Error("unsupported");
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 24_000_000) throw Error("size");
  const bytes = readFileSync(path);
  const pages: Page[] = [];
  let content = "";
  if (kind === "pdf_text") {
    const xml = command("pdftotext", ["-bbox-layout", "-f", "1", "-l", "51", "-", "-"], bytes).toString();
    const $ = load(xml, { xml: true });
    if (!$("page").length || $("page").length > 50) throw Error("pages");
    $("page").each((i, page) => {
      const lines: Line[] = [];
      $(page)
        .find("line")
        .each((_, line) => {
          const text = $(line)
            .find("word")
            .toArray()
            .map((w) => $(w).text())
            .join(" ");
          if (text.trim())
            lines.push({ text, box: ["xMin", "yMin", "xMax", "yMax"].map((k) => Number($(line).attr(k))) });
        });
      pages.push({ page: i + 1, method: lines.length ? "native" : "unread", lines });
    });
    if (flag === "--ocr") {
      for (const p of pages.filter((p) => !p.lines.length).slice(0, 5)) {
        try {
          const num = String(p.page);
          p.lines = ocr(
            command("pdftoppm", ["-singlefile", "-scale-to", "2000", "-png", "-f", num, "-l", num, "-"], bytes),
          );
          if (p.lines.length) p.method = "ocr";
        } catch {
          p.method = "ocr_failed";
        }
      }
    }
    // Research trims leading whitespace including form feeds. An invisible word joiner preserves page indices.
    content = pages.map((p) => p.lines.map((l) => l.text).join(p.method === "ocr" ? " " : "\n") || "\u2060").join("\f");
  } else if (image) {
    const lines = ocr(bytes);
    pages.push({ page: 1, method: "ocr", lines });
    content = lines.map((l) => l.text).join(" ");
  } else content = new TextDecoder("utf8", { fatal: true }).decode(bytes);
  if (!content.replaceAll("\u2060", "").trim() || content.length > 4_000_000) throw Error("empty_or_oversized");
  const truncated = pages.some((p) => p.method !== "native");
  const body = JSON.stringify({
    query,
    scope: "inputs",
    budget: { maxCalls: 0, localModel: false },
    inputs: [
      {
        url,
        kind,
        title: basename(file).slice(0, 300),
        content,
        truncated,
        tool: pages.some((p) => p.method === "ocr") ? "local OCR" : "local extract",
      },
    ],
  });
  if (Buffer.byteLength(body) > 5_000_000) throw Error("size");
  console.error(
    JSON.stringify({
      status: truncated ? "partial" : "extracted",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      pages,
    }),
  );
  console.log(body);
}
try {
  convert();
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  const status = ["unsupported", "usage", "pages", "size", "empty_or_oversized", "deadline"].includes(message)
    ? message
    : "extraction_failed";
  console.error(JSON.stringify({ status }));
  process.exitCode = 1;
}
