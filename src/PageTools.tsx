import { useState, type FormEvent, type ReactNode } from "react";
import type { AgentRole, find, Freshness, InspectResult, OpenResult } from "../server/engine";
import { count, hostOf, plural, post, webLink } from "./api";

type Found = Awaited<ReturnType<typeof find>>;
type Step = "find" | "inspect" | "open" | "benchmark";
interface Report {
  cold: { pass: number; total: number; wallMs: number };
  replay: { pass: number; total: number; wallMs: number; referenceTokens: number[]; checks: Record<string, boolean> };
  scope: string;
}

export function PageTools() {
  const [query, setQuery] = useState("GitHub REST API rate limits");
  const [role, setRole] = useState<AgentRole>("engineering");
  const [freshness, setFreshness] = useState<Freshness>("any");
  const [discover, setDiscover] = useState(false);
  const [url, setUrl] = useState("");

  const [found, setFound] = useState<Found | null>(null);
  const [page, setPage] = useState<InspectResult | null>(null);
  const [slice, setSlice] = useState<OpenResult | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<Step | null>(null);
  const [error, setError] = useState("");

  async function step<T>(name: Step, body: unknown, done: (data: T) => void) {
    setBusy(name);
    setError("");
    try {
      done(await post<T>(`/api/${name}`, body));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  const runFind = (e: FormEvent) => {
    e.preventDefault();
    setFound(null);
    setPage(null);
    setSlice(null);
    void step<Found>("find", { query, role, freshness, discover: discover && freshness === "any" }, setFound);
  };
  const runInspect = (target: string) => {
    setPage(null);
    setSlice(null);
    void step<InspectResult>("inspect", { url: target, query }, setPage);
  };
  const runOpen = (id: string) => {
    setSlice(null);
    void step<OpenResult>("open", { url: page!.url, slice_id: id, query }, setSlice);
  };

  return (
    <div>
      <div className="space-y-4 border-b border-line bg-panel p-4 sm:p-6">
        <form onSubmit={runFind} className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
          <label className="block">
            <span className="mb-1.5 block font-medium">Search the web</span>
            <input className="field" required value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1.5 block font-medium">Role</span>
            <select className="field" value={role} onChange={(e) => setRole(e.target.value as AgentRole)}>
              <option value="general">General</option>
              <option value="engineering">Engineering</option>
              <option value="sales">Sales</option>
              <option value="security">Security</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block font-medium">Published</span>
            <select className="field" value={freshness} onChange={(e) => setFreshness(e.target.value as Freshness)}>
              <option value="any">Any time</option>
              <option value="day">Last day</option>
              <option value="week">Last week</option>
              <option value="month">Last month</option>
              <option value="year">Last year</option>
            </select>
          </label>
          <button className="btn-main" disabled={!!busy}>{busy === "find" ? "Finding pages…" : "Find pages"}</button>
          <label className="flex items-start gap-2.5 py-1 md:col-span-4">
            <input type="checkbox" className="mt-1 size-4" checked={discover && freshness === "any"} disabled={freshness !== "any"} onChange={(e) => setDiscover(e.target.checked)} />
            <span>
              Also ask Produck for a specialist source, up to 2 more calls
              {freshness !== "any" && <span className="text-soft"> (needs “Any time”)</span>}
              {role === "security" && discover && <span className="block text-sm text-soft">Search for a package, such as npm:express@4.17.1</span>}
            </span>
          </label>
        </form>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runInspect(url);
          }}
          className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto]"
        >
          <label className="block">
            <span className="mb-1.5 block font-medium">Or go straight to a page or video</span>
            <input className="field" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
          </label>
          <button className="btn-quiet" disabled={!!busy}>Inspect address</button>
        </form>
        {error && <p role="alert" className="rounded-md bg-gap-bg px-4 py-3 text-gap">{error}</p>}
      </div>

      <div className="grid lg:grid-cols-3 lg:divide-x lg:divide-line">
        <Column title="Find" busy={busy === "find"} empty={!found && "Pages that match your search appear here, best first."}>
          {found && (
            <>
              <p className="text-sm text-soft">
                {count(found.latencyMs)} ms. {found.sources.map((s) => `${s.route.startsWith("discovery:") ? s.route : s.route.split(":")[0]} ${!s.ok ? s.error : s.cached ? "saved" : "live"}`).join(", ")}
              </p>
              {!found.results.length && <p className="text-soft">Nothing matched. Try fewer or different words.</p>}
              <ul className="divide-y divide-line">
                {found.results.map((r) => (
                  <li key={r.url}>
                    <button type="button" disabled={!!busy} onClick={() => runInspect(r.url)} className="group w-full py-3 text-left">
                      <span className="block font-medium break-words group-hover:text-action group-hover:underline">{r.title}</span>
                      <span className="block truncate text-sm text-soft">{hostOf(r.url)}</span>
                      <span className="block text-sm text-soft">
                        {r.whyItFits}, trust {r.trustScore}, from {r.engines.join(" and ")}
                        {r.date && `, ${r.date}`}
                        {r.hasVideoHint && ", has video"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Column>

        <Column title="Inspect" busy={busy === "inspect"} empty={!page && "Choose a page to see its sections before reading any of them."}>
          {page && (
            <>
              <p>
                <span className="font-medium break-words">{page.title}</span>
                <a className="textlink block truncate text-sm" href={webLink(page.url)} target="_blank" rel="noreferrer noopener">{page.url}</a>
                <span className="block text-sm text-soft">{plural(page.fullPageTokens, "token")} in full</span>
              </p>
              {page.warnings.map((w, i) => (
                <p key={i} className="rounded-md bg-gap-bg px-3 py-2 text-gap">{w.message}</p>
              ))}
              <ul className="divide-y divide-line">
                {page.outline.map((item) => (
                  <li key={item.slice_id}>
                    <button type="button" disabled={!!busy} onClick={() => runOpen(item.slice_id)} className="group flex w-full items-baseline justify-between gap-3 py-2.5 text-left">
                      <span className="min-w-0 break-words group-hover:text-action group-hover:underline">
                        {item.path.length > 0 && <span className="block text-sm text-soft">{item.path.join(" / ")}</span>}
                        {item.title}
                      </span>
                      <span className="shrink-0 text-sm text-soft">{item.tokens === null ? "on demand" : plural(item.tokens, "token")}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {page.omitted > 0 && <p className="text-sm text-soft">{plural(page.omitted, "more section")} not listed. Search for something narrower to see them.</p>}
            </>
          )}
        </Column>

        <Column title="Open" busy={busy === "open"} empty={!slice && "Choose a section to read only that part."}>
          {slice && (
            <>
              <p className="text-sm text-soft">
                {slice.savingsPct === null
                  ? plural(slice.sliceTokens, "token")
                  : `${count(slice.sliceTokens)} of ${plural(slice.fullPageTokens ?? 0, "token")}, ${slice.savingsPct}% less than the page`}
              </p>
              <p>{slice.provenance.verified ? "The highlighted sentence matches your search." : "No sentence here clearly matches your search."}</p>
              {slice.warnings.map((w, i) => (
                <p key={i} className="rounded-md bg-gap-bg px-3 py-2 text-gap">{w.message}</p>
              ))}
              {slice.videoMeta && (
                <p className="text-sm text-soft">
                  From the {slice.videoMeta.mediaKind}
                  {slice.videoMeta.language && `, in ${slice.videoMeta.language}`}
                </p>
              )}
              {slice.structuredTable ? (
                <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Table from the page">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr>{slice.structuredTable.headers.map((h, i) => <th key={i} scope="col" className="border-b border-line py-2 pr-4 font-medium">{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {slice.structuredTable.rows.map((row, r) => (
                        <tr key={r}>{row.map((cell, c) => <td key={c} className="border-b border-line py-2 pr-4 align-top">{cell}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div tabIndex={0} role="region" aria-label="Section text" className="max-h-[32rem] overflow-y-auto font-serif text-base leading-relaxed break-words whitespace-pre-wrap">
                  <Marked text={slice.content} sentence={slice.provenance.backingSentences[0]} />
                </div>
              )}
            </>
          )}
        </Column>
      </div>

      <section className="border-t border-line p-4 sm:p-6">
        <h2 className="text-lg font-semibold">Local benchmark</h2>
        <p className="mt-1 max-w-[70ch] text-soft">Replays recorded pages on this machine. It does not measure live providers or a whole agent.</p>
        <button type="button" className="btn-quiet mt-3" disabled={!!busy} onClick={() => step<Report>("benchmark", {}, setReport)}>
          {busy === "benchmark" ? "Running the benchmark…" : "Run the benchmark"}
        </button>
        {report && <Benchmark report={report} />}
      </section>
    </div>
  );
}

function Column({ title, busy, empty, children }: { title: string; busy: boolean; empty: string | false; children: ReactNode }) {
  return (
    <section aria-busy={busy} className="min-w-0 space-y-3 p-4 max-lg:border-b max-lg:border-line sm:p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      {busy ? <p role="status" className="text-soft">Loading…</p> : empty ? <p className="text-soft">{empty}</p> : children}
    </section>
  );
}

function Marked({ text, sentence }: { text: string; sentence?: string }) {
  const at = sentence ? text.indexOf(sentence) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{sentence}</mark>
      {text.slice(at + sentence!.length)}
    </>
  );
}

function Benchmark({ report: { cold, replay, scope } }: { report: Report }) {
  const failed = Object.keys(replay.checks).filter((k) => !replay.checks[k]);
  return (
    <div role="status" className="mt-3 max-w-[70ch] space-y-1">
      <p>First run passed {cold.pass} of {cold.total} checks in {count(cold.wallMs)} ms. The replay passed {replay.pass} of {replay.total} in {count(replay.wallMs)} ms.</p>
      {failed.length > 0 && <p className="text-gap">Failed: {failed.join(", ")}</p>}
      <p className="text-soft">{scope}</p>
    </div>
  );
}
