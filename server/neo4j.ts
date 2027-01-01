// Optional Neo4j copy of the research memory, over its HTTP Query API. Loopback only, and only the fixed
// statements below: values are always parameters. The request shape follows Codex's client in graph.ts.
import { hash } from "./slices.js";
import type { Fact } from "./memory.js";

export const neo4jEnabled = () => !!process.env.QUACK_NEO4J_PASSWORD;

export async function run(statement: string, parameters: object, timeoutMs = 1500): Promise<unknown[][]> {
  const port = Number(process.env.QUACK_NEO4J_PORT || 7474);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Check QUACK_NEO4J_PORT");
  const login = `${process.env.QUACK_NEO4J_USER || "neo4j"}:${process.env.QUACK_NEO4J_PASSWORD}`;
  const res = await fetch(`http://127.0.0.1:${port}/db/neo4j/query/v2`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
    headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Basic ${Buffer.from(login).toString("base64")}` },
    body: JSON.stringify({ statement, parameters }),
  });
  if (!res.ok) throw new Error("Neo4j unavailable");
  const body = (await res.json()) as { errors?: unknown[]; data?: { values?: unknown[][] } };
  if (body.errors?.length || !Array.isArray(body.data?.values)) throw new Error("Neo4j query failed");
  return body.data.values;
}

const parsed = (rows: unknown[][]) =>
  rows.flatMap(([json]) => {
    try {
      return [JSON.parse(String(json)) as unknown];
    } catch {
      return [];
    }
  });

// The question keeps the whole record, so both stores return the same thing. The other nodes make it a graph.
const PUT = `
MERGE (q:QLQuestion {ns: $ns, key: $key})
SET q.text = $question, q.stability = $stability, q.task = $task, q.record = $record
WITH q
OPTIONAL MATCH (q)-[old:ANSWERED_BY|ABOUT]->()
DELETE old
WITH DISTINCT q
FOREACH (name IN $topics | MERGE (t:QLTopic {ns: $ns, name: name}) MERGE (q)-[:ABOUT]->(t))
FOREACH (item IN $quotes |
  MERGE (e:QLQuote {ns: $ns, id: item.id})
  SET e.text = item.text, e.readAt = item.readAt, e.startSeconds = item.start
  MERGE (p:QLPage {ns: $ns, url: item.url})
  SET p.title = item.title
  MERGE (s:QLSite {ns: $ns, host: item.host})
  MERGE (q)-[:ANSWERED_BY]->(e)
  MERGE (e)-[:ON]->(p)
  MERGE (p)-[:PART_OF]->(s))
RETURN q.key`;
/** Nodes that no question leads to any more. */
const PRUNE = [
  "MATCH (e:QLQuote {ns: $ns}) WHERE NOT (e)<-[:ANSWERED_BY]-() DETACH DELETE e",
  "MATCH (p:QLPage {ns: $ns}) WHERE NOT (p)<-[:ON]-() DETACH DELETE p",
  "MATCH (s:QLSite {ns: $ns}) WHERE NOT (s)<-[:PART_OF]-() DETACH DELETE s",
  "MATCH (t:QLTopic {ns: $ns}) WHERE NOT (t)<-[:ABOUT]-() DETACH DELETE t",
];
const prune = async (ns: string) => {
  for (const statement of PRUNE) await run(statement, { ns });
};

export const neo4j = {
  get: async (ns: string, key: string, timeoutMs: number) =>
    parsed(await run("MATCH (q:QLQuestion {ns: $ns, key: $key}) RETURN q.record LIMIT 1", { ns, key }, timeoutMs)),
  all: async (ns: string) => parsed(await run("MATCH (q:QLQuestion {ns: $ns}) RETURN q.record LIMIT 5000", { ns })),
  put: async (ns: string, fact: Fact) => {
    const quotes = fact.quotes.map((q) => ({
      id: hash(`${q.url}\n${q.text}`), text: q.text, readAt: q.readAt, start: q.start ?? null, url: q.url, title: q.title, host: new URL(q.url).hostname,
    }));
    await run(PUT, { ns, key: fact.key, question: fact.question, stability: fact.stability, task: fact.task, record: JSON.stringify(fact), topics: fact.topics, quotes });
    await prune(ns);
  },
  forget: async (ns: string, task: string) => {
    await run("MATCH (q:QLQuestion {ns: $ns, task: $task}) DETACH DELETE q", { ns, task });
    await prune(ns);
  },
};
