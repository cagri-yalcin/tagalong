// Where a browser takes a cookie. Written after RFC 6265bis and Chromium, and compared with real browsers in bench/.
import { suffix } from "./suffixes.js";

const LIMIT = 4096, ATTRIBUTE = 1024;
const isIP = (h) => /^\d+(\.\d+){3}$/.test(h) || h.includes(":");

/** example.co.uk for a.example.co.uk; the host itself if there is nothing above it. */
export function siteOf(host) {
  if (isIP(host)) return host;
  const s = suffix(host);
  if (s === host) return host;
  return `${host.slice(0, -s.length - 1).split(".").at(-1)}.${s}`;
}
const site = (url) => `${url.protocol}//${siteOf(url.hostname)}`;

/** The parts of a Set-Cookie line, nothing judged yet. */
export function parse(line) {
  const text = line.replace(/^\s*set-cookie\s*:/i, "");
  const [pair, ...rest] = text.split(";");
  const eq = pair.indexOf("=");
  const c = { name: (eq < 0 ? "" : pair.slice(0, eq)).trim(), value: pair.slice(eq + 1).trim(), attributes: [] };
  for (const part of rest) {
    const at = part.indexOf("=");
    const name = (at < 0 ? part : part.slice(0, at)).trim(), value = at < 0 ? "" : part.slice(at + 1).trim();
    if (!name && !value) continue;
    c.attributes.push({ name, value, long: new TextEncoder().encode(value).length > ATTRIBUTE });
  }
  return c;
}

const KNOWN = ["domain", "path", "secure", "httponly", "samesite", "partitioned", "max-age", "expires", "priority"];

/** What the browser keeps of this line when the page at `from` sends it: { cookie } or { no: why }. */
export function keep(line, from, browser = "chromium") {
  const url = new URL(from), p = parse(line), host = url.hostname, secure = url.protocol === "https:";
  const no = (why) => ({ no: why });
  if (/[\0-\x08\x0a-\x1f\x7f]/.test(line)) return no("There is a control character in it.");
  if (!p.name && !p.value) return no("It has no name and no value.");
  if (new TextEncoder().encode(p.name + p.value).length > LIMIT) return no("The name and the value are longer than 4,096 bytes together.");
  const last = {};
  for (const a of p.attributes) if (!a.long) last[a.name.toLowerCase()] = a.value;
  const has = (k) => k in last;
  const c = { name: p.name, value: p.value, secure: has("secure"), httpOnly: has("httponly"), partitioned: has("partitioned"), notes: [] };
  for (const a of p.attributes) if (!KNOWN.includes(a.name.toLowerCase())) c.notes.push(`“${a.name}” is not something that browsers know.`);

  const wanted = (last.domain ?? "").toLowerCase().replace(/^\./, "");
  c.host = host;
  c.wide = false;
  if (wanted) {
    if (!isIP(host) && suffix(wanted) === wanted) {
      if (wanted !== host) return no(`${wanted} is shared by many owners, like .com. A cookie for all of it is refused.`);
    } else if (wanted === host) c.wide = !isIP(host);
    else if (!isIP(host) && host.endsWith(`.${wanted}`)) { c.host = wanted; c.wide = true; }
    else return no(`${host} may not set a cookie for ${wanted}.`);
  }
  const folder = url.pathname.slice(0, url.pathname.lastIndexOf("/")) || "/";
  c.ownPath = last.path?.[0] === "/";
  c.path = c.ownPath ? last.path : folder;
  if (last.path && !c.ownPath) c.notes.push(`Path has to start with a “/”. “${last.path}” counts as if it was not there.`);

  const same = (last.samesite ?? "").toLowerCase();
  c.sameSite = ["strict", "lax", "none"].includes(same) ? same : "unset";
  if (has("samesite") && c.sameSite === "unset") c.notes.push(`“${last.samesite}” is not one of Strict, Lax and None, so it counts as if there was no SameSite.`);

  if (c.secure && !secure) return no("A page without https cannot set a cookie that is Secure.");
  if (c.sameSite === "none" && !c.secure) return no("SameSite=None needs Secure too.");
  if (c.partitioned && !c.secure) {
    if (browser !== "firefox") return no("Partitioned needs Secure too.");
    c.partitioned = false; // Firefox passes over the word
  }
  const lower = (p.name || p.value).toLowerCase();
  const starts = (x) => lower.startsWith(x);
  if (!p.name && (starts("__secure-") || starts("__host-") || starts("__http-"))) return no("Without a name, the value may not look like a name that starts with __Host- or __Secure-.");
  if ((starts("__http-") || starts("__host-http-")) && !(c.secure && c.httpOnly)) return no(`A name that starts with ${starts("__http-") ? "__Http-" : "__Host-Http-"} needs Secure and HttpOnly.`);
  if (starts("__secure-") && !c.secure) return no("A name that starts with __Secure- needs Secure.");
  if (starts("__host-")) {
    if (!c.secure) return no("A name that starts with __Host- needs Secure.");
    if (c.wide || (wanted && !isIP(host))) return no("A name that starts with __Host- may not have a Domain.");
    if (last.path !== "/") return no("A name that starts with __Host- needs Path=/.");
  }
  const seconds = /^-?\d+$/.test(last["max-age"] ?? "") ? Number(last["max-age"]) : null;
  c.expires = null;
  if (seconds !== null) c.expires = seconds;
  else if (has("expires")) { const t = Date.parse(last.expires); if (!Number.isNaN(t)) c.expires = Math.round((t - Date.now()) / 1000); }
  if (c.expires !== null && c.expires <= 0) return no("It has already run out. This is how a cookie is deleted.");
  c.setBy = url;
  return { cookie: c };
}

const underPath = (path, want) => path === want || (path.startsWith(want) && (want.endsWith("/") || path[want.length] === "/"));

/**
 * Does the cookie go along with this request? { yes } or { no: why }.
 * how: "open" (typed in, or a bookmark), "link", "post" (a form), "part" (picture, script, fetch), "frame", "script" (document.cookie)
 * from: the page that makes the request. browser: "chromium" or "firefox". fresh: the cookie was set less than two minutes ago.
 */
export function goes(c, { to, how = "open", from = null, fresh = false }, browser = "chromium") {
  const url = new URL(to), page = from && new URL(from);
  const no = (key, why) => ({ yes: false, key, why });
  if (c.wide ? url.hostname !== c.host && !url.hostname.endsWith(`.${c.host}`) : url.hostname !== c.host) return no("host", c.wide ? `only ${c.host} and what is under it` : `only ${c.host} itself`);
  if (!underPath(url.pathname, c.path)) return no("path", `only addresses under ${c.path}`);
  if (c.secure && url.protocol !== "https:") return no("secure", "it is Secure, so never without https");
  if (how === "script" && c.httpOnly) return no("httponly", "it is HttpOnly, so scripts cannot read it");
  if (how === "open" || how === "script" || !page) return { yes: true };
  // For Chromium http and https are two websites, for Firefox they are one.
  const foreign = browser === "firefox" ? siteOf(page.hostname) !== siteOf(url.hostname) : site(page) !== site(url);
  if (!foreign) return { yes: true };
  const top = how === "link" || how === "post";
  if (c.partitioned && !top) return no("partitioned", "it is Partitioned, so only inside your own pages");
  if (browser === "firefox" && !top) return no("apart", "Firefox keeps the cookies of each website apart");
  if (c.sameSite === "none") return { yes: true };
  if (c.sameSite === "strict") return no("strict", "SameSite=Strict");
  if (c.sameSite === "unset" && browser === "firefox") return { yes: true, key: "unset" };
  if (how === "link") return { yes: true };
  if (how === "post" && c.sameSite === "unset" && fresh) return { yes: true, key: "fresh" };
  return no("lax", c.sameSite === "lax" ? "SameSite=Lax" : "without SameSite it counts as Lax");
}
