"""UI smoke test: loads section.html with a mocked Trello and exercises the main flows.
Run from the repo root:  python3 test/run_ui.py
"""
import functools, http.server, json, pathlib, sys, threading
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
MOCK = (ROOT / "test" / "mock-powerup.js").read_text(encoding="utf-8")
OUT = ROOT / "test" / "out"
OUT.mkdir(exist_ok=True)

handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
handler.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{srv.server_port}"

fails = []
def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)

def pick_prio(pg, btn, level):
    """Priority is a narrow button now: click it and pick from the list (— = 0, P1 = 1 … NS = 5)."""
    btn.click()
    pg.wait_for_selector(".dd .dd-item")
    pg.locator(".dd .dd-item").nth(level).click()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    page = b.new_page(viewport={"width": 720, "height": 900}, device_scale_factor=2)
    page.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    page.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    page.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))   # Trello's font: not reachable here
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    page.goto(f"{BASE}/section.html")
    page.wait_for_selector(".cl")
    S = lambda: page.evaluate("window.__state")

    check(page.locator(".item").count() == 10, "renders all 10 checklist items")
    check(page.locator("[data-action=refresh]").count() == 0, "no ⟳ button: the list refreshes itself")
    check(page.locator(".toolbar [data-action=settings]").count() == 0, "no ⚙ in the toolbar: settings are in the board's Power-Up menu and story points bar")
    # The mouse comes back after 15 s or more: the list loads again (Trello's checklists are read again).
    before = page.evaluate("window.__state.requests.length")
    page.evaluate("(() => { const real = Date.now, n = real() + 20000; Date.now = () => n; document.dispatchEvent(new Event('mouseenter')); Date.now = real; })()")
    page.wait_for_function(f"window.__state.requests.length > {before}", timeout=5000)
    check(True, "the mouse coming back after 15 s refreshes the list")
    check(page.locator(".chip.unknown").count() == 1, "unknown @former_employee shown as non-member chip")
    check(page.locator(".item input[type=checkbox]").count() == 0, "no per-item checkboxes in the section")
    body = page.evaluate("document.body.textContent")   # "＋ To do" shows on a hovered row
    check(page.locator(".chip.add.plus .tl-t").first.text_content().strip() == "To do" and "＋ TODO" not in body, "a person without a card: the pill turns into '+ To do' under the mouse")
    check(page.locator(".chip.done").first.inner_text().endswith("Done") and "✔" not in body, "done chip says 'Done' after a green dot")
    check(not any(ch in body for ch in "абвгдежзиклмнопрстуфхцчшщьюяіїє"), "UI text is English only")
    check(any(x.endswith("In progress") for x in page.locator(".chip.linked").all_inner_texts()), "linked card status shows its list name")
    st = S()
    spring_last = st["checklists"][0]["checkItems"][5]
    check(spring_last["state"] == "complete", "auto-complete ticked item whose only TODO card is in Done")
    page.screenshot(path=str(OUT / "1-initial.png"), full_page=True)

    # 1) add "Approve with legal" (Spring) to Maria's TODO
    first = page.locator(".item").nth(0)
    first.locator("button.chip.add").first.click()
    page.wait_for_function("Object.values(window.__state.cards).length === 3")
    page.wait_for_selector(".item >> nth=0 >> .chip.linked")
    st = S()
    new = [c for c in st["cards"].values() if c["idList"] == "L_todo"][0]
    check(new["name"] == "Approve with legal — Spring merch 24.11", f"TODO card name: {new['name']}")
    check(new["idMembers"] == ["mem" + "1".zfill(21)], "TODO card assigned to maria")
    check(st["checklists"][0]["checkItems"][0]["name"] == "Approve with legal @maria_petrenko", "epic item untouched (stays in checklist)")
    check(not new.get("urlSource") and not any(r["path"].endswith("/attachments") for r in st["requests"]),
          "nothing is attached to the card (no Attachments section); the epic is linked from the description")
    check(all("fields=" in r for r in st.get("batchRoutes", [])[:2]), f"linked cards fetched with only the needed fields: {st.get('batchRoutes', [])[:1]}")
    check(new["desc"] == "[PRODUCT LAUNCHES & UPDATES](https://trello.com/c/EPIC0001/1-product-launches) / Spring merch 24.11", f"TODO card desc: {new['desc']}")
    check(new["idLabels"] == [], "TODO card has no labels")

    # 2) set P1 on that item -> item renamed, linked TODO card gets the emoji (no labels)
    pick_prio(page, page.locator(".item").nth(0).locator("button.pbtn"), 1)
    page.wait_for_function("window.__state.checklists[0].checkItems[0].name.startsWith('🔴')")
    page.wait_for_timeout(300)
    st = S()
    new = [c for c in st["cards"].values() if c["idList"] == "L_todo"][0]
    check(len(st["board"]["labels"]) == 1, "no priority labels created on the board")
    check(new["name"].startswith("🔴 ") and new["idLabels"] == [], "linked TODO card synced to P1 by emoji only")
    # someone edited the TO DO card title: the emoji is replaced where it stands
    page.evaluate("Object.values(window.__state.cards).find(c => c.idList === 'L_todo').name = '[5] 🔴 Approve with legal — Spring merch 24.11'")
    page.evaluate("EpicSection.refresh()")
    page.wait_for_timeout(500)
    pick_prio(page, page.locator(".item").nth(0).locator("button.pbtn"), 3)
    page.wait_for_function("window.__state.checklists[0].checkItems[0].name.startsWith('🟢')")
    page.wait_for_timeout(300)
    renamed = [c for c in S()["cards"].values() if c["idList"] == "L_todo"][0]["name"]
    check(renamed == "[5] 🟢 Approve with legal — Spring merch 24.11", f"emoji replaced in place in an edited title: {renamed}")
    pick_prio(page, page.locator(".item").nth(0).locator("button.pbtn"), 1)
    page.wait_for_function("window.__state.checklists[0].checkItems[0].name.startsWith('🔴')")
    page.wait_for_timeout(300)

    # 3) "Assign to me" only adds my @username to the item, no TO DO card
    before = len(S()["cards"])
    page.locator(".item").nth(1).hover(); page.locator(".item").nth(1).locator("button.chip.ghost[data-action=assign]").click()
    page.wait_for_function("window.__state.checklists[0].checkItems[1].name.endsWith(' @oleh_l')")
    page.wait_for_timeout(300)
    st = S()
    check(len(st["cards"]) == before, "'Assign to me' creates no card")
    check(page.locator(".item").nth(1).locator(".chip.ghost[data-action=assign]").count() == 0 and page.locator(".item").nth(1).locator(".chip.add[data-member=mem00000000000000000000me]").count() == 1,
          "the item now shows my chip '@oleh_l ＋ TO DO' instead of 'Assign to me'")

    # 4) sort Retail checklist by priority
    page.locator("button[data-action=sort]").nth(1).click()
    page.wait_for_function("window.__state.checklists[1].checkItems[0].name.startsWith('🔴')", timeout=5000)
    page.wait_for_timeout(300)
    st = S()
    retail_names = [i["name"] for i in st["checklists"][1]["checkItems"]]
    check(retail_names[0].startswith("🔴 Approve"), f"sort puts P1 first: {retail_names[0]}")
    moves = st.get("posMoves", 0)
    check(0 < moves < len(retail_names), f"sort moves only the items out of place ({moves} of {len(retail_names)})")

    # 4b) "Add all" moved to the TASKS header (connector), nothing per checklist
    check(page.locator("button[data-action=addall]").count() == 0, "no per-checklist 'Add all' buttons in the section")

    # 4c) person removed from their TO DO card -> back to "+ TO DO"; taker removed -> chip gone
    page.evaluate("""() => {
      const cards = Object.values(window.__state.cards);
      cards.find(c => c.name.startsWith('🔴 Video for educational zones')).idMembers = [];
    }""")
    page.evaluate("EpicSection.refresh()")
    page.wait_for_timeout(600)
    edu = page.locator(".item").nth(3)
    check(edu.locator(".chip.linked").count() == 0 and edu.locator(".chip.add").count() == 2, "removed from card -> chip is '+ TO DO' again")

    # 4d) card moved out of Done -> epic item reopens; manual ticks are respected; back to Done -> ticked again
    def refresh_until(js):
        page.evaluate("EpicSection.refresh()")
        page.wait_for_function(js)
        page.wait_for_timeout(400)
    page.evaluate("""() => {
      window.__move('Spring merch - speeches', 'L_prog');
      window.__tick(0, 0, 'complete');   // ticked by hand while its card is still in TO DO (never was in Done)
    }""")
    refresh_until("window.__state.checklists[0].checkItems[5].state === 'incomplete'")
    st = S()
    check(st["checklists"][0]["checkItems"][5]["state"] == "incomplete", "card moved Done -> In progress: epic item unticked")
    calls_before = st.get("epicHistoryCalls", 0)
    check(page.locator(".item").nth(5).get_attribute("class") == "item" and "In progress" in page.locator(".item").nth(5).inner_text(),
          "reopened item is no longer struck through and shows the card's list")
    check(st["checklists"][0]["checkItems"][0]["state"] == "complete", "item ticked by hand while its card is open stays ticked")
    page.evaluate("window.__tick(0, 5, 'complete')")
    page.evaluate("EpicSection.refresh()")
    page.wait_for_timeout(800)
    check(S()["checklists"][0]["checkItems"][5]["state"] == "complete", "ticked again by hand after the card left Done: stays ticked")
    page.evaluate("window.__state.epicHistoryCalls = 0")
    page.evaluate("EpicSection.refresh()")
    page.wait_for_timeout(800)
    # item 0 is ticked by hand with its card in TO DO (never in Done) and item 5 was re-ticked after its card left Done:
    # only item 5's card ever left Done, so the epic history is fetched (since that move) and nothing is unticked
    st = S()
    check(st["checklists"][0]["checkItems"][0]["state"] == "complete" and st["checklists"][0]["checkItems"][5]["state"] == "complete",
          "manual ticks survive repeated refreshes")
    page.evaluate("window.__move('Spring merch - speeches', 'L_done'); window.__move('Spring merch - speeches', 'L_prog')")
    refresh_until("window.__state.checklists[0].checkItems[5].state === 'incomplete'")
    check(True, "card went to Done and out again later: item reopened again")
    page.evaluate("window.__move('Spring merch - speeches', 'L_done')")
    refresh_until("window.__state.checklists[0].checkItems[5].state === 'complete'")
    check(True, "card back in Done: epic item ticked again")

    # 4e) TO DO list wrongly ticked as a "Done" list in old settings -> still not done
    page.evaluate("window.__state.plugin.board.cfg.doneListIds = ['L_done', 'L_todo']")
    page.evaluate("EpicSection.refresh()")
    page.wait_for_timeout(600)
    first_chip = page.locator(".item").nth(0).locator(".chip").first.inner_text()
    check("To do" in first_chip and "Done" not in first_chip, f"card in TO DO is not done even if TO DO is listed as Done: {first_chip}")
    page.evaluate("window.__state.plugin.board.cfg.doneListIds = ['L_done']")

    # 5) the "Only mine / Hide completed / open P1" block is gone
    check(page.locator("input[data-action=hideDone], input[data-action=mine], .pill.p1").count() == 0, "no filters block above the checklists")
    page.screenshot(path=str(OUT / "2-after-actions.png"), full_page=True)

    # 6) a chip with a card opens a status menu: open the card from it, or move the card
    chip = page.locator(".chip.linked").first
    chip.click()
    page.wait_for_selector(".dd")
    items = page.locator(".dd .dd-item").all_inner_texts()
    box, dd = chip.bounding_box(), page.locator(".dd").bounding_box()
    check(page.locator(".dd .dd-title").inner_text() == "Status" and len(items) == 3 and items[-1].endswith("Done"), f"status drop-down: {items}")
    check(dd["y"] >= box["y"] + box["height"] - 1, f"the drop-down opens down from the chip: chip {box['y']}, list {dd['y']}")
    check(page.locator(".dd .dd-x").count() == 1 and page.locator(".dd .dd-item.on").count() == 1, "× and ✓ on the current status, like Trello")
    page.screenshot(path=str(OUT / "2b-status-dropdown.png"), full_page=True)
    page.locator(".dd .dd-x").click()
    check(page.locator(".dd").count() == 0, "× closes it")
    chip.click()
    page.mouse.click(5, 5)
    check(page.locator(".dd").count() == 0, "a click elsewhere closes it")
    chip.click()
    before = {k: c["idList"] for k, c in S()["cards"].items()}
    page.evaluate("[...document.querySelectorAll('.dd .dd-item')].find(b => b.textContent.replace('✓', '').trim() === 'Done').click()")
    page.wait_for_function("Object.values(window.__state.cards).filter(c => c.idList === 'L_done').length > " + str(sum(1 for v in before.values() if v == "L_done")), timeout=5000)
    moved = [k for k, c in S()["cards"].items() if before.get(k) != c["idList"]]
    check(len(moved) == 1 and S()["cards"][moved[0]]["idList"] == "L_done", f"DONE from the epic moves that person's card to Done: {moved}")

    real_errors = [e for e in errors if "favicon" not in e]
    check(not real_errors, f"no JS errors: {real_errors}")

    # settings popup renders
    sp = b.new_page(viewport={"width": 320, "height": 520}, device_scale_factor=2)
    sp.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    sp.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    sp.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))   # Trello's font: not reachable here
    sp.goto(f"{BASE}/settings.html")
    sp.wait_for_selector("#todo option[selected]", state="attached")
    check(sp.eval_on_selector("#todo", "e => e.options[e.selectedIndex].text") == "TO DO", "settings preselects TO DO")
    done_state = sp.evaluate("[...document.querySelectorAll('input[name=done]')].map(i => [i.value, i.checked, i.disabled])")
    check(["L_todo", False, True] in done_state and ["L_done", True, False] in done_state, f"TO DO is greyed out under Done lists: {done_state}")
    sp.select_option("#todo", "L_prog")
    done_state = sp.evaluate("[...document.querySelectorAll('input[name=done]')].map(i => [i.value, i.checked, i.disabled])")
    check(["L_prog", False, True] in done_state and ["L_todo", False, False] in done_state, f"greyed-out list follows the TO DO choice: {done_state}")
    sp.select_option("#todo", "L_todo")
    sp.screenshot(path=str(OUT / "3-settings.png"))

    # connector registers capabilities
    ctx = b.new_context(viewport={"width": 304, "height": 400}, device_scale_factor=2)
    cp = ctx.new_page()
    cp.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    cp.goto(f"{BASE}/index.html")
    caps = cp.evaluate("Object.keys(window.__caps || {})")
    check(set(caps) == {"card-back-section", "show-settings", "authorization-status", "show-authorization", "board-buttons", "card-badges", "card-detail-badges"}, f"capabilities: {caps}")

    # "＋ Add all to TO DO" was removed from the TASKS header: the "Everyone" row of "＋ Cards" replaces it
    r = cp.evaluate("""() => window.__caps['card-back-section'](TrelloPowerUp.iframe()).then(sec => ({ title: sec.title, action: !!sec.action }))""")
    check(r["title"] == "TASKS" and not r["action"], f"TASKS header has no 'Add all' button: {r}")


    # priority change is finished by the connector even if the epic is closed right after the click
    secp = ctx.new_page()
    secp.route("https://p.trellocdn.com/power-up.min.js", lambda rr: rr.fulfill(body=MOCK, content_type="application/javascript"))
    secp.route("https://p.trellocdn.com/power-up.min.css", lambda rr: rr.fulfill(body="", content_type="text/css"))
    secp.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))   # Trello's font: not reachable here
    secp.goto(f"{BASE}/section.html")
    secp.wait_for_selector(".cl")
    pick_prio(secp, secp.locator(".item").nth(3).locator("button.pbtn"), 3)
    secp.close()  # the epic is closed at once
    cp.wait_for_function("window.__state.checklists[0].checkItems[3].name.startsWith('🟢')", timeout=5000)
    st = cp.evaluate("window.__state")
    edu_card = [c for c in st["cards"].values() if "Video for educational zones" in c["name"]][0]["name"]
    check(st["checklists"][0]["checkItems"][3]["name"].startswith("🟢 Video for educational zones") and edu_card.startswith("🟢 Video for educational zones"),
          f"priority set in the background after the epic was closed: item + card '{edu_card}'")

    b.close()

srv.shutdown()
print("\nFAILED:" if fails else "\nALL PASSED", *fails, sep="\n  ")
sys.exit(1 if fails else 0)
