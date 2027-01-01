import assert from "node:assert/strict";
import { createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { decode, twice } from "../server/direct.js";

/** A real server: what it does to each connection is listed in order. */
async function against(plan: Array<"drop" | number>) {
  let seen = 0;
  const server = createServer((req, res) => {
    const act = plan[Math.min(seen++, plan.length - 1)];
    if (act === "drop") return void req.socket.destroy();
    res.writeHead(act).end("ok");
  });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  const attempt = () =>
    new Promise<{ status: number }>((resolve, reject) =>
      get({ port: (server.address() as AddressInfo).port, agent: false }, (res) => (res.resume(), resolve({ status: res.statusCode! }))).on("error", reject));
  const result = await twice(attempt, 1).then((r) => r.status, (e) => e.code as string);
  server.close();
  return [result, seen];
}

it("tries once more after a dropped connection or an overloaded gateway", async () => {
  assert.deepEqual(await against(["drop", 200]), [200, 2]);
  assert.deepEqual(await against([503, 200]), [200, 2]);
});
it("stops after the second try, and never repeats a refusal", async () => {
  assert.deepEqual(await against(["drop"]), ["ECONNRESET", 2]);
  assert.deepEqual(await against([503]), [503, 2]);
  for (const status of [401, 403, 404, 429, 500]) assert.deepEqual(await against([status]), [status, 1]);
});
it("reads a page in the character set it names", () => {
  assert.equal(decode(Buffer.from([0x63, 0x61, 0x66, 0xe9]), "text/html; charset=ISO-8859-1"), "café");
  assert.match(decode(Buffer.concat([Buffer.from('<meta charset="shift_jis">'), Buffer.from([0x93, 0xfa])])), /日$/);
  assert.equal(decode(Buffer.from("café"), "text/html; charset=nonsense"), "café");
});
