import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { goes, keep, parse, siteOf } from "../site/cookies.js";
import { login, look } from "../site/trips.js";

const FROM = "https://shop.example.com/account/login";
const refused = (line, why, from = FROM) => assert.match(keep(line, from).no ?? "", why, line);
const trips = (line, from = FROM) => look(line, from).trips.filter((t) => t.yes).map((t) => t.id).join(" ");
const bin = fileURLToPath(new URL("../bin/tagalong.mjs", import.meta.url));
const run = (...args) => new Promise((done) => {
  const p = spawn(process.execPath, [bin, ...args]);
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.stderr.on("data", (d) => { out += d; });
  p.on("close", (code) => done({ code, out }));
});

test("the end of a name that many share", () => {
  for (const [host, site] of [["a.b.example.co.uk", "example.co.uk"], ["me.github.io", "me.github.io"], ["x.city.kawasaki.jp", "city.kawasaki.jp"], ["10.0.0.1", "10.0.0.1"], ["localhost", "localhost"]]) assert.equal(siteOf(host), site);
});

test("reading a line", () => {
  assert.deepEqual(parse("Set-Cookie: a=b=c; Path=/ ; secure").attributes.map((a) => [a.name, a.value]), [["Path", "/"], ["secure", ""]]);
  assert.equal(parse("a=b=c").value, "b=c");
  const c = keep("a=1; Path=/x; Path=/y; Domain=.EXAMPLE.com", FROM).cookie;
  assert.deepEqual([c.path, c.host, c.wide], ["/y", "example.com", true]);
  assert.equal(keep("a=1", FROM).cookie.path, "/account");
  assert.equal(keep("a=1; Path=x", "https://e.com/").cookie.path, "/");
});

test("lines that the browser throws away", () => {
  refused("a=1; SameSite=None", /needs Secure/);
  refused("a=1; Secure", /without https/, "http://e.com/");
  refused("a=1; Domain=other.com", /may not set/);
  refused("a=1; Domain=com", /shared/);
  refused("a=1; Domain=github.io", /shared/, "https://me.github.io/");
  refused("__Host-a=1; Secure", /Path=\//);
  refused("__Host-a=1; Secure; Path=/; Domain=shop.example.com", /Domain/);
  refused("__secure-a=1", /needs Secure/);
  refused("__Http-a=1; Secure", /HttpOnly/);
  refused("a=1; Max-Age=0", /run out/);
  refused(`a=${"x".repeat(4096)}`, /4,096/);
  refused("", /no name/);
});

test("where it goes", () => {
  assert.equal(trips("s=1"), "plain link script");
  assert.equal(trips("s=1; Domain=example.com; Path=/; HttpOnly; SameSite=Lax"), "pages plain sister link");
  assert.equal(trips("s=1; Path=/; Secure; SameSite=None"), "pages link form part script");
  assert.equal(trips("s=1; Path=/; Secure; HttpOnly; SameSite=Strict"), "pages");
  assert.equal(trips("__Host-s=1; Path=/; Secure; HttpOnly; SameSite=Lax"), "pages link");
  assert.equal(trips("s=1; Path=/; Secure; HttpOnly; SameSite=None; Partitioned"), "pages link form");
});

test("a subdomain is the same site, http is not", () => {
  const c = keep("s=1; Domain=example.com; Path=/; SameSite=Strict", FROM).cookie;
  assert.ok(goes(c, { to: FROM, how: "part", from: "https://blog.example.com/" }).yes);
  assert.ok(!goes(c, { to: FROM, how: "link", from: "http://blog.example.com/" }).yes);
});

test("without SameSite: two minutes in Chrome", () => {
  const c = keep("s=1; Path=/", FROM).cookie, ask = { to: FROM, how: "post", from: "https://other.test/" };
  assert.ok(!goes(c, ask).yes);
  assert.ok(goes(c, { ...ask, fresh: true }).yes);
});

test("where Firefox is different", () => {
  const go = (line, ask) => goes(keep(line, FROM, "firefox").cookie, { to: FROM, from: "https://other.test/", ...ask }, "firefox").yes;
  assert.ok(go("s=1; Path=/", { how: "post" }));
  assert.ok(!go("s=1; Path=/; Secure; SameSite=None", { how: "part" }));
  assert.ok(go("s=1; Path=/; SameSite=Strict", { how: "link", from: "http://blog.example.com/" }));
  assert.ok(keep("s=1; Partitioned", FROM).no && keep("s=1; Partitioned", FROM, "firefox").cookie);
});

test("the line for a login", () => {
  const line = login(keep("__Secure-sid=1; Secure; Domain=example.com; Max-Age=60", FROM).cookie);
  assert.equal(line, "__Host-sid=1; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=60");
  assert.ok(keep(line, FROM).cookie);
});

test("the command line opens an address", async () => {
  const server = createServer((q, r) => {
    if (q.url === "/") r.writeHead(302, { location: "/in", "set-cookie": "first=SECRETVALUE" }).end();
    else r.writeHead(200, { "set-cookie": ["b=1; SameSite=None", "c=2; Path=/"] }).end("x");
  });
  await new Promise((ok) => { server.listen(0, "127.0.0.1", ok); });
  const at = `http://127.0.0.1:${server.address().port}/`;
  try {
    const r = await run(at, "--json");
    assert.equal(r.code, 1, r.out);
    assert.deepEqual(JSON.parse(r.out).map((x) => x.name).slice(0, 2), ["first", "b"]);
    assert.ok(!(await run(at)).out.includes("SECRETVALUE"));
  } finally { server.close(); }
  assert.equal((await run("https://shop.example.com/", "__Host-s=1; Path=/; Secure")).code, 0);
  assert.equal((await run("ftp://x/")).code, 2);
  assert.equal((await run()).code, 2);
});
