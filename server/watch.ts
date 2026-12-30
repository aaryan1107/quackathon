import { inspect, open } from "./engine.js";

// Compare by heading and occurrence so a paragraph inserted in one section
// doesn't report a change to every following section.
export async function watch(before: string, after: string) {
  async function snapshot(url: string) {
    const page = await inspect({ url, all: true });
    if (page.status !== "ok") throw Error("Cannot compare unavailable pages");
    const entries = new Map<string, { slice_id: string; content: string }>();
    const counts = new Map<string, number>();
    for (const item of page.outline) {
      if (item.kind === "video") continue;
      const label = item.kind + " " + item.title;
      const n = counts.get(label) ?? 0;
      counts.set(label, n + 1);
      const { slice_id, content } = await open({ url, slice_id: item.slice_id });
      entries.set(label + " " + n, { slice_id, content });
    }
    return entries;
  }
  const a = await snapshot(before),
    b = await snapshot(after);
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((k) => a.get(k)?.slice_id !== b.get(k)?.slice_id)
    .map((k) => ({ before: a.get(k) ?? null, after: b.get(k) ?? null }));
}
