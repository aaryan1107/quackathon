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

/** One worker process at a time. It is released when it has been idle for a while. */
function runner(script: string, idleMs: number) {
  let worker: { child: ReturnType<typeof open>; key: string } | undefined;
  let idle: NodeJS.Timeout | undefined;
  function open(args: string[]) {
    const child = spawn(python, ["-I", script, ...args], {
      stdio: ["pipe", "pipe", "ignore"],
      env: { PATH: process.env.PATH, HF_HUB_OFFLINE: "1", TOKENIZERS_PARALLELISM: "false" },
    });
    child.stdin.on("error", () => child.kill());
    child.on("close", () => {
      if (worker?.child === child) worker = undefined;
    });
    return child;
  }
  const release = (child: ReturnType<typeof open>) => {
    child.kill();
    if (worker?.child === child) worker = undefined;
  };
  return async function ask<T>(args: string[], request: object, shape: z.ZodType<T>, limit: number, signal: AbortSignal): Promise<T> {
    clearTimeout(idle);
    const key = args.join(" ");
    if (worker?.key !== key) {
      worker?.child.kill();
      worker = { child: open(args), key };
    }
    const { child } = worker;
    try {
      const reply = await new Promise<string>((resolve, reject) => {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
        let data = "";
        function receive(chunk: Buffer) {
          data += chunk.toString();
          if (data.length > limit) finish();
          else if (data.endsWith("\n")) finish(data);
        }
        function fail() { finish(); }
        function finish(value?: string) {
          child.stdout.off("data", receive);
          child.off("close", fail);
          child.off("error", fail);
          deadline.removeEventListener("abort", fail);
          if (value) resolve(value);
          else reject(deadline.reason ?? new Error("Local model failed"));
        }
        child.once("close", fail);
        child.once("error", fail);
        child.stdout.on("data", receive);
        deadline.addEventListener("abort", fail);
        child.stdin.write(JSON.stringify(request) + "\n");
      });
      const parsed = shape.parse(JSON.parse(reply));
      idle = setTimeout(() => release(child), idleMs);
      idle.unref();
      return parsed;
    } catch (error) {
      release(child);
      throw error;
    }
  };
}

const pairs = runner("scripts/neural.py", 10000);
let busy = false;
const result = z.object({ scores: z.array(z.number().min(0).max(1)), tokens: z.number().int().positive() });

/** A score orders candidates or flags a claim for review. It never authorizes a tool or certifies evidence. */
export async function scorePairs(task: Task, query: string, texts: string[], signal: AbortSignal, count?: (tokens: number) => void): Promise<number[]> {
  signal.throwIfAborted();
  if (!texts.length) return [];
  if (texts.length > 8 || query.length > 1024 || texts.some(t => t.length > 4096)) throw new Error("Pair input limit");
  if (busy || !pairHealth()[task].installed) throw new Error("Pair model unavailable");
  busy = true;
  try {
    const { scores, tokens } = await pairs([profile(), task], { query, texts }, result, 2048, signal);
    if (scores.length !== texts.length) throw new Error("Pair score count mismatch");
    count?.(tokens);
    return scores;
  } finally {
    busy = false;
  }
}

// ------------------------------------------------------------------------------------------- meaning

/** How likely each sentence is to state the claim, and to say otherwise. */
export type MeaningModel = (claim: string, sentences: string[], signal: AbortSignal, count?: (tokens: number) => void) => Promise<{ support: number; against: number }[]>;
const { model: meaningName, revision: meaningRevision } = models.meaning.verify;
const chance = z.array(z.number().min(0).max(1));
const meanings = runner("scripts/neural.py", 60000);
let next: Promise<unknown> = Promise.resolve();
const meaningModel: MeaningModel = async (query, texts, signal, count) => {
  const mine = next.then(() => {
    signal.throwIfAborted();
    return meanings(["meaning", "verify"], { query, texts }, z.object({ scores: chance.length(texts.length), against: chance.length(texts.length), tokens: z.number().int().positive() }), 8192, signal);
  });
  next = mine.catch(() => {});
  const { scores, against, tokens } = await mine;
  count?.(tokens);
  return scores.map((support, i) => ({ support, against: against[i] }));
};
let customMeaning: MeaningModel | null = null;
export const setMeaning = (m: MeaningModel | null) => void (customMeaning = m);
/** Experimental, so it has to be switched on with QUACK_MEANING=on. */
export const meaning = (): MeaningModel | null =>
  customMeaning ?? (process.env.QUACK_MEANING === "on" && existsSync(python) && existsSync(`.cache/pairs/${meaningRevision}/model.safetensors`) ? meaningModel : null);
export { meaningName };

// -------------------------------------------------------------------------------------------- search

export interface ReadPassage {
  /** Read for context. The answer cannot come from here. */
  before: string;
  text: string;
  after: string;
}
export interface SearchPassage extends ReadPassage {
  /** The heading it stands under. */
  head: string;
}
/** A place for every passage, higher is better. words is what the word ranker gave each one. */
export type Searcher = (question: string, passages: SearchPassage[], words: number[], signal: AbortSignal, count?: (tokens: number) => void) => Promise<number[]>;
const searchModels = Object.values(models.search);
const searches = runner("scripts/search.py", 300000);
let queue: Promise<unknown> = Promise.resolve();
const searchModel: Searcher = async (question, passages, words, signal, count) => {
  const mine = queue.then(() => {
    signal.throwIfAborted();
    return searches([], { question, passages, words }, z.object({ scores: z.array(z.number()).length(passages.length), tokens: z.number().int().positive() }), 1_000_000, signal);
  });
  queue = mine.catch(() => {});
  const { scores, tokens } = await mine;
  count?.(tokens);
  return scores;
};
let customSearch: Searcher | null = null;
/** Tests swap the models out here. */
export const setSearcher = (s: Searcher | null) => void (customSearch = s);
export const searcher = (): Searcher | null =>
  customSearch ?? (process.env.QUACK_SEARCH !== "off" && existsSync(python) && searchModels.every(({ revision }) => existsSync(`.cache/pairs/${revision}/model.safetensors`)) ? searchModel : null);

// ------------------------------------------------------------------------------------------- readers

/** For each passage, how strongly its own words answer the question. Below zero means "no answer here" is likelier. */
export type Reader = (question: string, passages: ReadPassage[], signal: AbortSignal, count?: (tokens: number) => void) => Promise<number[]>;

const readerModels = Object.values(models.reader);
export const readerHealth = () => ({
  model: readerModels.map((m) => m.model).join(" + "),
  installed: existsSync(python) && readerModels.every(({ revision }) => existsSync(`.cache/pairs/${revision}/model.safetensors`)),
});
const readers = runner("scripts/reader.py", 300000);
const reading = z.object({ scores: z.array(z.tuple([z.number(), z.number()])), tokens: z.number().int().positive() });
let turn: Promise<unknown> = Promise.resolve();

// Both must agree, so the weaker opinion counts. At the mark of 5 the larger second reader is sure (7) and the small first one at least leans the same way (0).
const [LEANS, SURE] = [5, 2];
const twoReaders: Reader = async (question, passages, signal, count) => {
  // Requests wait for each other, so a busy moment does not change an answer.
  const mine = turn.then(() => {
    signal.throwIfAborted();
    return readers([], { question, passages }, reading, 16384, signal);
  });
  turn = mine.catch(() => {});
  const { scores, tokens } = await mine;
  count?.(tokens);
  if (scores.length !== passages.length) throw new Error("Reader score count mismatch");
  return scores.map(([first, second]) => Math.min(first + LEANS, second - SURE));
};

let custom: Reader | null = null;
/** Tests swap the models out here. */
export const setReader = (r: Reader | null) => void (custom = r);
export const reader = (): Reader | null => custom ?? (process.env.QUACK_READER !== "off" && readerHealth().installed ? twoReaders : null);
