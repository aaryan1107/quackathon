import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { graphView, NodeKind, NodeView } from "../server/links";
import { hostOf, plural, post, webLink } from "./api";

type View = Awaited<ReturnType<typeof graphView>>;
interface Placed {
  x: number;
  y: number;
}
const [WIDTH, HEIGHT] = [900, 620];
const KIND: Record<NodeKind, string> = { question: "Question", page: "Page", topic: "Name in the question", site: "Site" };

/** Linked nodes pull together, all nodes push apart. The same graph always lands in the same place. */
function layout({ nodes, links }: View): Map<string, Placed> {
  const at = nodes.map((_, i) => {
    const angle = i * 2.4;
    const far = 14 * Math.sqrt(i + 1);
    return { x: Math.cos(angle) * far, y: Math.sin(angle) * far };
  });
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const pairs = links.map(([a, b]) => [index.get(a)!, index.get(b)!]);
  const rounds = nodes.length > 250 ? 120 : 260;
  for (let round = 0; round < rounds; round++) {
    const cool = 12 * (1 - round / rounds);
    const move = at.map(({ x, y }) => ({ x: -x * 0.03, y: -y * 0.045 }));
    for (let i = 0; i < at.length; i++)
      for (let j = i + 1; j < at.length; j++) {
        const [dx, dy] = [at[i].x - at[j].x || 0.1, at[i].y - at[j].y || 0.1];
        const push = 2600 / (dx * dx + dy * dy + 40);
        move[i].x += dx * push * 0.1;
        move[i].y += dy * push * 0.1;
        move[j].x -= dx * push * 0.1;
        move[j].y -= dy * push * 0.1;
      }
    for (const [a, b] of pairs) {
      const [dx, dy] = [at[b].x - at[a].x, at[b].y - at[a].y];
      const pull = 0.06 * (1 - 62 / (Math.hypot(dx, dy) || 1));
      move[a].x += dx * pull;
      move[a].y += dy * pull;
      move[b].x -= dx * pull;
      move[b].y -= dy * pull;
    }
    at.forEach((p, i) => {
      const step = Math.min(cool, Math.hypot(move[i].x, move[i].y)) / (Math.hypot(move[i].x, move[i].y) || 1);
      p.x += move[i].x * step;
      p.y += move[i].y * step;
    });
  }
  const [xs, ys] = [at.map((p) => p.x), at.map((p) => p.y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((WIDTH - 200) / (right - left || 1), (HEIGHT - 90) / (bottom - top || 1), 2.4);
  return new Map(nodes.map((n, i) => [n.id, { x: WIDTH / 2 + (at[i].x - (left + right) / 2) * scale, y: HEIGHT / 2 + (at[i].y - (top + bottom) / 2) * scale }]));
}

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function Mark({ kind, stable }: { kind: NodeKind; stable: boolean }) {
  if (kind === "question") return <circle r={8} strokeWidth={2} className={stable ? "fill-action stroke-action" : "fill-paper stroke-action"} />;
  if (kind === "page") return <rect x={-6} y={-7.5} width={12} height={15} rx={1.5} className="fill-[#75867f]" />;
  if (kind === "topic") return <rect x={-6} y={-6} width={12} height={12} transform="rotate(45)" className="fill-[#b7791f]" />;
  return <circle r={5} className="fill-[#a9b8b4]" />;
}

export function Memory({ active }: { active: boolean }) {
  const [project, setProject] = useState("workbench");
  const [shown, setShown] = useState("workbench");
  const [view, setView] = useState<View | null>(null);
  const [node, setNode] = useState<NodeView | null>(null);
  const [error, setError] = useState("");

  async function load(name: string) {
    setError("");
    setNode(null);
    try {
      setView(await post<View>("/api/research/graph", { project: name, view: true }));
      setShown(name);
    } catch (e) {
      setView(null);
      setError((e as Error).message);
    }
  }
  // Research adds to the graph, so it is read again each time this view opens.
  useEffect(() => {
    if (active) void load(shown);
  }, [active]);

  async function choose(id: string, after = 0) {
    setError("");
    try {
      const next = await post<NodeView>("/api/research/graph", { project: shown, node: id, format: "json", after });
      setNode((now) => (after && now?.id === id ? { ...next, links: [...now.links, ...next.links] } : next));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const places = useMemo(() => view && layout(view), [view]);
  const near = new Set(node && view ? view.links.flatMap(([a, b]) => (a === node.id ? [b] : b === node.id ? [a] : [])) : []);
  const crowded = (view?.nodes.length ?? 0) > 40;
  const questions = view?.nodes.filter((n) => n.kind === "question").length ?? 0;

  return (
    <div>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void load(project);
        }}
        className="flex flex-wrap items-end gap-3 border-b border-line bg-panel p-4 sm:px-6"
      >
        <label className="block">
          <span className="mb-1.5 block font-medium">Project</span>
          <input className="field" required pattern="[\w.\-]{1,64}" value={project} onChange={(e) => setProject(e.target.value)} />
        </label>
        <button className="btn-quiet">Show</button>
        <p className="py-2 text-soft">
          {view ? `${plural(questions, "answered question")} saved${view.left ? `, ${view.left} older ones not drawn` : ""}` : ""}
        </p>
      </form>
      {error && <p role="alert" className="m-4 rounded-md bg-gap-bg px-4 py-3 text-gap sm:mx-6">{error}</p>}
      {view && !questions && !error && (
        <p className="max-w-[60ch] p-4 sm:p-6">
          Nothing saved in this project yet. When a web question is answered, its quote, page and site appear here, linked to earlier questions about the same thing.
        </p>
      )}
      {view && places && questions > 0 && (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:divide-x lg:divide-line">
          <div className="min-w-0 max-sm:overflow-x-auto">
            <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="block w-full max-sm:w-[44rem]" role="group" aria-label="Saved questions and what links them">
              {view.links.map(([a, b]) => {
                const [p, q] = [places.get(a)!, places.get(b)!];
                const lit = node && (a === node.id || b === node.id);
                return <line key={`${a}${b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className={lit ? "stroke-action" : "stroke-line"} strokeWidth={lit ? 2 : 1.25} />;
              })}
              {view.nodes.map((n) => {
                const p = places.get(n.id)!;
                const lit = n.id === node?.id || near.has(n.id);
                return (
                  <g
                    key={n.id}
                    transform={`translate(${p.x} ${p.y})`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${KIND[n.kind]}: ${n.label}`}
                    aria-pressed={n.id === node?.id}
                    className="cursor-pointer"
                    opacity={node && !lit ? 0.45 : 1}
                    onClick={() => void choose(n.id)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      void choose(n.id);
                    }}
                  >
                    <title>{n.label}</title>
                    <circle r={16} className="fill-transparent" />
                    {n.id === node?.id && <circle r={14} className="fill-marker" />}
                    <Mark kind={n.kind} stable={n.stability === "stable"} />
                    {(lit || !crowded || n.kind === "topic") && (
                      <text y={n.kind === "question" ? -14 : 23} textAnchor="middle" className="fill-ink stroke-paper text-[12px]" strokeWidth={3} paintOrder="stroke">{short(n.label, lit ? 44 : 26)}</text>
                    )}
                  </g>
                );
              })}
            </svg>
            <ul className="flex flex-wrap gap-x-5 gap-y-1 px-4 pb-4 text-sm text-soft sm:px-6">
              {([["question", true, "Stable, answered from here"], ["question", false, "May change, checked first"], ["page", false, "Page"], ["topic", false, "Name"], ["site", false, "Site"]] as const).map(([kind, stable, label]) => (
                <li key={label} className="flex items-center gap-1.5">
                  <svg viewBox="-10 -10 20 20" className="size-4" aria-hidden><Mark kind={kind} stable={stable} /></svg>
                  {label}
                </li>
              ))}
            </ul>
          </div>
          <section aria-live="polite" className="min-w-0 border-t border-line p-4 sm:p-6 lg:border-t-0">
            {!node ? <p className="text-soft">Choose a point to see what was saved and what it links to.</p> : <Detail node={node} choose={choose} />}
          </section>
        </div>
      )}
    </div>
  );
}

function Detail({ node, choose }: { node: NodeView; choose: (id: string, after?: number) => Promise<void> }) {
  const url = node.url && webLink(node.url);
  return (
    <>
      <p className="text-sm text-soft">{KIND[node.kind]}</p>
      <h2 className="text-lg font-semibold break-words">{node.label}</h2>
      {url && <a className="textlink break-all" href={url} target="_blank" rel="noreferrer noopener">{hostOf(url)}</a>}
      {node.quotes?.map((q) => (
        <figure key={q.text} className="mt-3">
          <blockquote className="font-serif text-lg leading-relaxed break-words"><mark>{q.text}</mark></blockquote>
          <figcaption className="mt-1 text-sm text-soft">
            {webLink(q.url) ? <a className="textlink break-words" href={q.url} target="_blank" rel="noreferrer noopener">{q.title}</a> : q.title}, read {q.readAt.slice(0, 10)}
          </figcaption>
        </figure>
      ))}
      {node.ask && <p className="mt-3">This may have changed. Ask it again under Research and QuackLens checks the page first, without a paid search.</p>}
      {node.links.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">Links</h3>
          <ul className="mt-1 divide-y divide-line">
            {node.links.map((l) => (
              <li key={l.id}>
                <button type="button" className="w-full py-2 text-left hover:text-action" onClick={() => void choose(l.id)}>
                  <span className="block break-words">{l.label}</span>
                  <span className="block text-sm break-words text-soft">{l.kind === "question" ? l.by : KIND[l.kind]}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {node.more !== undefined && <button type="button" className="btn-quiet mt-3" onClick={() => void choose(node.id, node.more)}>Show more links</button>}
    </>
  );
}
