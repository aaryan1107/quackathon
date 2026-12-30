import express from "express";
import cors from "cors";
import { checkProduckHealth } from "./produck.js";
import { find, inspect, open, SliceNotFound, AgentRole, Freshness } from "./engine.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_req, res) => {
  const health = await checkProduckHealth();
  res.status(health.ok ? 200 : 500).json(health);
});

app.post("/api/find", async (req, res) => {
  try {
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
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/inspect", async (req, res) => {
  try {
    const { url, query } = req.body as { url?: string; query?: string };
    if (!url?.trim()) {
      res.status(400).json({ error: "url is required" });
      return;
    }
    const result = await inspect({ url: url.trim(), query });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/open", async (req, res) => {
  try {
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
    if (err instanceof SliceNotFound) {
      res.status(404).json({ error: err.message, slice_id: err.slice_id, nearest: err.nearest });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const PORT = Number(process.env.PORT || 3001);
app.listen(PORT, () => {
  console.log(`QuackLens API listening on http://localhost:${PORT}`);
});
