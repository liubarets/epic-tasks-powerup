"""Editing the epic's checklists in the TASKS section: add, edit, delete (with Undo) an item; tag people, untag myself."""
import functools, http.server, pathlib, threading, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
MOCK = (ROOT / "test" / "mock-powerup.js").read_text(encoding="utf-8")
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{srv.server_port}"
ME = """S => { S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' }; }"""
fails = []
def check(ok, msg):
    print(("PASS " if ok else "FAIL ") + msg)
    if not ok: fails.append(msg)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 473, "height": 1400})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))
    pg.add_init_script("window.__mockPatch = " + ME)
    pg.goto(f"{BASE}/section.html"); pg.wait_for_selector(".item"); pg.wait_for_timeout(600)
    S = lambda: pg.evaluate("window.__state")
    names = lambda i=0: [x["name"] for x in S()["checklists"][i]["checkItems"]]

    # add: "＋ Add an item" → text box; Enter adds at the end and keeps the box open; Esc closes it
    pg.locator("section.cl").first.locator(".add-btn").click()
    check(pg.evaluate("document.activeElement.classList.contains('add-in')"), "'＋ Add an item' opens a text box with the cursor in it")
    pg.keyboard.type("Brief the agency @tarasbondar"); pg.keyboard.press("Enter")
    pg.wait_for_function("window.__state.checklists[0].checkItems.some(i => i.name === 'Brief the agency @tarasbondar')", timeout=3000)
    check(names()[-1] == "Brief the agency @tarasbondar", f"Enter adds the item at the end of the checklist: {names()[-1]}")
    req = [r for r in S()["requests"] if r["method"] == "POST" and r["path"] == "/checklists/cl1/checkItems"]
    check(req and req[-1]["q"].get("pos") == "bottom", "added with pos=bottom")
    check(pg.locator("textarea.add-in").count() == 1 and pg.locator("textarea.add-in").input_value() == "", "the box stays open and empty for the next one")
    pg.wait_for_timeout(400)
    check(pg.locator(".item", has_text="Brief the agency").count() == 1, "the new item shows once (no double while it is saved)")
    pg.keyboard.press("Escape")
    check(pg.locator("textarea.add-in").count() == 0, "Esc closes the box")

    # edit: a click on the text; priority and @tags stay
    pg.locator(".item").nth(3).locator(".title").click()
    box = pg.locator("textarea.edit-in")
    check(box.count() == 1 and box.input_value() == "Video for educational zones in BR - finalization", f"a click on the text opens it for editing (no emoji, no @tags): {box.input_value() if box.count() else None}")
    pg.keyboard.press("Control+a"); pg.keyboard.type("Video for edu zones - final"); pg.keyboard.press("Enter")
    pg.wait_for_function("window.__state.checklists[0].checkItems[3].name.indexOf('edu zones') !== -1", timeout=3000)
    check(names()[3] == "🔴 Video for edu zones - final @olenashevchenko0711 @tarasbondar", f"saved with its priority and @tags: {names()[3]}")
    pg.locator(".item").nth(1).locator(".title").click(); pg.keyboard.type(" xx"); pg.keyboard.press("Escape")
    check(names()[1] == "Tranfser to IT @maria_petrenko" and pg.locator("textarea.edit-in").count() == 0, "Esc leaves the text as it was")

    # tag someone else via ⋯ → Tag people; they show as tagged and cannot be untagged by me
    row = pg.locator(".item").nth(1); row.hover(); row.locator(".row-more").click()
    pg.locator(".dd-item", has_text="Tag people").click()
    pg.locator(".dd-item", has_text="sofia_melnyk").click()
    pg.wait_for_function("window.__state.checklists[0].checkItems[1].name.endsWith('@sofia_melnyk')", timeout=3000)
    check(names()[1] == "Tranfser to IT @maria_petrenko @sofia_melnyk", f"Tag people adds their @username: {names()[1]}")
    check(len([c for c in S()["cards"].values() if "Tranfser" in c["name"]]) == 0, "tagging makes no card")
    # someone else's tag: ✓ in the list, a click untags; "×" on the chip untags too
    row.hover(); row.locator(".row-more").click()
    check(pg.locator(".dd-item", has_text="Edit text").count() == 0, "⋯ has no 'Edit text' (a click on the text edits)")
    pg.locator(".dd-item", has_text="Tag people").click()
    so = pg.locator(".dd-item", has_text="sofia_melnyk")
    check("on" in so.get_attribute("class") and "off" not in so.get_attribute("class"), "a tagged person shows ✓ and can be clicked")
    so.click()
    pg.wait_for_function("!window.__state.checklists[0].checkItems[1].name.includes('@sofia_melnyk')", timeout=3000)
    check(names()[1] == "Tranfser to IT @maria_petrenko", f"a click in the list untags someone else: {names()[1]}")
    row.hover(); row.locator(".row-more").click(); pg.locator(".dd-item", has_text="Tag people").click(); pg.locator(".dd-item", has_text="sofia_melnyk").click()
    pg.wait_for_function("window.__state.checklists[0].checkItems[1].name.endsWith('@sofia_melnyk')", timeout=3000)
    chipx = row.locator('.chip-x[data-user="sofia_melnyk"]')
    check(chipx.count() == 1 and chipx.evaluate("e => getComputedStyle(e).opacity") == "0", "the chip's × is hidden until the mouse is on the chip")
    row.locator('.chipw:has([data-user="sofia_melnyk"])').hover(); pg.wait_for_timeout(200)
    check(chipx.evaluate("e => getComputedStyle(e).opacity") == "1", "the mouse on the chip shows its ×")
    chipx.click()
    pg.wait_for_function("!window.__state.checklists[0].checkItems[1].name.includes('@sofia_melnyk')", timeout=3000)
    check(names()[1] == "Tranfser to IT @maria_petrenko", f"× on the chip untags: {names()[1]}")
    # untag me in the list
    row.hover(); row.locator(".row-more").click(); pg.locator(".dd-item", has_text="Tag people").click()
    pg.locator(".dd-item", has_text="Me").first.click()
    pg.wait_for_function("window.__state.checklists[0].checkItems[1].name.indexOf('@maria_petrenko') === -1", timeout=3000)
    check(names()[1] == "Tranfser to IT", f"I can untag myself: {names()[1]}")
    # a tag of someone not on the board: × too
    rr = pg.locator("section.cl").nth(1).locator(".item").nth(3)
    check(rr.locator('.chip-x[data-user="former_employee"]').count() == 1, "a tag of someone not on the board has × too")
    # my tag with a TO DO card: not removable here
    pg.locator(".item").nth(2).locator(".title").click(); pg.keyboard.press("Escape")   # (no-op, keeps focus sane)
    pg.locator(".item").nth(0).locator(".chip.add").first.click()
    pg.wait_for_function("Object.values(window.__state.cards).some(c => c.name.indexOf('Approve with legal') === 0)", timeout=5000)
    row0 = pg.locator(".item").nth(0); row0.hover(); row0.locator(".row-more").click(); pg.locator(".dd-item", has_text="Tag people").click()
    me = pg.locator(".dd-item", has_text="Me").first
    check("off" in me.get_attribute("class") and "has a TO DO card" in me.inner_text(), "with my TO DO card, my tag can't be removed here")
    check(row0.locator(".chip-x").count() == 0, "and my chip (with its card) has no ×")
    pg.keyboard.press("Escape")

    # delete: "Deleted · Undo" in its place; Undo brings it back; otherwise it is deleted in Trello after a few seconds
    n0 = len(names()); row0 = pg.locator(".item").nth(0); row0.hover(); row0.locator(".row-more").click()
    pg.locator(".dd-item", has_text="Delete item").click()
    d = pg.locator(".item.deleted")
    check(d.count() == 1 and "Approve with legal" in d.inner_text() and "its TO DO card stays" in d.inner_text(), f"'Deleted · Undo' shows in its place, and says the card stays: {d.inner_text() if d.count() else None}")
    pg.locator("[data-action=undodel]").click()
    check(pg.locator(".item.deleted").count() == 0 and len(names()) == n0, "Undo brings it back (nothing was deleted in Trello)")
    row0 = pg.locator(".item").nth(0); row0.hover(); row0.locator(".row-more").click(); pg.locator(".dd-item", has_text="Delete item").click()
    pg.wait_for_timeout(7000)
    check(len(names()) == n0 - 1 and not any(n.startswith("🔴 Approve with legal") or n.startswith("Approve with legal") for n in names()), "after a few seconds it is deleted in Trello")
    check(pg.locator(".item.deleted").count() == 0 and pg.locator("section.cl").first.locator(".item", has_text="Approve with legal").count() == 0, "and gone from the list")
    check(len([c for c in S()["cards"].values() if c["name"].startswith("Approve with legal")]) == 1, "its TO DO card stays on the board")
    check(not errs, f"no JS errors: {errs[:3]}")
    b.close()
srv.shutdown()
print("ALL PASSED" if not fails else "FAILED:\n  " + "\n  ".join(fails))
sys.exit(1 if fails else 0)
