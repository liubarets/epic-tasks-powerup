"""Item → card links survive a stale tab and quick clicks; links lost earlier come back from the cards themselves."""
import functools, http.server, pathlib, threading, sys, json
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
MOCK = (ROOT / "test" / "mock-powerup.js").read_text(encoding="utf-8")
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{srv.server_port}"
fails = []
def check(ok, msg):
    print(("PASS " if ok else "FAIL ") + msg)
    if not ok: fails.append(msg)
def page(b, patch="S => {}"):
    pg = b.new_page(viewport={"width": 473, "height": 1600})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))
    pg.add_init_script("window.__mockPatch = " + patch)
    pg.goto(f"{BASE}/section.html"); pg.wait_for_selector(".item"); pg.wait_for_timeout(1200)
    return pg, errs
links = lambda pg: pg.evaluate("window.__state.plugin.card.links")
def key_of(pg, prefix):
    return pg.evaluate("""p => { const S = window.__state, sl = Object.values(S.cards).filter(c => c.name.indexOf(p) !== -1)[0].shortLink;
      return Object.keys(S.plugin.card.links).filter(k => S.plugin.card.links[k] === sl)[0] || null; }""", prefix)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])

    # 1. A tab opened before taras's card was linked (its t.get still has the old links): making a card there
    #    keeps taras's link (it used to write the old links back over it).
    pg, errs = page(b)
    k1 = key_of(pg, "Video for educational")
    pg.evaluate("""k => { const L = Object.assign({}, window.__state.plugin.card.links); delete L[k];
      window.__staleShared = { links: L }; }""", k1)
    pg.locator(".item").nth(0).hover(); pg.locator(".item").nth(0).locator(".chip.add").first.click()
    pg.wait_for_timeout(2500)
    L = links(pg)
    check(k1 in L, f"a stale tab making a card keeps the link someone saved meanwhile: {k1} in {sorted(L)}")
    check(len(L) == 3, f"and adds its own: {len(L)} links")
    check(not errs, f"no JS errors: {errs[:3]}")
    pg.close()

    # 2. Two quick clicks while Trello's copy lags: both links are kept.
    pg, errs = page(b)
    pg.evaluate("window.__staleShared = { links: Object.assign({}, window.__state.plugin.card.links) }")
    it0 = pg.locator(".item").nth(0); it1 = pg.locator(".item").nth(1)
    it0.hover(); it0.locator(".chip.add").first.click()
    it1.hover(); it1.locator(".chip.add").first.click()
    pg.wait_for_timeout(3000)
    L = links(pg)
    check(len(L) == 4, f"two cards made one right after the other: both links saved ({len(L)} links)")
    check(not errs, f"no JS errors: {errs[:3]}")
    pg.close()

    # 3. A link lost earlier comes back from the card (made from this epic, same checklist, the item's text);
    #    a card without this epic in its description is not taken.
    HEAL = """S => {
      const by = p => Object.values(S.cards).filter(c => c.name.indexOf(p) !== -1)[0];
      const c1 = by('Video for educational'), c2 = by('speeches for frontliners');
      c1.desc = '[PRODUCT LAUNCHES & UPDATES](https://trello.com/c/EPIC0001/1-product-launches) / Spring merch 24.11';
      c2.desc = '[Other epic](https://trello.com/c/OTHER001/2-other) / Spring merch 24.11';
      for (const k of Object.keys(S.plugin.card.links)) delete S.plugin.card.links[k];
      window.__lost = { c1: c1.shortLink, c2: c2.shortLink };
    }"""
    pg, errs = page(b, HEAL)
    pg.wait_for_timeout(1500)
    L = links(pg); lost = pg.evaluate("window.__lost")
    check(lost["c1"] in L.values(), f"the lost link to taras's card is back: {L}")
    check(lost["c2"] not in L.values(), "a card made from another epic is not taken")
    n = pg.evaluate("Object.values(window.__state.cards).filter(c => c.name.indexOf('Video for educational') !== -1).length")
    check(n == 1, f"no second card was made: {n}")
    row = pg.locator(".item").nth(3).inner_text()
    check("In progress" in row or "IN PROGRESS" in row.upper(), f"the item shows taras's card status again: {row[:120]!r}")
    s1 = pg.evaluate("window.__state.searches || 0")
    pg.evaluate("window.EpicSection.refresh()"); pg.wait_for_timeout(1500)
    check(pg.evaluate("window.__state.searches || 0") == s1, "no new searches on the next refresh (once in 10 minutes)")
    check(not errs, f"no JS errors: {errs[:3]}")
    pg.close()
    b.close()
print("ALL PASSED" if not fails else f"{len(fails)} FAILED")
sys.exit(1 if fails else 0)
