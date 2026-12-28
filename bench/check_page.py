"""Uses the page in Chromium, on a desk and on a phone, and asks axe-core about it.

python bench/check_page.py [axe.min.js] [--pictures]
"""

from __future__ import annotations

import functools
import pathlib
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import Page, expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
CARD = """
  .lead, .ask, #answer, #more, #life, section:not([aria-labelledby=answer]), footer, #trips p:not(.word) { display: none !important }
  main { max-width: none; padding: 0 60px } h1 { font-size: 104px; max-width: none; margin: 44px 0 0; text-wrap: wrap } section { margin: 0 }
  #trips { grid-template-columns: 1fr 1fr; gap: 20px 28px; margin-top: 34px } #trips li:nth-child(n+5) { display: none }
  #trips h3 { font-size: 23px } #trips .word { font-size: 46px !important } #trips li { padding: 18px 18px 18px 76px !important; min-height: 134px }
"""
WIDE = """w => [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > w)
  .map(e => e.outerHTML.slice(0, 120)).slice(-3)"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_: object) -> None:
        pass


def use(page: Page, address: str) -> None:
    answer, line = page.locator("#answer"), page.locator("#line")
    page.goto(address)
    expect(answer).to_have_text("It goes along in 4 of 7 cases.")
    expect(page.locator("#trips .yes")).to_have_count(4)
    expect(page.locator("#login")).to_have_text("__Host-session=abc123; Path=/; Secure; HttpOnly; SameSite=Lax")
    page.get_by_role("button", name="Close to home").click()
    expect(answer).to_have_text("It goes along in 2 of 7 cases.")
    expect(page.locator("#login")).to_be_hidden()
    page.get_by_role("button", name="Nothing added").click()
    expect(page.locator("#trips")).to_contain_text("in the first two minutes")
    page.get_by_role("button", name="A refused one").click()
    expect(page.locator("#more")).to_contain_text("SameSite=None needs Secure too.")
    line.fill("<img src=x>=1; <b>")
    expect(page.locator("#more")).to_contain_text("“<b>” is not something that browsers know.")
    page.fill("#from", "")
    expect(answer).to_have_text("Which page sends it? Type its address.")
    line.fill("")
    expect(answer).to_have_text("Paste a Set-Cookie line.")


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT / "site")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}/"
    axe = [a for a in sys.argv[1:] if a.endswith(".js")]
    with sync_playwright() as play:
        browser = play.chromium.launch()
        for width, height in ((1280, 900), (390, 844), (320, 640)):
            page = browser.new_context(viewport={"width": width, "height": height}, bypass_csp=bool(axe)).new_page()
            said: list[str] = []
            page.on("console", lambda m, said=said: said.append(m.text))
            page.on("pageerror", lambda e, said=said: said.append(str(e)))
            outside: list[str] = []
            page.on("request", lambda r, o=outside: None if r.url.startswith((address, "data:")) else o.append(r.url))
            use(page, address)
            page.goto("about:blank")
            page.goto(address)
            for text in (None, "W" * 90 + "=1; Domain=example.com; " + "Q" * 80, "a=1; SameSite=None"):
                if text:
                    page.fill("#line", text)
                wide = page.evaluate(WIDE, width)
                assert page.evaluate("document.documentElement.scrollWidth") <= width, f"wider than {width}: {wide}"
                if axe:
                    page.evaluate(pathlib.Path(axe[0]).read_text("utf-8"))
                    found = page.evaluate("axe.run().then(r => r.violations.map(v => [v.id, v.nodes[0].html]))")
                    assert not found, found
            assert not said, said
            assert not outside, outside
            print(f"{width} x {height}: fine")
        if "--pictures" in sys.argv:
            card = browser.new_context(viewport={"width": 1200, "height": 630}, bypass_csp=True).new_page()
            card.goto(address)
            card.add_style_tag(content=CARD)
            card.evaluate("document.fonts.ready")
            card.screenshot(path=str(ROOT / "site" / "card.png"))
            demo = browser.new_page(viewport={"width": 1280, "height": 1570})
            demo.goto(address)
            demo.evaluate("document.fonts.ready")
            demo.screenshot(path=str(ROOT / "docs" / "demo.png"))
        browser.close()


if __name__ == "__main__":
    main()
