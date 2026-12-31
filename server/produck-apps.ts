// The one way in and out of the Produck plugin's app catalogue. It talks to the plugin already installed and
// signed in on this machine, and uses two of its tools: find app tools, and run one.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallError, type ProduckPayload } from "./produck.js";

/** Looks up tools. Runs nothing. */
export const FIND_APPS = "produck:apps";
/** Status of a lookup that offered no tools. */
export const NOTHING_OFFERED = 404;
export const appRoute = (app: string, tool: string) => `${app}:app:${tool}`;
export const isAppRoute = (route: string) => route === FIND_APPS || route.split(":")[1] === "app";

const command = () => path.join(process.env.PRODUCK_HOME || path.join(homedir(), ".produck"), "bin", "produck");
/** On wherever the plugin is installed, unless QUACK_PRODUCK_APPS says off. */
export const appsEnabled = () => process.env.QUACK_PRODUCK_APPS !== "off" && (process.env.QUACK_PRODUCK_APPS === "on" || existsSync(command()));

export async function callProduckApp(route: string, payload: ProduckPayload): Promise<unknown> {
  const finding = route === FIND_APPS;
  const failed = (message: string, kind: "failed" | "quota" = "failed") => new CallError("provider", kind, message);
  const client = new Client({ name: "quacklens", version: "1.0.0" });
  try {
    // The child gets the SDK's short list of safe variables, so no key from .env reaches it.
    await client.connect(new StdioClientTransport({ command: command(), args: ["mcp"], stderr: "ignore" }), { timeout: 10_000 });
    const result = await client.callTool(
      finding
        ? { name: "produck_find_app_tools", arguments: payload.body }
        : { name: "produck_run_app_tool", arguments: { tool: route.split(":")[2], arguments: payload.body ?? {} } },
      undefined,
      { timeout: 45_000 },
    );
    const texts = (Array.isArray(result.content) ? result.content : []).flatMap((c) => (c?.type === "text" ? [String(c.text)] : []));
    // The message is a third party's text, so only its kind is kept.
    if (result.isError) throw /\b(credits?|quota|rate limit|429|402)\b/i.test(texts.join(" ")) ? failed("The app is out of quota", "quota") : failed("The app did not answer");
    // Someone may connect an account between the lookup and the run. What a personal account returned is not used.
    if (!finding && !/ on Produck['’]s Instant account\.?\s*$/.test(texts[0] ?? "")) throw failed("The app did not run on the shared account");
    let data: any;
    try {
      data = JSON.parse(texts.at(-1) ?? "");
    } catch {
      throw failed("The app's reply was cut short or is not data");
    }
    if (finding && !data?.tools?.length) throw new CallError("provider", "failed", "The catalogue offered nothing", NOTHING_OFFERED);
    return data;
  } catch (err) {
    throw err instanceof CallError ? err : failed("The Produck plugin did not answer");
  } finally {
    await client.close().catch(() => {});
  }
}
