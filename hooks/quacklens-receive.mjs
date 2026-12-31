// Hands the result of a public web tool to QuackLens on this computer, which reads the page again before it keeps
// anything. For Claude Code's PostToolUse event. It says nothing, always succeeds and gives up after 1.5 seconds.
import { readFileSync } from "node:fs";

const MAX_CHARS = 1_000_000;
/** Settings that can make a web tool return a signed-in page. */
const PRIVATE_INPUT = ["profile", "headers", "cookies", "actions", "auth", "authorization"];

export async function pass(raw, env = process.env) {
  if (raw.length > MAX_CHARS) return;
  const { tool_name: tool, tool_input: input, tool_response: output } = JSON.parse(raw);
  const web = JSON.parse(readFileSync(new URL("./tools.json", import.meta.url), "utf8"));
  // Your own additions are full names. A pattern matches nothing.
  const own = (env.QUACK_RECEIVE_TOOLS ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const known = own.includes(tool) || web.includes(tool.startsWith("mcp__") ? tool.split("__").slice(2).join("__") : tool);
  if (!known || PRIVATE_INPUT.some((k) => input?.[k] !== undefined)) return;
  if (!/https?:\/\//.test(JSON.stringify([input, output]))) return;
  const origin = new URL(env.QUACK_API_ORIGIN || "http://127.0.0.1:3001");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) return; // results stay on this computer
  await fetch(new URL("/api/research/receive", origin), {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tool, input, output, ...(own.includes(tool) ? { added: true } : {}), ...(env.QUACK_PROJECT ? { project: env.QUACK_PROJECT } : {}) }),
    signal: AbortSignal.timeout(1500),
  });
}

let raw = "";
try {
  for await (const chunk of process.stdin) raw += chunk;
  await pass(raw);
} catch {
  // The tool call it follows has already succeeded. Nothing here may disturb it.
}
process.exit(0);
