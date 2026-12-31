import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { research } from "../server/research.js";
import { fromUpload, type Upload } from "../server/sources.js";

const url = "https://example.org/plans.mp4";
const team = "Plan: Team; Seats: 25; Price: $12";
const business = "Plan: Business; Seats: 100; Price: $30";
const frames = (segments: NonNullable<Upload["segments"]>, tool = "local frame OCR"): Upload => ({
  kind: "transcript",
  url,
  tool,
  truncated: true,
  segments,
});
const lines = (input: Upload) => fromUpload(input).slices.flatMap((s) => s.segments!);

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "ql-rows-"));
  const previous = process.env.QUACK_CACHE_DIR;
  process.env.QUACK_CACHE_DIR = dir;
  t.after(() => {
    if (previous) process.env.QUACK_CACHE_DIR = previous;
    else delete process.env.QUACK_CACHE_DIR;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test("rows read from one video frame stay separate lines", () => {
  assert.deepEqual(lines(frames([team, business].map((text) => ({ text, startSeconds: 2 })))), [
    { text: team, start: 2, end: 2 },
    { text: business, start: 2, end: 2 },
  ]);
});

test("spoken captions are still joined into sentences, even with one start time and no end", () => {
  const said = ["The export limit", "is 50 files."].map((text) => ({ text, startSeconds: 1 }));
  for (const tool of ["supplied captions", undefined])
    assert.deepEqual(lines({ ...frames(said), tool }), [{ text: "The export limit is 50 files.", start: 1, end: 1 }]);
});

test("frame rows are cut into slices of twelve and keep their own times", () => {
  const rows = [0, 2, 4].flatMap((startSeconds) =>
    Array.from({ length: 10 }, (_, i) => ({ startSeconds, text: `Item: ${startSeconds}-${i}; Price: $${i}` })),
  );
  const slices = fromUpload(frames(rows)).slices;
  assert.deepEqual(slices.map((s) => s.segments!.length), [12, 12, 6]);
  assert.deepEqual(slices.flatMap((s) => s.segments!.map((l) => [l.start, l.text])), rows.map((r) => [r.startSeconds, r.text]));
  assert.equal(slices[1].text, rows.slice(12, 24).map((r) => r.text).join("\n"));
});

test("the same words on many frames are quoted once", async (t) => {
  folder(t);
  const segments = Array.from({ length: 12 }, (_, i) => ({ startSeconds: i * 2, text: "The export limit is 50 files." }));
  const result = await research({ query: "What is the export limit?", scope: "inputs", budget: { maxCalls: 0, localModel: false }, inputs: [frames(segments)] });
  assert.deepEqual(result.evidence.map((e) => [e.quote, e.startSeconds]), [["The export limit is 50 files.", 0]]);
});

// The stand-in for Tesseract prints the words it is given, so these tests do not depend on how well a picture is read.
type Cell = [text: string, x: number, y: number, paragraph?: number];
const tsv = (cells: Cell[]) =>
  cells.map(([text, x, y, paragraph = y], i) => [5, 1, paragraph, 1, y, i + 1, x, y, text.length * 12, 20, 90, text].join("\t")).join("\n") + "\n";

/** Converts a video of twelve different frames. `chart` is what the stand-in does when asked to read a chart. */
function convert(t: TestContext, cells: Cell[], chart = "exit 0") {
  if (process.platform === "win32") return t.skip("needs a shell stand-in"), null;
  for (const tool of ["ffmpeg", "ffprobe"]) if (spawnSync(tool, ["-version"]).error) return t.skip(tool + " unavailable"), null;
  const dir = folder(t);
  const file = join(dir, "test.mp4");
  const log = join(dir, "calls.log");
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=s=320x240:r=1:d=24", "-c:v", "mpeg4", file]);
  writeFileSync(join(dir, "words.tsv"), tsv(cells));
  writeFileSync(
    join(dir, "tesseract"),
    `#!/bin/sh\ncat >/dev/null\ncase "$*" in *--psm*) echo chart >>"${log}"; ${chart};; esac\necho plain >>"${log}"\ncat "${join(dir, "words.tsv")}"\n`,
  );
  chmodSync(join(dir, "tesseract"), 0o755);
  const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/extract.ts", file, url, "What is the price?", "--frames", "--tables"], {
    encoding: "utf8",
    env: { ...process.env, PATH: dir + delimiter + process.env.PATH },
  });
  assert.equal(r.status, 0, r.stderr);
  return { request: JSON.parse(r.stdout), report: JSON.parse(r.stderr), calls: readFileSync(log, "utf8").trim().split("\n") };
}

const plans: Cell[] = [["Plan", "Seats", "Price"], ["Team", "25", "$12"], ["Business", "100", "$30"], ["Partner", "150", "$45"]].flatMap((row, y) =>
  row.map((text, x): Cell => [text, 20 + x * 200, 20 + y * 60]),
);

test("a sentence wrapped under a table stays whole", (t) => {
  const made = convert(t, [...plans, ["CSV export is not", 20, 300, 9], ["available on Free.", 20, 330, 9]]);
  if (!made) return;
  assert.deepEqual(
    made.request.inputs[0].segments.filter((s: { startSeconds: number }) => s.startSeconds === 0).map((s: { text: string }) => s.text),
    [team, business, "Plan: Partner; Seats: 150; Price: $45", "CSV export is not available on Free."],
  );
});

test("a table row in a video is quoted on its own", async (t) => {
  const made = convert(t, plans);
  if (!made) return;
  const result = await research({ ...made.request, query: "What is the price of the Team plan?" });
  assert.equal(result.usage.outboundAttempts, 0);
  assert.ok(result.evidence.some((e) => e.quote === team && e.startSeconds === 0));
  assert.ok(result.evidence.every((e) => (e.quote.match(/Plan:/g) ?? []).length <= 1), "no quote holds two rows");
});

test("slow chart reading is dropped and every frame keeps its text", (t) => {
  // Six seconds for each chart reading would be 72 seconds for twelve frames, past the limit for the whole run.
  const made = convert(t, [["Exports", 20, 20], ["50", 200, 20]], "exec sleep 6");
  if (!made) return;
  const { request, report, calls } = made;
  assert.deepEqual(
    request.inputs[0].segments.map((s: { startSeconds: number; text: string }) => [s.startSeconds, s.text]),
    Array.from({ length: 12 }, (_, i) => [i * 2, "Exports 50"]),
  );
  assert.deepEqual(calls.slice(0, 12), Array(12).fill("plain"), "all text is read before any chart");
  assert.equal(report.frames[0].chartSkippedForTime, undefined);
  assert.equal(report.frames[11].chartSkippedForTime, true);
  assert.ok(calls.length < 12 + 6, "no more chart readings start once their time is used up");
});

test("the last row of a table read from a picture can be quoted, and the end of a cut-off copy cannot", async () => {
  const content = "| Plan | Seats |\n| --- | --- |\n| Free | 3 |\n| Enterprise | 500 |";
  const ask = (tool: string) =>
    research({ project: `last-row-${tool.replace(" ", "-")}`, query: "Plans", questions: ["How many seats does the Enterprise plan have?"], inputs: [{ kind: "text", url: "https://a.example/plans", title: "Plans", content, truncated: true, tool }], budget: { maxCalls: 0 } });
  assert.match(JSON.stringify((await ask("local OCR")).evidence), /Enterprise \\| 500|Enterprise \| 500/);
  assert.doesNotMatch(JSON.stringify((await ask("web copy")).evidence), /Enterprise/);
});

test("tables and chart values are rebuilt only when asked for, and then the source counts as partly read", (t) => {
  if (spawnSync("tesseract", ["--version"]).error || spawnSync("ffmpeg", ["-version"]).error) return t.skip("OCR unavailable");
  const dir = folder(t);
  const words = [["Plan", "Seats", "Price"], ["Free", "3", "$0"], ["Team", "25", "$12"], ["Partner", "150", "$45"]].flatMap((row, y) => row.map((text, x): Cell => [text, 20 + x * 200, 20 + y * 60]));
  writeFileSync(join(dir, "words.tsv"), tsv(words));
  writeFileSync(join(dir, "tesseract"), `#!/bin/sh\ncat >/dev/null\ncat "${join(dir, "words.tsv")}"\n`);
  chmodSync(join(dir, "tesseract"), 0o755);
  writeFileSync(join(dir, "a.png"), "not used by the stand-in");
  const run = (...flags: string[]) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/extract.ts", join(dir, "a.png"), "https://example.org/a", "How many seats?", "--ocr", ...flags], { encoding: "utf8", env: { ...process.env, PATH: dir + delimiter + process.env.PATH } });
    assert.equal(r.status, 0, r.stderr);
    return { input: JSON.parse(r.stdout).inputs[0], report: JSON.parse(r.stderr) };
  };
  const plain = run();
  assert.doesNotMatch(plain.input.content, /\|/);
  for (const word of ["Partner", "150", "$45"]) assert.ok(plain.input.content.includes(word));
  const rebuilt = run("--tables");
  assert.match(rebuilt.input.content, /\| Partner \| 150 \| \$45 \|/);
  assert.equal(rebuilt.input.truncated, true);
  assert.equal(rebuilt.report.tablesRebuiltByPosition, true);
});
