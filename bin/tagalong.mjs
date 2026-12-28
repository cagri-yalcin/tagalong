#!/usr/bin/env node
import { parseArgs } from "node:util";
import { parse } from "../site/cookies.js";
import { login, look } from "../site/trips.js";

const HELP = `tagalong ADDRESS               where does the browser take the cookies that this address sends?
tagalong ADDRESS "a=b; …"      the same for one Set-Cookie line that this address would send

  --json     print the result as JSON
  --help     show this

The address is opened once, like a visitor without cookies does, and up to 10 redirects are followed.
Values are never printed. Exit code: 0 fine, 1 a cookie goes along without https or is refused, 2 could not run`;

const clean = (t) => t.replace(/[\p{Cc}\p{Cf}]/gu, "?");
class Stop extends Error {}

async function lines(start) {
  const out = [];
  let url = start;
  for (let i = 0; i <= 10; i++) {
    let r;
    try { r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000), headers: { "user-agent": "Mozilla/5.0 (tagalong; +https://github.com/cagri-yalcin/tagalong)" } }); } catch (e) { throw new Stop(`could not open ${url}: ${e.cause?.code ?? e.message}`); }
    for (const line of r.headers.getSetCookie()) out.push({ line, from: url });
    await r.body?.cancel();
    const next = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (!next) return out;
    url = new URL(next, url).href;
    if (!/^https?:/.test(url)) return out;
  }
  throw new Stop("more than 10 redirects");
}

try {
  const { values: o, positionals: [where, line, more] } = parseArgs({ allowPositionals: true, options: { json: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  if (o.help) console.log(HELP);
  else {
    if (!where || more !== undefined) throw new Stop("give an address. --help shows how");
    let start;
    try { start = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(where) ? where : `https://${where}`).href; } catch { throw new Stop(`“${where}” is not an address`); }
    if (!/^https?:/.test(start)) throw new Stop("only http and https addresses");
    const all = (line === undefined ? await lines(start) : [{ line, from: start }]).map((x) => ({ ...x, name: parse(x.line).name || "(no name)", ...look(x.line, x.from) }));
    if (o.json) {
      console.log(JSON.stringify(all.map((x) => ({ name: x.name, from: x.from, ...(x.no ? { refused: x.no } : { trips: Object.fromEntries(x.trips.map((t) => [t.id, t.yes])), kept: x.life, notes: x.notes }) })), null, 2));
    } else {
      if (!all.length) console.log("This address sends no cookies. Others may come from scripts, or after a login.");
      for (const x of all) {
        console.log(`\n${clean(x.name)}  (from ${clean(new URL(x.from).host)})`);
        if (x.no) { console.log(`  thrown away: ${clean(x.no)}`); continue; }
        for (const t of x.trips) console.log(`  ${t.yes ? "goes along" : "stays home"}   ${clean(t.name)}${t.also.length ? `  (${t.also.join(" ")})` : ""}`);
        for (const n of x.notes) console.log(`  note: ${clean(n)}`);
        if (line !== undefined) console.log(`\nFor a login, keep it close:\n  ${clean(login({ ...x.cookie, value: "…" }))}`);
      }
    }
    if (all.some((x) => x.no || x.trips.find((t) => t.id === "plain").yes)) process.exitCode = 1;
  }
} catch (e) {
  console.error(clean(`tagalong: ${e.message}`));
  process.exitCode = 2;
}
