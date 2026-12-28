import { login, look } from "./trips.js";

const $ = (id) => document.getElementById(id);
const make = (tag, text = "", kind = "") => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (kind) e.className = kind;
  return e;
};

const EXAMPLES = {
  "Nothing added": "session=abc123",
  "A usual one": "session=abc123; Domain=example.com; Path=/; HttpOnly; SameSite=Lax",
  "For other websites": "chat=abc123; Path=/; Secure; SameSite=None",
  "Close to home": "__Host-session=abc123; Path=/; Secure; HttpOnly; SameSite=Lax",
  "A refused one": "session=abc123; SameSite=None",
};

function address(text) {
  const t = text.trim();
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    return /^https?:$/.test(u.protocol) && u.hostname ? u.href : null;
  } catch { return null; }
}

function show() {
  const line = $("line").value.replace(/\s*\n\s*/g, " ").trim(), from = address($("from").value);
  $("trips").replaceChildren();
  for (const id of ["more", "life"]) $(id).textContent = "";
  $("better").hidden = true;
  if (!line || !from) { $("answer").textContent = line ? "Which page sends it? Type its address." : "Paste a Set-Cookie line."; return; }
  const l = look(line, from);
  if (l.no) {
    $("answer").textContent = "It goes nowhere. The browser throws it away.";
    $("more").textContent = [l.no, l.firefox, "Nothing tells the server."].filter(Boolean).join(" ");
    return;
  }
  const along = l.trips.filter((t) => t.yes).length;
  $("answer").textContent = `It goes along in ${along} of ${l.trips.length} cases.`;
  $("more").textContent = [...l.notes, l.firefox].filter(Boolean).join(" ");
  for (const t of l.trips) {
    const li = make("li", "", t.yes ? "yes" : "no");
    li.append(make("h3", t.name), make("p", t.yes ? "Goes along" : "Stays home", "word"));
    if (t.why) li.append(make("p", t.why, "why"));
    li.append(make("p", [t.say, ...t.also].join(" ")));
    $("trips").append(li);
  }
  $("life").textContent = `How long: ${l.life[0].toLowerCase()}${l.life.slice(1)}`;
  const better = login(l.cookie), done = better.split("; ").map((x) => x.toLowerCase()).sort().join(";") === line.replace(/^set-cookie:\s*/i, "").split(/\s*;\s*/).filter(Boolean).map((x) => x.toLowerCase()).sort().join(";");
  $("better").hidden = false;
  $("say").textContent = done ? "This line already does. Only your own server gets it, only over https, and no script reads it."
    : `If this cookie says who is logged in, send this line instead. The name with __Host- makes the browser refuse it if a word is missing, and no other subdomain can set one like it.${l.cookie.wide ? " Other subdomains then need a login of their own." : ""}`;
  $("login").parentElement.hidden = done;
  $("login").textContent = better;
}

for (const [name, text] of Object.entries(EXAMPLES)) {
  const b = make("button", name);
  b.type = "button";
  b.addEventListener("click", () => { $("line").value = text; show(); });
  $("examples").append(b);
}
$("line").value = EXAMPLES["A usual one"];
$("line").addEventListener("input", show);
$("from").addEventListener("input", show);
$("copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("login").textContent); $("copy").textContent = "Copied"; } catch { getSelection().selectAllChildren($("login")); $("copy").textContent = "Press Ctrl+C"; }
  setTimeout(() => { $("copy").textContent = "Copy"; }, 2000);
});
show();
