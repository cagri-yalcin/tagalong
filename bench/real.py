"""Lets a real browser take cookies along, and compares that with what this tool says.

    python bench/real.py [--browser chromium|firefox] [--groups 30] [--seed 1]

All names (shop.example.com and so on) lead to a small server in this process, by a proxy setting. For every
group the server sets 40 random cookies. The browser then opens pages, follows links, sends forms and loads
pictures and frames between the sites, and the server writes down which cookies came along each time.
"""

import argparse
import base64
import faulthandler
import http.server
import json
import pathlib
import random
import ssl
import subprocess
import sys
import tempfile
import threading
import urllib.parse

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).parent
SEEN: dict[str, str] = {}
SETTERS = ["shop.example.com", "example.com", "a.shop.example.com", "me.github.io", "shop.co.uk", "www.shop.co.uk"]
PATHS = ["/", "/account/login", "/account/", "/a/b/c"]
GIF = base64.b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")


class Site(http.server.BaseHTTPRequestHandler):
    """A proxy that never asks anybody: it is every host itself, with and without TLS."""

    protocol_version = "HTTP/1.1"
    tls: ssl.SSLContext

    def do_CONNECT(self) -> None:
        self.send_response(200)
        self.end_headers()
        try:
            self.connection = self.tls.wrap_socket(self.connection, server_side=True)
        except (ssl.SSLError, OSError):
            self.close_connection = True
            return
        self.rfile, self.wfile = self.connection.makefile("rb"), self.connection.makefile("wb", 0)
        self.close_connection = False

    def do_GET(self) -> None:
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.path).query))
        if "id" in q:
            SEEN[q["id"]] = "; ".join(self.headers.get_all("Cookie") or [])
        body = GIF if q.get("as") == "gif" else b"<!doctype html><title>t</title><link rel=icon href=data:,><p>page"
        self.send_response(200)
        self.send_header("Content-Type", "image/gif" if q.get("as") == "gif" else "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for line in json.loads(q.get("set", "[]")):
            self.send_header("Set-Cookie", line)
        self.end_headers()
        self.wfile.write(body)

    do_POST = do_GET

    def log_message(self, *_: object) -> None:
        pass


class Server(http.server.ThreadingHTTPServer):
    def handle_error(self, *_: object) -> None:
        pass  # a browser that hangs up in the middle


def cookie(r: random.Random, n: int, host: str) -> str:
    name = (
        r.choice(["", "", "", "", "", "", "__Host-", "__Secure-", "__host-", "__SECURE-", "__Http-", "__Host-Http-"])
        + f"c{n}"
    )
    up = host.split(".", 1)[-1]
    domain = r.choice(
        [
            None,
            None,
            None,
            host,
            "." + host,
            up,
            up,
            "example.com",
            "co.uk",
            "github.io",
            "",
            "other.test",
            host.upper(),
        ]
    )
    path = r.choice([None, None, "/", "/", "/account", "/account/", "/a", "account", "", "/acc"])
    same = r.choice([None, None, "Lax", "Strict", "None", "none", "LAX", "", "maybe"])
    parts = []
    if domain is not None:
        parts.append(f"Domain={domain}")
    if path is not None:
        parts.append(f"Path={path}")
    if same is not None:
        parts.append(f"SameSite={same}")
    if r.random() < 0.6:
        parts.append(r.choice(["Secure", "secure", "Secure=no"]))
    if r.random() < 0.4:
        parts.append(r.choice(["HttpOnly", "httponly"]))
    if same != "" and r.random() < 0.12:  # with an empty SameSite, Firefox does something that is not understood here
        parts.append("Partitioned")
    if r.random() < 0.15:
        parts.append(
            r.choice(["Max-Age=3600", "Max-Age=0", "Max-Age=-1", "Max-Age=x", "Expires=Wed, 01 Jan 2020 00:00:00 GMT"])
        )
    if r.random() < 0.05:
        parts.append(r.choice(["Domain=", "Path=/", "SameSite=Lax", "Colour=red"]))
    r.shuffle(parts)
    gap = r.choice(["; ", "; ", ";", " ; "])
    pair = r.choice(
        [f"{name}={n}"] * 6
        + [
            f" {name} = {n} ",
            f'{name}="x"={n}',
            f"={n}" if n == 0 else f"{name}= {n}",
            f"{name}={'x' * r.choice([3900, 4100])}={n}",
        ]
    )
    return gap.join([pair, *parts])


def asks(r: random.Random, setter: str) -> list[dict]:
    host = urllib.parse.urlsplit(setter).hostname or ""
    up = host.split(".", 1)[-1]
    hosts = [host, host, host, f"new.{host}", f"sister.{up}"] + (
        [up] if up not in ("com", "co.uk", "github.io") else []
    )
    out = []
    for how in ["open", "open", "script", "script", "link", "link", "post", "part", "part", "frame"] * 2:
        to = f"{r.choice(['https', 'https', 'http'])}://{r.choice(hosts)}{r.choice([*PATHS, '/account', '/accounting', '/a'])}"
        page = f"https://{r.choice(['other.test', 'other.test', *hosts])}/start"
        if to.startswith("http:") and how in ("part", "frame"):
            page = page.replace("https:", "http:")  # an https page may not load parts without it
        elif r.random() < 0.15:
            page = page.replace("https:", "http:")
        out.append({"how": how, "to": to, "from": None if how in ("open", "script") else page, "fresh": True})
    return out


HEURISTICS = ["recently_visited", "navigation", "redirect", "opened_window_after_interaction", "window_open"]
FIREFOX = {
    # Playwright switches the cookie protection off that everybody else has.
    "network.cookie.cookieBehavior": 5,
    "network.cookie.CHIPS.enabled": True,
    # For a while, Firefox lifts it between two websites that somebody has just gone to and fro between.
    **{f"privacy.restrict3rdpartystorage.heuristic.{x}": False for x in HEURISTICS},
    # Firefox asks the visitor before a form goes from https to http.
    "security.warn_submit_secure_to_insecure": False,
}

DO = {
    "link": "u => { const a = document.createElement('a'); a.href = u; document.body.append(a); setTimeout(() => a.click()) }",
    "post": "u => { const f = document.createElement('form'); f.method = 'post'; f.action = u; document.body.append(f); setTimeout(() => f.submit()) }",
    "part": "u => { new Image().src = u + '&as=gif' }",
    "frame": "u => { const i = document.createElement('iframe'); i.src = u; document.body.append(i) }",
}


def names(text: str) -> set[int]:
    return {int(p.rsplit("=", 1)[-1]) for p in text.split("; ") if p}


def run(context, group: int, setter: str, lines: list[str], questions: list[dict]) -> list[set[int]]:
    page = context.new_page()
    for i in range(0, len(lines), 10):
        page.goto(f"{setter}?set={urllib.parse.quote(json.dumps(lines[i : i + 10]))}")
    out = []
    for n, a in enumerate(questions):
        key = f"{group}-{n}"
        to = f"{a['to']}?id={key}"
        if a["how"] in ("open", "script"):
            page.goto(to)
            out.append(names(page.evaluate("document.cookie") if a["how"] == "script" else SEEN[key]))
            continue
        page.goto(a["from"])
        page.evaluate(DO[a["how"]], to)
        for _ in range(400):  # until the server has seen it
            if key in SEEN:
                break
            page.wait_for_timeout(25)
        if a["how"] in ("link", "post"):
            page.wait_for_url(to)
        out.append(names(SEEN[key]))
    page.close()
    return out


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--browser", default="chromium")
    p.add_argument("--groups", type=int, default=20)
    p.add_argument("--seed", type=int, default=1)
    a = p.parse_args()
    faulthandler.dump_traceback_later(900, exit=True)
    r = random.Random(a.seed)
    with tempfile.TemporaryDirectory() as d:
        pem = f"{d}/pem"
        make = ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=test"]
        subprocess.run([*make, "-keyout", pem, "-out", f"{d}/crt"], check=True, capture_output=True)
        Site.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        Site.tls.load_cert_chain(f"{d}/crt", pem)
    server = Server(("127.0.0.1", 0), Site)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    groups, want = [], []
    with sync_playwright() as play:
        options = {
            "chromium": {"args": ["--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable"]},
            "firefox": {"firefox_user_prefs": FIREFOX},
        }[a.browser]
        browser = getattr(play, a.browser).launch(proxy={"server": f"http://127.0.0.1:{server.server_port}"}, **options)
        version = browser.version
        for g in range(a.groups):
            setter = f"{r.choice(['https', 'https', 'https', 'http'])}://{r.choice(SETTERS)}{r.choice(PATHS)}"
            host = urllib.parse.urlsplit(setter).hostname or ""
            lines = [cookie(r, n, host) for n in range(40)]
            questions = asks(r, setter)
            context = browser.new_context(ignore_https_errors=True)
            context.set_default_timeout(20000)
            want.append(run(context, g, setter, lines, questions))
            context.close()
            groups.append({"browser": a.browser, "lines": lines, "from": setter, "asks": questions})
        done = subprocess.run(
            ["node", HERE / "engine.mjs"], input=json.dumps(groups), capture_output=True, text=True, check=True
        )
        said = json.loads(done.stdout)
        # In its first seconds Firefox sometimes loses Partitioned cookies. A group that differs is asked once more.
        again = 0
        for g, (group, h) in enumerate(zip(groups, said, strict=True)):
            if all((n in w) == h["asks"][i][n] for i, w in enumerate(want[g]) for n in range(len(group["lines"]))):
                continue
            again += 1
            context = browser.new_context(ignore_https_errors=True)
            context.set_default_timeout(20000)
            want[g] = run(context, a.groups + g, group["from"], group["lines"], group["asks"])
            context.close()
            print(f"group {g} differed and was asked once more")
        browser.close()
    same = wrong = came = 0
    for group, w, h in zip(groups, want, said, strict=True):
        for ask, real, here in zip(group["asks"], w, h["asks"], strict=True):
            for n, line in enumerate(group["lines"]):
                came += n in real
                if (n in real) == here[n]:
                    same += 1
                    continue
                wrong += 1
                if wrong <= 25:
                    print(
                        f"{line!r} set by {group['from']}\n   {ask['how']} {ask['from'] or ''} -> {ask['to']}: "
                        f"real {n in real}, here {here[n]} {h['no'][n] or ''}"
                    )
    print(
        f"{a.browser} {version}: {same} of {same + wrong} agree ({came} went along), {a.groups} groups, {again} asked again, seed {a.seed}"
    )
    sys.exit(wrong > 0)


if __name__ == "__main__":
    main()
