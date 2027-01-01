import { appendFile, mkdir } from "node:fs/promises";
import { z } from "zod";
import { cacheMode } from "./cache.js";
import { connectClaim } from "./chains.js";
import { joinAsked, joinPages, mentions, whyOpen, type Joined } from "./connections.js";
import { operational, corpusStatus } from "./corpus.js";
import { knowledge, knowledgeProvider } from "./knowledge.js";
import { meaning as meaningModel, meaningName, pairHealth, reader, readerHealth, scorePairs } from "./neural.js";
import { dense, fallback, likeness, linear, modelHealth, propose, reword } from "./planning.js";
import { countTokens, hash } from "./slices.js";
import { givesOrders } from "./evidence.js";
import { refuseQuestion } from "./guard.js";
import { admissible, passage, readMeaning, verify, type Passage } from "./verdict.js";
import { produckKey } from "./produck.js";
import { research } from "./research.js";
import { questionsIn, rankSupplied, readSupplied } from "./supplied.js";

const input = z.strictObject({
  query: z.string().trim().min(1).max(512),
  claims: z.array(z.string().trim().min(1).max(512)).max(8).default([]),
  evidence: z.array(passage).max(8).default([]),
  maxCalls: z.int().min(0).max(2).default(0),
  neural: z.boolean().default(false),
});
export const modes = ["search", "verify", "intelligence", "integrated"] as const;
type Mode = (typeof modes)[number];
export async function readiness() {
  return {
    corpus: await corpusStatus(),
    models: { ...(await modelHealth()), ...pairHealth() },
    publicLookup: process.env.QUACK_PUBLIC_LOOKUP === "1" && cacheMode() !== "replay",
    produckConfigured: !!produckKey(),
    freeWebFallback: process.env.QUACK_WEB_FALLBACK === "1",
  };
}

let active = false;
export async function adaptive(mode: Mode, body: unknown) {
  const parsed = input.safeParse(body);
  if (!parsed.success) throw Object.assign(Error("Check query, evidence and call limits"), { status: 400 });
  if (active) throw Object.assign(Error("Local worker busy. Retry shortly."), { status: 429 });
  active = true;
  try {
    return await execute(mode, parsed.data);
  } finally {
    active = false;
  }
}

async function execute(mode: Mode, { query, claims, evidence, maxCalls, neural }: z.infer<typeof input>) {
  const start = Date.now(),
    signal = AbortSignal.timeout(45000);
  const models: { model: string; tokens: number | null }[] = [];
  const meter = (model: string, tokens: number) =>
    models.push({ model, tokens: Number.isSafeInteger(tokens) ? tokens : null });
  const failures: string[] = [],
    gaps: string[] = [];
  // Supplied passages are data. Only a question can be an order, and only one that would be looked up.
  if (mode !== "verify") refuseQuestion(query);
  // The caller's allowance is used as given or not at all, and then the trace says why.
  const withheld =
    mode === "verify" ? "verify_makes_no_calls"
    : evidence.length ? "evidence_supplied"
    : cacheMode() === "replay" ? "replay_mode"
    : process.env.QUACK_PUBLIC_LOOKUP !== "1" ? "public_lookup_off"
    : null;
  const budget = withheld ? 0 : maxCalls;
  if (maxCalls && (withheld === "replay_mode" || withheld === "public_lookup_off")) gaps.push(`Allowed calls were not made: ${withheld}.`);
  const rows: Passage[] = evidence.filter(admissible);
  if (rows.length !== evidence.length) gaps.push("Excluded unsafe or invalid evidence.");
  const check = mode === "verify" || mode === "integrated";
  const atoms = check
    ? (claims.length ? claims : mode === "verify" ? [query] : [])
        .flatMap((s) => s.split(/(?<=[.!?])\s+(?=[A-Z])|;\s+/))
        .filter(Boolean)
    : [];
  if (atoms.length > 16) throw Object.assign(Error("Limit the request to 16 statements"), { status: 400 });
  const needs = !evidence.length && mode !== "verify";
  const questions = needs ? [...new Set(query.split(/(?<=\?)\s+/))] : [];
  if (questions.length > 2) throw Object.assign(Error("Submit at most two lookup questions"), { status: 400 });
  const probes = await Promise.all(questions.map((q) => knowledge(q, 0, signal, undefined, atoms)));
  const recalled = probes.some((p) => p.reused);
  const complete = needs && probes.every((p) => p.reused);
  const lookups: { questionHash: string; provider?: string; calls: number; reused: boolean }[] = [];
  let route = recalled ? "graph" : rows.length ? "supplied" : "gap";
  let calls = 0,
    level = 0;
  let plan = fallback(query, complete || !needs ? 0 : budget);
  const provider = knowledgeProvider(questions.find((_, i) => !probes[i].reused) ?? questions[0] ?? query);
  // Only reorder when two live options actually compete for a call.
  const pendingQuestions = probes.filter((p) => !p.reused).length;
  const maxExternalCalls = pendingQuestions ? budget : 0;
  const planning = neural && pendingQuestions > 1 && budget === 1;
  const settled = neural && !!atoms.length && !!rows.length && atoms.every((c) => verify(c, rows).verdict === "SUPPORTED");
  const canRank = neural && !complete && !settled && mode !== "verify" &&
    (rows.length > 1 || !!maxExternalCalls || probes.some((p) => p.reused));
  const canReview = neural && !settled && !!atoms.length && (!!rows.length || recalled || !!maxExternalCalls);
  const estimate = {
    pendingQuestions, maxExternalCalls,
    suppliedTokens: rows.reduce((sum, row) => sum + countTokens(row.text), 0),
    modelStages: [
      ...(planning ? ["context embedding", "planner"] : []),
      ...(canRank ? ["embedding"] : []),
      ...(canRank && reader() ? ["reading"] : []),
      ...(canReview ? ["entailment"] : []),
    ],
  };
  let context = mode === "intelligence" || planning ? (
    await operational(query + " " + (provider ?? "") + " " + (check ? "evidence verification" : "entity retrieval"))
  ).filter((c) => !givesOrders(c.text)) : [];
  let planner = "rules";
  const optional = async <T>(stage: string, fn: () => Promise<T>) => {
    try {
      signal.throwIfAborted();
      return await fn();
    } catch {
      failures.push(stage + " unavailable or invalid");
    }
  };
  if (planning) {
    if (context.length > 1) {
      const list = await optional("context embedding", () =>
        dense(
          query,
          context.map((c) => c.text),
          signal,
          meter,
        ),
      );
      if (list) {
        context = list.map((i) => context[i]);
        level = 1;
      }
    }
    if (budget && context.length && (provider || process.env.QUACK_WEB_FALLBACK === "1")) {
      const advice = await optional("planner", () =>
        propose(
          query,
          context.map((c) => c.text),
          signal,
          meter,
          questions,
        ),
      );
      if (advice) {
        plan = advice;
        planner = "local";
        level = 2;
      }
    }
  }
  // Only the caller's own query can leave this process. Model-generated URLs and parameters are never sent.
  // Advice may reorder the explicit subquestions, never add a new destination.
  const priority = (q: string) => (plan.questions.includes(q) ? plan.questions.indexOf(q) : Infinity);
  const sequence = questions.map((q, i) => ({ q, prior: probes[i] })).sort((a, b) => priority(a.q) - priority(b.q));
  for (const { q, prior } of sequence) {
    const result =
      prior.reused || calls >= budget || signal.aborted ? prior : await knowledge(q, budget - calls, signal, undefined, atoms);
    calls += result.calls;
    lookups.push({ questionHash: hash(q), provider: knowledgeProvider(q), calls: result.calls, reused: result.reused });
    if (calls) {
      route = "public";
      level = Math.max(level, 2);
    }
    for (const r of result.evidence) if (!rows.some((x) => x.source === r.source && x.text === r.text)) rows.push(r);
    if (
      questions.length === 1 &&
      !result.evidence.length &&
      mode !== "intelligence" &&
      process.env.QUACK_WEB_FALLBACK === "1" &&
      budget > calls &&
      !signal.aborted &&
      Date.now() - start < 42000
    ) {
      route = "research";
      if (result.calls) gaps.push(...result.gaps); // what the public record's own failure was
      level = Math.max(level, 2);
      const map = await optional("research", () =>
        research({
          query,
          project: "adaptive-local",
          scope: "web",
          budget: { maxCalls: budget - calls, maxCredits: 0, localModel: false, deadlineMs: 44000 - (Date.now() - start) },
        }),
      );
      if (map) {
        calls += map.usage.outboundAttempts;
        for (const item of map.evidence) {
          const src = map.sources.find((s) => s.id === item.snapshot);
          if (src && !src.stale && !item.truncated)
            rows.push({ text: [item.before, item.quote, item.after].filter(Boolean).join(" "), source: src.url });
        }
        gaps.push(...map.gaps.map((g) => JSON.stringify(g)));
      } else gaps.push("Web route unavailable.");
    } else gaps.push(...result.gaps.map((g) => (questions.length > 1 ? q + " — " + g : g)));
  }
  for (let i = rows.length - 1; i >= 0; i--) if (!admissible(rows[i])) rows.splice(i, 1);
  const texts = rows.map((r) => r.text);
  const asked = mode === "verify" || !rows.length ? [] : questionsIn(query);
  let meaning: number[][] | undefined;
  if (canRank && rows.length > 1 && asked.length) {
    meaning = await optional("embedding", async () => {
      const list: number[][] = [];
      for (const q of asked) list.push(await likeness(q, texts, signal, meter));
      return list;
    });
    if (meaning) level = Math.max(level, 1);
  }
  const read = canRank && asked.length ? reader() : null;
  const opinions = read ? await optional("reading", () => readSupplied(asked, rows, read, signal, (n) => meter(readerHealth().model, n))) : undefined;
  const answers = asked.length ? rankSupplied(asked, rows, meaning, opinions) : [];
  // Each question's best row comes before any question's second.
  const turns = (lists: number[][]) =>
    Array.from({ length: rows.length }, (_, n) => lists.map((l) => l[n])).flat().filter((i) => i !== undefined);
  const indices = [
    ...new Set([...turns(answers.map((a) => a.candidates)), ...turns(answers.map((a) => a.near)), ...linear(query, texts)]),
  ];
  const position = (i: number) => indices.indexOf(i);
  const found = answers.map((a) => ({ ...a, candidates: a.candidates.map(position), near: a.near.map(position) }));
  if (evidence.length)
    for (const a of answers)
      if (!a.candidates.length)
        gaps.push(a.question + " — no supplied passage clearly states this." + (a.near.length ? " The nearest are unconfirmed." : ""));
  const ranked = indices.map((i) => rows[i]);
  // What no single passage settles may be settled by two or three. This only adds to the reply.
  const connections: (Joined & { near?: number[]; recalled?: true })[] = [];
  for (const question of asked) {
    let link = await joinAsked(question, ranked, async (q) => (neural ? optional("step planner", () => reword(q, signal, meter)) : null));
    if (!link) continue;
    let recalled = false;
    if (link.next) {
      // Saved public facts only. No call is made here.
      const stored = await knowledge(link.next, 0, signal);
      const more = stored.evidence.filter((e) => admissible(e) && !ranked.some((r) => r.source === e.source && r.text === e.text));
      const joined = more.length ? await joinPages(link.readAs ?? question, [...ranked, ...more]) : null;
      if (joined?.status === "connected") {
        ranked.push(...more);
        link = { ...joined, question, ...(link.readAs ? { readAs: link.readAs } : {}) };
        recalled = true;
      }
    }
    // Passages about the linking name that may answer in other words, the likeliest first.
    let near: number[] = [];
    if (link.next) {
      const { next, via, steps } = link;
      const views = read ? await optional("reading", () => readSupplied([next], ranked, read, signal, (n) => meter(readerHealth().model, n))) : undefined;
      const order = [...rankSupplied([next], ranked, undefined, views)[0].candidates, ...linear(next, ranked.map((r) => r.text))];
      near = [...new Set(order)].filter((i) => !steps.some((s) => s.index === i) && mentions(ranked[i].text, via!)).slice(0, 3);
    }
    connections.push({ ...link, ...(near.length ? { near } : {}), ...(recalled ? { recalled } : {}) });
    const open = whyOpen(link);
    if (open) gaps.push(`${question} — ${open}`);
  }
  const verdicts = atoms.map((claim) => verify(claim, ranked));
  const derived = verdicts.flatMap((v, claimIndex) => {
    const joined = v.verdict === "INSUFFICIENT_EVIDENCE" && process.env.QUACK_CONNECT !== "off" ? connectClaim(v.claim, ranked) : null;
    return joined ? [{ claimIndex, ...joined }] : [];
  });
  const reviews: { claimIndex: number; scores: number[] }[] = [];
  if (canReview && ranked.length && check) {
    for (const [i, v] of verdicts.entries()) {
      if (v.verdict !== "INSUFFICIENT_EVIDENCE" || reviews.length === 2 || complete)
        continue;
      const scores = await optional("entailment", () =>
        scorePairs(
          "verify",
          v.claim,
          ranked.slice(0, 8).map((r) => r.text),
          signal,
          (n) => meter(pairHealth().verify.model, n),
        ),
      );
      if (!scores) break;
      reviews.push({ claimIndex: i, scores });
      level = 4;
    }
  }
  // Other wording, read by a local model and held to fixed checks. The verdict stays as it is.
  const wording = neural && ranked.length ? meaningModel() : null;
  if (wording)
    for (const v of verdicts) {
      if (v.verdict !== "INSUFFICIENT_EVIDENCE") continue;
      const reading = await optional("meaning", () => readMeaning(v.claim, ranked, wording, signal, (n) => meter(meaningName, n)));
      if (!reading) break;
      v.reading = reading;
      level = 4;
    }
  if (signal.aborted) gaps.push("Execution deadline reached.");
  if (!rows.length && !gaps.length) gaps.push("No evidence supplied or acquired.");
  for (const v of verdicts) if (v.verdict !== "SUPPORTED") gaps.push(v.claim + " — " + v.verdict);
  const trace = {
    mode,
    route,
    estimate,
    lookups,
    provider:
      questions.length > 1
        ? null
        : route === "public" || route === "graph"
          ? provider
          : route === "research"
            ? "free research"
            : null,
    level,
    alternatives: ["supplied", "graph", "public", "research"],
    budget,
    requestedCalls: maxCalls,
    ...(maxCalls && withheld ? { withheld } : {}),
    calls,
    reused: recalled,
    models,
    modelTokens:
      models.some((m) => m.tokens === null) || failures.length
        ? null
        : models.reduce((sum, m) => sum + (m.tokens ?? 0), 0),
    sourceTokens: texts.reduce((sum, s) => sum + countTokens(s), 0),
    costUSD: calls ? null : 0,
    elapsedMs: Date.now() - start,
    failures,
    recovery: failures.length ? "deterministic fallback" : "none",
  };
  if (process.env.QUACK_OUTCOMES === "1") {
    await mkdir(".cache", { recursive: true });
    await appendFile(
      ".cache/outcomes.jsonl",
      JSON.stringify({
        ...trace,
        at: new Date().toISOString(),
        queryHash: hash(query),
        evidence: ranked.map((r) => hash(r.source + "\n" + r.text)),
        verdicts: verdicts.map((v) => v.verdict),
        labels: "unreviewed",
      }) + "\n",
      { mode: 0o600 },
    );
  }
  return { planner, plan, context: mode === "intelligence" ? context.slice(0, 3) : [], evidence: ranked, questions: found, verdicts, reviews, ...(connections.length ? { connections } : {}), ...(derived.length ? { derived } : {}), gaps, trace };
}
