import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUpRight, ChevronRight, CircleHelp, LoaderCircle, Plus, X } from "lucide-react";
import type { checkDraft, Evidence, EvidenceMap, Gap, openEvidence, readTrace, Source } from "../server/research";
import { cells, liveTables, labelOnly, hasBlankAnswer } from "./liveTables";
import { count, hostOf, plural, post, webLink } from "./api";
import { EXAMPLES, GAP_TEXT, READING_TEXT, OMITTED_TEXT, STEP_REASON, SUSPICIOUS_TEXT, type Example } from "./copy";

type Passage = Awaited<ReturnType<typeof openEvidence>>;
type Trace = Awaited<ReturnType<typeof readTrace>>;
type Checked = Awaited<ReturnType<typeof checkDraft>>;
interface Paste {
  url: string;
  kind: "markdown" | "html" | "transcript";
  content: string;
}

const STATUS = {
  found: "Every question has a candidate passage.",
  partial: "Part of this is still open.",
  blocked: "Nothing could be read.",
  not_found: "No candidate passage was found.",
};

function summary(map: EvidenceMap) {
  return map.status === "found" && hasBlankAnswer(map) ? "A row was found without its value." : STATUS[map.status];
}

// Warn before submission without truncating a question or silently dropping conditions.
const trimmedLines = (text: string) => text.split("\n").map((l) => l.trim());
export function questionHint(text: string) {
  const lines = trimmedLines(text);
  const total = lines.filter(Boolean).length;
  if (total > 8) return `You have ${total} questions. Send up to 8 at a time.`;
  const index = lines.findIndex((line) => line.length > 300);
  return index < 0 ? "" : `Line ${index + 1} has ${lines[index].length} characters. Aim for 300 or fewer. Keep any conditions that affect the answer.`;
}

export function Research() {
  const [query, setQuery] = useState("");
  const [questions, setQuestions] = useState("");
  const [urls, setUrls] = useState("");
  const [pastes, setPastes] = useState<Paste[]>([]);
  const [maxCalls, setMaxCalls] = useState("8");
  const [mapTokens, setMapTokens] = useState("1500");
  const [project, setProject] = useState("workbench");
  const [version, setVersion] = useState("");
  const [enumerate, setEnumerate] = useState(false);
  const [outage, setOutage] = useState(false);

  const [map, setMap] = useState<EvidenceMap | null>(null);
  const [ran, setRan] = useState({ project: "workbench", maxCalls: 8 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [edited, setEdited] = useState(false);
  const topic = useRef<HTMLTextAreaElement>(null);
  const result = useRef<HTMLDivElement>(null);

  async function run(request: Record<string, unknown>, settings: typeof ran) {
    setEdited(false);
    setBusy(true);
    setError("");
    try {
      const next = await post<EvidenceMap>("/api/research", request);
      setMap(next);
      if (next.sources.some(s => s.live)) {
        void liveTables(next, id => post<Passage>("/api/research/open", { task: next.trace, project: settings.project, id }))
          .then(view => setMap(current => current === next ? view : current));
      }
      setRan(settings);
      requestAnimationFrame(() => {
        result.current?.scrollIntoView({ block: "start" }); // a second run starts at the top again
        result.current?.focus({ preventScroll: true });
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const calls = Number(maxCalls);
    const requested = trimmedLines(questions).filter(Boolean);
    const inputs = [...trimmedLines(urls).filter(Boolean).map((url) => ({ kind: "url", url })), ...pastes.filter((p) => p.content.trim())];
    void run(
      {
        query,
        project,
        ...(requested.length ? { questions: requested } : {}),
        ...(inputs.length ? { inputs } : {}),
        ...(version.trim() ? { freshness: { version: version.trim() } } : {}),
        ...(enumerate ? { enumerate } : {}),
        ...(outage ? { simulate: "produck_outage" } : {}),
        budget: { maxCalls: calls, mapTokens: Number(mapTokens) },
      },
      { project, maxCalls: calls },
    );
  }

  function more() {
    const calls = Math.min(50, Math.max(ran.maxCalls, map!.usage.outboundAttempts) + 8);
    void run({ continuation: map!.continuation, project: ran.project, budget: { maxCalls: calls } }, { ...ran, maxCalls: calls });
  }

  function fill(example: Example) {
    setError("");
    setMap(null);
    setEdited(false);
    topic.current?.focus();
    setQuery(example.query);
    setQuestions(example.questions.join("\n"));
    setUrls(example.urls.join("\n"));
    setPastes(example.pastes);
    setMaxCalls(String(example.maxCalls));
    setVersion("");
    setEnumerate(false);
    setOutage(false);
  }

  const setPaste = (i: number, change: Partial<Paste>) => setPastes(pastes.map((p, j) => (j === i ? { ...p, ...change } : p)));

  const examples = (
    <div className="mt-2 flex flex-wrap gap-2">
      {EXAMPLES.map((example) => (
        <button key={example.label} type="button" className="btn-quiet" disabled={busy} onClick={() => fill(example)}>{example.label}</button>
      ))}
    </div>
  );

  return (
    <div className="lg:grid lg:min-h-[calc(100dvh-3.25rem)] lg:grid-cols-[24rem_minmax(0,1fr)]">
      <form onSubmit={submit} onChange={() => setEdited(true)} className="space-y-5 border-line bg-panel p-4 max-lg:border-b sm:p-6 lg:sticky lg:top-0 lg:h-dvh lg:overflow-y-auto lg:border-r">
        <Field label="What are you researching?">
          <textarea ref={topic} className="field" rows={2} required maxLength={1000} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="GitHub REST API rate limits" />
        </Field>
        <Field label="Questions to answer" hint="One fact per line, up to 8. Leave empty to use the topic itself.">
          <textarea aria-describedby="question-hint" className="field" rows={4} value={questions} onChange={(e) => setQuestions(e.target.value)} placeholder={"How many requests per hour without a login?\nWhat happens after the limit?"} />
        </Field>
        <p id="question-hint" role="status" className="text-sm text-gap empty:hidden">{questionHint(questions)}</p>
        <Field label="Pages to read" hint="One https address per line. Leave empty to search the web.">
          <textarea className="field" rows={2} value={urls} onChange={(e) => setUrls(e.target.value)} placeholder="https://" inputMode="url" spellCheck={false} />
        </Field>

        {pastes.map((p, i) => (
          <fieldset key={i} className="space-y-2 rounded-md border border-line bg-paper p-3">
            <legend className="sr-only">Pasted text {i + 1}</legend>
            <div className="flex gap-2">
              <select aria-label="Format" className="field w-auto" value={p.kind} onChange={(e) => setPaste(i, { kind: e.target.value as Paste["kind"] })}>
                <option value="markdown">Text</option>
                <option value="html">HTML</option>
                <option value="transcript">Transcript</option>
              </select>
              <input aria-label="Where it came from" className="field min-w-0" required value={p.url} onChange={(e) => setPaste(i, { url: e.target.value })} placeholder="https://example.com/page" spellCheck={false} />
              <button type="button" aria-label={`Remove pasted text ${i + 1}`} className="shrink-0 rounded-md px-2 text-soft hover:text-gap" onClick={() => { setPastes(pastes.filter((_, j) => j !== i)); setEdited(true); }}>
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <textarea aria-label="Content" className="field font-serif" rows={4} value={p.content} onChange={(e) => setPaste(i, { content: e.target.value })} />
          </fieldset>
        ))}
        <button type="button" className="btn-quiet w-full" onClick={() => setPastes([...pastes, { url: "", kind: "markdown", content: "" }])}>
          <Plus className="size-4" aria-hidden /> Paste text you already have
        </button>

        <Field label="Outside calls allowed" hint="Pages, searches and retries all count. 0 stays offline.">
          <input type="number" className="field" required min={0} max={50} value={maxCalls} onChange={(e) => setMaxCalls(e.target.value)} />
        </Field>

        <details className="group">
          <summary className="flex list-none items-center gap-1 py-1 font-medium [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden /> More settings
          </summary>
          <div className="mt-3 space-y-4">
            <Field label="Size of the result, in tokens">
              <input type="number" className="field" required min={600} max={8000} step={100} value={mapTokens} onChange={(e) => setMapTokens(e.target.value)} />
            </Field>
            <Field label="Product version" hint="Skips passages about other versions.">
              <input className="field" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="4.2" />
            </Field>
            <Field label="Project" hint="Saved pages are reused inside one project only.">
              <input className="field" required pattern="[\w.\-]{1,64}" value={project} onChange={(e) => setProject(e.target.value)} />
            </Field>
            <Check checked={enumerate} onChange={setEnumerate}>Read every page of a list, within the call limit</Check>
            <Check checked={outage} onChange={setOutage}>Simulate a Produck outage</Check>
          </div>
        </details>

        <div className="sticky bottom-0 lg:-bottom-6 -mx-4 -mb-4 border-t border-line bg-panel p-4 sm:-mx-6 sm:-mb-6 sm:px-6">
          <button className="btn-main w-full" disabled={busy}>
            {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
            {busy ? "Researching…" : "Research"}
          </button>
        </div>
      </form>

      <div ref={result} tabIndex={-1} aria-busy={busy} className="min-w-0 scroll-mt-4 p-4 outline-none sm:p-6 lg:px-10 lg:py-8">
        <p role="status" className="sr-only">{busy ? "Researching…" : map ? summary(map) : ""}</p>
        {error && (
          <p role="alert" className="mb-6 max-w-3xl rounded-md bg-gap-bg px-4 py-3 text-gap">{error}</p>
        )}
        {busy && !map ? (
          <Skeleton />
        ) : map ? (
          <div className={busy ? "opacity-50 transition-opacity" : "transition-opacity"}>
            <details className="mb-4">
              <summary className="cursor-pointer textlink">Load another example</summary>
              {examples}
            </details>
            {(edited || error) && (
              <p role="status" className="mb-4 text-gap">These results are from the previous request. Run Research to update them.</p>
            )}
            <Result key={`${map.trace}-${map.usage.outboundAttempts}-${map.usage.elapsedMs}`} map={map} project={ran.project} onMore={more} busy={busy || edited || !!error} />
          </div>
        ) : (
          <div className="max-w-xl">
            <h2 className="text-2xl font-semibold tracking-tight">Get the sentences that matter, and see what is missing</h2>
            <p className="mt-3 text-soft">
              Ask for a few facts. QuackLens reads the sources, keeps the exact words that bear on each question, and leaves a question open when nothing supports an answer.
            </p>
            <p className="mt-6">Fill the form with an example:</p>
            {examples}
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="font-medium">{label}</span>
      {hint && <span className="block text-sm text-soft">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
    </label>
  );
}
function Check({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex items-start gap-2.5 py-1">
      <input type="checkbox" className="mt-1 size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}
function Skeleton() {
  return (
    <div aria-hidden className="max-w-3xl animate-pulse space-y-4">
      {["w-1/2", "w-full", "w-4/5", "w-2/5", "w-full", "w-3/5"].map((w, i) => (
        <div key={i} className={`h-4 rounded bg-panel ${w}`} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- result

export function Result({ map, project, onMore, busy }: { map: EvidenceMap; project: string; onMore: () => void; busy: boolean }) {
  const evidence = (ids: string[] = []) => ids.flatMap((id) => map.evidence.find((e) => e.id === id) ?? []);
  const general = map.gaps.filter((g) => !g.question);
  const left = Object.entries(map.omitted);
  // Visibility belongs to a question. Reuse a citation's saved text across questions in this result only.
  const [expanded, setExpanded] = useState(() => new Set<string>());
  const [passages, setPassages] = useState(() => new Map<string, Passage | string | null>());
  function toggle(question: string, items: Evidence[]) {
    const keys = items.map((e) => question + ":" + e.id);
    const hide = keys.every((key) => expanded.has(key));
    const next = new Set(expanded);
    for (const key of keys) {
      if (hide) next.delete(key);
      else next.add(key);
    }
    setExpanded(next);
    if (hide) return;
    for (const { id } of items) {
      if (passages.has(id) && typeof passages.get(id) !== "string") continue;
      const save = (value: Passage | string | null) => setPassages((prev) => new Map(prev).set(id, value));
      save(null);
      void post<Passage>("/api/research/open", { task: map.trace, id, project })
        .then(save, (err: Error) => save(err.message));
    }
  }
  return (
    <div className="max-w-3xl">
      <h2 className="text-2xl font-semibold tracking-tight">{summary(map)}</h2>
      {map.usage.simulated && <p className="mt-2 font-medium text-gap">Produck was switched off for this run as a simulation.</p>}
      <Reading usage={map.usage} apps={map.sources.length > 0 && map.sources.every((s) => s.live) ? map.sources.length : 0} />

      <ol className="mt-8 divide-y divide-line border-y border-line">
        {map.questions.map((q) => {
          const main = evidence(q.candidates);
          const limits = evidence(q.qualifiers).filter((e) => !main.includes(e));
          const near = [...new Set(evidence(q.near))].filter((e) => !main.includes(e) && !limits.includes(e));
          const firstTwo = near.slice(0, 2);
          const shown = (e: Evidence) => expanded.has(q.id + ":" + e.id);
          const show = (e: Evidence, note?: string) => (
            <Quote key={e.id} evidence={e} note={note} source={map.sources.find((s) => s.id === e.snapshot)!}
              shown={shown(e)} toggle={() => toggle(q.id, [e])} passage={passages.get(e.id)} />
          );
          const open = map.gaps.filter((g) => g.question === q.id);
          const conflict = map.conflicts?.filter((c) => c.question === q.id) ?? [];
          return (
            <li key={q.id} className="py-6">
              <h3 className="text-lg font-semibold">{q.text}</h3>
              {"answer" in q && q.answer === "unchecked_candidate" && (
                <p className="mt-2 text-gap">Unchecked match. Read the source before using this quote.</p>
              )}
              {open.map((g) => (
                <p key={g.reason} className="mt-2 flex gap-2 text-gap">
                  <CircleHelp className="mt-0.5 size-4.5 shrink-0" aria-hidden /> <span>{GAP_TEXT[g.reason] ?? g.reason}{g.reading && ` ${READING_TEXT[g.reading]}`}</span>
                </p>
              ))}
              {q.savedAs && <p className="mt-2 text-soft">Answered from earlier research on “{q.savedAs}”</p>}
              {conflict.length > 0 && <p className="mt-2 text-gap">Sources disagree on this. Compare the quotes before using one.</p>}
              {!main.length && firstTwo.length === 2 && (
                <button type="button" className="btn-quiet mt-3" aria-expanded={firstTwo.every(shown)}
                  onClick={() => toggle(q.id, firstTwo)}>
                  {firstTwo.every(shown) ? "Hide both contexts" : "Review first two passages in context"}
                </button>
              )}
              <ul className="mt-3 space-y-5">
                {main.slice(0, 2).map((e) => show(e))}
                {limits.map((e) => show(e, "May limit the answer above"))}
                {!main.length && near.map((e) => show(e, "Unconfirmed. Check the passage before using it."))}
              </ul>
              {main.length > 0 && near.length > 0 && (
                <div className="mt-3">
                  <Fold title={plural(near.length, "related passage")}>
                    <ul className="space-y-5">{near.map((e) => show(e, "Unconfirmed related passage"))}</ul>
                  </Fold>
                </div>
              )}
              {main.length > 2 && (
                <div className="mt-3">
                  <Fold title={plural(main.length - 2, "more candidate passage")}>
                    <ul className="space-y-5">{main.slice(2).map((e) => show(e))}</ul>
                  </Fold>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {(general.length > 0 || map.continuation) && (
        <section className="mt-8">
          <h3 className="text-lg font-semibold">What got in the way</h3>
          <ul className="mt-2 space-y-1.5">
            {general.map((g, i) => (
              <GapLine key={i} gap={g} sources={map.sources} />
            ))}
          </ul>
          {map.continuation && (
            <button type="button" className="btn-quiet mt-4" onClick={onMore} disabled={busy}>
              Continue with 8 more calls
            </button>
          )}
        </section>
      )}

      <section className="mt-8">
        <h3 className="text-lg font-semibold">Sources read</h3>
        {map.sources.length ? (
          <ul className="mt-2 space-y-2">
            {map.sources.map((s) => (
              <li key={s.id} className="min-w-0">
                <SourceLink source={s} full />
                <span className="block text-sm text-soft">{sourceNotes(s)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-soft">None of the pages read are used in this result.</p>
        )}
        {left.length > 0 && (
          <p className="mt-3 text-soft">Left out: {left.map(([reason, n]) => plural(n, ...(OMITTED_TEXT[reason] ?? [reason, reason]))).join(", ")}.</p>
        )}
      </section>

      {map.usage.sourceTokens > 0 && <Draft key={map.trace} task={map.trace} project={project} />}

      <div className="mt-8 divide-y divide-line border-y border-line">
        <Steps task={map.trace} project={project} />
        <Fold title="Exactly what the agent receives">
          <pre tabIndex={0} aria-label="JSON result" className="max-h-96 overflow-auto rounded-md bg-panel p-3 font-mono text-xs leading-relaxed">{JSON.stringify(map, null, 2)}</pre>
        </Fold>
      </div>
    </div>
  );
}

/** Compares an answer with the pages read, before anyone relies on it. */
function Draft({ task, project }: { task: string; project: string }) {
  const [draft, setDraft] = useState("");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function check(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      setChecked(await post<Checked>("/api/research/check", { task, project, draft }));
    } catch (e) {
      setChecked(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const from = (id?: string) => checked?.sources.find((s) => s.id === id)?.url;
  const where = (item: { source?: string; section?: string }) =>
    from(item.source) && <span className="block text-sm text-soft">{hostOf(from(item.source)!)}{item.section && ` under “${item.section}”`}</span>;
  return (
    <section className="mt-8">
      <h3 className="text-lg font-semibold">Check an answer</h3>
      <form onSubmit={check} className="mt-2">
        <label className="block text-soft" htmlFor="draft">Paste an answer to see what it leaves out, compared with the pages above.</label>
        <textarea id="draft" className="field mt-2 min-h-24 w-full" value={draft} readOnly={busy} maxLength={8000} required onChange={(e) => { setDraft(e.target.value); setChecked(null); }} />
        <button className="btn-quiet mt-3" disabled={busy || !draft.trim()}>{busy ? "Checking…" : "Check answer"}</button>
      </form>
      <div aria-live="polite">
        {error && <p role="alert" className="mt-3 text-gap">{error}</p>}
        {checked?.status === "not_checked" && <p className="mt-3">No page was read, so there is nothing to compare with.</p>}
        {checked?.status === "checked" && !checked.missing.length && !checked.reread.length && <p className="mt-3">Nothing stood out. This does not prove the answer right.</p>}
        {!!checked?.missing.length && (
          <>
            <h4 className="mt-4 font-semibold text-gap">Fix before using</h4>
            <ul className="mt-2 space-y-3">
              {checked.missing.map((m, i) => (
                <li key={i}>
                  {m.type === "gap" ? "No page read here says: " : "Another page disagrees: "}
                  <span className="font-serif break-words">“{m.type === "gap" ? m.claim : m.quote}”</span>
                  {where(m)}
                </li>
              ))}
            </ul>
          </>
        )}
        {!!checked?.reread.length && (
          <>
            <h4 className="mt-4 font-semibold">Not mentioned in the answer. Do any of these change it?</h4>
            <ul className="mt-2 space-y-3">
              {checked.reread.map((m, i) => (
                <li key={i}><span className="whitespace-pre-line font-serif break-words">“{m.quote}”</span>{where(m)}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

/** What was read against what is handed over, drawn to scale. */
/** apps: how many live Produck apps answered, when nothing else was read. There is no page whose size could be compared. */
function Reading({ usage, apps }: { usage: EvidenceMap["usage"]; apps: number }) {
  const { sourceTokens: read, mapTokens: given } = usage;
  const cost = [
    usage.outboundAttempts ? plural(usage.outboundAttempts, "outside call") : "No outside calls",
    usage.cacheHits + usage.snapshotsReused ? `${plural(usage.cacheHits + usage.snapshotsReused, "saved copy", "saved copies")} reused` : "",
    `${(usage.elapsedMs / 1000).toFixed(1)} seconds`,
    usage.providerCredits === null ? "Produck credits not reported" : "no credits spent",
  ].filter(Boolean);
  return (
    <div className="mt-3">
      {read > 0 && (
        <p>
          {apps ? (
            <>Live data from {plural(apps, "Produck app")}.</>
          ) : given < read ? (
            <>The sources hold {count(read)} tokens. The agent receives <mark>{count(given)}</mark>.</>
          ) : (
            <>The sources hold only {plural(read, "token")}, so this result, at {count(given)}, is longer than reading them.</>
          )}
        </p>
      )}
      {!apps && given < read && (
        <div aria-hidden className="mt-2 h-3 overflow-hidden rounded-xs bg-line">
          <div className="h-full min-w-1 bg-[#f2c200]" style={{ width: `${(given / read) * 100}%` }} />
        </div>
      )}
      <p className="mt-2 text-sm text-soft">{cost.join(", ")}. {usage.ranking === "hybrid" ? "Matched by meaning and wording." : "Matched by wording only."}</p>
    </div>
  );
}

function sourceNotes(s: Source): string {
  const via = { direct: "read directly", produck: "read through Produck", upload: "text you supplied", snapshot: "saved copy from this project", graph: "saved from earlier research" } as Record<string, string>;
  return [
    via[s.via] ?? s.via,
    s.kind.replaceAll("_", " "),
    s.publishedAt ? `published ${s.publishedAt}` : "",
    s.readAt ? `read ${s.readAt.slice(0, 10)}` : "",
    s.partial ? "incomplete copy" : "",
    s.stale ? "out of date" : "",
    s.live && s.asOf ? `live reading at ${new Date(s.asOf).toLocaleString()}` : "",
    s.nextPage ? `page ${s.nextPage} not read` : "",
  ].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase());
}

function SourceLink({ source, href, full }: { source: Source; href?: string; full?: boolean }) {
  const link = webLink(href ?? source.url);
  const text = full || source.live ? source.title ?? source.url : hostOf(source.url);
  if (!link) return <span className="break-words">{text}</span>;
  return (
    <a className="textlink break-words" href={link} target="_blank" rel="noreferrer noopener">
      {text}
      <ArrowUpRight className="ml-0.5 inline size-3.5" aria-label="(opens in a new tab)" />
    </a>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function Quote({ evidence: e, source, note, shown, toggle, passage }: {
  evidence: Evidence;
  source: Source;
  note?: string;
  shown: boolean;
  toggle: () => void;
  passage?: Passage | string | null;
}) {
  const heads = e.columns ? cells(e.columns) : [];
  return (
    <li>
      {note && <p className="mb-1 text-sm text-soft">{note}</p>}
      {labelOnly(e) && <p className="mb-1 text-sm text-gap">Only the row label was read. The value is unknown.</p>}
      {e.suspicious && <p className="mb-1 text-sm font-medium text-gap">{SUSPICIOUS_TEXT}</p>}
      {heads.length ? (
        <dl className="grid gap-x-4 gap-y-1 font-serif text-lg leading-snug grid-cols-[minmax(5rem,40%)_minmax(0,1fr)]">
          {cells(e.quote).map((cell, i) => (
            <div key={i} className="contents">
              <dt className="break-words text-soft" title={heads[i]}>{(source.live ? heads[i]?.replace(/^realtime currency exchange rate \d+ /i, "") : heads[i]) || "Row"}</dt>
              <dd className="min-w-0 break-words">{cell ? <mark>{cell}</mark> : <span className="text-soft">No text</span>}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <blockquote className="max-w-[68ch] whitespace-pre-line font-serif text-lg leading-relaxed break-words">
          {e.before && <span className="text-soft">{e.before} </span>}<mark>{e.quote}</mark>{e.after && <span className="text-soft"> {e.after}</span>}
        </blockquote>
      )}
      <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-soft">
        <span className="min-w-0">
          <SourceLink source={source} href={e.link} />
          {e.startSeconds !== undefined && ` at ${clock(e.startSeconds)}`}
          {e.page ? ` page ${e.page}` : ""}
          {e.section && ` under “${e.section}”`}
        </span>
        {e.negated && !heads.length && <span>Contains a “no” or “not”</span>}
        {e.truncated && <span>Long sentence, cut short here</span>}
        {e.copies && <span>{plural(e.copies, "identical copy", "identical copies")} elsewhere</span>}
        <button type="button" className="textlink py-1" aria-expanded={shown} onClick={toggle}>{shown ? "Hide surrounding text" : "Show surrounding text"}</button>
      </p>
      {shown && (
        <div className="mt-2 rounded-md bg-panel p-4">
          {typeof passage === "string" ? <p role="alert" className="text-gap">{passage}</p> : passage ? <Around passage={passage} /> : <p role="status" className="text-soft">Opening the passage…</p>}
        </div>
      )}
    </li>
  );
}

function Around({ passage: p }: { passage: Passage }) {
  const at = p.content.indexOf(p.quote);
  return (
    <>
      {p.suspicious && <p className="mb-2 text-sm font-medium text-gap">{SUSPICIOUS_TEXT}</p>}
      {p.superseded && <p className="mb-2 text-sm text-gap">The page has changed since this was quoted. This is the version that was cited.</p>}
      <div tabIndex={0} role="region" aria-label="Surrounding text" className="max-h-80 overflow-auto font-serif leading-relaxed break-words whitespace-pre-wrap">
        {at < 0 ? p.content : (
          <>
            {p.content.slice(0, at)}
            <mark>{p.quote}</mark>
            {p.content.slice(at + p.quote.length)}
          </>
        )}
      </div>
      <p className="mt-2 text-sm text-soft">This section is {plural(p.tokens, "token")} of a {count(p.sourceTokens)} token source.</p>
    </>
  );
}

function GapLine({ gap, sources }: { gap: Gap; sources: Source[] }) {
  const about = gap.url ?? sources.find((s) => s.id === gap.source)?.url;
  return (
    <li className="break-words">
      {GAP_TEXT[gap.reason] ?? gap.reason}
      {gap.provider && ` (${gap.provider})`}
      {about && <span className="block text-sm break-all text-soft">{about}</span>}
    </li>
  );
}

function Fold({ title, children, onOpen }: { title: string; children: ReactNode; onOpen?: () => void }) {
  return (
    <details className="group py-1.5" onToggle={(e) => e.currentTarget.open && onOpen?.()}>
      <summary className="flex list-none items-center gap-1.5 py-1.5 font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden /> {title}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

function Steps({ task, project }: { task: string; project: string }) {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [error, setError] = useState("");
  const load = () => {
    if (!trace) post<Trace>("/api/research/trace", { task, project }).then(setTrace, (e: Error) => setError(e.message));
  };
  return (
    <Fold title="Steps taken" onOpen={load}>
      {error && <p role="alert" className="text-gap">{error}</p>}
      {trace && !trace.steps.length && <p className="text-soft">It only used the text you supplied. Nothing was called.</p>}
      {trace && trace.steps.length > 0 && (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Steps">
          <table className="w-full min-w-xl text-left text-sm">
            <thead className="text-soft">
              <tr className="[&>th]:pr-4 [&>th]:pb-2 [&>th]:font-medium">
                <th scope="col">Step</th>
                <th scope="col">Outcome</th>
                <th scope="col" className="text-right">Time</th>
              </tr>
            </thead>
            <tbody>
              {trace.steps.map((s, i) => (
                <tr key={i} className="border-t border-line align-top [&>td]:py-2 [&>td]:pr-4">
                  <td>
                    {s.step === "call" || s.step === "skip" ? s.route : `${s.step}${s.route ? `, ${s.route}` : ""}`}
                    {s.url && <span className="block max-w-md break-all text-soft">{s.url}</span>}
                    {s.offered && <span className="block max-w-md break-words text-soft">Produck offered {s.offered.join(", ") || "nothing"}</span>}
                  </td>
                  <td className={s.ok ? "" : "text-gap"}>
                    {s.step === "skip" ? "Not called. " : s.ok ? (s.cached ? "Saved copy" : "Done") : "Failed. "}
                    {s.reason && (STEP_REASON[s.reason] ?? s.reason.replaceAll("_", " "))}
                  </td>
                  <td className="text-right whitespace-nowrap">{s.ms === undefined ? "" : `${count(s.ms)} ms`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Fold>
  );
}
