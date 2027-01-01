// Offline JSON in, cited result out. No arbitrary URL or filesystem lookup from input.
import { readFileSync } from "node:fs";
import { resolveGraph } from "./graph.js";
import { z } from "zod";
const page = z.strictObject({
  source: z.string().min(1).max(2048),
  text: z.string().max(500000),
  partial: z.boolean().optional(),
  stale: z.boolean().optional(),
  expiresAt: z.iso.datetime().optional(),
});
const input = z.strictObject({
  question: z.string().min(1).max(512),
  pages: z.array(page).max(64),
  reserve: z.array(page).max(64).default([]),
  maxLookups: z.int().min(0).max(2).default(0),
});
try {
  const { question, pages, reserve, maxLookups } = input.parse(JSON.parse(readFileSync(0, "utf8")));
  console.log(
    JSON.stringify(
      await resolveGraph(question, pages, {
        maxLookups,
        retrieve: async ({ entity }) => reserve.filter((p) => p.text.toLowerCase().includes(entity.toLowerCase())),
      }),
      null,
      2,
    ),
  );
} catch {
  console.error("Invalid graph input. Check the question, pages and lookup budget.");
  process.exitCode = 1;
}
