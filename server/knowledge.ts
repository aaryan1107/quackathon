// Only public identifiers extracted from the caller's request may select a destination.
// Provider fields and graph edges never become URLs, new requests, or executable policy.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { cacheDir, cacheMode } from "./cache.js";
import { fetchDirect } from "./direct.js";
import { givesOrders } from "./evidence.js";
import { neo4jEnabled, run } from "./neo4j.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const scope = () => hash("foundation:" + (process.env.QUACK_KNOWLEDGE_SCOPE || "local"));
const directory = () => join(cacheDir(), "foundation", scope());
const name = /^[\p{L}\d][\p{L}\d .&'()-]{0,79}$/u;
const doi = /^10\.\d{4,9}\/[a-z0-9_.()-]{1,100}$/i;
const clean = z.string().min(1).max(600).refine(x => !/[\p{Cc}\p{Cf}<>]/u.test(x) && !givesOrders(x));
const relation = z.enum(["foundedBy", "industry", "foundingDate", "subsidiary", "alias", "title", "description", "author"]);
type Relation = z.infer<typeof relation>;
const edge = z.object({ subject: clean, predicate: relation, object: clean });
type Edge = z.infer<typeof edge>;
const snapshot = z.object({
  provider: z.enum(["dbpedia", "wikipedia", "wikidata", "crossref", "openalex"]),
  id: clean, acquiredAt: z.iso.datetime(), contentHash: z.hash("sha256"), edges: z.array(edge).min(1).max(60),
  // Which fields were read. Raise it when a field is added: an older copy cannot say what it left out.
  reader: z.literal(2),
});
type Snapshot = z.infer<typeof snapshot>;
type Target = Pick<Snapshot, "provider" | "id">;
type Need = Target & { relation?: Relation | "inverse" | "hops" };
/** record: the sentence was put together from data fields, so the source does not contain it as text. */
type Evidence = { text: string; source: string; acquiredAt: string; expiresAt: string; record?: true };
const expires = (s: Snapshot, e: Edge) => Date.parse(s.acquiredAt) +
  (["foundedBy", "foundingDate"].includes(e.predicate) ? 90 : 1) * 86400000;

function url({ provider, id }: Target) {
  const slug = encodeURIComponent(id.replaceAll(" ", "_"));
  switch (provider) {
    case "dbpedia": return "https://dbpedia.org/data/" + slug + ".json";
    case "wikipedia": return "https://en.wikipedia.org/api/rest_v1/page/summary/" + slug;
    case "wikidata": return "https://www.wikidata.org/wiki/Special:EntityData/" + slug + ".json";
    case "crossref": return "https://api.crossref.org/works/" + id;
    case "openalex": return "https://api.openalex.org/works/https://doi.org/" + id;
  }
}

const patterns: [RegExp, Need["relation"]][] = [
  [/^who (?:founded|co-founded|started|established|set up) (.+)$/i, "foundedBy"],
  [/^who (?:is|are|was|were) (?:the )?(?:founders?|co-founders?) of (.+)$/i, "foundedBy"],
  [/^who (?:was|were|is) (.+) (?:founded|co-founded|started|established|set up) by$/i, "foundedBy"],
  [/^(?:when|(?:in |on )?(?:what|which) (?:year|date)) was (.+) (?:founded|established)$/i, "foundingDate"],
  [/^who (?:is|are|was|were) (.+)['’]s (?:co-)?founders?$/i, "foundedBy"],
  [/^what (?:is|was) (.+)['’]s founding (?:year|date)$/i, "foundingDate"],
  [/^what (?:is|was) the founding (?:year|date) of (.+)$/i, "foundingDate"],
  [/^(?:what|which) industry (?:is (.+) in|does (.+) (?:operate in|belong to))$/i, "industry"],
  [/^in (?:what|which) industry does (.+) operate$/i, "industry"],
  [/^(?:what|which) companies were (?:founded|established|started) by (.+)$/i, "inverse"],
  [/^(?:what|which) industries do companies founded by (.+) operate in$/i, "hops"],
  [/^(?:what|which) (?:companies|subsidiaries) does (.+) own$/i, "subsidiary"],
  [/^(?:which|what) (?:other )?companies did (.+) (?:found|establish|start)$/i, "inverse"],
  [/^(?:what|which) industries are companies founded by (.+) in$/i, "hops"],
];

function parse(query: string): Need | undefined {
  const q = query.trim().replace(/[?.!]+$/, "");
  if (q.length > 180 || givesOrders(q) || /\b(password|secret|token|api key|private key)\b/i.test(q)) return;
  const paper = /^(?:(crossref|openalex|doi)[: ]+)?(10\..+)$/i.exec(q);
  if (paper && doi.test(paper[2])) return { provider: paper[1]?.toLowerCase() === "openalex" ? "openalex" : "crossref", id: paper[2] };
  const item = /^(?:wikidata[: ]+)?(Q[1-9]\d{0,10})$/i.exec(q);
  if (item) return { provider: "wikidata", id: item[1].toUpperCase() };
  const wiki = /^(?:wikipedia[: ]+|who is |what is )(.+)$/i.exec(q);
  for (const [pattern, relation] of patterns) {
    const match = pattern.exec(q);
    if (!match) continue;
    const id = match[1] || match[2];
    if (name.test(id)) return { provider: "dbpedia", id: id[0].toUpperCase() + id.slice(1), relation };
  }
  if (wiki && name.test(wiki[1]) && !/\b(today|latest|current|price|now|weather|news|password|secret|token)\b/i.test(q))
    return { provider: "wikipedia", id: wiki[1] };
}

export const knowledgeProvider = (query: string) => parse(query)?.provider;

// Use only the requested subject and explicit, typed properties. Never follow a linked URI.
const base = "http://dbpedia.org/resource/";
const dbo = "http://dbpedia.org/ontology/";
const label = (uri: string) => uri.startsWith(base) ? uri.slice(base.length).replaceAll("_", " ") : "";
const company = (s: string) => s.replace(/ (corp|corporation|inc|limited|ltd)\.?$/i, "");
function extract({ provider, id }: Need, data: any): Edge[] {
  const edges: Edge[] = [];
  function add(predicate: Relation, object: unknown, subject = id) {
    const parsed = edge.safeParse({ subject, predicate, object });
    if (parsed.success && edges.length < 60) edges.push(parsed.data);
  }
  if (provider === "dbpedia") {
    const root = base + id.replaceAll(" ", "_");
    const subject = data[root];
    if (!subject || subject[dbo + "wikiPageDisambiguates"]) return [];
    for (const p of ["foundedBy", "industry", "foundingDate", "subsidiary"] as const) {
      for (const v of (subject[dbo + p] || []).slice(0, 10)) {
        if (p === "foundingDate") {
          if (v.type === "literal" && z.iso.date().safeParse(v.value).success) add(p, v.value);
        } else if (v.type === "uri" && name.test(label(v.value))) add(p, label(v.value));
      }
    }
    // Many records hold only the year, and some write it as 1 January of that year.
    const years = new Set((subject[dbo + "foundingYear"] || []).slice(0, 10).map((v: any) => v.type === "literal" && /^([1-9]\d{3})(?:-01-01)?$/.exec(String(v.value))?.[1]));
    for (const year of years) if (year && !edges.some(e => e.predicate === "foundingDate" && e.object.startsWith(year + "-"))) add("foundingDate", year);
    for (const key of Object.keys(data).slice(0, 15000)) {
      const other = label(key);
      if (!name.test(other) || other.includes("  ") || other === id) continue;
      const links = (p: string) => data[key][dbo + p]?.some((v: any) => v.type === "uri" && v.value === root);
      if (company(other) === company(id) && links("wikiPageRedirects")) add("alias", other);
      if (links("foundedBy")) add("foundedBy", id, other);
    }
  } else if (provider === "wikidata") {
    const entity = data.entities?.[id];
    if (entity?.id === id) {
      add("title", entity.labels?.en?.value);
      add("description", entity.descriptions?.en?.value);
    }
  } else if (provider === "wikipedia") {
    if (data.type === "standard" && data.title?.toLowerCase() === id.toLowerCase() && typeof data.extract === "string") {
      const excerpt = data.extract.split(/(?<=\.)\s+/)[0];
      if (!givesOrders(data.extract)) add("description", excerpt);
    }
  } else if (provider === "crossref" && data.message?.DOI?.toLowerCase() === id.toLowerCase()) {
    add("title", data.message.title?.[0]);
    for (const author of (data.message.author || []).slice(0, 8)) {
      if (typeof author.family === "string") add("author", [author.given, author.family].filter(Boolean).join(" "));
    }
  } else if (provider === "openalex" && data.doi?.toLowerCase() === "https://doi.org/" + id.toLowerCase()) {
    add("title", data.title);
    for (const a of (data.authorships || []).slice(0, 8)) add("author", a.author?.display_name);
  }
  return edges;
}

const mirror = `
MERGE (s:QLPublicSnapshot {ns: $ns, digest: $digest})
SET s.source = $source, s.acquiredAt = datetime($acquiredAt), s.contentHash = $contentHash
WITH s UNWIND $edges AS e
MERGE (a:QLPublicEntity {ns: $ns, provider: $provider, name: e.subject})
MERGE (b:QLPublicValue {ns: $ns, provider: $provider, value: e.object})
MERGE (a)-[r:QL_PUBLIC_FACT {predicate: e.predicate, digest: $digest}]->(b)
MERGE (s)-[:DESCRIBES]->(a)
FOREACH (_ IN CASE WHEN e.predicate IN ['foundedBy', 'industry', 'subsidiary'] THEN [1] ELSE [] END |
  MERGE (target:QLPublicEntity {ns: $ns, provider: $provider, name: e.object})
  MERGE (b)-[:DENOTES]->(target))
RETURN count(r)`;

// The routing hint groups possible DBpedia redirects for file selection only.
// select() still requires an explicit redirect edge or an exact subject.
const route = ({ provider, id }: Target) => hash(provider + ":" + (provider === "dbpedia" ? company(id) : id)).slice(0, 16);
const hint = (record: Target) => route(record) + "-" + hash(url(record)).slice(0, 16);

async function save(record: Snapshot, gaps: string[], signal: AbortSignal) {
  const json = JSON.stringify(record);
  const digest = hash(json);
  await mkdir(directory(), { recursive: true, mode: 0o700 });
  await writeFile(join(directory(), Date.parse(record.acquiredAt) + "-" + digest + "-" + hint(record) + ".json"), json, { flag: "wx", mode: 0o600 });
  if (neo4jEnabled() && !signal.aborted) {
    await run(mirror, { ...record, ns: scope(), source: url(record), digest }).catch(() => gaps.push("Local graph saved. Neo4j mirror unavailable."));
  }
}

// Most recent observation per source wins. Older snapshots remain inspectable.
const revoked = (source:string) => (process.env.QUACK_REVOKED_SOURCES || "").split(",").some(x=>x.trim()===source);

async function recent(need: Need, signal: AbortSignal) {
  const files = await readdir(directory()).catch((e) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  const records = new Map<string, Snapshot>();
  const direct = need.relation !== "inverse" && need.relation !== "hops";
  const key = route(need);
  const seen = new Set<string>();
  let reads = 0;
  for (const file of files.sort().reverse()) {
    const match = /^\d{13}-([a-f0-9]{64})(?:-([a-f0-9]{16})-([a-f0-9]{16}))?\.json$/.exec(file);
    if (!match) continue;
    const [, digest, group, source] = match;
    // Legacy snapshots have no hint and remain eligible.
    if (group && ((direct && group !== key) || seen.has(source))) continue;
    if (++reads > 128) break;
    if (signal.aborted) break;
    try {
      const json = await readFile(join(directory(), file), { encoding: "utf8", signal });
      if (json.length > 90000 || hash(json) !== digest) continue;
      const record = snapshot.parse(JSON.parse(json));
      const time = Date.parse(record.acquiredAt);
      if (time > Date.now() || time !== Number(file.slice(0, 13))) continue;
      if (group && hint(record) !== group + "-" + source) continue;
      if (source) seen.add(source);
      if (!revoked(url(record)) && !records.has(url(record))) records.set(url(record), record);
    } catch { /* Corrupt, expired read or incomplete write. Never use partial data. */ }
  }
  return [...records.values()];
}

/** The kinds of fact a statement is about. */
const TOPICS: [RegExp, Relation][] = [
  [/\b(?:founded|established|started)\b.*\b\d{4}\b/i, "foundingDate"],
  [/\b(?:founded|co-founded|established|started) by\b|\bfounders?\b/i, "foundedBy"],
  [/\bindustry\b/i, "industry"],
  [/\b(?:owns|subsidiar(?:y|ies))\b/i, "subsidiary"],
];

/** A record as a plain sentence, so that a claim about it reads the same way. An unusual date is given as it stands. */
export function worded({ subject, predicate, object }: Edge): string {
  const [, year, month, day] = /^(\d{4})(?:-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]))?$/.exec(object) ?? [];
  switch (predicate) {
    case "foundedBy": return `${subject} was founded by ${object}.`;
    case "foundingDate":
      if (!year) return `${subject} was founded on ${object}.`;
      return `${subject} was founded in ${year}${day ? `, on ${Number(day)} ${MONTHS[Number(month) - 1]}` : ""}.`;
    case "industry": return `${subject} operates in the ${object}${/\bindustry$/i.test(object) ? "" : " industry"}.`;
    case "subsidiary": return `${subject} has subsidiary ${object}.`;
    default: return `${subject} has ${predicate} ${object}.`;
  }
}
const MONTHS = "January February March April May June July August September October November December".split(" ");

function select(need: Need, records: Snapshot[], gaps: string[], claims: string[]) {
  const evidence: Evidence[] = [];
  const inverse = need.relation === "inverse" || need.relation === "hops";
  const edges = records.filter(s => s.provider === need.provider).flatMap(s =>
    s.edges.filter(e => Date.now() < expires(s, e)).map(e => ({ e, s })));
  const emit = ({ e, s }: typeof edges[number]) => {
    const text = e.predicate === "description" ? e.object : worded(e);
    if (!evidence.some(x => x.text === text) && evidence.length < 10)
      evidence.push({ text, source: url(s), acquiredAt: s.acquiredAt, expiresAt: new Date(expires(s, e)).toISOString(), ...(e.predicate === "description" ? {} : { record: true }) });
  };
  if (inverse) {
    const founders = edges.filter(({ e }) => e.predicate === "foundedBy" && e.object === need.id && !e.subject.includes("  "));
    for (const found of founders) {
      emit(found);
      if (need.relation === "hops") {
        const industries = edges.filter(({ e }) => e.predicate === "industry" && e.subject === found.e.subject);
        industries.forEach(emit);
        if (!industries.length) gaps.push("Missing industry for " + found.e.subject);
      }
      if (evidence.length >= 10) break;
    }
    if (founders.length) gaps.push("Partial list from observed founder links. Other companies may exist.");
  } else {
    const aliases = new Set(edges.filter(({ e }) => e.predicate === "alias" && e.object === need.id).map(({ e }) => e.subject));
    if (aliases.size > 1) return [];
    const subject = edges.some(({ e }) => e.subject === need.id) ? need.id : [...aliases][0];
    const own = edges.filter(({ e, s }) => s.id === subject && e.subject === subject);
    own.filter(({ e }) => !need.relation || e.predicate === need.relation).forEach(emit);
    // The same record may settle a statement about another of its facts.
    if (evidence.length) {
      const topics = TOPICS.filter(([p]) => claims.some(c => c.toLowerCase().includes(subject.toLowerCase()) && p.test(c))).map(([, r]) => r);
      own.filter(({ e }) => topics.includes(e.predicate)).forEach(emit);
    }
  }
  if (evidence.length === 10) gaps.push("Evidence limit reached.");
  return evidence;
}

// Query only known snapshot digests. A changed property or missing relationship
// cannot create a fact that the local source snapshot did not contain.
async function graphRecords(records:Snapshot[],provider:Target["provider"]) {
  const candidates=records.filter(s=>s.provider===provider);
  if(!neo4jEnabled() || !candidates.length) return candidates;
  const digests=candidates.map(s=>hash(JSON.stringify(s)));
  const rows=await run(`UNWIND $digests AS digest
    MATCH (s:QLPublicSnapshot {ns:$ns,digest:digest})-[:DESCRIBES]->(a:QLPublicEntity {ns:$ns,provider:$provider})
    MATCH (a)-[r:QL_PUBLIC_FACT {digest:digest}]->(b:QLPublicValue {ns:$ns,provider:$provider})
    RETURN digest,a.name,r.predicate,b.value LIMIT 7680`,{ns:scope(),digests,provider});
  const known=new Set(rows.map(r=>JSON.stringify(r)));
  return candidates.map((s,i)=>({...s, edges:s.edges.filter(e=>known.has(JSON.stringify([digests[i],e.subject,e.predicate,e.object])))}));
}

export async function knowledge(query: string, maxCalls: number, signal: AbortSignal, read = fetchDirect, claims: string[] = []) {
  const result = { evidence: [] as Evidence[], calls: 0, reused: false, gaps: [] as string[] };
  const stop = (reason: string) => { result.gaps.push(reason); return result; };
  const need = parse(query);
  if (need && revoked(url(need))) return stop("Source revoked by operator.");
  if (!need) return stop("No matching public entity or publication route.");
  if (signal.aborted) return stop("Deadline reached.");
  const refresh = cacheMode() === "refresh";
  const join = need.relation === "inverse" || need.relation === "hops";
  const records = refresh && !join ? [] : await recent(need, signal).catch(() => {
    result.gaps.push("Local graph unavailable.");
    return [];
  });
  if (signal.aborted) return stop("Deadline reached.");
  const checked = await graphRecords(records, need.provider).catch(() => {
    result.gaps.push("Neo4j unavailable. Using checked local snapshots.");
    return records;
  });
  if (!refresh) {
    result.evidence = select(need, checked, result.gaps, claims);
    if (result.evidence.length) {
      result.reused = true;
      return result;
    }
  }
  if (!Number.isSafeInteger(maxCalls) || maxCalls < 1 || cacheMode() === "replay") return stop("No fresh matching edge. External calls disabled.");
  try {
    result.calls++;
    const { status, body } = await read(url(need), signal);
    if (status !== 200 || body.truncated || !body.text || body.type !== "application/json")
      return stop("Missing, redirected or incomplete public record (HTTP " + status + ").");
    signal.throwIfAborted();
    const edges = extract(need, JSON.parse(body.text));
    if (!edges.length) return stop("No usable properties for this identifier.");
    const record = snapshot.parse({ ...need, edges, acquiredAt: new Date().toISOString(), contentHash: hash(body.text), reader: 2 });
    result.evidence = select(need, [record, ...checked.filter(r => url(r) !== url(need))], result.gaps, claims);
    if (!signal.aborted) await save(record, result.gaps, signal).catch(() => result.gaps.push("Graph write failed."));
    return result.evidence.length ? result : stop("Requested relationship absent.");
  } catch {
    return stop(signal.aborted ? "Deadline reached." : "Public record unavailable or invalid.");
  }
}
