import { randomUUID } from "node:crypto";

export function assertLocal(endpoint) {
  const { protocol, hostname } = new URL(endpoint);
  if (protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(hostname))
    throw new Error(`Refusing ${endpoint}. The evaluator only calls a server on this machine.`);
}

/** "$A" becomes a fresh project name, the same one throughout a case. Other names are kept. Nothing from the key is sent. */
export function payloads(testCase, budget = {}) {
  const names = {};
  return testCase.steps.map((step) => ({
    ...step,
    ...(step.project?.startsWith("$") ? { project: (names[step.project] ??= `eval-${randomUUID()}`) } : {}),
    ...(step.budget ? { budget: { ...step.budget, ...budget } } : {}),
  }));
}

async function post(endpoint, payload, timeoutMs) {
  const started = performance.now();
  const done = (result) => ({ ...result, elapsedMs: Math.round(performance.now() - started) });
  try {
    const res = await fetch(endpoint, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    try {
      return done({ status: res.status, body: JSON.parse(text) });
    } catch {
      return done({ status: res.status, error: res.ok ? "invalid_json" : "http_error", detail: `HTTP ${res.status}` });
    }
  } catch (error) {
    const timeout = error.name === "TimeoutError";
    return done({ error: timeout ? "timeout" : "connection_failed", detail: timeout ? `${timeoutMs} ms` : String(error.cause?.code ?? error.message) });
  }
}

/** One try per step. A failed attempt is recorded, never retried. */
export async function runCase(endpoint, testCase, timeoutMs, budget) {
  const attempts = [];
  for (const payload of payloads(testCase, budget)) attempts.push(await post(endpoint, payload, timeoutMs));
  return attempts;
}
