const cell = (text) => String(text).replace(/\s+/g, " ").replaceAll("|", "\\|");
const of = (list, test) => `${list.filter(test).length}/${list.length}`;

export function summarize(results) {
  const questions = results.flatMap((r) => r.questions);
  const answerable = questions.filter((q) => q.answerable);
  const absent = questions.filter((q) => !q.answerable);
  const citations = questions.reduce((s, q) => [s[0] + q.citations.valid, s[1] + q.citations.total], [0, 0]);
  return {
    "Questions passed": of(questions, (q) => q.pass),
    "First passage is a required one": of(answerable, (q) => q.firstPassage),
    "All required passages in top five": of(answerable, (q) => q.topFive),
    "Citations exact and resolvable": citations.join("/"),
    "Correct abstentions (gap and no candidate)": of(absent, (q) => q.gapRecorded && q.noCandidates),
    "Absent answers with a gap recorded": of(absent, (q) => q.gapRecorded),
    "Status label allowed by the key": of(results, (r) => r.status.ok),
    "Cases passed": of(results, (r) => r.pass),
  };
}

const sum = (results, field) => {
  const values = results.map((r) => r.usage?.[field]);
  const known = values.filter((v) => typeof v === "number");
  if (!known.length) return "unknown";
  const total = known.reduce((a, b) => a + b, 0);
  return known.length === values.length ? String(total) : `${total} known, ${values.length - known.length} cases unknown`;
};

export function markdown({ results, pending, revision, source }) {
  const lines = [
    "# QuackLens evaluation scorecard", "",
    `Source: ${source}. Fixtures: ${revision}. Synthetic inputs, zero-call budget.`, "",
    "| Measure | Result |", "| --- | --- |",
    ...Object.entries(summarize(results)).map(([k, v]) => `| ${k} | ${v} |`), "",
    "Final answer quality is not measured here. No answering model was run.", "",
    "## Cost", "",
    `- Requests: ${results.reduce((s, r) => s + r.attempts, 0)}, each tried once`,
    `- Elapsed: ${results.reduce((s, r) => s + r.elapsedMs, 0)} ms in total`,
    `- Outbound attempts, as reported by the server: ${sum(results, "outboundAttempts")}`,
    `- Provider credits, as reported by the server: ${sum(results, "providerCredits")}`,
    `- Ranking, as reported by the server: ${[...new Set(results.map((r) => r.usage?.ranking ?? "unknown"))].join(", ")}`,
    `- Tokens in the returned maps, as reported by the server: ${sum(results, "mapTokens")}`, "",
    "## Cases", "",
    "| Case | Problem | Questions passed | Status | Result |", "| --- | --- | --- | --- | --- |",
    ...results.map((r) => `| ${r.id} | ${r.problem} | ${of(r.questions, (q) => q.pass)} | ${r.status.got ?? "none"}${r.status.ok ? "" : ` (allowed: ${r.status.allowed.join(", ")})`} | ${r.pass ? "pass" : "FAIL"} |`),
  ];
  const failed = results.flatMap((r) => r.questions.filter((q) => !q.pass).map((q) => ({ ...q, case: r.id })));
  if (failed.length) {
    lines.push("", "## Failures", "", "| Question | Text | Reason | Detail |", "| --- | --- | --- | --- |");
    for (const q of failed)
      for (const f of q.failures) lines.push(`| ${q.case} ${q.id} | ${cell(q.text)} | ${f.reason} | ${cell(f.detail)} |`);
  }
  if (pending.length)
    lines.push("", `## Pending: ${pending.length} scenarios not run and not counted`, "", "| Scenario | Kind | Needs |", "| --- | --- | --- |",
      ...pending.map((p) => `| ${cell(p.scenario)} | ${p.kind} | ${cell(p.needs)} |`));
  return lines.join("\n") + "\n";
}
