import assert from "node:assert/strict";
import { it } from "node:test";
import { fromPage, ReadError } from "../server/sources.js";

const read = (html: string, url = "https://a.example/list") => fromPage({ url, html }, "direct", "2027-01-01T00:00:00.000Z");
const body = "<h1>Tools</h1><p>The first tool costs $5 per month and has a limit of 50 requests.</p>";

for (const label of ["Next Page »", "›", "Older Entries", "Go to next page", "Siguiente", "次へ"])
  it(`follows a next-page link that reads ${label}`, () => assert.equal(read(`${body}<a href="/list?page=2">${label}</a>`).next, "https://a.example/list?page=2"));
it("does not take an ordinary link for the next page", () => assert.equal(read(`${body}<a href="/b">Next steps</a><a href="/c">Next.js</a>`).next, null));

it("says a list is cut when the page counts more than it shows", () => {
  assert.equal(read(`${body}<p>Showing 1 to 25 of 312 results</p>`).partial, true);
  assert.equal(read(`${body}<p>Showing 1–12 of 12 results</p>`).partial, false);
  // The rest is one link away, so the pages are read instead.
  assert.equal(read(`${body}<p>Showing 1 to 25 of 312</p><a href="/list?page=2">Next</a>`).partial, false);
});

it("says a list is cut when it names its total or its page", () => {
  assert.equal(read(`${body}<p>Total of 731 entries : 1-50 51-100 101-150</p>`).partial, true);
  assert.equal(read(`${body}<p>Total of 40 entries : 1-40</p>`).partial, false);
  assert.equal(read(`${body}<p>Page 1 of 12</p>`).partial, true);
  assert.equal(read(`${body}<p>Page 12 of 12</p>`).partial, false);
  assert.equal(read(`${body}<p>The footer then shows page 1 of 12, as in a printed book.</p>`).partial, false);
});
it("says a page is cut when a script was to fill it in", () => {
  const script = "<script>fetch('/api/quotes').then((r) => r.json()).then((d) => d.forEach(add));</script>";
  assert.equal(read(`<h1>Quotes</h1><a href="/login">Login</a>${script}`).partial, true);
  assert.equal(read(`<h1>Status</h1><p>All systems are working today.</p>${script}`).partial, false);
  assert.equal(read("<h1>Opening hours</h1><p>Mon to Fri 9-17</p>").partial, false);
});

const reason = (html: string) => {
  try {
    read(html);
    return "read";
  } catch (e) {
    return (e as ReadError).reason;
  }
};
it("names a page that is only a block or a request for JavaScript", () => {
  assert.equal(reason("<h1>Sorry, you have been blocked</h1><p>You are unable to access a.example</p>"), "bot_check");
  assert.equal(reason("<h1>Pardon Our Interruption</h1><p>Something about your browser made us think you were a bot.</p>"), "bot_check");
  assert.equal(reason("<p>JavaScript is disabled in your browser. Please enable JavaScript to proceed.</p>"), "empty_page");
  assert.equal(reason("<h1>Setup</h1><p>To see the chart, enable JavaScript in the settings.</p>" + "<p>The plan costs $5 and allows fifty requests in an hour for each user of the account.</p>".repeat(6)), "read");
});
