import { Adaptive } from "./Adaptive";
import { useEffect, useState } from "react";
import { Memory } from "./Memory";
import { PageTools } from "./PageTools";
import { Research } from "./Research";

interface Health {
  ok: boolean;
  mode?: string;
  servicesCount?: number;
  error?: string;
}
const VIEWS = [
  ["integrated", "Integrated"], ["search", "Search"], ["verify", "Verify"], ["intelligence", "Intelligence"],
  ["research", "Research"],
  ["memory", "Memory"],
  ["pages", "Page tools"],
] as const;

const viewNow = () => VIEWS.find(([id]) => location.hash === `#${id}`)?.[0] ?? "research";

export default function App() {
  const [view, setView] = useState(viewNow);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth({ ok: false, mode: "down" }));
    const follow = () => setView(viewNow());
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, []);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line px-4 sm:px-6">
        <h1 className="py-3 text-lg font-semibold tracking-tight">QuackLens</h1>
        <nav aria-label="Views" className="flex flex-wrap gap-1">
          {VIEWS.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={view === id ? "page" : undefined}
              className="rounded-md px-3 py-2 font-medium text-soft hover:text-ink aria-[current=page]:bg-panel aria-[current=page]:text-ink"
            >
              {label}
            </a>
          ))}
        </nav>
        <p className="w-full pb-2 text-sm text-soft sm:ml-auto sm:w-auto sm:py-3">
          {!health
            ? "Checking Produck…"
            : health.mode === "down"
              ? "QuackLens server not running. Start it with npm run dev:server."
            : health.mode === "replay"
              ? "Offline, replaying saved calls"
              : /is not set/.test(health.error ?? "")
                ? "No Produck key. Linked pages and pasted text still work."
              : health.ok
                ? `Produck connected, ${health.servicesCount} services`
                : `Produck unavailable: ${health.error ?? "unknown reason"}`}
        </p>
      </header>
      {(view === "integrated" || view === "verify" || view === "search" || view === "intelligence") && <Adaptive key={view} mode={view} />}
      <main className="flex-1" hidden={view !== "research"}>
        <Research />
      </main>
      <main className="flex-1" hidden={view !== "memory"}>
        <Memory active={view === "memory"} />
      </main>
      <main className="flex-1" hidden={view !== "pages"}>
        <PageTools />
      </main>
    </div>
  );
}
