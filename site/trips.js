// The trips that matter for one cookie, in words.
import { goes, keep, siteOf } from "./cookies.js";

const OTHER = "https://other.test/";

export function look(line, from) {
  const kept = keep(line, from), firefox = keep(line, from, "firefox");
  if (kept.no) return { no: kept.no, firefox: firefox.no ? null : "Firefox keeps it." };
  const c = kept.cookie, url = new URL(from), site = siteOf(url.hostname);
  const inside = c.path === "/" ? "/" : c.path; // an address that the path allows
  const home = `${url.protocol}//${c.host}${inside}`, https = c.secure || url.protocol === "https:" ? `https://${c.host}${inside}` : home;
  const sister = `${url.protocol}//${url.hostname === `blog.${site}` ? "news" : "blog"}.${site}${inside}`;
  const ip = site === url.hostname && !/[a-z]/i.test(site);
  const trip = (id, name, ask, yes, no) => {
    const a = goes(c, ask), late = goes(c, { ...ask, fresh: true }), f = goes(c, ask, "firefox");
    const say = a.yes ? yes : no;
    const also = [];
    if (!a.yes && late.yes) also.push("But in the first two minutes after it was set, Chrome lets it go along.");
    if (!!a.yes !== !!f.yes) also.push(f.yes ? "Firefox lets it go along, always." : "Firefox keeps it back.");
    return { id, name, yes: a.yes, why: a.why ? `${a.why[0].toUpperCase()}${a.why.slice(1)}.` : "", say, also };
  };
  const trips = [
    trip("pages", `Your other pages, like ${url.hostname}/`, { to: `${url.origin}/` }, "Every page of this server gets it.", `So your front page does not know who is there.`),
    trip("plain", `The same address without https`, { to: `http://${c.host}${inside}` }, "One http:// link or picture is enough. Whoever shares the network can read it, and use it.", "Nobody on the way can read it."),
    ...(ip ? [] : [trip("sister", `Another subdomain, like ${new URL(sister).hostname}`, { to: sister }, "Every subdomain gets it, also a shop system or a blog that another company runs for you, and a forgotten one that somebody took over.", "Other subdomains do not see it.")]),
    trip("link", "A link on another website", { to: https, how: "link", from: OTHER }, "People who follow a link to you are still logged in.", "People who follow a link to you look logged out on the first page."),
    trip("form", "A form on another website", { to: https, how: "post", from: OTHER }, "Another website can send a form to you in the name of your visitor. You need a token in your forms.", "A form that another website sends to you arrives without it."),
    trip("part", "A picture, script or frame on another website", { to: https, how: "part", from: OTHER }, "Your server can tell who is looking at the other website. Needed for things that are built into other sites.", "Other websites can load your pictures, but you do not learn who is looking."),
    trip("script", "JavaScript on your pages", { to: https, how: "script" }, "Any script on the page can read it and send it away, also one from an advertiser or a hacked package.", "The browser still sends it with every request."),
  ];
  return { cookie: c, trips, notes: c.notes, firefox: firefox.no ? `Firefox does not keep it: ${firefox.no}` : null, life: life(c) };
}

function life(c) {
  if (c.expires === null) return "Until the browser is closed. Many browsers bring it back when they reopen the last tabs.";
  const s = Math.min(c.expires, 400 * 86400);
  const [n, unit] = s >= 2 * 86400 ? [s / 86400, "days"] : s >= 7200 ? [s / 3600, "hours"] : s >= 120 ? [s / 60, "minutes"] : [s, "seconds"];
  return `For ${Math.round(n)} ${unit}.${c.expires > 400 * 86400 ? " Chrome does not keep any cookie longer." : ""}`;
}

/** The line for a login cookie that stays as close to home as it can. */
export function login(c) {
  const name = c.name.replace(/^__(host-http|host|secure|http)-/i, "") || "session";
  return `__Host-${name}=${c.value}; Path=/; Secure; HttpOnly; SameSite=Lax${c.expires !== null ? `; Max-Age=${c.expires}` : ""}`;
}
