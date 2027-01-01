import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as cheerio from "cheerio";
import { outdatedNotice, pageDates, statedVersion } from "../server/age.js";
import { Pool } from "../server/evidence.js";
import { fromPage } from "../server/sources.js";

describe("the version a page is about", () => {
  for (const [url, title, version] of [
    ["https://docs.example.com/en/3.2/topics/cache/", "Cache", "3.2"],
    ["https://docs.example.org/3.6/library/json.html", "json", "3.6"],
    ["https://example.org/docs/16/limits.html", "Limits", "16"],
    ["https://example.com/docs/4.3/components/", "Alerts", "4.3"],
    ["https://example.org/docs/latest-v18.x/api/path.html", "Path | v18.20.8 Documentation", "18.20.8"],
    ["https://example.org/docs/latest-v18.x/api/path.html", "Path", "18"],
    ["https://v1-25.docs.example.io/docs/pods/", "Pods", "1.25"],
    ["https://example.dev/packages/http/versions/0.13.0", "http", "0.13.0"],
    ["https://example.org/package/text-1.2.4.0/docs/Data.html", "Data", "1.2.4.0"],
    ["https://docs.example.io/boot/docs/2.3.0.RELEASE/reference/", "Boot", "2.3.0"],
    ["https://example.com/docs/5x/api", "API", "5"],
    ["https://example.com/manual", "JSON — Tool 3.15.3 documentation", "3.15.3"],
  ] as const) it(`${url} is ${version}`, () => assert.equal(statedVersion(url, title), version));

  for (const [url, title] of [
    ["https://example.com/blog/2024/05/post", "A post"],
    ["https://example.org/docs/chapter/3.2/", "Chapter 3.2"],
    ["https://example.org/abs/1706.03762", "A paper"],
    ["https://example.com/news", "Running Tool 3.12 in production"],
    ["https://example.com/docs/stable/", "Cache"],
  ] as const) it(`${url} states none`, () => assert.equal(statedVersion(url, title), null));
});

describe("a page that says it is out of date", () => {
  for (const text of [
    "This document is for an old version of Tool that is no longer supported. You should upgrade.",
    "These docs are old and won’t be updated. Go to [tool.dev](https://tool.dev/) for the new docs.",
    "[There's a newer version of Tool!](https://tool.example/)",
    "You are viewing documentation for an older release.",
    "For the latest version, see the current manual.",
    "You are viewing documentation for version v1.1.x. [View latest version](https://a.example/latest).",
    "You're looking at the documentation for Tool v2.\nGo to Tool v3 →",
    "RFC 2616\nDraft Standard June 1999\nObsoleted by RFC 7230, RFC 7231",
    "Release: 1.3.24 legacy version | Release Date: March 30, 2021",
  ]) it(`old version: ${text}`, () => assert.equal(outdatedNotice(text), "old_version"));
  for (const text of [
    "This package is abandoned and no longer maintained.",
    "tool 1.2\ndiscontinued\nA library for tools.",
    "Tool support has officially ended as of January 2022.",
    "DEPRECATED: this library still works, but use the other one.",
    "This project has been discontinued, and will not receive further updates.",
    "Tool.js is a legacy project in maintenance mode.",
    "This property was removed in Tool 1.9 and is available only through a plugin.",
  ]) it(`unmaintained: ${text}`, () => assert.equal(outdatedNotice(text), "unmaintained"));
  it("knows its own subject by the name in the title", () => {
    assert.equal(outdatedNotice("Warning: ToolLint has been deprecated as of 2019.", null, "ToolLint"), "unmaintained");
    assert.equal(outdatedNotice("Skip to content\nCreate Tool App is deprecated. Read more here.", null, "Getting Started | Create Tool App"), "unmaintained");
    assert.equal(outdatedNotice("Warning: ToolLint has been deprecated as of 2019.", null, "Linters for Tool"), null);
    assert.equal(outdatedNotice("Use the CSS property instead, as this attribute is deprecated.", null, "The table element"), null);
    assert.equal(outdatedNotice("For community users, you are reading an unmaintained version of the Tool documentation."), "old_version");
  });
  it("is not old because it names an older version", () => {
    assert.equal(outdatedNotice("You're viewing the documentation for Tool v3. See the docs for v2 if you have not upgraded."), null);
    assert.equal(outdatedNotice("RFC 9110\nObsoletes: 2818, 7230, 7231"), null);
  });
  it("counts the end of a version only on a page about that version", () => {
    for (const text of ["Tool 2 has reached End of Life.", "Tool 2 has reached EOL.", "Tool 2 support has ended on Dec 31, 2023."]) {
      assert.equal(outdatedNotice(text, "2"), "unmaintained");
      assert.equal(outdatedNotice(text, "2.7"), "unmaintained");
      assert.equal(outdatedNotice(`You are reading the documentation for Tool 3! ${text}`, "3"), null);
      assert.equal(outdatedNotice(`You are reading the documentation for Tool 3! ${text}`), null);
    }
    assert.equal(outdatedNotice("Support for Python 3.6 has ended. Use 3.9 or later."), null);
    assert.equal(outdatedNotice("Support for Internet Explorer has ended."), null);
  });
  for (const text of [
    "You are using an unsupported browser, upgrade to a newer version.",
    "The legacy option is deprecated. Use the new option.",
    "Releases\n24.04 LTS\nUnmaintained\n18.04 LTS",
    "Deprecated since version 3.2: this backend has some problems.",
    "This guide describes how to upgrade from an older version.",
    "Install the latest version of the tool first.",
    "This version is faster than older versions.",
    `${"The limit is 50. ".repeat(200)}This package is abandoned.`,
  ]) it(`current: ${text.slice(0, 70)}`, () => assert.equal(outdatedNotice(text), null));
});

describe("the dates of a page", () => {
  const dates = (html: string) => {
    const $ = cheerio.load(html);
    return pageDates($, $("body").text(), "2027-01-01");
  };
  it("reads the date a page prints", () => {
    assert.deepEqual(dates("<p>Last updated: March 3, 2024</p>"), { published: null, modified: "2024-03-03" });
    assert.deepEqual(dates("<p>Published on 7 June 2021</p>"), { published: "2021-06-07", modified: null });
  });
  it("keeps the day it was written apart from the day it changed", () =>
    assert.deepEqual(dates('<meta property="article:published_time" content="2019-02-01T10:00Z"><meta property="article:modified_time" content="2026-08-09">'), { published: "2019-02-01", modified: "2026-08-09" }));
  it("does not take a date from a table, or one still to come", () => {
    assert.deepEqual(dates('<table><tr><td>v27<td><time datetime="2026-10-29">Oct</time></table>'), { published: null, modified: null });
    assert.deepEqual(dates('<time datetime="2028-04-30">End of support</time>'), { published: null, modified: null });
  });
  it("calls a list of posts as new as its newest", () =>
    assert.deepEqual(dates([3, 9, 5, 1].map((d) => `<article><time datetime="2026-05-0${d}">x</time></article>`).join("")), { published: null, modified: "2026-05-09" }));
  it("says nothing when the dates printed belong to many things", () =>
    assert.deepEqual(dates("<p>A. Updated 2021-01-01</p><p>B. Updated 2022-01-01</p>"), { published: null, modified: null }));
});

it("a page revised since the cut-off is not left out because it was first written earlier", () => {
  const html = '<meta property="article:published_time" content="2019-02-01"><meta property="article:modified_time" content="2026-08-09"><h1>Limits</h1><p>The limit is 50 requests per hour.</p>';
  const doc = fromPage({ url: "https://a.example/limits", html }, "direct", "2027-01-01T00:00:00.000Z");
  const pool = new Pool([doc], { query: "limit", questions: [], version: null, publishedAfter: "2025-01-01" });
  assert.deepEqual(pool.omitted, []);
  assert.equal(pool.units.length, 1);
});
