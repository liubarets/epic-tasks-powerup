"""Drag an item; tasks with steps ("Task: - step"); row modes that don't move anything on hover."""
import functools, http.server, pathlib, threading, sys, json
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
MOCK = (ROOT / "test" / "mock-powerup.js").read_text(encoding="utf-8")
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{srv.server_port}"
ME = """S => { S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' };
  const ci = (n, name, st) => ({ id: 'ci' + String(7000 + n).padStart(22, '0'), name, state: st || 'incomplete', pos: 900000 + n * 1000, due: null, idMember: null });
  S.checklists[1].checkItems.push(ci(1, 'Create the project: - make the sheet @maria_petrenko', 'complete'), ci(2, '🔴 Create the project: - agree with the team @tarasbondar'), ci(3, 'Create the project: - fill in the data @sofia_melnyk'));
  S.checklists[0].checkItems.push(ci(10, 'LEVIA What inside for Vector - to publish @tarasbondar @maria_petrenko @ninanina @olenashevchenko0711'));
  S.checklists[0].checkItems.push(ci(9, 'ABDP. To define commercial team input and showcase areas / 3 slides total @maria_petrenko @tarasbondar @sofia_melnyk')); }"""
fails = []
def check(ok, msg):
    print(("PASS " if ok else "FAIL ") + msg)
    if not ok: fails.append(msg)
def page(b, opt):
    pg = b.new_page(viewport={"width": 473, "height": 1600})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))
    pg.add_init_script("window.__mockPatch = " + ME + "; window.__OPT = " + json.dumps(opt))
    pg.goto(f"{BASE}/section.html"); pg.wait_for_selector(".item"); pg.wait_for_timeout(500)
    return pg, errs
def drag(pg, src, dst_y):
    b = src.bounding_box(); x = b["x"] + 110; y = b["y"] + b["height"] / 2
    pg.mouse.move(x, y); pg.mouse.down(); pg.mouse.move(x, y + 8, steps=2); pg.mouse.move(x, dst_y, steps=8); pg.mouse.up()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    pg, errs = page(b, {})
    S = lambda: pg.evaluate("window.__state")
    names = lambda i: [x["name"] for x in S()["checklists"][i]["checkItems"]]
    # drag within a checklist: 1st item below the 3rd
    sec = pg.locator("section.cl").first
    first = names(0)[0]; third = sec.locator(".item").nth(2).bounding_box()
    drag(pg, sec.locator(".item").nth(0), third["y"] + third["height"] - 3)
    pg.wait_for_timeout(1500)
    check(names(0).index(first) == 2, f"dragging an item down moves it there (in Trello too): {names(0)[:4]}")
    check(pg.locator(".drag-ghost").count() == 0 and pg.locator(".drop-line").count() == 0, "nothing left over after the drop")
    check(pg.locator("textarea.edit-in").count() == 0, "a drag doesn't open the text for editing")
    # drag into another checklist
    sec2 = pg.locator("section.cl").nth(1); t2 = sec2.locator(".item").nth(0).bounding_box()
    moving = names(0)[0]
    drag(pg, sec.locator(".item").nth(0), t2["y"] + 3)
    pg.wait_for_timeout(1500)
    check(moving in names(1) and moving not in names(0) and names(1)[0] == moving, f"dragging into another checklist moves it there, at that place: {names(1)[:2]}")
    # a click (no move) still edits
    sec.locator(".item").nth(0).locator(".title").click()
    check(pg.locator("textarea.edit-in").count() == 1, "a plain click on the text still edits")
    pg.keyboard.press("Escape")
    check(not errs, f"no JS errors: {errs[:3]}")
    pg.close()

    for look in ("tree", "accordion", "band"):
        pg, errs = page(b, {"steps": look})
        S = lambda: pg.evaluate("window.__state")
        g = pg.locator(".grp")
        check(g.count() == 1 and "Create the project" in g.inner_text() and "1/3" in g.inner_text(), f"[{look}] the three 'Create the project: - …' items show as one task, 1/3")
        if look == "accordion":
            check(pg.locator(".item.step").count() == 0, "[accordion] steps are folded at first")
            g.locator(".grp-tg").click()
        steps = pg.locator(".item.step")
        check(steps.count() == 3 and steps.nth(1).locator(".title").inner_text().strip() == "agree with the team", f"[{look}] its steps show without the task's name: {steps.all_inner_texts()[:1]}")
        if look == "tree":
            # add a step: right after the last one, written "Task: - step"
            pg.locator(".add-row.step .add-btn").click(); pg.keyboard.type("send to the boss @maria_petrenko"); pg.keyboard.press("Enter")
            pg.wait_for_function("window.__state.checklists[1].checkItems.some(i => i.name === 'Create the project: - send to the boss @maria_petrenko')", timeout=4000)
            its = S()["checklists"][1]["checkItems"]; nm = [i["name"] for i in its]
            k = nm.index("Create the project: - send to the boss @maria_petrenko")
            check(nm[k - 1].startswith("Create the project: - fill in"), "a new step lands right after the task's last step (also in Trello's list)")
            pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
            check(pg.locator(".grp").inner_text().count("1/4") == 1, "the task counts it: 1/4")
            # edit a step: the task's name stays in front
            pg.locator(".item.step").nth(1).locator(".title").click()
            check(pg.locator("textarea.edit-in").input_value() == "agree with the team", "editing a step shows just the step")
            pg.keyboard.press("Control+a"); pg.keyboard.type("agree with Olena"); pg.keyboard.press("Enter")
            pg.wait_for_function("window.__state.checklists[1].checkItems.some(i => i.name === '🔴 Create the project: - agree with Olena @tarasbondar')", timeout=4000)
            check(True, "…and saves it as '🔴 Create the project: - agree with Olena @tarasbondar'")
            # rename the task: every step follows
            pg.locator(".grp .grp-t").click(); pg.keyboard.press("Control+a"); pg.keyboard.type("Launch the project"); pg.keyboard.press("Enter")
            pg.wait_for_function("window.__state.checklists[1].checkItems.filter(i => i.name.indexOf('Launch the project: - ') !== -1).length === 4", timeout=5000)
            check(not any("Create the project" in i["name"] for i in S()["checklists"][1]["checkItems"]), "renaming the task renames it in all its steps")
            # all steps done → the task is done
            for st in pg.locator(".item.step:not(.done)").all():
                pass
            pg.evaluate("window.__state.checklists[1].checkItems.forEach(i => { if (i.name.indexOf('Launch the project: - ') !== -1) i.state = 'complete'; })")
            pg.evaluate("EpicSection.refresh()"); pg.wait_for_timeout(800)
            check("done" in pg.locator(".grp").get_attribute("class"), "with every step done, the task shows as done")
            # "＋ Step" on a plain item: it becomes the first step
            row = pg.locator("section.cl").first.locator(".item").nth(1); row.hover(); row.locator(".chip.stepb").click()
            pg.keyboard.type("call IT"); pg.keyboard.press("Enter")
            pg.wait_for_function("window.__state.checklists[0].checkItems.some(i => i.name.indexOf('Tranfser to IT: - call IT') === 0)", timeout=4000)
            nm = [i["name"] for i in S()["checklists"][0]["checkItems"] if i["name"].startswith("Tranfser to IT")]
            check(nm == ["Tranfser to IT: - call IT @maria_petrenko"], f"'＋ Step' turns the item into its first step (people kept): {nm}")
        check(not errs, f"[{look}] no JS errors: {errs[:3]}")
        pg.close()

    # row modes: hovering a row moves nothing
    for mode in ("reserve", "bar", "plus"):
        pg, errs = page(b, {"rowMode": mode})
        rows = pg.locator("section.cl").first.locator(".item")
        before = pg.evaluate("[...document.querySelectorAll('section.cl .item')].map(e => Math.round(e.getBoundingClientRect().top))")
        r = rows.nth(4); r.hover(); pg.wait_for_timeout(250)
        after = pg.evaluate("[...document.querySelectorAll('section.cl .item')].map(e => Math.round(e.getBoundingClientRect().top))")
        check(before == after, f"[{mode}] hovering a row moves no row")
        chips0 = r.locator(".chip").first.bounding_box()
        pg.mouse.move(5, 5); pg.wait_for_timeout(150)
        chips1 = r.locator(".chip").first.bounding_box()
        check(abs(chips0["width"] - chips1["width"]) < 1, f"[{mode}] and no chip changes its width")
        if mode == "bar":
            r.hover(); r.locator(".chip.add.solo").nth(1).click()
            items = pg.locator(".dd-item").all_inner_texts()
            check(any("Create TO DO card" in t for t in items) and any("Remove tag" in t for t in items), f"[bar] a click on a person: Create TO DO card / Remove tag: {items}")
            pg.locator(".dd-item", has_text="Create TO DO card").click(); pg.wait_for_timeout(2000)
            check(any("Video for big entry screens" in c["name"] for c in pg.evaluate("Object.values(window.__state.cards)")), "[bar] … and Create TO DO card makes the card")
        if mode != "reserve":
            r.hover()
            check(r.locator(".row-acts .chip.ghost").count() >= 1 and r.locator(".row-acts .row-del").count() == 1, f"[{mode}] ＋ Me / ＋ @ / × float on the row's right")
        check(not errs, f"[{mode}] no JS errors: {errs[:3]}")
        pg.close()
    # 'float': the icon plate lies over the row but never over its people, at any width; no row moves on hover
    for w in (473, 380, 765):
        pg, errs = page(b, {"rowMode": "bar", "barPlace": "float"})
        pg.set_viewport_size({"width": w, "height": 1600}); pg.wait_for_timeout(400)
        before = pg.evaluate("[...document.querySelectorAll('section.cl .item')].map(e => Math.round(e.getBoundingClientRect().top))")
        bad = []
        n = pg.locator("section.cl .item").count()
        for i in range(n):
            r = pg.locator("section.cl .item").nth(i)
            if r.locator(":scope > .row-acts").count() == 0: continue
            r.hover(); pg.wait_for_timeout(60)
            hit = pg.evaluate("""i => { const li = document.querySelectorAll('section.cl .item')[i], a = li.querySelector(':scope > .row-acts').getBoundingClientRect();
              return [...li.querySelectorAll('.chips > *')].filter(c => { const r = c.getBoundingClientRect();
                return r.right > a.left + 1 && r.left < a.right - 1 && r.bottom > a.top + 3 && r.top < a.bottom - 3; }).map(c => c.innerText).join(', '); }""", i)
            if hit: bad.append(f"row {i}: {hit}")
            off = pg.evaluate("""i => { const li = document.querySelectorAll('section.cl .item')[i]; return Math.round(li.getBoundingClientRect().right - li.querySelector(':scope > .row-acts').getBoundingClientRect().right); }""", i)
            if off > 8: bad.append(f"row {i}: the plate is not at the row's right end ({off}px from it)")
        after = pg.evaluate("[...document.querySelectorAll('section.cl .item')].map(e => Math.round(e.getBoundingClientRect().top))")
        check(not bad, f"[float {w}px] the plate covers nobody: {bad[:3]}")
        check(before == after, f"[float {w}px] hovering rows moves no row")
        below = pg.locator("section.cl .item.acts-below").count()
        check(below == 0, f"[float {w}px] no row needs an extra line for the plate ({below})")
        abdp = pg.locator("section.cl .item", has_text="ABDP").first
        check(abdp.locator(".chip-x").count() >= 1 and abdp.locator(".chip.add").count() >= 1, f"[float {w}px] people keep their × (untag) and their ＋ To do")
        check(not errs, f"[float {w}px] no JS errors: {errs[:3]}")
        pg.close()
    # plusMode 'slide': the "＋" slides in over the name under the mouse (pill width stays); a click → "To do"
    pg, errs = page(b, {"rowMode": "plus", "barPlace": "float", "plusMode": "slide"})
    row = pg.locator("section.cl .item", has_text="ABDP").first
    chip = row.locator(".chip.add.plus").nth(1)
    w0 = chip.bounding_box()["width"]; op0 = chip.locator(".st").evaluate("e => getComputedStyle(e).opacity")
    chip.hover(); pg.wait_for_timeout(300)
    w1 = chip.bounding_box()["width"]; op1 = chip.locator(".st").evaluate("e => getComputedStyle(e).opacity")
    check(op0 == "0" and op1 == "1", f"[slide] the ＋ is hidden, and shows under the mouse ({op0} → {op1})")
    check(abs(w0 - w1) < 0.5, f"[slide] the pill keeps its width ({w0} → {w1})")
    who = chip.inner_text().split()[0]
    chip.click(); pg.wait_for_timeout(2500)
    after = pg.locator("section.cl .item", has_text="ABDP").first.inner_text()
    check("To do" in after or "TO DO" in after, f"[slide] a click makes the card: the person now says To do ({after[-120:]!r})")
    check(not errs, f"[slide] no JS errors: {errs[:3]}")
    pg.close()
    b.close()
srv.shutdown()
print("ALL PASSED" if not fails else "FAILED:\n  " + "\n  ".join(fails))
sys.exit(1 if fails else 0)
