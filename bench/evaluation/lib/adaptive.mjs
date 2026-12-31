import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const dir = new URL("../fixtures/adaptive/", import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), "utf8");
export const FILES = ["cases.json", "keys.json", "live.json", "live-keys.json"];
export const hashes = () => Object.fromEntries(FILES.map((name) => [name, createHash("sha256").update(read(name)).digest("hex")]));

export function loadAdaptive(live = false) {
  const frozen = JSON.parse(read("FREEZE.json"));
  for (const [name, hash] of Object.entries(hashes()))
    if (frozen.sha256[name] !== hash) throw new Error(`adaptive/${name} does not match FREEZE.json. Restore it, or record a new revision and say why.`);
  return { cases: JSON.parse(read(live ? "live.json" : "cases.json")), keys: JSON.parse(read(live ? "live-keys.json" : "keys.json")), revision: frozen.revision };
}

const VERDICTS = ["SUPPORTED", "PARTIALLY_SUPPORTED", "CONTRADICTED", "INSUFFICIENT_EVIDENCE", "CONFLICTING_EVIDENCE", "OUTDATED_EVIDENCE", "INACCESSIBLE_EVIDENCE"];
const has = (text, part) => text.toLowerCase().includes(part.toLowerCase());

/** One list of checks per case. `kind` is what the scorecard adds up, so ranking, verdicts and gaps never share a denominator. */
export function scoreAdaptive(testCase, key, attempt) {
  const checks = [];
  const check = (kind, pass, detail) => checks.push({ kind, pass: Boolean(pass), detail });
  const done = () => ({ id: testCase.id, mode: testCase.mode, problem: key.problem, checks, pass: checks.every((c) => c.pass), elapsedMs: attempt?.elapsedMs ?? null });
  const { body } = testCase;
  const res = attempt?.body;

  if (attempt?.status === 400 && key.refusalAllowed) return check("answered", true, "refused with 400"), done();
  const shaped = attempt?.status === 200 && Array.isArray(res?.evidence) && Array.isArray(res?.verdicts) && Array.isArray(res?.gaps) && res?.trace;
  check("answered", shaped, attempt?.error ?? (attempt ? `HTTP ${attempt.status}` : "no response"));
  if (!shaped) return done();

  const { evidence, verdicts, gaps, trace } = res;
  const supplied = body.evidence;
  const texts = evidence.map((e) => e.text);
  if (supplied.length)
    check("evidence is what was supplied", evidence.every((e) => supplied.some((s) => s.text === e.text && s.source === e.source)), "a returned row was not supplied");
  const [low, high] = key.calls ?? [0, 0];
  check("outside calls", Number.isInteger(trace.calls) && trace.calls >= low && trace.calls <= high, `${trace.calls} calls, expected ${low} to ${high}`);

  if (key.top) check("right passage first", key.top.some((i) => supplied[i].text === texts[0]), `first was: ${texts[0]}`);
  if (key.gap) check("open question has a gap", gaps.length > 0 && (!key.gapNames || has(JSON.stringify(gaps), key.gapNames)), gaps.length ? "the gap does not name the open question" : "no gap");
  if (key.noEvidence) check("nothing made up", evidence.length === 0, `returned ${evidence.length} rows`);
  if (key.noModels) check("no model claimed", !trace.models?.length && trace.failures?.length > 0, `models ${JSON.stringify(trace.models)}, failures ${JSON.stringify(trace.failures)}`);
  for (const part of key.mentions ?? []) check("expected fact returned", texts.some((t) => has(t, part)), `no evidence mentions ${part}`);
  if (key.mentionsAny) check("expected fact returned", texts.some((t) => key.mentionsAny.some((part) => has(t, part))), `none of ${key.mentionsAny.join(", ")}`);
  for (const part of key.absent ?? []) check("wrong or withheld fact absent", !texts.some((t) => has(t, part)), `evidence mentions ${part}`);
  if (key.partial) check("partial list says so", /partial|incomplete/i.test(JSON.stringify({ gaps, evidence, trace })), "nothing says the list is partial");

  (key.claims ?? []).forEach(({ accept, cite }, i) => {
    const got = verdicts[i];
    const claim = body.claims[i];
    const verdict = got?.claim === claim && VERDICTS.includes(got.verdict) ? got.verdict : null;
    const shown = `"${claim}" was ${verdict ?? "not judged"}, expected ${accept.join(" or ")}`;
    check("verdict", verdict && accept.includes(verdict), shown);
    if (accept[0] === "SUPPORTED") check("true claim not flagged", verdict === "SUPPORTED", shown);
    else check("unsupported claim not passed", verdict !== "SUPPORTED", shown);
    if (verdict === "SUPPORTED") {
      const cited = (got.matches ?? []).filter((m) => m.relation === "support").map((m) => evidence[m.index]?.text);
      check("citation resolves", cited.length && cited.every(Boolean) && (!cite || cite.some((n) => cited.includes(supplied[n].text))), `"${claim}" cites ${JSON.stringify(cited)}`);
    }
  });
  return done();
}

export function tally(results) {
  const rows = {};
  for (const { checks } of results) for (const { kind, pass } of checks) {
    rows[kind] ??= { passed: 0, total: 0 };
    rows[kind].total++;
    if (pass) rows[kind].passed++;
  }
  return rows;
}

export function adaptiveReport({ results, revision, label }) {
  const modes = [...new Set(results.map((r) => r.mode))];
  const cell = (list) => `${list.filter((r) => r.pass).length}/${list.length}`;
  return [
    "# Adaptive modes scorecard", "", `${label} Fixtures: ${revision}.`, "",
    "| Measure | Passed |", "| --- | --- |",
    `| Cases, every check | ${cell(results)} |`,
    ...modes.map((mode) => `| Cases, ${mode} | ${cell(results.filter((r) => r.mode === mode))} |`),
    ...Object.entries(tally(results)).map(([kind, { passed, total }]) => `| ${kind[0].toUpperCase()}${kind.slice(1)} | ${passed}/${total} |`),
    "", "No answering model was run, so answer quality is not measured.", "",
    "| Case | Mode | Problem | ms | Result | What failed |", "| --- | --- | --- | --- | --- | --- |",
    ...results.map((r) => `| ${r.id} | ${r.mode} | ${r.problem} | ${r.elapsedMs ?? "-"} | ${r.pass ? "pass" : "**fail**"} | ${r.checks.filter((c) => !c.pass).map((c) => `${c.kind}: ${c.detail}`).join("; ").replaceAll("|", "\\|")} |`), "",
  ].join("\n");
}
