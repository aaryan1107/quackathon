// How often a fact in a picture, a scan or a video is answered right, left open or answered wrong, on this machine.
// Every file is made here with known facts and read through the research function. No network, no model.
// Run: node --import tsx bench/media/trial.ts [files of each kind] [seed]
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withFiles } from "../../server/media.js";
import { research } from "../../server/research.js";
import { scannedPdf, typedPdf } from "./files.js";

const each = Number(process.argv[2] ?? 10);
let seed = Number(process.argv[3] ?? 1);
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const between = (low: number, high: number) => Math.floor(low + random() * (high - low));

const dir = mkdtempSync(join(tmpdir(), "ql-trial-"));
const media = join(dir, "media");
mkdirSync(media);
console.log(`The files stay in ${dir}`);
Object.assign(process.env, { QUACK_CACHE_DIR: join(dir, "cache"), QUACK_MEDIA_DIRS: media, QUACK_SEMANTIC: "off", QUACK_READER: "off", QUACK_PRODUCK_APPS: "off" });

const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { cwd: media });
function draw(name: string, lines: string[], width: number): string {
  const type = name.endsWith("jpg") ? "-jpeg" : "-png";
  writeFileSync(join(media, name), execFileSync("pdftoppm", [type, "-scale-to-x", `${width}`, "-scale-to-y", "-1", "-singlefile", "-"], { input: typedPdf(...lines), maxBuffer: 1e8 }));
  return name;
}

/** Each makes one file that shows these lines and returns its name. */
const kinds: Record<string, (n: number, lines: string[]) => string> = {
  "clear picture": (n, lines) => {
    const type = ["png", "jpg", "bmp", "gif", "tiff"][n % 5];
    const width = between(900, 2000);
    if (type === "png" || type === "jpg") return draw(`clear${n}.${type}`, lines, width);
    ffmpeg("-i", draw(`clear${n}.png`, lines, width), `clear${n}.${type}`);
    return `clear${n}.${type}`;
  },
  "small picture": (n, lines) => draw(`small${n}.png`, lines, between(330, 460)),
  "blurred picture": (n, lines) => {
    ffmpeg("-i", draw(`sharp${n}.png`, lines, 640), "-vf", `gblur=sigma=${(1.6 + random()).toFixed(1)}`, `blur${n}.png`);
    return `blur${n}.png`;
  },
  "heavily compressed picture": (n, lines) => {
    ffmpeg("-i", draw(`full${n}.png`, lines, between(420, 560)), "-q:v", "31", `packed${n}.jpg`);
    return `packed${n}.jpg`;
  },
  "scanned PDF": (n, lines) => {
    writeFileSync(join(media, `scan${n}.pdf`), scannedPdf(readFileSync(join(media, draw(`page${n}.jpg`, lines, 1280))), 1280, 720));
    return `scan${n}.pdf`;
  },
  "typed PDF": (n, lines) => {
    writeFileSync(join(media, `typed${n}.pdf`), typedPdf(...lines));
    return `typed${n}.pdf`;
  },
  "text shown in a video": (n, lines) => {
    const slides = lines.flatMap((line, i) => ["-loop", "1", "-t", "4", "-i", draw(`slide${n}-${i}.png`, [line], 1280)]);
    const joined = `${lines.map((_, i) => `[${i}]`).join("")}concat=n=${lines.length}:v=1[v]`;
    ffmpeg(...slides, "-filter_complex", joined, "-map", "[v]", "-r", "5", "-pix_fmt", "yuv420p", "-c:v", "mpeg4", "-q:v", "4", `video${n}.mp4`);
    return `video${n}.mp4`;
  },
};

const empty = () => ({ files: 0, questions: 0, right: 0, leftOpen: 0, wrong: 0, notInFile: 0, rightlyLeftOpen: 0 });
const total = empty();
const table: Record<string, ReturnType<typeof empty>> = {};
for (const [kind, make] of Object.entries(kinds)) {
  const count = (table[kind] = empty());
  for (let n = 0; n < each; n++) {
    const facts = [`${between(11, 9999)}`, `$${(random() * 200).toFixed(2)}`, `${between(11, 99)}`];
    const file = make(n, [`The export limit is ${facts[0]} files.`, `A seat costs ${facts[1]} per month.`, `The free trial lasts ${facts[2]} days.`]);
    // The last question has no answer in the file.
    const questions = ["What is the export limit?", "What does a seat cost?", "How long does the free trial last?", "What is the storage limit?"];
    const map = await withFiles({ query: "Plan details", questions, inputs: [{ kind: "file", path: file }], budget: { maxCalls: 0, deadlineMs: 60_000, mapTokens: 4000 } }, research);
    const answer = (i: number) => map.evidence.find((e) => e.id === map.questions[i].candidates[0])?.quote;
    count.files++;
    facts.forEach((fact, i) => {
      const quote = answer(i);
      const same = !!quote && ` ${quote} `.includes(` ${fact} `);
      count.questions++;
      count[same ? "right" : quote ? "wrong" : "leftOpen"]++;
      if (quote && !same) console.log(`${file}: ${fact} was read as: ${quote}`);
    });
    count.notInFile++;
    if (!answer(3)) count.rightlyLeftOpen++;
  }
  for (const key of Object.keys(total) as Array<keyof typeof total>) total[key] += count[key];
}
console.table({ ...table, total });
process.exit();
