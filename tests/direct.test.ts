import test from "node:test";
import assert from "node:assert/strict";
import { canReadDirectly, fetchDirect, isPublicAddress, publicLookup, redirectTarget, requirePublic } from "../server/direct.js";
import { CallError } from "../server/produck.js";

test("direct reads only reach public HTTPS addresses, by name and by resolved address", async () => {
  for (const url of [
    "http://example.org/", "https://localhost/", "https://127.0.0.1/", "https://2130706433/", "https://[::1]/", "https://169.254.169.254/latest",
    "https://[::ffff:10.0.0.1]/", "https://printer.local/", "https://intranet/", "https://example.org:8443/", "https://user@example.org/", "file:///etc/passwd",
  ]) {
    assert.equal(canReadDirectly(url), false, url);
    await assert.rejects(fetchDirect(url));
  }
  assert(canReadDirectly("https://example.org/a?b=1"));
  for (const a of ["10.1.1.1", "192.168.0.1", "100.64.0.1", "::1", "fd00::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::"]) assert(!isPublicAddress(a), a);
  assert(isPublicAddress("1.1.1.1") && isPublicAddress("2606:4700::1111"));
  // A public-looking name that resolves to this machine is refused when the socket opens.
  const error = await new Promise<Error | null>((resolve) => publicLookup("localhost", {}, (e) => resolve(e)));
  assert.match(String(error), /Not a public address/);
});

test("a broken redirect is an error, not a crash, and private names are refused for good", async () => {
  assert.equal(redirectTarget("http://[", "https://example.org/a"), null);
  assert.equal(redirectTarget("/b", "https://example.org/a"), "https://example.org/b");
  const refused = (e: any) => e instanceof CallError && e.scope === "local" && e.kind === "private_address";
  await assert.rejects(requirePublic("https://10.0.0.5/private"), refused);
  const error = await new Promise<Error | null>((resolve) => publicLookup("localhost", {}, (e) => resolve(e)));
  assert(refused(error));
});
