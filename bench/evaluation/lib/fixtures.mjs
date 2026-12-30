import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/** Each set is frozen on its own, so adding one never changes another. */
export const SETS = {
  core: { dir: "", files: ["requests.json", "keys.json"] },
  "near-miss": { dir: "near-miss/", files: ["requests.json", "keys.json"] },
  "left-out": { dir: "left-out/", files: ["cases.json", "keys.json"] },
  failures: { dir: "failures/", files: ["scenarios.json"] },
};
const read = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const sha = (text) => createHash("sha256").update(text).digest("hex");

export function fingerprint(set = "core") {
  const { dir, files } = SETS[set];
  return Object.fromEntries(files.map((name) => [name, sha(read(dir + name))]));
}

export function loadFixtures(set = "core") {
  if (!SETS[set]) throw new Error(`Unknown set ${set}. Sets: ${Object.keys(SETS).join(", ")}`);
  const { dir, files } = SETS[set];
  const frozen = JSON.parse(read(`${dir}FREEZE.json`));
  for (const [name, hash] of Object.entries(fingerprint(set)))
    if (frozen.sha256[name] !== hash)
      throw new Error(`${dir}${name} does not match FREEZE.json. Restore it, or record a new revision and say why.`);
  const [cases, keys] = files.map((name) => JSON.parse(read(dir + name)));
  return { cases, keys, revision: frozen.revision, pending: set === "core" ? JSON.parse(read("pending.json")) : [] };
}
