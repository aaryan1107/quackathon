// A larger live sample. Every reply is scored against a source that QuackLens did not use. Spends Produck credits.
// Usage: node --env-file=.env --import tsx bench/produck/sample.mjs <new-name> [rates weather rankings github questions]
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createApp } from "../../server/app.ts";
import { fields } from "./discovery.mjs";

const SEED = Number(process.env.SAMPLE_SEED ?? 20270101);
let state = SEED;
const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (list, n) => { const rest = [...list]; return Array.from({ length: Math.min(n, rest.length) }, () => rest.splice(Math.floor(random() * rest.length), 1)[0]); };
const json = async (url) => { const r = await fetch(url, { headers: { "User-Agent": "quacklens-bench" } }); assert(r.ok, `${r.status} ${url}`); return r.json(); };
const plain = (s) => String(s).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const field = (row, name) => Number(Object.entries(row ?? {}).find(([k]) => k === name || k.endsWith(` ${name}`))?.[1] ?? NaN);

const SETS = {
  // Right: within 2% of the European Central Bank's latest daily rate (frankfurter.dev).
  async rates() {
    const codes = ["USD", "EUR", "GBP", "INR", "JPY", "AUD", "CAD", "CHF", "CNY", "SGD"];
    const pairs = pick(codes.flatMap((a) => codes.filter((b) => b !== a).map((b) => [a, b])), 20);
    const { rates } = await json("https://api.frankfurter.dev/v1/latest?base=USD");
    const usd = { USD: 1, ...rates };
    return pairs.map(([a, b]) => ({ query: `What is the ${a} to ${b} exchange rate?`, right: ({ row }) => Math.abs(field(row, "exchange rate") / (usd[b] / usd[a]) - 1) < 0.02 }));
  },
  // Right: within 4 degrees of Open-Meteo at the same time. Two weather services often differ by a few.
  async weather() {
    const cities = pick(["Delhi", "Mumbai", "Bengaluru", "Chennai", "Kolkata", "Pune", "Hyderabad", "London", "Paris", "Berlin", "Madrid", "Rome", "Tokyo", "Seoul", "Singapore", "Sydney", "Toronto", "Chicago", "Cairo", "Nairobi", "Lagos", "Dubai", "Bangkok", "Jakarta", "Lima"], 20);
    return Promise.all(cities.map(async (city) => {
      const { results: [at] } = await json(`https://geocoding-api.open-meteo.com/v1/search?name=${city}&count=1`);
      const { current } = await json(`https://api.open-meteo.com/v1/forecast?latitude=${at.latitude}&longitude=${at.longitude}&current=temperature_2m`);
      return { query: `What is the temperature in ${city} right now?`, right: ({ row }) => Math.abs(field(row, "temperature") - current.temperature_2m) <= 4 };
    }));
  },
  // Right: the first rows are positions 1, 2, 3 with links. The search words are real questions people typed.
  async rankings() {
    const rows = await questionsFrom("google-research-datasets/nq_open", "nq_open", "validation", 3610, Number(process.env.SAMPLE_N ?? 15));
    return rows.map(({ question }) => ({ query: `What are the Google rankings for "${question.replace(/["?]/g, "").slice(0, 75).trim()}"?`, right: ({ rows }) => rows.length >= 3 && rows.slice(0, 3).every((r, i) => Number(r?.position) === i + 1 && /^https?:/.test(r.link)) }));
  },
  // Right: the offered quote or its source names the tag that GitHub itself calls the latest release.
  async github() {
    // The right tag comes from GitHub's own API through the signed-in gh command, which QuackLens does not use.
    const first = "facebook/react vuejs/core sveltejs/svelte microsoft/TypeScript nodejs/node denoland/deno expressjs/express vitejs/vite tailwindlabs/tailwindcss pallets/flask django/django pandas-dev/pandas numpy/numpy pytorch/pytorch huggingface/transformers ollama/ollama kubernetes/kubernetes moby/moby grafana/grafana prometheus/prometheus redis/redis astral-sh/uv astral-sh/ruff BurntSushi/ripgrep cli/cli";
    const unseen = "angular/angular withastro/astro remix-run/react-router prettier/prettier eslint/eslint webpack/webpack babel/babel jestjs/jest mochajs/mocha axios/axios fastify/fastify nestjs/nest prisma/prisma electron/electron tauri-apps/tauri neovim/neovim helix-editor/helix junegunn/fzf sharkdp/bat sharkdp/fd jqlang/jq caddyserver/caddy traefik/traefik hashicorp/terraform etcd-io/etcd containerd/containerd helm/helm argoproj/argo-cd minio/minio meilisearch/meilisearch qdrant/qdrant duckdb/duckdb apache/airflow scikit-learn/scikit-learn scipy/scipy matplotlib/matplotlib fastapi/fastapi pydantic/pydantic psf/black python-poetry/poetry";
    const repos = pick((process.env.SAMPLE_REPOS === "unseen" ? unseen : first).split(" "), process.env.SAMPLE_REPOS === "unseen" ? 40 : 20);
    const found = await Promise.all(repos.map(async (repo) => ({ repo, tag: await promisify(execFile)("gh", ["api", `repos/${repo}/releases/latest`, "--jq", ".tag_name"]).then((r) => r.stdout.trim(), () => "") })));
    return found.filter((f) => f.tag).map(({ repo, tag }) => ({ query: `What is the latest release version of ${repo} on GitHub?`, right: ({ text }) => text.includes(tag.replace(/^v(?=\d)/, "")) }));
  },
  // Right: a quote offered as the answer holds one of the dataset's accepted answers.
  async questions() {
    const rows = await questionsFrom("google-research-datasets/nq_open", "nq_open", "validation", 3610, Number(process.env.SAMPLE_N ?? 40));
    return rows.map(({ question, answer }) => ({ query: `${question[0].toUpperCase()}${question.slice(1)}?`.replace(/\?\?$/, "?"), right: ({ text }) => answer.some((a) => ` ${plain(text)} `.includes(` ${plain(a)} `)), inResult: ({ all }) => answer.some((a) => ` ${plain(all)} `.includes(` ${plain(a)} `)) }));
  },
};
async function questionsFrom(dataset, config, split, size, n) {
  // A few whole pages instead of one request a question: the dataset server refuses many requests at once.
  const pages = [];
  for (let i = 0; i < 4; i++) {
    const offset = Math.floor(random() * (size - 100));
    pages.push(...(await json(`https://datasets-server.huggingface.co/rows?dataset=${dataset}&config=${config}&split=${split}&offset=${offset}&length=100`)).rows.map((r) => r.row));
  }
  return pick([...new Map(pages.map((r) => [r.question, r])).values()], n);
}

const [name, ...only] = process.argv.slice(2);
assert(name && /^[a-z0-9-]+$/.test(name) && only.every((s) => Object.hasOwn(SETS, s)), "Expected <new-name> [set ...]");
const base = join(".cache", "demo-runs", name);
await mkdir(base); // A name is used once, so nothing is answered from an earlier run.
Object.assign(process.env, { QUACK_CACHE_DIR: base, QUACK_CACHE_MODE: "live", QUACK_MAX_LIVE_CALLS: "700", QUACK_PRODUCK_APPS: "on", QUACK_READER: "off" });
const server = createApp().listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const post = async (path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/research${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const everything = [];
try {
  for (const set of only.length ? only : Object.keys(SETS)) {
    const cases = await SETS[set]();
    const done = [];
    const queue = cases.map((c, i) => ({ ...c, i }));
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let c; (c = queue.shift());) {
        const project = `${set}-${c.i}`;
        const from = performance.now();
        const map = await post("", { query: c.query, scope: "web", project, budget: { deadlineMs: 45_000, localModel: false } });
        const ms = Math.round(performance.now() - from);
        if (!map.questions) { done.push({ set, query: c.query, ms, verdict: "error" }); continue; }
        const offered = map.questions.flatMap((q) => q.candidates).map((id) => map.evidence.find((e) => e.id === id)).filter(Boolean);
        const live = new Set(map.sources.filter((s) => s.live).map((s) => s.id));
        const rows = await Promise.all(offered.filter((e) => live.has(e.snapshot)).map(async (e) => fields(await post("/open", { task: map.trace, project, id: e.id }))));
        const seen = { row: rows[0], rows, text: offered.map((e) => `${e.quote} ${map.sources.find((s) => s.id === e.snapshot)?.title ?? ""}`).join("\n"), all: map.evidence.map((e) => `${e.before ?? ""} ${e.quote} ${e.after ?? ""}`).join("\n") };
        const verdict = !offered.length ? "open" : c.right(seen) ? "right" : "wrong";
        done.push({ set, query: c.query, ms, verdict, inResult: c.inResult?.(seen), status: map.status, calls: map.usage.outboundAttempts, tokens: map.usage.sourceTokens, gaps: map.gaps.map((g) => g.reason), offered: offered.map((e) => e.quote.slice(0, 200)) });
      }
    }));
    const n = (v) => done.filter((d) => d.verdict === v).length;
    console.log(`${set}: ${done.length} asked, ${n("right")} right, ${n("open")} left open, ${n("wrong")} not right, ${n("error")} errors${done.some((d) => d.inResult !== undefined) ? `, accepted answer somewhere in the result ${done.filter((d) => d.inResult).length}` : ""}; median ${(median(done.map((d) => d.ms)) / 1000).toFixed(1)} s, calls ${done.reduce((a, d) => a + (d.calls ?? 0), 0)}`);
    everything.push(...done);
  }
} finally {
  server.close();
  await writeFile(join(base, "sample.json"), JSON.stringify(everything, null, 2));
}
