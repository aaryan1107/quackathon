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
/** Keeps one worker and sends it one request at a time. A caller that stops waiting does not stop the worker:
 * it finishes, often its first loading, and the late reply is dropped. Only a worker that is stuck is stopped. */
export function runner(script: string, idleMs: number, command = python, stuckMs = 30000) {
  let worker: { child: ReturnType<typeof open>; key: string; free: Promise<unknown> } | undefined;
  let idle: NodeJS.Timeout | undefined;
  function open(args: string[]) {
    const child = spawn(command, ["-I", script, ...args], {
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
  /** One line in, one line out. Settles when the worker is free again. */
  function send(child: ReturnType<typeof open>, request: object, limit: number): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let data = "";
      const stuck = setTimeout(() => finish(), stuckMs);
      const receive = (chunk: Buffer) => {
        data += chunk.toString();
        if (data.length > limit) finish();
        else if (data.endsWith("\n")) finish(data);
      };
      const fail = () => finish();
      function finish(value?: string) {
        clearTimeout(stuck);
        child.stdout.off("data", receive);
        child.off("close", fail);
        child.off("error", fail);
        if (value) {
          idle = setTimeout(() => release(child), idleMs);
          idle.unref();
          resolve(value);
        } else {
          release(child);
          reject(new Error("Local model failed"));
        }
      }
      child.once("close", fail);
      child.once("error", fail);
      child.stdout.on("data", receive);
      child.stdin.write(JSON.stringify(request) + "\n");
    });
  }
  /** Waits no longer than the caller does. */
  const within = <T>(work: Promise<T>, signal: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      const stop = () => reject(signal.reason);
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });
  const start = (args: string[]) => (worker = { child: open(args), key: args.join(" "), free: Promise.resolve() });
  /** Starts loading before the first request, and lets go again if none comes. */
  function warm(args: string[]) {
    if (worker) return;
    const { child } = start(args);
    idle = setTimeout(() => release(child), idleMs);
    idle.unref();
  }
  async function ask<T>(args: string[], request: object, shape: z.ZodType<T>, limit: number, signal: AbortSignal): Promise<T> {
    const key = args.join(" ");
    while (worker?.key === key) {
      // A late reply to someone else may still be on its way.
      const { free } = worker;
      await within(free, signal);
      if (worker?.free === free) break;
    }
    signal.throwIfAborted();
    clearTimeout(idle);
    if (worker?.key !== key) {
      worker?.child.kill();
      start(args);
    }
    const { child } = worker!;
    const reply = send(child, request, limit);
    worker!.free = reply.catch(() => {});
    const text = await within(reply, signal);
    try {
      return shape.parse(JSON.parse(text));
    } catch (error) {
      release(child);
      throw error;
    }
  }
  return Object.assign(ask, { warm });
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
  /** What the closer look of the search step gave it. Passages come in the order of that step. */
  closer?: number;
}
export interface SearchPassage extends ReadPassage {
  /** The heading it stands under. */
  head: string;
}
/** For every passage: score puts them in order, higher is better, and closer is what the closer look gave the best of them. */
export interface Found { score: number; closer?: number }
/** words is what the word ranker gave each passage. */
export type Searcher = (question: string, passages: SearchPassage[], words: number[], signal: AbortSignal, count?: (tokens: number) => void) => Promise<Found[]>;
const searchModels = Object.values(models.search);
const searches = runner("scripts/search.py", 300000);
let queue: Promise<unknown> = Promise.resolve();
const searchModel: Searcher = async (question, passages, words, signal, count) => {
  const mine = queue.then(() => {
    signal.throwIfAborted();
    return searches([], { question, passages, words }, z.object({ scores: z.array(z.number()).length(passages.length), closer: z.array(z.number().nullable()).length(passages.length), tokens: z.number().int().positive() }), 1_000_000, signal);
  });
  queue = mine.catch(() => {});
  const { scores, closer, tokens } = await mine;
  count?.(tokens);
  return scores.map((score, i) => ({ score, ...(closer[i] === null ? {} : { closer: closer[i]! }) }));
};
let customSearch: Searcher | null = null;
/** Tests swap the models out here. */
export const setSearcher = (s: Searcher | null) => void (customSearch = s);
export const searcher = (): Searcher | null => customSearch ?? (process.env.QUACK_SEARCH !== "off" && existsSync(python) && searchInstalled() ? searchModel : null);
const searchInstalled = () => searchModels.every(({ revision }) => existsSync(`.cache/pairs/${revision}/model.safetensors`));
/** The readers are here and the search models are not, as after an update. A reply has to say so. */
export const searchMissing = () => !customSearch && !custom && process.env.QUACK_SEARCH !== "off" && readerHealth().installed && !searchInstalled();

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

/** How sure the two readers are together, given what the search step made of a passage. Above 5 it may be a candidate.
 * Logistic weights, fitted on the practice pages listed in docs/NEURAL.md and checked on pages left out of the fit.
 * With the search step, 5 is just below the point where a passage is as likely to answer as not. */
export function together(first: number, second: number, closer: number | undefined): number {
  const part = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x)) / 5;
  const [a, b] = [part(first, -12, 14), part(second, -12, 14)];
  // The closer look was tuned with its neighbours shown, so its score says more than the place it led to.
  if (closer !== undefined) return atMost(second < 1, 5 + 5 * (0.5723 * a + 0.5753 * b + 2.9643 * part(closer, -8, 6) - 1.1578 + 0.05));
  // Without the search step neither reader can be outvoted. The larger one may make up for some doubt in the smaller.
  return atMost(second < 3 || first < (second >= 9 ? -6 : -2), 5 + 5 * (0.7553 * a + 0.6562 * b - 2.3902 + 0.5));
}
/** A reader that sees no answer keeps a passage from becoming a candidate. */
const atMost = (doubted: boolean, score: number) => (doubted ? Math.min(0, score) : score);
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
  return scores.map(([first, second], i) => together(first, second, passages[i].closer));
};

let custom: Reader | null = null;
/** Tests swap the models out here. */
export const setReader = (r: Reader | null) => void (custom = r);
export const reader = (): Reader | null => custom ?? (process.env.QUACK_READER !== "off" && readerHealth().installed ? twoReaders : null);
/** Loads the search models and the readers side by side, while pages are still being read. */
export function warmUp() {
  if (searcher() === searchModel) searches.warm([]);
  if (reader() === twoReaders) readers.warm([]);
}
