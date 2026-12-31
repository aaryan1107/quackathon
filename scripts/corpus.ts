import { mkdir, readFile, readdir, rename, writeFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { corpusStatus, digest, normalize, operational } from "../server/corpus.js";
import { neo4jEnabled, run } from "../server/neo4j.js";

const dir = process.argv[2];
if (!dir) throw Error("Supply the path to the unpacked QuackLens corpus directory");
const modules = new Map(
  Object.entries({
    "knowledge_corpus (1)": "providers",
    "knowledge_corpus-v2": "search",
    knowledge_corpus: "search",
    knowledge_corpus_expanded: "graph",
    "knowledge_corpus_v2 (1)": "compute",
    knowledge_corpus_v2: "verification",
    agent_security_corpus: "security",
    source_manifest: "security",
    "source_manifest (1)": "media",
    "source_manifest (2)": "foundations",
  }),
);
for (const stem of [
  "capability_registry",
  "entity_registry",
  "evidence_registry",
  "relationship_registry",
  "unresolved_questions",
]) {
  modules.set(stem, "media");
  modules.set(stem + " (1)", "foundations");
}

const files = [];
for (const file of (await readdir(dir)).sort()) {
  if (/\.(zip|gz|7z|tar|rar)$/i.test(file)) throw Error("Supply unpacked files or use scripts/corpus-archive.py for ZIP.");
  if (!file.endsWith(".jsonl")) continue;
  const module = modules.get(file.replace(/^quacklens_/, "").slice(0, -6));
  const path = join(dir, file);
  const stat = await lstat(path);
  if (!module || !stat.isFile() || stat.size > 4_000_000 || files.length >= modules.size)
    throw Error("Unexpected file: " + file);
  files.push({ module, file, data: await readFile(path, "utf8") });
}
const required = [...modules.keys()].filter(name => !["knowledge_corpus", "source_manifest"].includes(name));
for (const name of required) {
  if (!files.some(f => f.file === "quacklens_" + name + ".jsonl" && f.data.trim()))
    throw Error("Missing required export: " + name);
}
const graph = normalize(files);
const { rows, sources, duplicates, quarantine } = graph;
const counts = Object.fromEntries(
  [...new Set(modules.values())].map((domain) => [domain, rows.filter((r) => r.module === domain).length]),
);
const data = JSON.stringify(graph);
const revision = digest(data);
const root = ".cache/corpus";
await mkdir(root, { recursive: true, mode: 0o700 });
const path = root + "/" + revision + ".json";
await writeFile(path, data, { flag: "wx", mode: 0o600 }).catch(async (e) => {
  if (e.code !== "EEXIST" || digest(await readFile(path, "utf8")) !== revision) throw e;
});
console.log({
  revision,
  counts,
  sources,
  duplicates,
  quarantined: quarantine.length,
  links: rows.reduce((n, r) => n + r.links.length, 0),
  sourceEntries: rows.filter((r) => r.kind === "source").length,
});
if (quarantine.length || Object.values(counts).some((n) => !n)) {
  console.error(quarantine.slice(0, 10).map(({ file, line, reason }) => ({ file, line, reason })));
  throw Error("Snapshot not activated. Resolve quarantine and include all eight modules.");
}

if (neo4jEnabled()) {
  // One transaction for the entire projection. Labels/edge types are fixed, even on hostile inputs.
  const result = await run(
    `
    UNWIND $rows AS row
    MERGE (n:QLOperation {revision:$revision, id:row.id})
    ON CREATE SET n += row.props
    FOREACH (_ IN CASE WHEN n.kind='capability' THEN [1] ELSE [] END | SET n:QLOperationalCapability)
    FOREACH (_ IN CASE WHEN n.kind='evidence' THEN [1] ELSE [] END | SET n:QLOperationalEvidence)
    FOREACH (_ IN CASE WHEN n.kind='entity' THEN [1] ELSE [] END | SET n:QLOperationalEntity)
    FOREACH (_ IN CASE WHEN n.kind='source' THEN [1] ELSE [] END |
      MERGE (s:QLResearchSource {key:row.canonical})
      MERGE (n)-[:QL_EDITION_OF]->(s))
    WITH count(n) AS total
    UNWIND $rows AS row
    MATCH (n:QLOperation {revision:$revision,id:row.id})
    UNWIND row.links AS link
    MATCH (target:QLOperation {revision:$revision,id:link.target})
    MERGE (n)-[:QL_REFERENCE {field:link.field}]->(target)
    RETURN total, count(*)`,
    {
      revision,
      rows: rows.map(({ id, links, ...props }) => ({
        id,
        links,
        props,
        canonical: props.url || id,
      })),
    },
    60_000,
  );
  if (result[0]?.[0] !== rows.length || result[0]?.[1] !== rows.reduce((n, r) => n + r.links.length, 0))
    throw Error("Projection counts do not match");
}
const tmp = root + "/active-" + process.pid;
await writeFile(tmp, revision, { mode: 0o600 });
await rename(tmp, root + "/active");
console.log(
  await corpusStatus(),
  (await operational("Firecrawl")).map((i) => i.id),
);
