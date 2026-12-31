import test from "node:test";
import assert from "node:assert/strict";
import { normalize, select } from "../server/corpus.js";

const source = {
  id: "src_01",
  record_type: "Source",
  title: "Provider docs",
  canonical_url: "https://example.org/help",
};
const entity = {
  id: "E1",
  record_type: "entity",
  name: "Firecrawl",
  definition: "Scrapes public pages",
  source_ids: ["src_01"],
};
const input = (module: string, ...records: unknown[]) => ({
  module,
  file: module + ".jsonl",
  data: records.map((x) => JSON.stringify(x)).join("\n"),
});

test("namespaces records, retains provenance, deduplicates sources and bounds retrieval", () => {
  const files = ["a", "b"].map((domain) => input(domain, source, entity));
  const graph = normalize(files);
  assert.deepEqual(graph, normalize(files));
  assert.equal(graph.rows.length, 4);
  assert.equal(graph.sources, 1);
  assert.equal(graph.rows[1].links[0].target, "a:src_01");
  assert.equal(graph.rows[3].id, "b:E1");
  assert.deepEqual(
    select(graph.rows, "Firecrawl").map((item) => item.source),
    [source.canonical_url],
  );
  assert.deepEqual(select(graph.rows, "What is that?"), []);
});

test("invalid, conflicting and orphaned rows cannot supply operational knowledge", () => {
  const file = input("b", source, { ...source, title: "changed" }, entity, null);
  file.data += "\ninvalid";
  const graph = normalize([input("a", source), file]);
  assert.equal(graph.quarantine.length, 5);
  assert.deepEqual(select(graph.rows, "Firecrawl"), []);
});

test("rejects file URLs for retrieval, treats policy text only as data", () => {
  const data = normalize([input("a", { ...source, canonical_url: "file:///secret" }, entity)]);
  assert.deepEqual(select(data.rows, "Firecrawl"), []);
  const graph = normalize([
    input("a", source, { ...entity, record_type: "authorization_policy", name: "Firecrawl authorization" }),
  ]);
  assert.deepEqual(select(graph.rows, "Firecrawl"), []);
});

test("ZIP importer refuses traversal before running the loader", async (context) => {
  const { spawnSync } = await import("node:child_process");
  const result = spawnSync(
    "python3",
    [
      "-c",
      `
import tempfile, zipfile, pathlib, runpy
stage = runpy.run_path("scripts/corpus-archive.py")["stage"]
with tempfile.TemporaryDirectory() as tmp:
    path = pathlib.Path(tmp)/"unsafe.zip"
    with zipfile.ZipFile(path,"w") as z: z.writestr("../escape.jsonl","bad")
    try: stage(path, pathlib.Path(tmp))
    except ValueError as err: assert str(err)=="unsafe archive path"
    else: raise AssertionError("unexpectedly accepted")
`,
    ],
    { encoding: "utf8" },
  );
  if (result.error && "code" in result.error && result.error.code === "ENOENT") return context.skip("python3 unavailable");
  assert.equal(result.status, 0, result.stderr);
});
