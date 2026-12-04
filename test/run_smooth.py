"""Smooth updates: a click shows its result at once and keeps it while the work runs in the background,
even when Trello re-renders the section meanwhile with what it had before; redraws don't replace the page.
Run from the repo root:  python3 test/run_smooth.py
"""
import functools, http.server, pathlib, threading
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
MOCK = (ROOT / "test" / "mock-powerup.js").read_text(encoding="utf-8")
OUT = ROOT / "test" / "out"
OUT.mkdir(exist_ok=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{srv.server_port}"

fails = []
def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)

AS_MARIA = "S => { S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' }; }"

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 720, "height": 900}, device_scale_factor=2)
    errors = []

    def open_page(patch=AS_MARIA):
        pg = ctx.new_page()
        pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
        pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
        pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))   # Trello's font: not reachable here
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.add_init_script("window.__mockPatch = " + patch)
        pg.goto(f"{BASE}/section.html")
        pg.wait_for_selector(".item")
        pg.wait_for_timeout(600)
        return pg

    # ---------- a priority picked while Trello is slow doesn't jump back ----------
    pg = open_page()
    pg.evaluate("window.__putDelay = 1500")
    btn = pg.locator(".item").nth(0).locator("[data-action=prio]")
    btn.click()
    pg.wait_for_selector(".dd .dd-item")
    pg.locator(".dd .dd-item").nth(2).click()          # P2
    seen = []
    for _ in range(8):
        pg.evaluate("window.__rerender()")             # Trello re-renders meanwhile (old data)
        pg.wait_for_timeout(250)
        seen.append(pg.locator(".item").nth(0).locator("[data-action=prio]").get_attribute("data-level"))
    pg.wait_for_timeout(1500)
    seen.append(pg.locator(".item").nth(0).locator("[data-action=prio]").get_attribute("data-level"))
    saved = pg.evaluate("window.__state.checklists[0].checkItems[0].name")
    check(all(x == "2" for x in seen) and saved.startswith("🟠"), f"P2 shows at once and stays through re-renders until saved: {seen} · {saved}")

    # ---------- a redraw keeps the same elements (no flicker) ----------
    pg.evaluate("document.querySelector('.item').__mark = 1; document.querySelector('.cl').__mark = 1")
    pg.locator("[data-action=refresh]").click()
    pg.wait_for_timeout(1200)
    kept = pg.evaluate("[!!document.querySelector('.item').__mark, !!document.querySelector('.cl').__mark]")
    check(kept == [True, True], f"⟳ redraws without replacing the page: {kept}")
    pg.close()

    # ---------- the "Epic name in titles" checkbox doesn't flip back ----------
    pg = open_page()
    pg.evaluate("window.__setDelay = 1500")
    pg.locator(".my-btn").first.click()
    pg.wait_for_selector(".my-menu button.tt-ck")
    pg.locator(".my-menu button.tt-ck").click()
    states = []
    for _ in range(8):
        pg.wait_for_timeout(250)
        states.append("on" in (pg.locator(".my-menu button.tt-ck").get_attribute("class") or ""))
    pg.wait_for_timeout(1500)
    states.append("on" in (pg.locator(".my-menu button.tt-ck").get_attribute("class") or ""))
    check(all(states) and pg.evaluate("window.__state.plugin.card.titleEpic") is True, f"the checkbox stays on through re-renders: {states}")
    pg.close()

    # ---------- the menu floats: nothing under it moves ----------
    pg = open_page()
    y0 = pg.locator("section.cl").nth(1).bounding_box()["y"]
    pg.locator(".my-btn").first.click()
    pg.wait_for_selector(".my-menu")
    y1 = pg.locator("section.cl").nth(1).bounding_box()["y"]
    pg.screenshot(path=str(OUT / "smooth-menu.png"))
    check(abs(y1 - y0) < 1, f"opening '＋ Cards' doesn't move the checklists below: {y0} → {y1}")
    pg.locator(".all-btn").click()
    pg.wait_for_selector(".all-menu")
    y2 = pg.locator("section.cl").nth(0).bounding_box()["y"]
    check(abs(y2 - pg.evaluate("document.querySelector('section.cl').getBoundingClientRect().y")) < 1, "'＋ All cards' floats too")
    pg.close()

    # ---------- a status picked: shown at once (faded), never as '…' ----------
    pg = open_page()
    pg.locator(".my-btn").first.click()
    pg.locator(".my-row").first.locator("button", has_text="Each").click()
    pg.wait_for_selector(".my-menu .my-ok")
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(500)
    pg.evaluate("window.__putDelay = 1200")
    chip = pg.locator(".chip.linked").first
    key = chip.get_attribute("data-key")
    chip.click()
    pg.wait_for_selector(".dd .dd-item")
    pg.locator(".dd .dd-item", has_text="Done").click()
    pg.wait_for_timeout(150)
    c = pg.locator(f'[data-key="{key}"]')
    txt, cls = c.inner_text(), c.get_attribute("class")
    check("Done" in txt and "…" not in txt and "pending" in cls, f"the new status shows at once, faded while saving: {txt!r} {cls}")
    pg.wait_for_timeout(2500)
    c = pg.locator(f'[data-key="{key}"]')
    check("Done" in c.inner_text() and "pending" not in (c.get_attribute("class") or ""), f"then plain: {c.inner_text()!r}")
    pg.close()

    # ---------- wide window: the toolbar and the current checklist's header stay at the top ----------
    LONG = """S => { S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' };
      const base = JSON.parse(JSON.stringify(S.checklists)); let n = 0;
      for (let k = 0; k < 3; k++) base.forEach(cl => { const c = JSON.parse(JSON.stringify(cl)); c.id = 'cx' + (++n); c.name = cl.name + ' #' + (k + 1);
        c.checkItems.forEach((i, j) => i.id = 'cx' + n + 'i' + j); S.checklists.push(c); }); }"""
    wp = ctx.new_page()
    wp.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    wp.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    wp.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))   # Trello's font: not reachable here
    wp.add_init_script("window.__mockPatch = " + LONG)
    wp.set_viewport_size({"width": 900, "height": 700})
    wp.goto(f"{BASE}/section.html?wide=1")
    wp.wait_for_selector(".item"); wp.wait_for_timeout(600)
    # scroll into the middle of the 4th checklist (not onto a boundary between two)
    y = wp.evaluate("(() => { const c = document.querySelectorAll('section.cl')[3]; return c.getBoundingClientRect().top + scrollY + c.offsetHeight / 2; })()")
    wp.mouse.wheel(0, y); wp.wait_for_timeout(400)
    tb = wp.locator(".tb-wrap").bounding_box()
    heads = wp.evaluate("[...document.querySelectorAll('.cl-head')].map(h => Math.round(h.getBoundingClientRect().top))")
    check(tb["y"] + tb["height"] < 0 and wp.locator(".tb-title").count() == 0, f"scrolled: the toolbar scrolls away (Trello's window shows the epic's name): y={tb['y']}")
    check(any(abs(h) <= 1 for h in heads), f"the current checklist's header sticks at the top: {heads}")
    wp.screenshot(path=str(OUT / "smooth-wide-sticky.png"))
    wp.close()

    check(not errors, f"no page errors: {errors[:3]}")
    b.close()

srv.shutdown()
if fails:
    print("\nFAILED:")
    for f in fails: print("  " + f)
    raise SystemExit(1)
print("\nALL PASSED")
