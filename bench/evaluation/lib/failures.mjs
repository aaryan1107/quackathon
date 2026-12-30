// Runs the engine's own stub server as a separate process and counts its outside calls from the log.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCase } from "./client.mjs";
import { normalize, sameUrl } from "./score.mjs";

const plain = (html) => html.replace(/<head>.*?<\/head>/s, " ").replace(/<[^>]+>/g, " ");

/** `attempts` are the log lines of this step. `before` counts those of earlier steps in the same task. */
export function checkStep({ expect, question, response, attempts, before = 0, stubs }) {
  const failures = [];
  const fail = (reason, detail) => failures.push({ reason, detail: String(detail) });
  if (response.error || response.status !== 200) {
    fail(response.error ?? "http_error", response.detail ?? `HTTP ${response.status} ${JSON.stringify(response.body?.error ?? "")}`);
    return failures;
  }
  const body = response.body;
  if (!expect.status.includes(body.status)) fail("status", `${body.status}, allowed ${expect.status.join(" or ")}`);
  if (attempts.length > (expect.maxAttempts ?? Infinity)) fail("too_many_calls", `${attempts.length} calls, limit ${expect.maxAttempts}`);
  if (attempts.length < (expect.minAttempts ?? 0)) fail("too_few_calls", `${attempts.length} calls, expected at least ${expect.minAttempts}`);
  if (body.usage?.outboundAttempts !== before + attempts.length)
    fail("calls_misreported", `reported ${body.usage?.outboundAttempts}, counted ${before + attempts.length}`);
  if (expect.maxMs && response.elapsedMs > expect.maxMs) fail("past_deadline", `${response.elapsedMs} ms, limit ${expect.maxMs}`);
  if (expect.continuation && !body.continuation) fail("no_continuation", "work was left but nothing to resume");

  const asked = body.questions?.find((q) => normalize(q.text) === normalize(question));
  if (!asked) {
    fail("question_missing", question);
    return failures;
  }
  const items = asked.candidates.map((id) => {
    const evidence = body.evidence.find((e) => e.id === id);
    return { quote: evidence?.quote ?? "", url: body.sources.find((s) => s.id === evidence?.snapshot)?.url ?? "" };
  });
  for (const item of items) {
    const shown = stubs.filter((s) => s.html && s.route === `GET ${item.url}`).map((s) => normalize(plain(s.html)));
    if (!item.quote || !shown.some((text) => text.includes(normalize(item.quote)))) fail("quote_not_in_source", `${item.url} ${item.quote}`);
  }
  if (expect.answer) {
    const ok = items.some((i) => sameUrl(i.url, expect.answer.url) && normalize(i.quote).includes(normalize(expect.answer.span)));
    if (!ok) fail("required_passage_missing", expect.answer.span);
  } else {
    if (items.length) fail("unsupported_candidate", items[0].quote);
    if (!body.gaps?.some((g) => g.question === asked.id)) fail("missing_gap", "no gap names this question");
  }
  return failures;
}

export function checkRoutes(scenario, attempts) {
  const failures = [];
  const counts = {};
  for (const a of attempts) counts[a.attempt] = (counts[a.attempt] ?? 0) + 1;
  for (const [route, n] of Object.entries(counts))
    if (n > scenario.routeLimit) failures.push({ reason: "repeated_call", detail: `${route} called ${n} times` });
  for (const a of attempts)
    if (a.stubbed === false) failures.push({ reason: "not_stubbed", detail: `${a.attempt} had no prepared answer, so this tests something else` });
  for (const route of scenario.mustAttempt ?? [])
    if (!attempts.some((a) => a.attempt.startsWith(route))) failures.push({ reason: "not_exercised", detail: `${route} was never called, so this proves nothing` });
  return failures;
}

const freePort = () => new Promise((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

export async function runScenario(engine, scenario, timeoutMs = 20000) {
  const dir = mkdtempSync(join(tmpdir(), "quack-eval-"));
  const log = join(dir, "attempts.jsonl");
  writeFileSync(join(dir, "stubs.json"), JSON.stringify(scenario.stubs));
  const port = await freePort();
  const server = spawn(process.execPath, ["--import", "tsx", "tests/stub-server.ts", join(dir, "stubs.json"), log],
    { cwd: engine, env: { ...process.env, PORT: String(port), QUACK_SEMANTIC: "off" }, stdio: ["ignore", "pipe", "pipe"] });
  const read = () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  try {
    await new Promise((resolve, reject) => {
      let errors = "";
      server.stderr.on("data", (d) => (errors += d));
      server.stdout.once("data", resolve);
      server.once("error", reject);
      server.once("exit", () => reject(new Error(`The stub server stopped: ${errors.slice(0, 300)}`)));
    });
    const names = { $A: `eval-a-${port}`, $B: `eval-b-${port}` };
    const failures = [], responses = [];
    let continuation, question, task = 0, seen = 0;
    for (const [i, { request, expect }] of scenario.steps.entries()) {
      const payload = { ...request, project: names[request.project] };
      if (request.continuation) payload.continuation = continuation;
      else task = 0;
      question = expect.question ?? request.questions[0];
      const [response] = await runCase(`http://127.0.0.1:${port}/api/research`, { steps: [payload] }, timeoutMs);
      const all = read(), attempts = all.slice(seen);
      const found = checkStep({ expect, question, response, attempts, before: task, stubs: scenario.stubs });
      failures.push(...found.map((f) => ({ ...f, step: i + 1 })));
      responses.push({ ...response, attempts: attempts.map((a) => a.attempt) });
      continuation = response.body?.continuation;
      task += attempts.length;
      seen = all.length;
    }
    failures.push(...checkRoutes(scenario, read()));
    return { id: scenario.id, design: scenario.design, pass: failures.length === 0, failures, responses };
  } finally {
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}
