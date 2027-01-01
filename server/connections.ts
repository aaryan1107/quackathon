/**
 * Questions that no single page answers. Two strict readers look for the path: chains.ts reads many wordings in two
 * steps, and graphrag/graph.ts reads ten relations in up to three. Both need every step stated outright on a page.
 * If either finds a disagreement, the question stays open. When a step is missing, that step is looked up once.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { planQuestion, resolveGraph, type Need } from "../graphrag/graph.js";
import { projectDir } from "./cache.js";
import { connect, plainSentences, type Connection, type Step } from "./chains.js";
import { reword } from "./planning.js";
import { deleteTask, namespaceOf, NEAR_NOTICE, research, type EvidenceMap } from "./research.js";
import { countTokens, hash } from "./slices.js";
import { readJson, writeJson } from "./snapshots.js";
import { admissible, type Passage } from "./verdict.js";

export interface Joined extends Connection {
  /** The last value on the path, when the graph read it. Otherwise the last quote holds the answer. */
  answer?: string;
  /** How a local model put the question, when the rules could not read the caller's words. */
  readAs?: string;
}
type Reword = (question: string) => Promise<string | null | undefined>;

const ASK: Record<Need["relation"], (name: string) => string> = {
  founded: (n) => `Which company did ${n} found?`,
  founder: (n) => `Who founded ${n}?`,
  product: (n) => `What does ${n} manufacture?`,
  base: (n) => `Where is ${n} based?`,
  location: (n) => `Which country is ${n} in?`,
  author: (n) => `Who wrote ${n}?`,
  employer: (n) => `Who does ${n} work for?`,
  owner: (n) => `Who owns ${n}?`,
  publisher: (n) => `Who published ${n}?`,
  capital: (n) => `What is the capital of ${n}?`,
};
/** Names the thing, or its last word: "Mehta was born in Mississauga." */
export const mentions = (text: string, name: string) => text.includes(name) || (name.includes(" ") && new RegExp(`(?<![\\p{L}\\p{N}])${name.split(" ").at(-1)!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(text));
const askOf = (need: Need) => ASK[need.relation](need.entity);
/** "Makes sense", "makes its debut" and "manufactures no panels" name no product. */
const NO_THING = /^(?:no|not|its|his|her|their|a|an|the|it|this|that|sense|sure|use|way|money|history|headlines|progress|noise|waves|do|up|out|room|peace|love|news)\b/i;

async function byGraph(question: string, rows: Passage[]): Promise<Joined | null> {
  const plan = planQuestion(question);
  if (!plan || plan.steps.length < 2) return null;
  const pages = rows.flatMap((r, i) => (admissible(r) && !r.inaccessible ? [{ source: String(i), text: plainSentences(r.text).join(" "), ...(r.expiresAt ? { expiresAt: r.expiresAt } : {}) }] : []));
  const found = await resolveGraph(plan, pages);
  const step = (e: (typeof found.path)[number]): Step => ({ ask: askOf(e), index: Number(e.source), quote: e.quote });
  const steps = found.path.map(step);
  const made = (status: Connection["status"], more: Partial<Joined> = {}): Joined => ({ question, status, steps, ...(steps.length ? { via: found.path.at(-1)!.value } : {}), ...more });
  if (found.status === "derived") {
    const last = found.path.at(-1)!;
    if (last.relation !== "product" || !NO_THING.test(last.value)) return made("connected", { via: last.entity, answer: last.value });
    steps.pop();
    return made("missing", { via: last.entity, next: askOf(last), steps: [...steps, { ask: askOf(last) }] });
  }
  if (found.status === "ambiguous" || found.status === "conflicting") return made(found.status, { steps: [...steps, ...(found.alternatives ?? []).map(step)] });
  if (found.status !== "missing" || !found.gap) return null;
  const next = askOf(found.gap);
  return made("missing", { steps: [...steps, { ask: next }], ...(steps.length ? { next } : {}) });
}

/** The path through these passages, or the step that is missing. Null when the question has only one step. */
export async function joinPages(question: string, rows: Passage[]): Promise<Joined | null> {
  const plain = connect(question, rows);
  const graph = await byGraph(question, rows);
  if (!graph) return plain;
  if (!plain) return graph;
  const split = [graph, plain].find((c) => c.status === "conflicting" || c.status === "ambiguous");
  if (split) return split;
  if (graph.status === "connected") return graph;
  if (plain.status === "connected") return plain;
  return graph.steps.length > plain.steps.length ? graph : plain;
}

/** The same, but a question that the rules cannot read may be reworded once. The pages still have to state every step. */
export async function joinAsked(question: string, rows: Passage[], reword: Reword): Promise<Joined | null> {
  if (process.env.QUACK_CONNECT === "off") return null;
  const plain = await joinPages(question, rows);
  if (plain || !rows.length) return plain;
  const readAs = await reword(question);
  const link = readAs ? await joinPages(readAs, rows) : null;
  return link && { ...link, question, readAs: readAs! };
}

/** What keeps the question open, in plain words. */
export function whyOpen({ status, via, steps, next, outdated }: Connection): string | null {
  const only = outdated ? " Only an expired passage does." : "";
  if (status === "ambiguous") return `The passages give more than one answer to "${steps.at(-1)!.ask}".`;
  if (status === "conflicting") return `The passages disagree on "${steps.at(-1)!.ask}".`;
  if (status === "missing") return next ? `The passages lead to ${via}, but none plainly answers: ${next}${only}` : `No passage plainly says what "${steps[0].ask}" is.${only}`;
  return null;
}

// ------------------------------------------------------------------------------------------- research

interface Cited {
  trace: string;
  evidence: string;
  url: string;
}
type CitedStep = Omit<Step, "index"> & Partial<Cited>;
export interface ResearchConnection extends Omit<Joined, "steps" | "question"> {
  question: string;
  steps: CitedStep[];
  /** On a missing step: passages about the linking name that may answer it in other words. */
  near?: (Cited & { quote: string })[];
}
type Body = Record<string, any>;
const MAX_JOINED = 2;
const limitOf = (body: Body) => ({ maxCalls: 8, deadlineMs: 30_000, ...body.budget });

/** The quotes of a result as passages. A page known to be out of date, or a value that changes, is no basis for a step. */
function passagesOf(map: EvidenceMap): (Passage & { cited: Cited })[] {
  return map.evidence.flatMap((e) => {
    // A brief result leaves the page out when there is only one.
    const source = map.sources.find((s) => s.id === e.snapshot) ?? (map.sources.length === 1 ? map.sources[0] : undefined);
    if (!source || source.stale || source.live || e.truncated || e.columns) return [];
    return [{ text: e.quote.slice(0, 4096), source: source.url.slice(0, 512), cited: { trace: map.trace, evidence: e.id, url: source.url } }];
  });
}

const PUBLIC = new Set(["url", "snapshot", "search_results"]);
const looksFile = (project: unknown, task: string) => path.join(projectDir(namespaceOf(project)), "looks", `${hash(task)}.json`);

/** Deletes a task and the further looks that were made for it. */
export async function deleteJoined(request: unknown) {
  const done = await deleteTask(request);
  const { project } = request as Body;
  const file = looksFile(project, done.deleted);
  for (const task of (await readJson<string[]>(file)) ?? []) await deleteTask({ task, project }).catch(() => {}); // it may be gone already
  await rm(file, { force: true });
  return done;
}

/**
 * Research, then one more look for the step that is missing. The second look reads the same pages, saved facts and, if
 * calls are left from the caller's own limit, the web. Existing answers are not changed.
 */
export async function researchJoined(request: unknown, look: (body: unknown) => Promise<EvidenceMap> = research): Promise<EvidenceMap & { connections?: ResearchConnection[] }> {
  const map = await look(request);
  const body = request as Body;
  // A continuation keeps the scope of its task, and a list question wants every match.
  if (body.continuation !== undefined || body.enumerate) return map;
  const asked: string[] = body.questions?.length ? body.questions : [body.query];
  const connections: ResearchConnection[] = [];
  const started = Date.now();
  // The name that links two pages may come from a private upload, so it is never searched for on the web then.
  const uploaded = (body.inputs ?? []).some((i: Body) => !PUBLIC.has(i?.kind ?? (i?.url && !i.content ? "url" : "")));
  const looks: string[] = [];
  let { outboundAttempts } = map.usage;
  for (const [i, question] of asked.entries()) {
    if (connections.length === MAX_JOINED) break;
    const rows = passagesOf(map);
    const words: Reword = (q) => (body.budget?.localModel === false || (limitOf(body).maxCalls === 0 && !body.budget?.localModel) ? Promise.resolve(null) : reword(q, AbortSignal.timeout(8000), () => void (map.usage.modelCalls = (map.usage.modelCalls ?? 0) + 1)).catch(() => null));
    let link = await joinAsked(question, rows, words);
    if (!link) continue;
    const { readAs } = link;
    // Each round must name a new step, so three steps take two looks at most.
    const tried = new Set<string>();
    while (link && link.next && !tried.has(link.next) && tried.size < 2) {
      const next: string = link.next;
      tried.add(next);
      // Pages the caller gave may mention the name and so end the look early. Where the web may be used, look past them too.
      for (const again of body.inputs?.length && body.scope === "web" && !uploaded ? [body, { ...body, inputs: undefined }] : [body]) {
        if (link?.next !== next) break;
        const limit = limitOf(body);
        const second = await look({
          ...again,
          query: next.slice(0, 300),
          questions: [next.slice(0, 300)],
          budget: {
            ...limit,
            maxCalls: uploaded ? 0 : Math.max(0, limit.maxCalls - outboundAttempts),
            deadlineMs: Math.max(100, limit.deadlineMs - (Date.now() - started) - (map.usage.elapsedMs ?? 0)),
            ...(map.usage.read && limit.localModel === undefined ? { localModel: true } : {}),
          },
        }).catch(() => null); // the first result stands without it
        if (!second) continue;
        looks.push(second.trace);
        outboundAttempts += second.usage.outboundAttempts;
        for (const key of ["modelCalls", "sourceTokens", "elapsedMs"] as const) if (second.usage[key]) map.usage[key] = (map.usage[key] ?? 0) + second.usage[key];
        const more = passagesOf(second).filter((m) => !rows.some((r) => r.source === m.source && r.text === m.text));
        const nearest = second.questions[0];
        const likely = new Set([...nearest.candidates, ...(nearest.near ?? [])]);
        rows.push(...more);
        link = await joinPages(readAs ?? question, rows);
        if (link && readAs) link = { ...link, question, readAs };
        if (link?.next === next) {
          const about = passagesOf(second).filter((m) => likely.has(m.cited.evidence) && !link!.steps.some((s) => s.quote && m.text.includes(s.quote)) && mentions(m.text, link!.via!));
          if (about.length) (link as Joined & { near?: unknown }).near = about.slice(0, 3).map((m) => ({ ...m.cited, quote: m.text }));
        }
      }
    }
    if (!link) continue;
    connections.push({ ...link, steps: link.steps.map(({ index, ...s }) => ({ ...s, ...(index === undefined ? {} : rows[index].cited) })) } as ResearchConnection);
    if (link.status === "connected") continue;
    // A candidate that is more than the first step may answer the whole question by itself. Then nothing is missing.
    const chosen = (map.questions[i]?.candidates ?? []).flatMap((id) => map.evidence.find((e) => e.id === id)?.quote ?? []);
    const half = chosen.every((quote) => link!.steps.some((s) => s.quote && quote.includes(s.quote)));
    if (link.status === "missing" && !half) continue;
    map.gaps.push({ reason: link.status === "missing" ? "step_missing" : "step_disputed", question: map.questions[i]?.id ?? `q${i + 1}`, missing: link.next ?? link.steps.at(-1)!.ask });
    if (map.status === "found") map.status = "partial";
  }
  map.usage.outboundAttempts = outboundAttempts;
  if (looks.length) await writeJson(looksFile(body.project, map.trace), looks).catch(() => {});
  if (!connections.length) return map;
  // The near lines of a connected question do answer it, together.
  const joined = new Set(connections.filter((c) => c.status === "connected").map((c) => asked.indexOf(c.question)));
  if (joined.size && !map.questions.some((q, i) => q.answer === "not_found" && q.near?.length && !joined.has(i))) map.notice = map.notice?.replace(` ${NEAR_NOTICE}`, "");
  else if (joined.size) map.notice = map.notice?.replace(NEAR_NOTICE, `${NEAR_NOTICE} A question with a connected entry in connections is answered by its steps.`);
  const result = { ...map, connections };
  result.usage.mapTokens = countTokens(JSON.stringify(result));
  return result;
}
