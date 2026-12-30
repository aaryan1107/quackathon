export async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error("The QuackLens server is not answering. Start it with npm run dev:server, then try again.");
  });
  const data = await res.json().catch(() => {
    throw new Error("The QuackLens server is not answering. Start it with npm run dev:server, then try again.");
  });
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

/** Only ever link out to web pages, whatever a source claims its address is. */
export const webLink = (url: string) => (/^https?:\/\//i.test(url) ? url : undefined);
export const hostOf = (url: string) => URL.parse(url)?.hostname.replace(/^www\./, "") || url;
export const count = (n: number) => n.toLocaleString("en-US");
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
