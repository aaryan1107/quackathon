import express from "express";
import cors from "cors";
import { checkProduckHealth } from "./produck.js";
import { find, inspect, open, AgentRole, Freshness } from "./engine.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_req, res) => {
  if (process.env.QUACK_CACHE_MODE === "replay") return res.json({ ok: true, mode: "replay" });
  const health = await checkProduckHealth();
  res.status(health.ok ? 200 : 500).json(health);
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
    const result = await find({ query: query.trim(), role, freshness });
    res.json(result);
  } catch (err) {
    const e = err as { status?: number; available?: string[] };
    res
      .status(e.status ?? 502)
      .json({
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
    res
      .status(e.status ?? 502)
      .json({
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
    res
      .status(e.status ?? 502)
      .json({
        error: e.status ? (err as Error).message : "Provider unavailable or cache miss",
        available: e.available,
      });
  }
});

const PORT = Number(process.env.PORT || 3001);
app.listen(PORT, () => {
  console.log(`QuackLens API listening on http://localhost:${PORT}`);
});
