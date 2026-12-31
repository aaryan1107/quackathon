import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { research } from "../server/research.js";

const invoke = (file: string, ...args: string[]) =>
  spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/extract.ts",
      file,
      "https://example.org/demo.mp4",
      "What is the export limit?",
      "--frames",
      ...args,
    ],
    { encoding: "utf8" },
  );

test("frame sampling refuses remote inputs and non-caption sidecars", () => {
  for (const args of [["https://example.org/in.mp4"], ["missing.mp4", "file.txt"]]) {
    const r = invoke(args[0], ...args.slice(1));
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /unsupported/);
  }
});

// A four-second silent video. A number appears only in the image halfway through.
test("frame OCR and captions reach Research as separate partial sources with timestamps", async (t) => {
  for (const tool of ["ffmpeg", "ffprobe", "tesseract", "pdftoppm"])
    if (spawnSync(tool, ["-version"]).error) return t.skip(tool + " unavailable");
  const dir = mkdtempSync(join(tmpdir(), "ql-video-"));
  const previous = process.env.QUACK_CACHE_DIR;
  process.env.QUACK_CACHE_DIR = dir;
  t.after(() => {
    if (previous) process.env.QUACK_CACHE_DIR = previous;
    else delete process.env.QUACK_CACHE_DIR;
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, "test.mp4");
  const captions = join(dir, "example.vtt");
  writeFileSync(captions, "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nThe export button is under Reports.\n");
  // Generate two stills with Poppler's built-in font support, with no external font or service.
  const page = (text: string) => {
    const stream = "BT /F1 24 Tf 20 80 Td (" + text + ") Tj ET";
    const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 480 180] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >> endobj
4 0 obj << /Length ${stream.length} >> stream
${stream}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R /Size 6 >>
%%EOF`;
    return execFileSync("pdftoppm", ["-q", "-singlefile", "-png", "-r", "144", "-"], { input: pdf });
  };
  const blank = page(""),
    slide = page("The export limit is 50 files.");
  execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-framerate",
      "1",
      "-i",
      "pipe:0",
      "-an",
      "-c:v",
      "mpeg4",
      "-q:v",
      "1",
      file,
    ],
    { input: Buffer.concat([blank, blank, slide, slide]) },
  );
  const r = invoke(file, captions);
  assert.equal(r.status, 0, r.stderr);
  const req = JSON.parse(r.stdout);
  const report = JSON.parse(r.stderr);
  assert.equal(report.status, "partial");
  assert.equal(report.frames.length, 2);
  assert.equal(report.frames[1].startSeconds, 2);
  assert.ok(report.frames[1].lines.some((l: any) => l.text === "50" && l.box.length === 4));
  assert.equal(req.inputs.length, 2);
  assert.ok(req.inputs.every((i: any) => i.truncated));
  const result = await research({ ...req, questions: [req.query, "Where is the export button?"] });
  assert.equal(result.usage.outboundAttempts, 0);
  assert.ok(result.evidence.some((e) => /50 files/.test(e.quote) && e.startSeconds === 2));
  assert.ok(result.evidence.some((e) => /under Reports/.test(e.quote) && e.startSeconds === 1));
  assert.ok(result.sources.some((s) => s.title?.includes("Frame OCR") && s.partial));
  assert.ok(result.sources.some((s) => s.title?.includes("Captions") && s.partial));
});

test("a visual-only hypothesis stays outside Research, even if OCR finds nothing", async (t) => {
  for (const tool of ["ffmpeg", "ffprobe", "tesseract"])
    if (spawnSync(tool, ["-version"]).error) return t.skip(tool + " unavailable");
  const dir = mkdtempSync(join(tmpdir(), "ql-colors-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "colors.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=320x240:r=1:d=2",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=320x240:r=1:d=2",
    "-filter_complex",
    "[0:v][1:v]concat=n=2:v=1:a=0",
    "-an",
    "-c:v",
    "mpeg4",
    file,
  ]);
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    assert.equal(JSON.parse(body).messages[1].images.length, 2);
    res.end(JSON.stringify({ message: { content: JSON.stringify({ observation: "red then blue" }) } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const run = promisify(execFile);
  const result = await run(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/extract.ts",
      file,
      "https://example.org/colors.mp4",
      "Which colors?",
      "--frames",
      "--describe",
    ],
    { encoding: "utf8", env: { ...process.env, QUACK_MODEL_PORT: String(addr.port) } },
  ).catch((e) => e);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  const report = JSON.parse(result.stderr);
  assert.equal(report.status, "no_readable_text");
  assert.equal(report.visual.status, "unverified");
  assert.equal(report.visual.hypothesis, "red then blue");
  assert.deepEqual(report.visual.times, [0, 2]);
});
