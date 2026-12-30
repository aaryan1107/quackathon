// Matching by meaning, from an embedding model on this machine. Optional: without it ranking uses
// words only, and the result says so.
import { hash } from "./slices.js";

export type Embedder = (texts: string[], signal?: AbortSignal) => Promise<number[][]>;

export const embedModel = () => process.env.QUACK_EMBED_MODEL || "nomic-embed-text";

const ollama: Embedder = async (texts, signal) => {
  const origin = process.env.QUACK_EMBED_ORIGIN || "http://127.0.0.1:11434";
  const res = await fetch(`${origin}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: embedModel(), input: texts }),
    signal,
  });
  if (!res.ok) throw new Error(`Embedding model answered ${res.status}`);
  return ((await res.json()) as { embeddings: number[][] }).embeddings;
};

let custom: Embedder | null = null;
/** Tests swap the model out here. */
export const setEmbedder = (e: Embedder | null) => {
  custom = e;
  cache.clear();
};
export const semanticEnabled = () => !!custom || process.env.QUACK_SEMANTIC !== "off";

const cache = new Map<string, number[]>();

/** Unit vectors. Returns how many model calls it took, which is zero when every text was seen before. */
export async function embed(
  texts: string[],
  signal: AbortSignal,
  beforeCall: () => void,
): Promise<{ vectors: number[][]; calls: number }> {
  const keys = texts.map(hash);
  const missing = [...new Set(keys)].filter((k) => !cache.has(k));
  let calls = 0;
  if (missing.length) {
    beforeCall();
    calls = 1;
    const input = missing.map((k) => texts[keys.indexOf(k)]);
    const vectors = await (custom ?? ollama)(input, signal);
    if (vectors.length !== input.length) throw new Error("Unexpected embedding response");
    vectors.forEach((v, i) => {
      const length = Math.hypot(...v) || 1;
      cache.set(missing[i], v.map((x) => x / length));
    });
  }
  const vectors = keys.map((k) => cache.get(k)!);
  if (cache.size > 5000) cache.clear();
  return { vectors, calls };
}

export const cosine = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0);
