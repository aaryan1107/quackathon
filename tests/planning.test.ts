import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { planSchema, fallback, fuse, propose } from "../server/planning.js";
test("planner cannot grant calls or add executable fields", () => {
  const p = fallback("Who founded Microsoft?", 0);
  assert.equal(p.calls, 0);
  assert(!planSchema.safeParse({ ...p, url: "http://example.com" }).success);
  assert(!planSchema.safeParse({ ...p, calls: 3 }).success);
  assert(!planSchema.safeParse({ ...p, provider: "shell" }).success);
});
test("fusion promotes agreement", () => assert.equal(fuse([0, 1, 2], [2, 1, 0], [1, 2, 0])[0], 1));
test("the planner sees the caller's questions, so its order can name them", async (t) => {
  let sent: any;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      sent = JSON.parse(raw);
      const plan = { ...fallback("x", 1), questions: ["Who designed Lake Bridge?", "Who founded Lake Mill?"] };
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ message: { content: JSON.stringify(plan) }, prompt_eval_count: 1, eval_count: 1 }));
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const before = process.env.QUACK_MODEL_PORT;
  process.env.QUACK_MODEL_PORT = String((server.address() as AddressInfo).port);
  t.after(() => {
    server.close();
    if (before === undefined) delete process.env.QUACK_MODEL_PORT;
    else process.env.QUACK_MODEL_PORT = before;
  });
  const asked = ["Who founded Lake Mill?", "Who designed Lake Bridge?"];
  const plan = await propose(asked.join(" "), ["Lake Mill is a mill."], AbortSignal.timeout(5000), () => {}, asked);
  assert.deepEqual(JSON.parse(sent.messages[1].content).questions, asked);
  assert.match(sent.messages[0].content, /word for word/);
  assert.deepEqual(plan.questions, [asked[1], asked[0]]);
});
