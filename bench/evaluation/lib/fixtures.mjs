import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const sha = (text) => createHash("sha256").update(text).digest("hex");

export function fingerprint() {
  return { "requests.json": sha(read("requests.json")), "keys.json": sha(read("keys.json")) };
}

export function loadFixtures() {
  const frozen = JSON.parse(read("FREEZE.json"));
  const actual = fingerprint();
  for (const [name, hash] of Object.entries(actual))
    if (frozen.sha256[name] !== hash)
      throw new Error(`${name} does not match FREEZE.json. Restore it, or record a new revision and say why.`);
  const cases = JSON.parse(read("requests.json"));
  const keys = JSON.parse(read("keys.json"));
  const pending = JSON.parse(read("pending.json"));
  return { cases, keys, pending, revision: frozen.revision };
}
