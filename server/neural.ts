import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { z } from "zod";
import models from "../scripts/neural-models.json" with { type: "json" };

type Task = "rank" | "verify";
const profile = () => process.env.QUACK_PAIR_MODELS === "full" ? "full" : "compact";
const python = ".venv/bin/python";

export function pairHealth() {
  function status(task: Task) {
    const { model, revision } = models[profile()][task];
    const weights = model.startsWith("lytang/") ? "pytorch_model.bin" : "model.safetensors";
    return { model, installed: existsSync(python) && existsSync(`.cache/pairs/${revision}/${weights}`) };
  }
  return { rank: status("rank"), verify: status("verify") };
}

function start(task: Task) {
  const child = spawn(python, ["-I", "scripts/neural.py", profile(), task], {
    stdio: ["pipe", "pipe", "ignore"],
    env: { PATH: process.env.PATH, HF_HUB_OFFLINE: "1", TOKENIZERS_PARALLELISM: "false" },
  });
  child.stdin.on("error", () => child.kill());
  child.on("close", () => {
    if (worker?.child === child) worker = undefined;
  });
  return { child, key: profile() + task };
}

let worker: ReturnType<typeof start> | undefined;
let busy = false;
let idle: NodeJS.Timeout | undefined;
const chances = z.array(z.number().min(0).max(1));
const result = z.object({ scores: chances, against: chances.optional(), tokens: z.number().int().positive() });

/** A score orders candidates or flags a claim for review. It never authorizes a tool or certifies evidence. */
export const scorePairs = async (task: Task, query: string, texts: string[], signal: AbortSignal, count?: (tokens: number) => void): Promise<number[]> =>
  (await pairs(task, query, texts, signal, count)).scores;
/** How likely each passage is to state the claim, and to contradict it where the model can say so. */
export async function pairs(task: Task, query: string, texts: string[], signal: AbortSignal, count?: (tokens: number) => void): Promise<{ scores: number[]; against?: number[] }> {
  signal.throwIfAborted();
  if (!texts.length) return { scores: [] };
  if (texts.length > 8 || query.length > 1024 || texts.some(t => t.length > 4096)) throw new Error("Pair input limit");
  if (busy || !pairHealth()[task].installed) throw new Error("Pair model unavailable");
  clearTimeout(idle);
  if (worker?.key !== profile() + task) {
    worker?.child.kill();
    worker = start(task);
  }
  const { child } = worker;
  busy = true;
  try {
    const reply = await new Promise<string>((resolve, reject) => {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      let data = "";
      function receive(chunk: Buffer) {
        data += chunk.toString();
        if (data.length > 2048) finish();
        else if (data.endsWith("\n")) finish(data);
      }
      function fail() { finish(); }
      function finish(value?: string) {
        child.stdout.off("data", receive);
        child.off("close", fail);
        child.off("error", fail);
        deadline.removeEventListener("abort", fail);
        if (value) resolve(value);
        else reject(deadline.reason ?? new Error("Pair inference failed"));
      }
      child.once("close", fail);
      child.once("error", fail);
      child.stdout.on("data", receive);
      deadline.addEventListener("abort", fail);
      child.stdin.write(JSON.stringify({ query, texts }) + "\n");
    });
    const { scores, tokens, against } = result.parse(JSON.parse(reply));
    if (scores.length !== texts.length) throw new Error("Pair score count mismatch");
    count?.(tokens);
    idle = setTimeout(() => {
      child.kill();
      if (worker?.child === child) worker = undefined;
    }, 10000);
    return { scores, against };
  } catch (error) {
    child.kill();
    worker = undefined;
    throw error;
  } finally {
    busy = false;
  }
}
