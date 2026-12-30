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

test("an IPv4 site reached through NAT64 is public, and a private address inside one is not", () => {
  for (const a of ["64:ff9b::4ba:9dc0", "64:ff9b::8.8.8.8", "64:FF9B::808:808", "64:ff9b:0:0:0:0:808:808"]) assert.equal(isPublicAddress(a), true, a);
  for (const a of ["64:ff9b::7f00:1", "64:ff9b::10.0.0.1", "64:ff9b::a9fe:a9fe", "64:ff9b::192.168.1.1", "64:ff9b::", "64:ff9b::1", "64:ff9b::6440:0", "64:ff9b:1::808:808", "::ffff:8.8.8.8", "fe80::1%en0"])
    assert.equal(isPublicAddress(a), false, a);
});

test("reserved ranges and names with extra dots are refused", () => {
  for (const a of ["192.88.99.1", "64:ff9b::192.88.99.1", "3fff::1", "2001:db8::1"]) assert.equal(isPublicAddress(a), false, a);
  for (const u of ["https://localhost./", "https://localhost../", "https://printer.local../"]) assert.equal(canReadDirectly(u), false, u);
  assert.equal(canReadDirectly("https://example.org./"), true);
});
