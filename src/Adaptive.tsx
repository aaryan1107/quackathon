import { useEffect, useState } from "react";
import type { adaptive, readiness } from "../server/adaptive";

type Result = Awaited<ReturnType<typeof adaptive>>;
type Status = Awaited<ReturnType<typeof readiness>>;
const labels = { search: "Search", verify: "Verify", intelligence: "Intelligence", integrated: "Integrated research" };
const input = "w-full rounded-md border border-line bg-paper p-3 text-ink";
function Source({ source }: { source: string }) {
  return /^https:\/\//i.test(source) ? (
    <a className="text-action underline underline-offset-2" href={source} target="_blank" rel="noopener noreferrer">
      {source}
    </a>
  ) : (
    <span>{source}</span>
  );
}
export function Adaptive({ mode }: { mode: keyof typeof labels }) {
  const checking = mode === "verify" || mode === "integrated";
  const [query, setQuery] = useState(mode === "verify" ? "What does the plan include?" : "Who founded TerraPower?");
  const [claims, setClaims] = useState(
    mode === "verify"
      ? "Pro includes 20 exports."
      : mode === "integrated"
        ? "TerraPower was founded by Bill Gates.\nTerraPower was founded in 1991."
        : "",
  );
  const [passages, setPassages] = useState(mode === "verify" ? "Pro includes 20 exports only if prepaid." : "");
  const [status, setStatus] = useState<Status>();
  const [data, setData] = useState<Result>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [neural, setNeural] = useState(false),
    [allow, setAllow] = useState(false);
  useEffect(() => {
    fetch("/api/adaptive/status")
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => setError("Cannot reach local server."));
  }, []);
  const lines = (s: string) =>
    s
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
  async function submit() {
    setBusy(true);
    setError("");
    setData(undefined);
    try {
      const res = await fetch("/api/adaptive/" + mode, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          claims: lines(claims),
          evidence: lines(passages).map((text, i) => ({ source: "Passage " + (i + 1), text })),
          maxCalls: allow ? 1 : 0,
          neural,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.error || "Request failed");
      setData(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-6xl px-5 py-7 sm:px-8">
      <div className="mb-7 flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-4">
        <h2 className="text-2xl font-semibold tracking-tight">{labels[mode]}</h2>
        {status && (
          <span className="text-sm text-soft">
            {status.corpus.neo4j ? "Neo4j" : "Local catalog"} · {status.corpus.modules} modules ·{" "}
            {status.corpus.records} records · {status.corpus.sources} sources
          </span>
        )}
      </div>
      <div className="grid gap-8 md:grid-cols-[minmax(280px,2fr)_minmax(0,3fr)]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset disabled={busy} className="min-w-0 space-y-4">
            <label className="block font-medium">
              Question
              <input
                className={input + " mt-1"}
                required
                maxLength={512}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {checking && (
              <label className="block font-medium">
                Claims · one per line
                <textarea
                  required={mode === "verify"}
                  className={input + " mt-1"}
                  rows={3}
                  value={claims}
                  onChange={(e) => setClaims(e.target.value)}
                />
              </label>
            )}
            {mode !== "intelligence" && (
              <label className="block font-medium">
                Evidence · one passage per line
                <textarea
                  className={input + " mt-1"}
                  placeholder={
                    mode === "verify" ? "Paste up to eight passages" : "Optional · leave blank to look up public facts"
                  }
                  rows={3}
                  value={passages}
                  onChange={(e) => setPassages(e.target.value)}
                />
              </label>
            )}
            {mode !== "verify" && !passages.trim() && (
              <label className="block">
                <input
                  type="checkbox"
                  disabled={!status?.publicLookup}
                  checked={allow}
                  onChange={(e) => setAllow(e.target.checked)}
                />{" "}
                Allow one public lookup for missing evidence
                {status && !status.publicLookup && (
                  <span className="block text-sm text-soft">Off. To turn it on, set QUACK_PUBLIC_LOOKUP=1 in .env and restart the server.</span>
                )}
              </label>
            )}
            <label className="block">
              <input type="checkbox" checked={neural} onChange={(e) => setNeural(e.target.checked)} /> Use local models
              when needed
            </label>
            <button className="w-full rounded-md bg-action p-3 font-semibold text-white hover:bg-action-hover disabled:opacity-60">
              {busy
                ? "Checking evidence…"
                : mode === "integrated"
                  ? "Run research"
                  : labels[mode] === "Intelligence"
                    ? "Explore relationships"
                    : labels[mode]}
            </button>
            {status && (
              <details className="text-sm text-soft">
                <summary>Local models</summary>
                {Object.values(status.models).map((m) => (
                  <p className="wrap-anywhere py-1" key={m.model}>
                    {m.model} · {m.installed ? "installed" : "unavailable"}
                  </p>
                ))}
              </details>
            )}
          </fieldset>
        </form>
        <section className="min-w-0 space-y-5 wrap-anywhere" aria-live="polite">
          {error && (
            <p role="alert" className="text-gap">
              {error}
            </p>
          )}
          {!data && !error && (
            <div className="rounded-lg bg-panel p-6">
              <h3 className="mb-2 text-lg font-semibold">
                {busy
                  ? "Reviewing sources…"
                  : checking
                    ? "Check what the evidence actually says"
                    : "Follow a sourced relationship"}
              </h3>
              <p>
                {mode === "verify"
                  ? "The sample claim omits a payment condition. Edit the claim or passage to compare verdicts."
                  : "Start with the founder question. Allow one public lookup if the graph is empty. Then try a follow-up with public lookup off."}
              </p>
            </div>
          )}
          {data && (
            <>
              <p className="rounded-md bg-panel px-4 py-3 font-medium">
                {data.trace.reused && !data.trace.calls ? "Graph reuse" : data.trace.route} · {data.trace.calls}{" "}
                external {data.trace.calls === 1 ? "call" : "calls"} · {data.trace.elapsedMs} ms ·{" "}
                {data.trace.modelTokens ?? "Unknown"} model tokens
              </p>
              {data.verdicts.map((v, i) => (
                <div key={i}>
                  <p className={v.verdict === "SUPPORTED" ? "text-action" : "text-gap"}>
                    {v.verdict.replaceAll("_", " ")} {v.matches.map((m) => " [" + (m.index + 1) + "]")}
                  </p>
                  <p className="font-medium">{v.claim}</p>
                  {v.reworded && <p className="text-soft">The page says it in other words. The rules and a local model agree.</p>}
                  {v.matches.map((m, n) => (
                    <blockquote key={n} className={"mt-1 border-l-2 border-line pl-3" + (data.evidence[m.index]?.record ? "" : " font-serif")}>
                      [{m.index + 1}] {m.quote}
                    </blockquote>
                  ))}
                  {v.nearest && (
                    <>
                      <p className="mt-2 text-soft">Closest sentences. They do not clearly settle it, so read them yourself.</p>
                      {v.nearest.map((m, n) => (
                        <p key={n} className="mt-1 border-l-2 border-line pl-3 font-serif text-soft">
                          [{m.index + 1}] {m.quote}
                        </p>
                      ))}
                    </>
                  )}
                </div>
              ))}
              {data.questions.length > 1 &&
                data.questions.map((q) => (
                  <p key={q.question}>
                    <span className="font-medium">{q.question}</span>{" "}
                    {q.candidates.length
                      ? "See " + q.candidates.map((i) => "[" + (i + 1) + "]").join(" ")
                      : "No passage clearly states this."}
                  </p>
                ))}
              {data.evidence.map((r, i) => (
                <article key={i} className="border-l-2 border-action pl-4">
                  <p className={r.record ? "text-lg" : "font-serif text-lg"}>
                    [{i + 1}] {r.text}
                  </p>
                  {r.record && <p className="text-sm text-soft">Written from the source's data fields. Not a quote.</p>}
                  <div className="text-sm text-soft">
                    <Source source={r.source} /> {r.acquiredAt && " · " + new Date(r.acquiredAt).toLocaleString()}
                    {r.expiresAt && " · Recheck by " + new Date(r.expiresAt).toLocaleString()}
                  </div>
                </article>
              ))}
              {!!data.gaps.length && (
                <div className="rounded-md bg-gap-bg p-4 text-gap">
                  <h3 className="font-semibold">Unresolved</h3>
                  {data.gaps.map((g, i) => (
                    <p key={i}>
                      {g.endsWith("PARTIALLY_SUPPORTED") ? "Check the condition or exception in the cited passage." : g}
                    </p>
                  ))}
                </div>
              )}
              <details>
                <summary>Operational references · {data.context.length}</summary>
                {data.context.map((c) => (
                  <div key={c.id} className="my-3 text-sm">
                    <p>{c.text}</p>
                    <Source source={c.source} />
                  </div>
                ))}
              </details>
              <details>
                <summary>Plan and execution trace</summary>
                <pre className="mt-2 whitespace-pre-wrap rounded-md bg-panel p-3 text-xs">
                  {JSON.stringify(
                    { planner: data.planner, advice: data.plan, actual: data.trace, reviews: data.reviews },
                    null,
                    2,
                  )}
                </pre>
              </details>
            </>
          )}
          {mode !== "verify" && (
            <div>
              <h3 className="font-semibold">Try a relationship lookup</h3>
              {[
                "Who founded TerraPower?",
                "What industry is TerraPower in?",
                "Which companies did Bill Gates found?",
                "What industries are companies founded by Bill Gates in?",
              ].map((q) => (
                <button
                  disabled={busy}
                  key={q}
                  className="block py-2 text-left text-action underline underline-offset-4"
                  onClick={() => {
                    setQuery(q);
                    setAllow(false);
                    setClaims("");
                    setPassages("");
                    setData(undefined);
                  }}
                >
                  {q}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
