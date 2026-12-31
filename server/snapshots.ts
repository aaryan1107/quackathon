// Immutable copies of public pages, kept per project. A URL record lists its versions, newest last,
// so an old citation still resolves after the page changes.
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { projectDir } from "./cache.js";
import { pageId } from "./engine.js";
import type { Doc } from "./sources.js";
import { hash } from "./slices.js";

interface Version {
  id: string;
  fetchedAt: string;
  /** Last time the site was seen to serve this version. */
  checkedAt: string;
}
interface UrlRecord {
  url: string;
  versions: Version[];
}

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}
export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(value));
  await rename(tmp, file);
}

const snapshotFile = (ns: string, id: string) => path.join(projectDir(ns), "snapshots", `${id}.json`);
const urlFile = (ns: string, url: string) => path.join(projectDir(ns), "urls", `${hash(pageId(url))}.json`);
const ID = /^snap-[a-f0-9]{16}$/;

// Two tasks can record the same URL at once; the version list must not lose either.
const locks = new Map<string, Promise<unknown>>();
function locked<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (locks.get(key) ?? Promise.resolve()).then(work, work);
  const tail = next.catch(() => {}).finally(() => locks.get(key) === tail && locks.delete(key));
  locks.set(key, tail);
  return next;
}

/** `asked` is the address that led here. After a redirect to another site it finds this copy too. */
export async function saveSnapshot(ns: string, doc: Doc, asked = doc.url): Promise<string> {
  const id = `snap-${hash(`${pageId(doc.url)}\n${doc.contentHash}`).slice(0, 16)}`;
  for (const file of new Set([urlFile(ns, doc.url), urlFile(ns, asked)])) await locked(file, async () => {
    if (!(await readJson(snapshotFile(ns, id)))) await writeJson(snapshotFile(ns, id), { ...doc, snapshotId: id });
    const record = (await readJson<UrlRecord>(file)) ?? { url: doc.url, versions: [] };
    const known = record.versions.find((v) => v.id === id);
    record.versions = [
      ...record.versions.filter((v) => v.id !== id),
      { id, fetchedAt: known?.fetchedAt ?? doc.fetchedAt, checkedAt: doc.fetchedAt },
    ];
    await writeJson(file, record);
  });
  return id;
}

/** The operator's deny list. A page on it is not read, and no saved copy of it is used. */
export const isRevoked = (url: string) => (process.env.QUACK_REVOKED_SOURCES ?? "").split(",").some((u) => u.trim() && pageId(u.trim()) === pageId(url));

export interface Recalled {
  doc: Doc;
  ageMs: number;
}
async function fromRecord(ns: string, record: UrlRecord | null): Promise<Recalled | null> {
  const last = record?.versions.at(-1);
  const doc = last && (await readJson<Doc>(snapshotFile(ns, last.id)));
  return doc && !isRevoked(doc.url) ? { doc, ageMs: Date.now() - Date.parse(last.checkedAt) } : null;
}
export const latestSnapshot = async (ns: string, url: string) => fromRecord(ns, await readJson(urlFile(ns, url)));

export async function allSnapshots(ns: string): Promise<Recalled[]> {
  const dir = path.join(projectDir(ns), "urls");
  const files = await readdir(dir).catch(() => []);
  const found = await Promise.all(
    files.filter((f) => f.endsWith(".json")).map(async (f) => fromRecord(ns, await readJson(path.join(dir, f)))),
  );
  // Two addresses can lead to one copy. The later check counts, so it goes last and wins.
  const byAge = found.filter((r) => r !== null).sort((a, b) => b.ageMs - a.ageMs);
  return [...new Map(byAge.map((r) => [r.doc.snapshotId, r])).values()];
}

export async function snapshotById(ns: string, id: string): Promise<Recalled | null> {
  const doc = ID.test(id) ? await readJson<Doc>(snapshotFile(ns, id)) : null;
  if (!doc || isRevoked(doc.url)) return null;
  const version = (await readJson<UrlRecord>(urlFile(ns, doc.url)))?.versions.find((v) => v.id === id);
  return { doc, ageMs: Date.now() - Date.parse(version?.checkedAt ?? doc.fetchedAt) };
}

export async function isSuperseded(ns: string, doc: Doc): Promise<boolean> {
  if (!doc.snapshotId) return false;
  const last = (await readJson<UrlRecord>(urlFile(ns, doc.url)))?.versions.at(-1);
  return !!last && last.id !== doc.snapshotId;
}
