import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Film,
  Layers,
  Search,
  ShieldAlert,
  Sparkles,
  Table as TableIcon,
  Zap,
} from "lucide-react";

import type {AgentRole,Freshness,InspectResult,OpenResult,find} from "../server/engine";

const PRESETS = [
  { label:"GitHub rate limit page", directUrl:"https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api",query:"primary rate limit" },
  {
    label: "Tailwind v4 Setup (Freshness)",
    query: "add tailwind css to vite react project",
    role: "engineering" as AgentRole,
    freshness: "year" as Freshness,
  },
  {
    label: "Vendor Pricing (Sales Role)",
    query: "Supabase pricing plans seats",
    role: "sales" as AgentRole,
    freshness: "any" as Freshness,
  },
  {
    label: "API Rate Limits (Engineering)",
    query: "GitHub REST API rate limits",
    role: "engineering" as AgentRole,
    freshness: "any" as Freshness,
  },
  {
    label: "Video / Reel URL Direct",
    directUrl: "https://www.youtube.com/watch?v=UF8uR6Z6KLc",
    query: "what is the video about",
  },
];

export default function App() {
  const [health, setHealth] = useState<{ ok: boolean; mode?:string; servicesCount?: number; error?: string } | null>(null);
  const [report,setReport]=useState("");
  async function benchmark(){
    setReport("Running…");
    try{
      const res=await fetch("/api/benchmark",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
      const data=await res.json();
      if(!res.ok)throw Error(data.error);
      const {cold,replay}=data;
      const failed=Object.keys(replay.checks).filter(k=>!replay.checks[k]);
      setReport(`Local cold ${cold.pass}/${cold.total} · ${cold.wallMs} ms. Disk replay ${replay.pass}/${replay.total} · ${replay.wallMs} ms. Synthetic reference ${replay.referenceTokens.join(" / ")} tokens. ${failed.length?"Failed — "+failed.join(", "):""} ${data.scope}`);
    }catch(e){setReport(e instanceof Error?e.message:"Benchmark failed");}
  }
  const [query, setQuery] = useState("GitHub REST API rate limits");
  const [discover,setDiscover]=useState(false);
  const [role, setRole] = useState<AgentRole>("engineering");
  const [freshness, setFreshness] = useState<Freshness>("any");
  const [directUrl, setDirectUrl] = useState("");

  const [findData, setFindData] = useState<Awaited<ReturnType<typeof find>> | null>(null);
  const [inspectData, setInspectData] = useState<InspectResult | null>(null);
  const [openData, setOpenData] = useState<OpenResult | null>(null);

  const [loadingFind, setLoadingFind] = useState(false);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [loadingOpen, setLoadingOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth({ ok: false, error: "Server unreachable" }));
  }, []);

  async function runFind(q = query, r = role, f = freshness) {
    setError(null);
    setLoadingFind(true);
    setFindData(null);
    setInspectData(null);
    setOpenData(null);
    try {
      const res = await fetch("/api/find", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q, role: r, freshness: f,discover }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "find failed");
      setFindData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingFind(false);
    }
  }

  async function runInspect(url: string, q = query) {
    setError(null);
    setLoadingInspect(true);
    setInspectData(null);
    setOpenData(null);
    try {
      const res = await fetch("/api/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, query: q }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "inspect failed");
      setInspectData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingInspect(false);
    }
  }

  async function runOpen(url: string, slice_id: string, q = query) {
    setError(null);
    setLoadingOpen(true);
    setOpenData(null);
    try {
      const res = await fetch("/api/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, slice_id, query: q }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "open failed");
      setOpenData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingOpen(false);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <Zap className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight">QuackLens — Agent Search Engine</h1>
              <p className="text-xs text-zinc-400">find → inspect → open · token slicing + provenance + video/Reel context</p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {health?.ok ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {health.mode==="replay"?"Disk replay · offline":`Produck Connected (${health.servicesCount} services)`}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                {health ? `Produck: ${health.error}` : "Checking Produck..."}
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 p-4">
        {/* Search & Direct URL Bar */}
        <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={report==="Running…"} onClick={benchmark} className="rounded-lg bg-emerald-300 px-3 py-2 text-xs font-medium text-zinc-950">Run local benchmark</button>
            {PRESETS.map((p) => (
              <button
                key={p.label}
                onClick={() => {
                  if (p.directUrl) {
                    setDirectUrl(p.directUrl);
                    setQuery(p.query);
                    runInspect(p.directUrl, p.query);
                  } else {
                    setQuery(p.query);
                    setRole(p.role!);
                    setFreshness(p.freshness!);
                    runFind(p.query, p.role!, p.freshness!);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs text-zinc-200 hover:border-emerald-500/50 hover:text-emerald-300 transition"
              >
                <Sparkles className="h-3 w-3 text-emerald-400" />
                {p.label}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={discover} disabled={freshness!=="any"} onChange={e=>setDiscover(e.target.checked)}/>
            {freshness==="any"?"Discover one extra role source · up to 2 additional calls":"Role discovery requires any date"}
            {role==="security"&&discover&&" · use npm:package@version"}
          </label>
          {report&&<p role="status" className="text-xs text-zinc-300">{report}</p>}
          <div className="grid gap-2 md:grid-cols-[1fr_auto_auto_auto]">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && runFind()}
              placeholder="Agent query (e.g. GitHub REST API rate limits)"
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AgentRole)}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm"
            >
              <option value="general">Role: general</option>
              <option value="engineering">Role: engineering</option>
              <option value="sales">Role: sales</option>
              <option value="security">Role: security</option>
            </select>
            <select
              value={freshness}
              onChange={(e) => setFreshness(e.target.value as Freshness)}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm"
            >
              <option value="any">Freshness: any</option>
              <option value="day">Last 24h</option>
              <option value="week">Last week</option>
              <option value="month">Last month</option>
              <option value="year">Last year</option>
            </select>
            <button
              onClick={() => runFind()}
              disabled={loadingFind}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              <Search className="h-4 w-4" />
              {loadingFind ? "Finding..." : "1. Find"}
            </button>
          </div>

          <div className="grid gap-2 md:grid-cols-[1fr_auto]">
            <input
              value={directUrl}
              onChange={(e) => setDirectUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && directUrl && runInspect(directUrl)}
              placeholder="Or inspect any URL / Instagram Reel / YouTube video directly..."
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 focus:border-emerald-500 focus:outline-none"
            />
            <button
              onClick={() => directUrl && runInspect(directUrl)}
              disabled={loadingInspect || !directUrl.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:border-emerald-500/60 disabled:opacity-40"
            >
              <Film className="h-3.5 w-3.5 text-emerald-400" />
              2. Inspect URL / Reel
            </button>
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}
        </section>

        {/* 3-Column Results Pipeline */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Column 1: FIND */}
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                1. find(query, role, freshness)
              </h2>
              {findData && (
                <span className="inline-flex items-center gap-1 text-xs text-zinc-400">
                  <Clock className="h-3 w-3" /> {findData.latencyMs}ms · {findData.sources.map(t=>(t.route.startsWith("discovery:")?t.route:t.route.split(":")[0])+" "+(!t.ok?t.error:t.cached?"cached":"live")).join(" · ")}
                </span>
              )}
            </div>

            {!findData && !loadingFind && (
              <p className="text-xs text-zinc-500">Run a search to see role-ranked, trust-scored links.</p>
            )}

            <div className="space-y-2">
              {findData?.results.map((r) => (
                <button
                  key={r.url}
                  onClick={() => runInspect(r.url)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950/80 p-3 text-left hover:border-emerald-500/50 transition space-y-1"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-100 line-clamp-2">{r.title}</span>
                    <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
                      {r.trustScore}
                    </span>
                  </div>
                  <div className="truncate text-[11px] text-zinc-500">{r.url}</div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-zinc-400">
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5">{r.engines.join(" + ")}</span>
                    {r.date && <span className="rounded bg-zinc-800 px-1.5 py-0.5">{r.date}</span>}
                    {r.hasVideoHint && (
                      <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-purple-300">video</span>
                    )}
                    <span className="text-zinc-400">{r.whyItFits}</span>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Column 2: INSPECT */}
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                2. inspect(url, query)
              </h2>
              {inspectData && (
                <span className="text-[11px] text-zinc-400">
                  {inspectData.sources.join(" → ")||"direct media"} · {inspectData.latencyMs}ms · {inspectData.fullPageTokens.toLocaleString()} tok
                </span>
              )}
            </div>

            {loadingInspect && <p className="text-xs text-zinc-400">Inspecting page structure & warnings...</p>}
            {!inspectData && !loadingInspect && (
              <p className="text-xs text-zinc-500">Click any search result or paste a URL to inspect its outline without loading the full page.</p>
            )}

            {inspectData && (
              <div className="space-y-3">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs">
                  <div className="font-medium text-zinc-100 line-clamp-1">{inspectData.title}</div>
                  <div className="truncate text-[11px] text-zinc-500">{inspectData.url}</div>
                </div>

                {inspectData.warnings.length > 0 && (
                  <div className="space-y-1.5">
                    {inspectData.warnings.map((w, i) => (
                      <div
                        key={i}
                        className={`rounded-lg border px-2.5 py-2 text-xs ${
                          w.severity === "high"
                            ? "border-red-500/40 bg-red-500/10 text-red-300"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-medium">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          {w.message}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {inspectData.omitted>0&&<p className="text-xs text-zinc-400">{inspectData.omitted} more slices. Refine the query and inspect again.</p>}
                <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-1">
                  {inspectData.outline.map((item) => (
                    <button
                      key={item.slice_id}
                      onClick={() => runOpen(inspectData.url, item.slice_id)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-left hover:border-emerald-500/50 transition flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {item.kind === "video" ? (
                          <Film className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                        ) : item.kind === "table" ? (
                          <TableIcon className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                        ) : (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-zinc-100">{[...item.path,item.title].join(" › ")}</div>
                          <div className="text-[10px] text-zinc-500 font-mono">
                            {item.slice_id.slice(0,16)}… · rel {item.relevance}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-mono text-zinc-300">
                        {item.tokens===null?"on demand":item.tokens+"t"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Column 3: OPEN */}
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                3. open(url, slice_id)
              </h2>
              {openData && (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-mono text-emerald-300">
                  <Layers className="h-3 w-3" /> {openData.savingsPct===null?openData.sliceTokens+" tokens":`-${openData.savingsPct}% tokens (${openData.sliceTokens} / ${openData.fullPageTokens})`}
                </span>
              )}
            </div>

            {loadingOpen && <p className="text-xs text-zinc-400">Extracting slice & verifying provenance...</p>}
            {!openData && !loadingOpen && (
              <p className="text-xs text-zinc-500">Select a section, table, or video slice from Inspect to extract only what is needed.</p>
            )}

            {openData && (
              <div className="space-y-3">
                {/* Provenance */}
                <div
                  className={`rounded-lg border p-2.5 text-xs ${
                    openData.provenance.verified
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-200"
                  }`}
                >
                  <div className="font-medium mb-1">
                    {openData.provenance.verified
                      ? "Verbatim query matches"
                      : "No exact sentence in this slice backs the query"}
                  </div>
                  {openData.provenance.backingSentences.map((s, idx) => (
                    <p key={idx} className="mt-1 border-l-2 border-emerald-400/50 pl-2 text-[11px] text-zinc-200">
                      "{s}"
                    </p>
                  ))}
                </div>

                {/* Video Meta */}
                {openData.warnings.map((w,i)=><p key={i} className="text-xs text-amber-300">{w.message}</p>)}
                {openData.videoMeta && (
                  <div className="rounded-lg border border-purple-500/30 bg-purple-500/10 p-2.5 text-xs text-purple-200">
                    <div className="font-medium">
                      Video Context ({openData.videoMeta.mediaKind}
                      {openData.videoMeta.language ? ` · ${openData.videoMeta.language}` : ""})
                    </div>
                    <div className="truncate text-[11px] text-purple-300/80">{openData.videoMeta.mediaUrl}</div>
                  </div>
                )}

                {/* Structured Table */}
                {openData.structuredTable ? (
                  <div className="overflow-x-auto rounded-lg border border-zinc-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-zinc-950 text-zinc-300">
                        <tr>
                          {openData.structuredTable.headers.map((h, i) => (
                            <th key={i} className="border-b border-zinc-800 px-2.5 py-1.5 font-medium">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {openData.structuredTable.rows.map((row, ri) => (
                          <tr key={ri} className="border-b border-zinc-800/60">
                            {row.map((cell, ci) => (
                              <td key={ci} className="px-2.5 py-1.5 text-zinc-300">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="max-h-[420px] overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap break-words">
                    {openData.provenance.backingSentences.length ? openData.content.split(openData.provenance.backingSentences[0]).map((part,i)=><span key={i}>{i>0&&<mark className="bg-emerald-300">{openData.provenance.backingSentences[0]}</mark>}{part}</span>):openData.content}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
