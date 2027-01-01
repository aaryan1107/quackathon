import test from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Result, questionHint } from "../src/Research.js";

function render(candidates: string[], near: string[], answer?: string) {
  const map = {
    trace: "sample", status: candidates.length ? "found" : "not_found",
    questions: [{ id: "q1", text: "How much?", candidates, near, answer }],
    sources: [{ id: "s1", url: "https://example.org", kind: "markdown", via: "upload" }],
    evidence: ["a", "b", "c"].map((id) => ({ id, snapshot: "s1", quote: "Quote " + id })),
    usage: { sourceTokens: 100, mapTokens: 90, outboundAttempts: 0, elapsedMs: 1 },
    omitted: {}, gaps: [],
  } as unknown as ComponentProps<typeof Result>["map"];
  return renderToStaticMarkup(createElement(Result, { map, project: "sample", busy: false, onMore: () => {} }));
}

test("unanswered questions offer bounded review without claiming an answer", () => {
  const html = render([], ["a", "b", "c"]);
  assert.match(html, /Review first two/);
  assert.match(html, /unconfirmed/i);
  assert.match(html, /Quote c/);
  assert.doesNotMatch(html, /Opening the passage/);
  assert.doesNotMatch(render([], ["a"]), /Review first two/);
  assert.doesNotMatch(render([], ["a", "a"]), /Review first two/);
});

test("a supplied candidate stays distinct from related or unchecked evidence", () => {
  const html = render(["a"], ["a", "b", "c"]);
  assert.equal(html.match(/<mark>Quote a<\/mark>/g)?.length, 1);
  assert.doesNotMatch(html, /Review first two/);
  assert.match(html, /unconfirmed/i);
  assert.match(render(["b"], [], "unchecked_candidate"), /unchecked/i);
});

test("question hints count nonblank questions but identify the original long line", () => {
  assert.equal(questionHint("  " + "x".repeat(300) + "  "), "");
  assert.equal(questionHint("a\n\nb\n\nc\nd\ne\nf\ng\nh"), "");
  assert.match(questionHint("a\n\n" + "x".repeat(301)), /Line 3.*301.*300/);
  assert.match(questionHint(Array(9).fill("What?").join("\n")), /9 questions.*8/);
});
