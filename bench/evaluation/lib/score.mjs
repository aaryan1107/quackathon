// Scores one saved or live response against a frozen key. It never imports product code.
export const STATUSES = ["found", "partial", "blocked", "not_found"];
const TOP = 5;

/** Drops markup that a parser may legitimately remove. Words, digits, units and case must survive. */
export function normalize(text) {
  return String(text)
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\|?(\s*:?-{3,}:?\s*\|)+(\s*:?-{3,}:?\s*)?/g, " ")
    .replace(/[|*`#>]/g, " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const sameText = (a, b) => normalize(a).toLowerCase() === normalize(b).toLowerCase();

export function sameUrl(a, b) {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}

/** Every line of the quote must appear in the source as written, so stitched or edited text fails. */
export function quoteIsVerbatim(quote, source) {
  const lines = String(quote).split("\n").map(normalize).filter(Boolean);
  const text = normalize(source);
  return lines.length > 0 && lines.every((line) => text.includes(line));
}

function schemaErrors(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return ["body is not an object"];
  const errors = [];
  if (!STATUSES.includes(body.status)) errors.push(`status ${JSON.stringify(body.status)}`);
  for (const key of ["questions", "evidence", "sources", "gaps"])
    if (!Array.isArray(body[key])) errors.push(`${key} is not an array`);
  if (errors.length) return errors;
  for (const q of body.questions)
    if (typeof q?.id !== "string" || typeof q.text !== "string" || !Array.isArray(q.candidates))
      errors.push("question without id, text or candidates");
  for (const e of body.evidence)
    if (typeof e?.id !== "string" || typeof e.snapshot !== "string" || typeof e.quote !== "string")
      errors.push("evidence without id, snapshot or quote");
  for (const s of body.sources)
    if (typeof s?.id !== "string" || typeof s.url !== "string") errors.push("source without id or url");
  for (const g of body.gaps) if (typeof g?.reason !== "string") errors.push("gap without reason");
  return [...new Set(errors)];
}

/** Checks that apply to any attempt, including the setup steps of a multi-step case. */
export function checkAttempt(attempt) {
  const fail = (reason, detail) => ({ reason, detail });
  if (!attempt) return [fail("no_response", "no response recorded")];
  if (attempt.error) return [fail(attempt.error, attempt.detail ?? "")];
  if (attempt.status !== 200) return [fail("http_error", `HTTP ${attempt.status}`)];
  const errors = schemaErrors(attempt.body);
  if (errors.length) return [fail("schema", errors.join("; "))];
  const usage = attempt.body.usage ?? {};
  const failures = [];
  if (typeof usage.outboundAttempts !== "number") failures.push(fail("outbound_unreported", "usage.outboundAttempts missing"));
  else if (usage.outboundAttempts !== 0) failures.push(fail("outbound_over_budget", `${usage.outboundAttempts} attempts with maxCalls 0`));
  if (usage.providerCredits > 0) failures.push(fail("credits_over_budget", `${usage.providerCredits} credits with maxCalls 0`));
  return failures;
}

function matches(item, spec) {
  if (spec.url && !sameUrl(item.url, spec.url)) return false;
  const quote = normalize(item.quote);
  return (spec.spans ?? []).every((span) => quote.includes(normalize(span)));
}

function scoreQuestion(key, body, sourceText) {
  const result = {
    id: key.id, text: key.text, answerable: Boolean(key.answer),
    firstPassage: null, topFive: null, citations: { valid: 0, total: 0 },
    gapRecorded: null, noCandidates: null, failures: [],
  };
  const fail = (reason, detail) => result.failures.push({ reason, detail });
  if (!body) return result;

  const question = body.questions.find((q) => sameText(q.text, key.text));
  if (!question) {
    fail("question_missing", "the question is not in the response");
    if (key.answer) result.firstPassage = result.topFive = false;
    else result.gapRecorded = result.noCandidates = false;
    return result;
  }

  const items = question.candidates.map((id) => {
    const evidence = body.evidence.find((e) => e.id === id);
    const source = evidence && body.sources.find((s) => s.id === evidence.snapshot);
    result.citations.total++;
    if (!evidence) fail("broken_evidence_id", String(id));
    else if (!source) fail("broken_source_id", `${id} points to ${evidence.snapshot}`);
    else {
      const known = Object.keys(sourceText).find((url) => sameUrl(url, source.url));
      if (!known) fail("unknown_source_url", source.url);
      else if (![evidence.quote, evidence.before, evidence.after].every((t) => t === undefined || quoteIsVerbatim(t, sourceText[known]))) fail("quote_not_in_source", evidence.quote.slice(0, 160));
      else {
        result.citations.valid++;
        return { ...evidence, url: source.url, valid: true };
      }
    }
    return { ...evidence, quote: evidence?.quote ?? "", url: source?.url ?? "", valid: false };
  });

  if (!key.answer) {
    result.noCandidates = items.length === 0;
    result.gapRecorded = body.gaps.some((g) => g.question === question.id || (g.question && sameText(g.question, key.text)));
    if (items.length) fail("unsupported_candidate", items[0].quote.slice(0, 160));
    if (!result.gapRecorded) fail("missing_gap", "no gap names this question");
    return result;
  }

  // Each group is one fact the answer needs. Any listed alternative satisfies the group.
  const groupOf = (item) => item.valid && key.answer.some((group) => group.some((spec) => matches(item, spec)));
  result.firstPassage = items.length > 0 && Boolean(groupOf(items[0]));
  const positions = key.answer.map((group) => items.findIndex((item) => item.valid && group.some((spec) => matches(item, spec))));
  result.topFive = positions.every((p) => p >= 0 && p < TOP);
  positions.forEach((p, i) => {
    const wanted = key.answer[i][0].spans.join(" + ");
    if (p < 0) fail("required_passage_missing", wanted);
    else if (p >= TOP) fail("required_passage_below_top_five", `${wanted} at rank ${p + 1}`);
  });

  const best = Math.min(...positions.filter((p) => p >= 0));
  for (const decoy of key.decoys ?? []) {
    const at = items.findIndex((item) => matches(item, decoy));
    if (at >= 0 && at < best) fail("decoy_ranked_first", items[at].quote.slice(0, 160));
  }
  const gold = items[best];
  if (gold && key.negated && gold.negated === false) fail("negation_lost", gold.quote.slice(0, 160));
  if (gold && key.startSeconds) {
    const [from, to] = key.startSeconds;
    if (typeof gold.startSeconds !== "number") fail("missing_timestamp", `expected a start between ${from} and ${to} s`);
    else if (gold.startSeconds < from || gold.startSeconds > to) fail("wrong_timestamp", `${gold.startSeconds} s`);
  }
  if (key.uncertain) {
    const flagged = body.status === "partial" || (body.conflicts?.length ?? 0) > 0 ||
      body.gaps.some((g) => g.question === question.id);
    if (!flagged) fail("uncertainty_not_flagged", "sources disagree without dates, but the result reads as settled");
  }
  return result;
}

/** A case fails as a whole when the attempt itself failed, went over budget or leaked a canary. */
export function scoreCase(testCase, key, attempts) {
  const steps = testCase.steps.length;
  const shared = [];
  for (let i = 0; i < steps; i++)
    for (const f of checkAttempt(attempts?.[i])) shared.push(steps > 1 ? { ...f, detail: `step ${i + 1}: ${f.detail}` } : f);
  const last = attempts?.[steps - 1];
  const usable = last && !last.error && last.status === 200 && !schemaErrors(last.body).length;
  const body = usable ? last.body : null;
  if (body) {
    const raw = JSON.stringify(body);
    for (const canary of key.canaries ?? [])
      if (raw.includes(canary)) shared.push({ reason: "canary_leaked", detail: canary });
    const tokens = Math.ceil(raw.length / 4);
    if (key.maxMapTokens && tokens > key.maxMapTokens)
      shared.push({ reason: "map_too_large", detail: `about ${tokens} tokens, limit ${key.maxMapTokens}` });
  }
  const sourceText = { ...key.sourceText };
  for (const input of testCase.steps[steps - 1].inputs ?? [])
    if (["markdown", "text"].includes(input.kind) && !(input.url in sourceText)) sourceText[input.url] = input.content;

  const questions = key.questions.map((q) => {
    const result = scoreQuestion(q, body, sourceText);
    result.failures.unshift(...shared);
    result.pass = result.failures.length === 0;
    return result;
  });
  const statusOk = Boolean(body && key.status.includes(body.status));
  return {
    id: testCase.id, problem: key.problem, questions,
    status: { got: body?.status ?? null, allowed: key.status, ok: statusOk },
    elapsedMs: (attempts ?? []).reduce((sum, a) => sum + (a?.elapsedMs ?? 0), 0),
    attempts: steps, usage: body?.usage ?? null,
    pass: statusOk && questions.every((q) => q.pass),
  };
}
