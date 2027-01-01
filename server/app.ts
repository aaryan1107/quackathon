import { adaptive, modes, readiness } from "./adaptive.js";
import express from "express";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { liveCallCount, liveCallLimit } from "./cache.js";
import { deleteJoined, researchJoined } from "./connections.js";
import { checkDraft, openEvidence, readGraph, readTrace, saveFindings } from "./research.js";
import { mediaHealth, withFiles } from "./media.js";
import { receive, received } from "./receive.js";
import { refuseQuestion } from "./guard.js";
import { watch } from "./watch.js";
import { checkProduckHealth } from "./produck.js";
import { find, inspect, open, AgentRole, Freshness } from "./engine.js";

export function createApp() {
  const app = express();
  // The server reads pages and holds uploads on this machine's behalf: only answer to local names.
  app.use((req, res, next) => {
    if (!["localhost", "127.0.0.1", "[::1]"].includes((req.headers.host ?? "").replace(/:\d+$/, "")))
      return res.status(403).json({ error: "Local use only" });
    next();
  });
  app.use((req, res, next) => {
    if (req.method === "POST" && !req.is("application/json"))
      return res.status(415).json({ error: "JSON required" });
    next();
  });
  app.use("/api/adaptive", (req, res, next) => {
    if (req.get("sec-fetch-site") === "cross-site") return res.status(403).json({error:"Local use only"});
    next();
  });
  app.get("/api/adaptive/status", async (_req,res) => {res.json(await readiness());});
  for (const mode of modes) app.post("/api/adaptive/"+mode, express.json({limit:"64kb"}), async (req,res)=>{
    try {res.json(await adaptive(mode,req.body));}
    catch(err){
      const status=(err as {status?:number}).status;
      res.status(status??500).json({error:status?(err as Error).message:"Adaptive research failed"});
    }
  });
  // A file input names a file on this machine, so a web page may not send one.
  app.use("/api/research", (req, res, next) => {
    if (req.get("sec-fetch-site") === "cross-site") return res.status(403).json({ error: "Local use only" });
    next();
  });
  app.use("/api/research", express.json({ limit: "5mb" }));
  app.use(express.json({ limit: "1mb" }));

  for (const [path, handler] of [
    ["/api/research", (body: unknown) => withFiles(body, researchJoined)],
    ["/api/research/open", openEvidence],
    ["/api/research/check", checkDraft],
    ["/api/research/save", saveFindings],
    ["/api/research/trace", readTrace],
    ["/api/research/graph", readGraph],
    ["/api/research/delete", deleteJoined],
  ] as const)
    app.post(path, async (req, res) => {
      try {
        res.json(await handler(req.body));
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (!status) console.error(`${path} failed:`, (err as Error).name);
        res.status(status ?? 500).json({ error: status ? (err as Error).message : "Research failed" });
      }
    });

  // Other web tools' results, from hooks/quacklens-receive.mjs. The caller never waits for the check.
  app.post("/api/research/receive", (req, res) => {
    if (req.get("sec-fetch-site") === "cross-site") return res.status(403).json({ error: "Local use only" });
    try {
      receive(req.body);
      res.status(202).json({ received: true });
    } catch (err) {
      res.status((err as { status?: number }).status ?? 500).json({ error: "Not accepted" });
    }
  });

  app.get("/api/health", async (_req, res) => {
    const liveCalls = { used: liveCallCount(), limit: liveCallLimit() };
    if (process.env.QUACK_CACHE_MODE === "replay") return res.json({ ok: true, mode: "replay", liveCalls, received: received(), media: mediaHealth() });
    const health = await checkProduckHealth();
    res.status(health.ok ? 200 : 500).json({ ...health, liveCalls, received: received(), media: mediaHealth() });
  });

  app.post("/api/find", async (req, res) => {
    try {
      if (
        !req.body ||
        ["url", "query", "slice_id"].some((k) => k in Object(req.body) && typeof req.body[k] !== "string")
      )
        return res.status(400).json({ error: "Invalid request" });
      const { query, role, freshness } = req.body as {
        query?: string;
        role?: AgentRole;
        freshness?: Freshness;
      };
      if (!query?.trim()) {
        res.status(400).json({ error: "query is required" });
        return;
      }
      refuseQuestion(query);
      const result = await find({ query: query.trim(), role, freshness, discover: req.body.discover === true });
      res.json(result);
    } catch (err) {
      const e = err as { status?: number; available?: string[] };
      res.status(e.status ?? 502).json({
        error: e.status ? (err as Error).message : "Provider unavailable or cache miss",
        available: e.available,
      });
    }
  });

  app.post("/api/inspect", async (req, res) => {
    try {
      if (
        !req.body ||
        ["url", "query", "slice_id"].some((k) => k in Object(req.body) && typeof req.body[k] !== "string")
      )
        return res.status(400).json({ error: "Invalid request" });
      const { url, query } = req.body as { url?: string; query?: string };
      if (!url?.trim()) {
        res.status(400).json({ error: "url is required" });
        return;
      }
      const result = await inspect({ url: url.trim(), query });
      res.json(result);
    } catch (err) {
      const e = err as { status?: number; available?: string[] };
      res.status(e.status ?? 502).json({
        error: e.status ? (err as Error).message : "Provider unavailable or cache miss",
        available: e.available,
      });
    }
  });

  app.post("/api/open", async (req, res) => {
    try {
      if (
        !req.body ||
        ["url", "query", "slice_id"].some((k) => k in Object(req.body) && typeof req.body[k] !== "string")
      )
        return res.status(400).json({ error: "Invalid request" });
      const { url, slice_id, query } = req.body as {
        url?: string;
        slice_id?: string;
        query?: string;
      };
      if (!url?.trim() || !slice_id?.trim()) {
        res.status(400).json({ error: "url and slice_id are required" });
        return;
      }
      const result = await open({ url: url.trim(), slice_id: slice_id.trim(), query });
      res.json(result);
    } catch (err) {
      const e = err as { status?: number; available?: string[] };
      res.status(e.status ?? 502).json({
        error: e.status ? (err as Error).message : "Provider unavailable or cache miss",
        available: e.available,
      });
    }
  });

  app.post("/api/watch", async (req, res) => {
    const { before, after } = req.body ?? {};
    if (typeof before !== "string" || typeof after !== "string")
      return res.status(400).json({ error: "Two URLs required" });
    try {
      res.json({ changes: await watch(before, after) });
    } catch (err) {
      if ((err as { status?: number }).status === 403) return res.status(403).json({ error: (err as Error).message });
      res.status(422).json({ error: "Could not compare snapshots" });
    }
  });

  let running: Promise<unknown> | undefined;
  app.post("/api/benchmark", async (_req, res) => {
    try {
      running ??= promisify(execFile)(process.execPath, ["--import", "tsx", "bench/run.ts"], {
        timeout: 60000,
        env: { QUACK_BENCH_UI: "1", PATH: process.env.PATH, QUACK_CACHE_DIR: process.env.QUACK_CACHE_DIR },
      }).finally(() => {
        running = undefined;
      });
      await running;
      res.json(JSON.parse(await readFile(".cache/results.json", "utf8")));
    } catch {
      res.status(500).json({ error: "Benchmark failed. Run npm run bench for details." });
    }
  });

  // Malformed JSON and oversized bodies.
  app.use((err: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ error: err.status === 413 ? "Request too large" : "Invalid request" });
  });
  return app;
}
