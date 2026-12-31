import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromUpload } from "../server/sources.js";

const invoke = (path: string) =>
  spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/extract.ts", path, "https://example.org/report", "What is the export limit?"],
    { encoding: "utf8" },
  );

test("PDF conversion preserves an empty leading page through Research trimming", (t) => {
  if (spawnSync("pdftotext", ["-v"]).error) return t.skip("Poppler unavailable");
  const dir = mkdtempSync(join(tmpdir(), "ql-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "test.pdf");
  const stream = "BT /F1 16 Tf 20 60 Td (The export limit is 50 files.) Tj ET";
  const page = "/Type /Page /Parent 2 0 R /MediaBox [0 0 400 100]";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    `<< ${page} >>`,
    `<< ${page} /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((s, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${s}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  writeFileSync(
    file,
    pdf +
      "xref\n0 7\n0000000000 65535 f \n" +
      offsets.join("") +
      "trailer\n<< /Root 1 0 R /Size 7 >>\nstartxref\n" +
      pdf.length +
      "\n%%EOF\n",
  );
  const r = invoke(file);
  assert.equal(r.status, 0, r.stderr);
  const req = JSON.parse(r.stdout);
  assert.equal(req.budget.maxCalls, 0);
  const input = req.inputs[0];
  const doc = fromUpload({ ...input, content: input.content.trim() });
  assert.equal(doc.partial, true);
  assert.equal(doc.slices.find((s) => s.text.includes("50 files"))?.page, 2);
  assert.ok(JSON.parse(r.stderr).pages[1].lines[0].box.length === 4);
});

test("raw video requires captions", () => {
  const r = invoke("example.mp4");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /unsupported/);
  assert.equal(r.stdout, "");
});
