// Operational records are untrusted planning context. Never answer evidence or permissions.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { neo4jEnabled, run } from "./neo4j.js";

export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
type File = { module: string; file: string; data: string };
type Link = { field: string; target: string };
type Row = {
  id: string;
  module: string;
  file: string;
  line: number;
  kind: string;
  raw: string;
  status: string;
  version: string;
  license: string;
  url: string;
  text: string;
  links: Link[];
};
type Graph = ReturnType<typeof normalize>;
const identity = [
  "id",
  "relationship_id",
  "rel_id",
  "capability_id",
  "entity_id",
  "evidence_id",
  "question_id",
  "concept_id",
  "algorithm_id",
  "conflict_id",
  "rule_id",
  "schema_id",
  "policy_id",
  "strategy_id",
  "protocol_id",
];
const references = new Set(
  (
    "source_ids source_id affected_source_ids related_source_ids supporting_source_ids " +
    "source_refs evidence_source_ids conflicting_sources affected_sources related_sources supporting_evidence_ids " +
    "source_entity_id target_entity_id from_entity_id to_entity_id from_id to_id start_entity_id end_entity_id " +
    "source_entity target_entity from_entity to_entity system_id tool_id provider_entity_id related_entity_ids superseded_by_source_id"
  ).split(" "),
);
const display = (
  "name aliases canonical_name definition description claim capability_name tool_or_service operation " +
  "system_name applicability modes_or_tools base_url endpoints required_inputs recommended_retrieval_algorithm " +
  "preconditions_and_limits limitations role mechanism prototype_implementation"
).split(" ");

function url(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return "";
  const u = new URL(value);
  return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : "";
}

function parse(module: string, file: string, line: number, raw: string): Row {
  const x = JSON.parse(raw);
  const kind = (x.record_type ?? x.registry ?? x.node_label ?? (x.rel_id && "relationship"))
    .toLowerCase()
    .replace(/_registry$/, "")
    .replace(/^source_manifest$/, "source");
  const key = identity.map((k) => x[k]).find(Boolean) ?? (kind === "source" ? x.source_id : null);
  if (typeof key !== "string" || !/^[\w.-]{1,128}$/.test(key) || !/^[a-z_]+$/.test(kind))
    throw Error("invalid identity");
  const id = module + ":" + key;
  const links: Link[] = [];
  const add = (field: string, ref: unknown) => {
    if (typeof ref !== "string") throw Error("invalid link");
    const target = module + ":" + ref;
    if (target !== id && !links.some((l) => l.target === target && l.field === field)) links.push({ field, target });
  };
  for (const [field, value] of Object.entries(x)) {
    if (!references.has(field) || value == null || (field === "source_id" && kind === "source")) continue;
    for (const ref of Array.isArray(value) ? value : [value]) add(field, ref);
  }
  for (const entry of [...(x.source_backed_findings ?? []), ...(x.implementation_references ?? [])])
    if (entry.source_id) add("source_id", entry.source_id);
  if (kind === "source" && (typeof x.title !== "string" || !x.title.trim())) throw Error("missing title");
  if (kind === "relationship" && links.filter((l) => /entity|^(from|to)_id/.test(l.field)).length < 2)
    throw Error("incomplete edge");
  const status = String(x.epistemic_status ?? "unclassified");
  const text = display
    .flatMap((k) => (typeof x[k] === "string" || Array.isArray(x[k]) ? [String(x[k])] : []))
    .join(" · ");
  if (["entity", "capability", "evidence"].includes(kind) && !text.trim()) throw Error("missing description");
  return {
    id,
    module,
    file,
    line,
    raw,
    kind,
    links,
    status,
    text: text.slice(0, 600),
    url: kind === "source" ? url(x.canonical_url) : "",
    version: String(x.version ?? "unknown"),
    license: String(x.license ?? x.license_or_usage ?? x.license_or_permitted_usage ?? "unknown"),
  };
}

export function normalize(files: File[]) {
  const valid = new Map<string, Row>();
  const conflicts = new Set<string>();
  const quarantine: { file: string; line: number; raw: string; reason: string }[] = [];
  let duplicates = 0;
  for (const { module, file, data } of files) {
    for (const [index, raw] of data.split(/\r?\n/).entries()) {
      if (!raw.trim()) continue;
      const line = index + 1;
      let row: Row;
      try {
        row = parse(module, file, line, raw);
      } catch {
        quarantine.push({ file, line, raw, reason: "invalid record" });
        continue;
      }
      const previous = valid.get(row.id);
      if (previous && JSON.stringify(JSON.parse(previous.raw)) === JSON.stringify(JSON.parse(raw))) {
        duplicates++;
        continue;
      }
      if (previous || conflicts.has(row.id)) {
        conflicts.add(row.id);
        valid.delete(row.id);
        if (previous) quarantine.push({ ...previous, reason: "conflicting identity" });
        quarantine.push({ file, line, raw, reason: "conflicting identity" });
      } else valid.set(row.id, row);
    }
  }
  let size;
  do {
    size = valid.size;
    for (const row of valid.values()) {
      const bad = row.links.find(({ field, target }) => {
        const ref = valid.get(target);
        return (
          !ref ||
          (/source/.test(field) && !/entity/.test(field) && ref.kind !== "source") ||
          (field === "supporting_evidence_ids" && ref.kind !== "evidence")
        );
      });
      if (bad) {
        valid.delete(row.id);
        quarantine.push({ ...row, reason: "invalid reference " + bad.target });
      }
    }
  } while (size !== valid.size);
  const rows = [...valid.values()];
  const sources = new Set(rows.filter((r) => r.kind === "source").map((r) => r.url || r.id)).size;
  return { rows, sources, quarantine, duplicates };
}

const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
export function select(rows: Row[], query: string) {
  const terms = [...new Set(words(query.slice(0, 1024)))]
    .filter((t) => !/^(who|what|which|where|how|can|for|with|that|the|and|does|are|about|from|when)$/.test(t))
    .slice(0, 16);
  if (!terms.length) return [];
  const urls = new Map(rows.filter((r) => r.url).map((r) => [r.id, r.url]));
  const matches = rows
    .flatMap((r) => {
      if (
        !/^(entity|capability|evidence|algorithm|decision|concept|verification_strategy|retrieval_strategy|model)$/.test(
          r.kind,
        )
      )
        return [];
      const source = r.links.map((l) => urls.get(l.target)).find(Boolean);
      if (!source) return [];
      const tokens = words(r.text);
      const score = terms.reduce((s, t) => s + (tokens.includes(t) ? (tokens.indexOf(t) < 4 ? 3 : 1) : 0), 0);
      return score ? [{ score, id: r.id, source, text: ("[" + r.status + "] " + r.text).slice(0, 360) }] : [];
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  return matches
    .filter((m) => !seen.has(m.source) && seen.add(m.source))
    .slice(0, 6)
    .map(({ id, source, text }) => ({ id, source, text }));
}

let cached: { revision: string; graph: Graph } | undefined;
async function active() {
  const revision = await readFile(".cache/corpus/active", "utf8").catch(() => "");
  if (!/^[a-f0-9]{64}$/.test(revision)) return;
  if (cached?.revision === revision) return cached;
  const data = await readFile(".cache/corpus/" + revision + ".json", "utf8").catch(() => "");
  if (digest(data) !== revision) return;
  cached = { revision, graph: JSON.parse(data) };
  return cached;
}

export async function corpusStatus() {
  const snapshot = await active();
  const rows = snapshot?.graph.rows ?? [];
  const revision = snapshot?.revision ?? null;
  const neo4j =
    !!revision &&
    neo4jEnabled() &&
    (await run("MATCH (n:QLOperation {revision:$revision}) RETURN count(n)", { revision })
      .then((result) => result[0]?.[0] === rows.length)
      .catch(() => false));
  return {
    revision,
    records: rows.length,
    sources: snapshot?.graph.sources ?? 0,
    modules: new Set(rows.map((r) => r.module)).size,
    neo4j,
  };
}

export async function operational(query: string) {
  const snapshot = await active();
  if (!snapshot) return [];
  const items = select(snapshot.graph.rows, query);
  if (!items.length || !neo4jEnabled()) return items;
  // The immutable local snapshot remains the fallback for an offline graph.
  try {
    const pairs = await run(
      `UNWIND $items AS i
      MATCH (r:QLOperation {revision:$revision,id:i.id})-[:QL_REFERENCE]->(s:QLOperation {revision:$revision,url:i.source})
      RETURN DISTINCT r.id`,
      { items, revision: snapshot.revision },
    );
    return items.filter((item) => pairs.some(([id]) => item.id === id));
  } catch {
    return items;
  }
}
