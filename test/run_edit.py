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

    # while it is being saved, nothing on the new row is clickable (it has no Trello id yet)
    pg.evaluate("window.__putDelay = 0; window.__slowAdd = 2500")
    pg.locator("section.cl").first.locator(".add-btn").click()
    pg.keyboard.type("Tranfser to IT @maria_petrenko"); pg.keyboard.press("Enter"); pg.keyboard.press("Escape")
    pend = pg.locator(".item.pending")
    check(pend.count() == 1, "the new item shows at once, even with the same name as another item")
    check(pend.locator("button").count() == 0 and pend.locator("[data-action]").count() == 0, "nothing on it is clickable while it is saved")
    pg.wait_for_function("window.__state.checklists[0].checkItems.filter(i => i.name === 'Tranfser to IT @maria_petrenko').length === 2", timeout=6000)
    pg.wait_for_timeout(600)
    check(pg.locator(".item.pending").count() == 0 and pg.locator("section.cl").first.locator(".item", has_text="Tranfser to IT").count() == 2, "then it is a normal item (two items with the same name, both shown)")
    pg.evaluate("window.__slowAdd = 0")
    # remove the extra one again, so the steps below see the list as before
    extra = pg.evaluate("window.__state.checklists[0].checkItems.filter(i => i.name === 'Tranfser to IT @maria_petrenko').pop().id")
    pg.evaluate(f"window.__state.checklists[0].checkItems = window.__state.checklists[0].checkItems.filter(i => i.id !== '{extra}')")
    pg.evaluate("EpicSection.refresh()"); pg.wait_for_timeout(800)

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
    row = pg.locator(".item").nth(1); row.hover(); row.locator(".chip.tag").click()
    pg.locator(".dd-item", has_text="sofia_melnyk").click()
    pg.wait_for_function("window.__state.checklists[0].checkItems[1].name.endsWith('@sofia_melnyk')", timeout=3000)
    check(names()[1] == "Tranfser to IT @maria_petrenko @sofia_melnyk", f"Tag people adds their @username: {names()[1]}")
    check(len([c for c in S()["cards"].values() if "Tranfser" in c["name"]]) == 0, "tagging makes no card")
    # someone else's tag: ✓ in the list, a click untags; "×" on the chip untags too
    row.hover()
    check(row.locator(".row-more:visible").count() == 0, "no ⋯ on the row: '@' tags, '×' deletes, a click on the text edits")
    row.locator(".chip.tag").click()
    so = pg.locator(".dd-item", has_text="sofia_melnyk")
    check("on" in so.get_attribute("class") and "off" not in so.get_attribute("class"), "a tagged person shows ✓ and can be clicked")
    so.click()
    pg.wait_for_function("!window.__state.checklists[0].checkItems[1].name.includes('@sofia_melnyk')", timeout=3000)
    check(names()[1] == "Tranfser to IT @maria_petrenko", f"a click in the list untags someone else: {names()[1]}")
    row.hover(); row.locator(".chip.tag").click(); pg.locator(".dd-item", has_text="sofia_melnyk").click()
    pg.wait_for_function("window.__state.checklists[0].checkItems[1].name.endsWith('@sofia_melnyk')", timeout=3000)
    chipx = row.locator('.chip-x[data-user="sofia_melnyk"]')
    check(chipx.count() == 1 and chipx.evaluate("e => getComputedStyle(e).opacity") == "0", "the chip's × is hidden until the mouse is on the chip")
    row.locator('.chipw:has([data-user="sofia_melnyk"])').hover(); pg.wait_for_timeout(200)
    check(chipx.evaluate("e => getComputedStyle(e).opacity") == "1", "the mouse on the chip shows its ×")
    chipx.click()
    pg.wait_for_function("!window.__state.checklists[0].checkItems[1].name.includes('@sofia_melnyk')", timeout=3000)
    check(names()[1] == "Tranfser to IT @maria_petrenko", f"× on the chip untags: {names()[1]}")
    # untag me in the list
    row.hover(); row.locator(".chip.tag").click()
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
    row0 = pg.locator(".item").nth(0); row0.hover(); row0.locator(".chip.tag").click()
    me = pg.locator(".dd-item", has_text="Me").first
    check("off" in me.get_attribute("class") and "has a card" in me.inner_text(), "with my TO DO card, my tag can't be removed here")
    check(row0.locator(".chip-x").count() == 0, "and my chip (with its card) has no ×")
    pg.keyboard.press("Escape")

    # delete: "×" on the right of the row asks first, saying what goes with it; Cancel / Esc keep the item;
    # Delete deletes it in Trello and takes its tasks along (a TO DO card is archived)
    n0 = len(names()); row0 = pg.locator(".item").nth(0); row0.hover()
    x = row0.locator(".row-del")
    check(x.count() == 1, "the row has × on its right")
    x.click()
    c = pg.locator(".item.confirm-del")
    check(c.count() == 1 and "Delete “Approve with legal”?" in c.inner_text() and "Its TO DO card is archived too." in c.inner_text(), f"× asks first, and says the card goes too: {c.inner_text() if c.count() else None}")
    check(pg.evaluate("document.activeElement.classList.contains('del-yes')"), "the Delete button has the focus (Enter deletes)")
    pg.locator("[data-action=canceldel]").click()
    check(pg.locator(".item.confirm-del").count() == 0 and len(names()) == n0, "Cancel keeps the item")
    row0 = pg.locator(".item").nth(0); row0.hover(); row0.locator(".row-del").click(); pg.keyboard.press("Escape")
    check(pg.locator(".item.confirm-del").count() == 0 and len(names()) == n0, "Esc keeps it too")
    # the question takes the item's own height: nothing below moves (one-line and multi-line items)
    for k in (0, 4):
        tops = lambda: pg.evaluate("[...document.querySelectorAll('section.cl .item')].map(e => Math.round(e.getBoundingClientRect().top))")
        rk = pg.locator("section.cl .item").nth(k); h0 = rk.bounding_box()["height"]; t0 = tops()
        rk.hover(); rk.locator(".row-del").click(); pg.wait_for_timeout(150)
        h1 = pg.locator(".item.confirm-del").bounding_box()["height"]; t1 = tops()
        check(abs(h0 - h1) < 1 and t0 == t1, f"row {k}: 'Delete …?' keeps the item's height ({h0:.0f} → {h1:.0f}), nothing below moves")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(100)
        check(tops() == t0, f"row {k}: and back after Esc, nothing moved")
    row0 = pg.locator(".item").nth(0); row0.hover(); row0.locator(".row-del").click(); pg.locator(".del-yes").click()
    pg.wait_for_function(f"window.__state.checklists[0].checkItems.length === {n0 - 1}", timeout=3000)
    check(not any("Approve with legal" in n for n in names()), "Delete deletes it in Trello")
    pg.wait_for_timeout(300)
    check(pg.locator("section.cl").first.locator(".item", has_text="Approve with legal").count() == 0, "and it's gone from the list")
    card = [c for c in S()["cards"].values() if c["name"].startswith("Approve with legal")]
    check(len(card) == 1 and card[0].get("closed") is True, f"its TO DO card is archived: {[c.get('closed') for c in card]}")
    # a card in Done stays: "Spring merch - speeches" has v_kim's finished card
    rs = pg.locator("section.cl").first.locator(".item", has_text="Spring merch - speeches"); rs.hover(); rs.locator(".row-del").click()
    check("A card in Done stays." in pg.locator(".item.confirm-del").inner_text(), "a card already in Done stays (and the question says so)")
    pg.locator("[data-action=canceldel]").click()
    # an item that went into a checklist card: deleted from that card too
    sec2 = pg.locator("section.cl").nth(1)
    sec2.locator("button.my-btn").click(); pg.wait_for_selector(".my-menu")
    pg.locator(".my-menu .my-row", has_text="Me").locator("button.my-act").first.click()
    pg.wait_for_function("Object.values(window.__state.cards).some(c => (c.checklists || []).length)", timeout=8000)
    pg.wait_for_timeout(800)
    kid = [c for c in S()["cards"].values() if c.get("checklists")][0]
    kidnames = lambda: [i["name"] for cl in [c for c in S()["cards"].values() if c["id"] == kid["id"]][0]["checklists"] for i in cl["checkItems"]]
    before = kidnames()
    pg.locator(".my-menu button.my-x").click()
    rk = sec2.locator(".item", has_text="Check WEB&B2C"); rk.hover(); rk.locator(".row-del").click()
    check("It leaves a checklist card too." in pg.locator(".item.confirm-del").inner_text(), f"the question says it leaves the checklist card: {pg.locator('.item.confirm-del').inner_text()}")
    pg.locator(".del-yes").click()
    pg.wait_for_function("!window.__state.checklists[1].checkItems.some(i => i.name.includes('Check WEB'))", timeout=3000)
    pg.wait_for_timeout(500)
    check(any("Check WEB" in n for n in before) and not any("Check WEB" in n for n in kidnames()), f"and the item is deleted from the checklist card: {kidnames()}")
    # a long list of people has a search box: typing narrows it, Enter tags the first one shown
    big = b.new_page(viewport={"width": 473, "height": 1400})
    big.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    big.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    big.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))
    big.add_init_script("window.__mockPatch = " + ME[:-1] + """const mid = n => 'mem' + String(n).padStart(21, '0');
      S.members = [S.me, { id: mid(3), username: 'tarasbondar', fullName: 'Taras Bondar' }];
      for (let i = 0; i < 20; i++) S.members.push({ id: mid(100 + i), username: 'person_' + i, fullName: 'Person ' + i });
      S.members.push({ id: mid(200), username: 'zoryana_k', fullName: 'Zoryana Kit' });
      S.checklists[0].checkItems[1].name = 'Tranfser to IT (@maria_petrenko)'; }""")
    big.goto(f"{BASE}/section.html"); big.wait_for_selector(".item"); big.wait_for_timeout(500)
    r1 = big.locator(".item").nth(1); r1.hover(); r1.locator(".chip.tag").click()
    check(big.evaluate("document.activeElement.classList.contains('dd-q')"), "a long Tag people list opens with a search box (cursor in it)")
    me_row = big.locator(".dd-item", has_text="Me").first
    check("on" in me_row.get_attribute("class"), "a tag written as (@name) counts as a tag (✓ Me)")
    big.keyboard.type("zory")
    shown = big.locator(".dd-list > li:not([hidden]) .dd-item").all_inner_texts()
    check(len(shown) == 1 and "Zoryana Kit" in shown[0], f"typing narrows the list: {shown}")
    big.keyboard.press("Enter")
    big.wait_for_function("window.__state.checklists[0].checkItems[1].name.endsWith('@zoryana_k')", timeout=3000)
    check(True, "Enter tags the person shown")
    r1.hover(); r1.locator('.chip-x[data-user="maria_petrenko"]').click(force=True)
    big.wait_for_function("!window.__state.checklists[0].checkItems[1].name.includes('@maria_petrenko')", timeout=3000)
    nm = big.evaluate("window.__state.checklists[0].checkItems[1].name")
    check(nm == "Tranfser to IT @zoryana_k", f"× removes a (@name) tag too, with its brackets: {nm}")
    big.close()

    # every item has a card: "＋ Cards" still opens (the labels live there)
    lone = b.new_page(viewport={"width": 473, "height": 1400})
    lone.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    lone.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    lone.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))
    lone.add_init_script("window.__mockPatch = " + ME[:-1] + """S.card.labels = [{ id: 'lab_d', name: 'DESIGN', color: 'lime' }];
      S.checklists = [S.checklists[0]]; S.checklists[0].checkItems = S.checklists[0].checkItems.slice(0, 1); }""")
    lone.goto(f"{BASE}/section.html"); lone.wait_for_selector(".item"); lone.wait_for_timeout(400)
    lone.locator(".item").first.locator(".chip.add").first.click(); lone.wait_for_timeout(2500)
    btn = lone.locator("section.cl .my-btn")
    check(btn.get_attribute("disabled") is None and "quiet" in btn.get_attribute("class"), "with nothing left to make, ＋ Cards stays openable (quiet)")
    btn.click(); lone.wait_for_selector(".my-menu")
    check(lone.locator(".my-menu .my-empty").count() == 1 and lone.locator(".my-menu .lab-chip").count() == 1, "its menu says every item has a card and still has the labels")
    lone.close()
    check(not errs, f"no JS errors: {errs[:3]}")
    b.close()
srv.shutdown()
print("ALL PASSED" if not fails else "FAILED:\n  " + "\n  ".join(fails))
sys.exit(1 if fails else 0)
