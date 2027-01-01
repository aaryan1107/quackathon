// Reads pictures, scanned pages, sound and video on this machine. Words on a picture go through Tesseract, speech
// through a local model. Nothing here costs credits or sends a file anywhere. What comes out is untrusted text, like any page.
import { execFile, spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { get } from "node:https";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import speechModel from "../scripts/speech-model.json" with { type: "json" };
import { canReadDirectly, publicLookup, redirectTarget, twice } from "./direct.js";
import { hash } from "./slices.js";
import type { Gap } from "./research.js";
import type { Upload } from "./sources.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SECOND = 1000;
const MB = 1_000_000;

// ------------------------------------------------------------------------------------------- what can be read

export type MediaKind = "image" | "pdf" | "audio" | "video";
const KINDS: Record<MediaKind, { files: RegExp; type: RegExp; most: number }> = {
  image: { files: /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i, type: /^image\/(png|jpe?g|webp|gif|bmp|tiff)$/, most: 24 * MB },
  pdf: { files: /\.pdf$/i, type: /^application\/(x-)?pdf$/, most: 24 * MB },
  audio: { files: /\.(mp3|m4a|wav|ogg|oga|opus|flac|aac|aiff?)$/i, type: /^audio\/(?!.*mpegurl)/, most: 300 * MB },
  video: { files: /\.(mp4|mov|m4v|mkv|webm)$/i, type: /^video\/(mp4|quicktime|x-m4v|x-matroska|webm)$/, most: 300 * MB },
};
const kinds = Object.keys(KINDS) as MediaKind[];
/** What the site calls it decides. The name decides only when the site does not say: a page can be called File:Map.jpg. */
export function mediaKind(name: string, type = ""): MediaKind | null {
  if (type && !/^(application|binary)\/octet-stream$/.test(type)) return kinds.find((k) => KINDS[k].type.test(type)) ?? null;
  return kinds.find((k) => KINDS[k].files.test(name)) ?? null;
}
export const mediaKindOfUrl = (url: string, type?: string) => mediaKind(URL.parse(url)?.pathname ?? "", type);

const onPath = (program: string) => (process.env.PATH ?? "").split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, program)));
const speechHome = () => path.resolve(ROOT, process.env.QUACK_SPEECH_DIR || ".cache/speech");
const python = path.join(ROOT, ".venv/bin/python");
/** What this machine is missing for a kind of file, as a reason and what to install. */
function lacking(need: "pictures" | "pdf" | "speech"): Missing | null {
  if (process.env.QUACK_MEDIA === "off") return { reason: "media_reading_off", needs: ["QUACK_MEDIA"] };
  if (need === "speech") {
    if (!onPath("ffmpeg")) return { reason: "speech_not_installed", needs: ["ffmpeg"] };
    if (customListener) return null;
    const files = [path.join(speechModel.recognizer.folder, "tokens.txt"), speechModel.detector.file];
    return existsSync(python) && files.every((f) => existsSync(path.join(speechHome(), f))) ? null : { reason: "speech_not_installed", needs: ["scripts/speech-install.py"] };
  }
  const needs = (need === "pdf" ? ["pdftotext", "pdftoppm"] : ["tesseract", "ffmpeg"]).filter((p) => !onPath(p));
  return needs.length ? { reason: need === "pdf" ? "pdf_reader_not_installed" : "ocr_not_installed", needs } : null;
}
export const mediaHealth = () => ({ pictures: !lacking("pictures"), pdf: !lacking("pdf"), speech: !lacking("speech"), model: speechModel.recognizer.folder });
/** Part of a recording's name, so a file read without a tool is read again once the tool is there. */
export const mediaReaders = () => `media:${[!lacking("pictures") && "ocr", !lacking("pdf") && "pdf", !lacking("speech") && "speech"].filter(Boolean).join("+")}`;

export interface Missing {
  reason: string;
  needs?: string[];
}
type Part = Pick<Upload, "kind" | "title" | "tool" | "truncated" | "content" | "segments">;
export interface Reading {
  parts: Part[];
  /** What could not be read, though the rest was. */
  missing: Missing[];
}

// ------------------------------------------------------------------------------------------- running a tool

/** The tools see no key and no login of this process. */
const toolEnv = () => ({ PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LANG: "C.UTF-8" });
const run = promisify(execFile);
/** Only the formats listed, from this file alone: a playlist could name other files or addresses. */
const from = (file: string) => ["-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,mp3,wav,ogg,flac,aac,aiff,png_pipe,jpeg_pipe,webp_pipe,gif,bmp_pipe,tiff_pipe,image2", "-i", file];

/** A few at a time: a page of results can hold several files, and each one keeps a processor busy. */
function queue(width: number) {
  let free = width;
  const waiting: Array<() => void> = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (free) free--;
    else await new Promise<void>((next) => waiting.push(next));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}
const looking = queue(2);
const listening = queue(1);

/** Text in a picture, a PDF or the frames of a video. The converter runs on its own, so a damaged file cannot stop the server. */
async function look(file: string, kind: "image" | "pdf" | "video", name: string, tables: boolean): Promise<Reading> {
  const lack = lacking(kind === "pdf" ? "pdf" : "pictures");
  if (lack) return { parts: [], missing: [lack] };
  // A recording is often saved as an MP4 without any picture.
  if (kind === "video" && (await probe(file, "-select_streams", "V", "-show_entries", "stream=index").catch(() => "unknown")) === "") return { parts: [], missing: [{ reason: "nothing_to_read" }] };
  return looking(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ql-look-"));
    try {
      let source = file;
      if (kind === "image" && !/\.(png|jpe?g)$/i.test(file)) {
        source = path.join(dir, "picture.png");
        await run("ffmpeg", ["-nostdin", "-v", "error", ...from(file), "-frames:v", "1", source], { env: toolEnv(), timeout: 15 * SECOND });
      }
      const args = ["--import", "tsx", "scripts/extract.ts", source, "https://this-computer.local/", "read", kind === "video" ? "--frames" : "--ocr", ...(tables ? ["--tables"] : [])];
      const { stdout } = await run(process.execPath, args, { cwd: ROOT, env: toolEnv(), timeout: 60 * SECOND, maxBuffer: 16 * MB });
      const label = kind === "video" ? "On screen · " : kind === "image" ? "Text in image · " : "";
      const parts = (JSON.parse(stdout).inputs as Part[]).map(({ kind, tool, truncated, content, segments }) => ({ kind, title: label + name, tool, truncated, content, segments }));
      const scans = kind === "pdf" && lacking("pictures");
      return { parts, missing: scans && parts.some((p) => p.truncated) ? [scans] : [] };
    } catch (err) {
      const said = String((err as { stderr?: string }).stderr ?? "").trim().split("\n").at(-1) ?? "";
      const status = said.match(/"status":"(\w+)"/)?.[1];
      const empty = status === "no_readable_text" || status === "empty_or_oversized";
      // A PDF of pictures is empty when there is nothing to read pictures with.
      const scans = empty && kind === "pdf" ? lacking("pictures") : null;
      return { parts: [], missing: [scans ?? { reason: empty ? "nothing_to_read" : status === "size" ? "file_too_large" : "media_unreadable" }] };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

// ------------------------------------------------------------------------------------------- speech

export interface Heard {
  text: string;
  start: number;
  end: number;
  /** How sure the model was of its words, from 0 to 1. */
  sure: number;
}
/** Hears a file and reports as it goes, with how many seconds are behind it. */
export type Listener = (file: string, report: (heard: Heard[], seconds: number) => void, signal: AbortSignal) => Promise<void>;
/** Two hours. What comes after is not heard, and the source is marked as cut off. */
const LONGEST = 7200;
/** Real speech scored 0.8 or more, and speech in a language the model does not know about 0.5. */
const SURE = 0.7;

const localListener: Listener = (file, report, signal) =>
  new Promise((resolve, reject) => {
    const sound = spawn("ffmpeg", ["-nostdin", "-v", "error", ...from(file), "-map", "0:a:0", "-t", String(LONGEST), "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"], env: toolEnv() });
    const model = spawn(python, ["-I", path.join(ROOT, "scripts/listen.py"), speechHome()], { stdio: ["pipe", "pipe", "ignore"], env: toolEnv() });
    let done = false;
    const stop = () => {
      sound.kill();
      model.kill();
    };
    const fail = () => {
      stop();
      reject(signal.reason ?? new Error("Speech model failed"));
    };
    signal.addEventListener("abort", fail, { once: true });
    sound.on("error", fail);
    model.on("error", fail);
    model.stdin.on("error", fail);
    sound.stdout.pipe(model.stdin);
    createInterface({ input: model.stdout }).on("line", (line) => {
      try {
        const said = JSON.parse(line) as { segments?: Heard[]; heard: number; done?: true };
        done ||= !!said.done;
        report(said.segments ?? [], said.heard);
      } catch {
        fail();
      }
    });
    model.on("close", (code) => {
      signal.removeEventListener("abort", fail);
      if (code === 0 && done) resolve();
      else fail();
    });
  });
let customListener: Listener | null = null;
/** Tests swap the speech model out here. */
export const setListener = (l: Listener | null) => void (customListener = l);

const probe = async (file: string, ...what: string[]) => (await run("ffprobe", ["-v", "error", ...from(file), ...what, "-of", "csv=p=0"], { env: toolEnv(), timeout: 15 * SECOND })).stdout.trim();
/** Seconds of sound in a file, or null when it has none. */
async function soundLength(file: string): Promise<number | null> {
  if (!(await probe(file, "-select_streams", "a", "-show_entries", "stream=index"))) return null;
  return Number(await probe(file, "-show_entries", "format=duration")) || 0;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

class Transcript {
  heard: Heard[] = [];
  seconds = 0;
  length = 0;

  /** Unclear words are marked, not guessed at: a wrong word would look like a quote. */
  part(name: string, whole: boolean): { part?: Part; missing: Missing[] } {
    const long = (list: Heard[]) => list.reduce((n, h) => n + h.end - h.start, 0);
    const clear = this.heard.filter((h) => h.sure >= SURE);
    if (!this.heard.length) return { missing: whole ? [{ reason: "no_speech" }] : [] };
    if (long(clear) < long(this.heard) / 2) return { missing: [{ reason: "speech_unclear" }] };
    const lines = this.heard.map((h) => (h.sure >= SURE ? h : { ...h, text: "[unclear]." })).filter((h, i, all) => i === 0 || h.text !== "[unclear]." || all[i - 1].text !== h.text);
    const cut = !whole || this.length > LONGEST;
    return {
      missing: [],
      part: {
        kind: "transcript",
        title: `Automatic transcript${cut ? `, first ${clock(this.seconds)}${this.length ? ` of ${clock(this.length)}` : ""}` : ""} · ${name}`,
        tool: "local speech",
        truncated: cut || clear.length < this.heard.length,
        segments: lines.map((h) => ({ text: h.text, startSeconds: h.start, endSeconds: h.end })),
      },
    };
  }
}

async function hear(file: string, name: string, kind: "audio" | "video", progress: Transcript): Promise<Reading> {
  const lack = lacking("speech");
  if (lack) return { parts: [], missing: [lack] };
  let length: number | null;
  try {
    length = await soundLength(file);
  } catch {
    return { parts: [], missing: [{ reason: "media_unreadable" }] };
  }
  if (length === null) return { parts: [], missing: kind === "audio" ? [{ reason: "no_speech" }] : [] };
  progress.length = length;
  return listening(async () => {
    let whole = true;
    try {
      await (customListener ?? localListener)(file, (heard, seconds) => {
        progress.heard.push(...heard);
        progress.seconds = seconds;
      }, AbortSignal.timeout(900 * SECOND));
    } catch {
      whole = false;
    }
    const { part, missing } = progress.part(name, whole);
    // What was heard before it failed still counts.
    return { parts: part ? [part] : [], missing: whole || part ? missing : [{ reason: "speech_failed" }] };
  });
}

async function readMedia(file: string, kind: MediaKind, name: string, progress = new Transcript(), tables = false): Promise<Reading> {
  const [seen, heard] = await Promise.all([
    kind === "audio" ? { parts: [], missing: [] } : look(file, kind, name, tables),
    kind === "audio" || kind === "video" ? hear(file, name, kind, progress) : { parts: [], missing: [] },
  ]);
  const parts = [...heard.parts, ...seen.parts];
  // A talk without a word on screen, or a silent screen recording, is not missing anything.
  const missing = [...heard.missing, ...seen.missing].filter((m, i, all) => (!parts.length || !["nothing_to_read", "no_speech"].includes(m.reason)) && all.findIndex((o) => o.reason === m.reason) === i);
  return { parts, missing };
}

// ------------------------------------------------------------------------------------------- from a public address

const fileName = (url: string) => {
  const last = URL.parse(url)?.pathname.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(last).slice(0, 120) || "file";
  } catch {
    return last.slice(0, 120);
  }
};

export interface MediaResponse {
  status: number;
  location?: string;
  /** No reading: the address turned out to be a page or another kind of file. */
  body: { reading?: Reading };
}

/** Downloads one file and reads it here. Redirects are returned, so the caller can check and count each one. */
export const fetchMedia = (url: string): Promise<MediaResponse> => twice(() => fetchOnce(url));

async function fetchOnce(url: string): Promise<MediaResponse> {
  if (!canReadDirectly(url)) throw new Error("Direct read is not allowed for this address");
  const dir = await mkdtemp(path.join(tmpdir(), "ql-media-"));
  try {
    const got = await new Promise<MediaResponse | { kind: MediaKind; file: string }>((resolve, reject) => {
      const req = get(url, { lookup: publicLookup, signal: AbortSignal.timeout(120 * SECOND), headers: { "User-Agent": "QuackLens/1.0", Accept: "*/*" } }, (res) => {
        const status = res.statusCode ?? 0;
        const end = (answer: MediaResponse) => {
          res.destroy();
          resolve(answer);
        };
        if (status >= 300 && status < 400 && res.headers.location) {
          const location = redirectTarget(res.headers.location, url);
          return location ? end({ status, location, body: {} }) : reject(new Error("Broken redirect"));
        }
        if (status !== 200) return end({ status: status < 400 ? 502 : status, body: {} });
        const kind = mediaKindOfUrl(url, String(res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase());
        if (!kind) return end({ status, body: {} });
        // Nothing is downloaded that could not be read afterwards.
        const lack = lacking(kind === "audio" ? "speech" : kind === "pdf" ? "pdf" : "pictures");
        if (lack && (kind !== "video" || lacking("speech"))) return end({ status, body: { reading: { parts: [], missing: [lack] } } });
        const large = () => end({ status, body: { reading: { parts: [], missing: [{ reason: "file_too_large" }] } } });
        if (Number(res.headers["content-length"]) > KINDS[kind].most) return large();
        // Only the type goes into the name. The rest of the address is the site's text.
        const suffix = fileName(url).match(KINDS[kind].files)?.[0].toLowerCase() ?? { image: ".webp", pdf: ".pdf", audio: ".mp3", video: ".mp4" }[kind];
        const file = path.join(dir, "file" + suffix);
        const out = createWriteStream(file);
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > KINDS[kind].most) {
            out.destroy();
            large();
          }
        });
        res.on("error", reject);
        res.on("aborted", () => reject(Object.assign(new Error("Download broke off"), { code: "ECONNRESET" })));
        out.on("error", reject);
        out.on("finish", () => resolve({ kind, file }));
        res.pipe(out);
      });
      req.on("error", reject);
    });
    if ("status" in got) return got;
    return { status: 200, body: { reading: await readMedia(got.file, got.kind, fileName(url)) } };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------------------------------- from a file on this machine

/** The only folders an agent may read files from. Something it reads could tell it to ask for a private one. */
export function mediaFolders(): string[] {
  const named = (process.env.QUACK_MEDIA_DIRS ?? "").split(path.delimiter).map((d) => d.trim()).filter(Boolean);
  return named.length ? named.map((d) => path.resolve(d.replace(/^~(?=$|\/)/, homedir()))) : [path.join(ROOT, "media")];
}

class FileError extends Error {
  constructor(readonly missing: Missing) {
    super(missing.reason);
  }
}
async function allowedFile(asked: unknown): Promise<{ file: string; kind: MediaKind; key: string }> {
  if (typeof asked !== "string" || !asked.trim() || asked.length > 2048) throw Object.assign(new Error("file input needs a path"), { status: 400 });
  const folders = mediaFolders();
  const wanted = path.resolve(folders[0], asked.trim().replace(/^~(?=$|\/)/, homedir()));
  const inside = (file: string, folder: string) => file.startsWith(folder + path.sep);
  const refused = () => Object.assign(new Error(`This file is outside the folders QuackLens may read: ${folders.join(", ")}. Move it there, or have its folder added to QUACK_MEDIA_DIRS.`), { status: 400 });
  // Said before looking, so an answer never tells whether a file elsewhere exists.
  if (!folders.some((f) => inside(wanted, f))) throw refused();
  const real = await realpath(wanted).catch(() => null);
  if (!real) throw new FileError({ reason: "file_missing" });
  const roots = await Promise.all(folders.map((f) => realpath(f).catch(() => f)));
  if (!roots.some((f) => inside(real, f))) throw refused(); // a link out of the folder
  const kind = mediaKind(real);
  const info = await stat(real);
  if (!kind || !info.isFile()) throw new FileError({ reason: "file_unsupported" });
  if (info.size > KINDS[kind].most) throw new FileError({ reason: "file_too_large" });
  return { file: real, kind, key: hash(JSON.stringify([real, info.size, info.mtimeMs, mediaReaders()])) };
}

interface Job {
  progress: Transcript;
  reading: Promise<Reading>;
}
/** Listening goes on after a request ends, and the next request for the same file picks it up. */
const jobs = new Map<string, Job>();
function jobFor(key: string, start: (progress: Transcript) => Promise<Reading>): Job {
  const known = jobs.get(key);
  if (known) return known;
  const progress = new Transcript();
  const job = { progress, reading: start(progress) };
  job.reading.then((r) => r.missing.some((m) => m.reason === "speech_failed") && jobs.delete(key), () => jobs.delete(key));
  jobs.set(key, job);
  if (jobs.size > 20) jobs.delete(jobs.keys().next().value!);
  return job;
}

type Body = Record<string, any>;
/** Turns every file input into uploads before research sees it. A file that cannot be read leaves a gap, and the rest goes on. */
export async function withFiles<T extends { status: string; gaps: Gap[] }>(request: unknown, research: (body: unknown) => Promise<T>): Promise<T> {
  const body = request as Body;
  const isFile = (i: unknown) => (i as Body)?.kind === "file";
  if (!Array.isArray(body?.inputs) || body.inputs.length > 20 || !body.inputs.some(isFile)) return research(request);
  const gaps: Gap[] = [];
  const limit = typeof body.budget?.deadlineMs === "number" ? body.budget.deadlineMs : 30 * SECOND;
  const started = Date.now();
  await mkdir(path.join(ROOT, "media"), { recursive: true }).catch(() => {});
  const inputs = await Promise.all(
    body.inputs.map(async (input: Body) => {
      if (!isFile(input)) return [input];
      let url = typeof input.url === "string" ? input.url : "";
      try {
        const { file, kind, key } = await allowedFile(input.path);
        const name = path.basename(file).slice(0, 120);
        // A name that can never be looked up on the web stands for this machine.
        url ||= `https://this-computer.local/${encodeURIComponent(name)}`;
        const tables = input.tables === true;
        const { reading, progress } = jobFor(`${key}${tables}`, (p) => readMedia(file, kind, name, p, tables));
        let timer: NodeJS.Timeout;
        const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), Math.max(0, limit - 4 * SECOND))));
        let read = await Promise.race([reading, late]).finally(() => clearTimeout(timer));
        if (!read) {
          const { part } = progress.part(name, false);
          read = { parts: part ? [part] : [], missing: [{ reason: "still_reading" }] };
        }
        gaps.push(...read.missing.map((m) => ({ url, ...m })));
        const { publishedAt, language, version } = input;
        return read.parts.map((p) => ({ ...p, url, ...(input.title ? { title: `${p.title!.split(" · ")[0]} · ${input.title}` } : {}), ...(publishedAt ? { publishedAt } : {}), ...(language ? { language } : {}), ...(version ? { version } : {}) }));
      } catch (err) {
        if (!(err instanceof FileError)) throw err;
        gaps.push({ url: url || `https://this-computer.local/${encodeURIComponent(path.basename(String(input.path)).slice(0, 120))}`, ...err.missing });
        return [];
      }
    }),
  );
  const ready = inputs.flat();
  const map = await research({
    ...body,
    inputs: ready,
    // Without this, a file that could not be read would turn the request into a web search.
    scope: body.scope ?? "inputs",
    budget: { ...body.budget, deadlineMs: Math.max(4 * SECOND, limit - (Date.now() - started)) },
  });
  if (!gaps.length) return map;
  return { ...map, ...(ready.length || map.status !== "not_found" ? {} : { status: "blocked" }), gaps: [...map.gaps, ...gaps] };
}
