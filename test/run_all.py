"""“＋ All cards” in the epic's toolbar: cards for every checklist at once, against a mocked Trello.
Run from the repo root:  python3 test/run_all.py
"""
import functools, http.server, json, pathlib, sys, threading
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

MARIA = "mem" + "1".zfill(21)
AS_MARIA = """S => {
  S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' };
}"""
ONE_CHECKLIST = """S => { S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' }; S.checklists = [S.checklists[0]]; }"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 720, "height": 900}, device_scale_factor=2)
    errors = []

    def open_page(path, patch=None):
        pg = ctx.new_page()
        pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
        pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
        pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))   # Trello's font: not reachable here
        pg.on("pageerror", lambda e: errors.append(f"{path}: {e}"))
        pg.on("console", lambda m: errors.append(f"{path}: {m.text}") if m.type == "error" else None)
        if patch:
            pg.add_init_script("window.__mockPatch = " + patch)
        pg.goto(f"{BASE}/{path}")
        return pg

    page = open_page("section.html", AS_MARIA)
    page.wait_for_selector(".cl")
    S = lambda: page.evaluate("window.__state")
    allb = page.locator(".all-btn")
    check(allb.inner_text() == "＋ All cards (10) ▾", f"toolbar button counts open items × people of every checklist: {allb.inner_text()}")
    check(page.locator(".my-btn").all_inner_texts() == ["＋ Cards (6) ▾", "＋ Cards (4) ▾"], "per-checklist buttons are still there")
    allb.click()
    menu = page.locator(".all-menu")
    head = menu.locator(".my-menu-head").inner_text()
    names = menu.locator(".my-name").all_inner_texts()
    counts = menu.locator(".my-n").all_inner_texts()
    check("this epic" in head and "2 checklists" in head, f"menu head: {head}")
    check(names[0] == "Me" and names[-1] == "Everyone" and counts[0] == "5" and counts[-1] == "10",
          f"a row per person summed over the checklists (me 2 + 3) + Everyone: {names} {counts}")
    check(len(set(names)) == len(names), "each person once")
    page.screenshot(path=str(OUT / "all-1-menu.png"), full_page=True)

    # Me → ☰ Checklist: one card per checklist
    menu.locator(".my-row").first.locator("button", has_text="Checklist").click()
    page.wait_for_function("Object.values(window.__state.cards).filter(c => /^(Spring merch|Retail SDK)/.test(c.name) && (c.checklists || []).length).length === 2", timeout=8000)
    page.wait_for_selector(".all-menu .my-ok")
    page.wait_for_timeout(500)
    st = S()
    iskid = lambda c: c.get("checklists") and " — " not in c["name"] and c["idList"] == "L_todo" and MARIA in c["idMembers"]
    kids = sorted(c["name"] for c in st["cards"].values() if iskid(c))
    check(kids == ["Retail SDK - 26.11", "Spring merch 24.11"], f"two cards for me, one per checklist: {kids}")
    items = {c["name"]: len(c["checklists"][0]["checkItems"]) for c in st["cards"].values() if iskid(c)}
    check(items == {"Spring merch 24.11": 2, "Retail SDK - 26.11": 3}, f"each with my items of that checklist: {items}")
    check(page.locator(".all-menu").count() == 1, "the menu stays open")
    ok = page.locator(".all-menu .my-ok").first.inner_text()
    check("5 items added" in ok, f"my row: {ok}")
    check(page.locator(".my-btn").all_inner_texts() == ["＋ Cards (4) ▾", "＋ Cards (1) ▾"], "per-checklist counts follow")
    check(allb.inner_text() == "＋ All cards (5) ▾", f"5 left: {allb.inner_text()}")

    # Everyone → ▤ Each: a separate card for every item left
    before = {k for k, c in S()["cards"].items() if " — " in c["name"]}
    page.locator(".all-menu .my-row.all").locator("button[data-action=mysep]").click()
    page.wait_for_function("document.querySelector('.all-btn') && document.querySelector('.all-btn').disabled", timeout=10000)
    page.wait_for_timeout(500)
    st = S()
    seps = [c for k, c in st["cards"].items() if " — " in c["name"] and k not in before]
    check(len(seps) == 5, f"5 separate cards: {sorted(c['name'] for c in seps)}")
    check(allb.inner_text() == "＋ All cards" and page.locator(".my-btn").all_inner_texts() == ["＋ Cards", "＋ Cards"], "nothing left: buttons grey")
    page.screenshot(path=str(OUT / "all-2-done.png"), full_page=True)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    check(page.locator(".all-menu").count() == 0, "Esc closes the menu")
    page.close()

    # ↪️ NS (next sprint) items are not offered by "＋ Cards" / "＋ All cards"; a whole NS checklist neither
    ns = open_page("section.html", """S => { S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' };
      const it = S.checklists[0].checkItems.find(i => i.name.indexOf('Approve with legal') !== -1); it.name = '↪️ ' + it.name; }""")
    ns.wait_for_selector(".cl")
    check(ns.locator(".my-btn").all_inner_texts() == ["＋ Cards (5) ▾", "＋ Cards (4) ▾"] and ns.locator(".all-btn").inner_text() == "＋ All cards (9) ▾",
          f"an NS item is skipped: {ns.locator('.my-btn').all_inner_texts()} {ns.locator('.all-btn').inner_text()}")
    check(ns.locator(".chip.add").count() > 0 and ns.locator("button.pbtn").count() > 0, "its chip is still there; NS is in the priority list")
    ns.close()
    ns2 = open_page("section.html", """S => { S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' };
      S.checklists[1].name = '↪️ ' + S.checklists[1].name; }""")
    ns2.wait_for_selector(".cl")
    btns = ns2.locator(".my-btn").all_inner_texts()
    check(btns[1] == "＋ Cards (1) ▾" and ns2.locator(".all-btn").inner_text() == "＋ All cards (7) ▾",
          f"an NS checklist: only its item with its own priority (🔴) is offered: {btns}")
    ns2.close()

    # a big epic folds checklists so the section stays under Trello's 1500 px cap (no scroll there)
    big = open_page("section.html", """S => {
      const who = ['@maria_petrenko','@olenashevchenko0711','@tarasbondar','@sofia_melnyk']; let n = 0;
      S.checklists = Array.from({length: 12}, (_, ci) => ({ id: 'clx' + ci, name: 'List ' + ci, pos: ci, checkItems: Array.from({length: 6}, (_, k) => {
        n++; return { id: ('it' + n).padStart(24, '0'), name: 'Task ' + n + ' ' + who[n % 4] + ' ' + who[(n + 1) % 4], state: 'incomplete', pos: k }; }) }));
      S.checklists[11].checkItems.forEach(i => i.state = 'complete'); }""")
    big.wait_for_selector(".cl")
    big.wait_for_timeout(600)
    hb = big.evaluate("Math.ceil(document.getElementById('root').getBoundingClientRect().height)")
    fl = big.evaluate("[...document.querySelectorAll('section.cl.folded')].map(s => s.getAttribute('data-cl'))")
    check(hb <= 1480 and len(fl) > 0 and "clx11" in fl and big.locator(".fold-hint").count() == 0,
          f"a big epic fits under 1500 px: {hb}px, folded {fl} (a finished checklist first), no hint line")
    big.locator("section.cl.folded .cl-name").first.click()
    big.wait_for_timeout(300)
    opened = fl[0] if fl[0] != "clx11" else fl[1]
    hb2 = big.evaluate("Math.ceil(document.getElementById('root').getBoundingClientRect().height)")
    check(hb2 <= 1480, f"opening a folded checklist folds another, still fits: {hb2}px")
    big.close()
    small = open_page("section.html", AS_MARIA)
    small.wait_for_selector(".cl")
    small.wait_for_timeout(400)
    check(small.locator("section.cl.folded").count() == 0, "a small epic: nothing folded")
    small.locator("section.cl .cl-name").first.click()
    small.wait_for_timeout(200)
    check(small.locator("section.cl.folded").count() == 1, "a click on a checklist's name folds it")
    small.close()

    one = open_page("section.html", ONE_CHECKLIST)
    one.wait_for_selector(".cl")
    check(one.locator(".all-btn").count() == 0, "an epic with one checklist has no '＋ All cards' (its own '＋ Cards' does the same)")
    one.close()

    # ---------- "Epic name in titles" in the "＋ Cards" menus ----------
    te = open_page("section.html", AS_MARIA)
    te.wait_for_selector(".cl")
    te.locator(".my-btn").first.click()
    te.wait_for_selector(".my-menu button.tt-ck")
    ck = te.locator(".my-menu button.tt-ck")
    epic = te.evaluate("window.__state.card.name")
    check("on" not in (ck.get_attribute("class") or "") and not te.locator(".tt-eg").inner_text().endswith(" / " + epic),
          "a checkbox 'Epic name in titles' in the menu, off by default, the example without the epic")
    ck.click()
    te.wait_for_function("window.__state.plugin.card.titleEpic === true", timeout=3000)
    check(te.locator(".tt-eg").inner_text().endswith(" / " + epic), f"switched on: saved on the epic, the example ends with it: {te.locator('.tt-eg').inner_text()}")
    te.screenshot(path=str(OUT / "title-epic-menu.png"))
    te.locator(".my-x").first.click()
    te.locator(".all-btn").click()
    te.wait_for_selector(".all-menu button.tt-ck.on")
    check(True, "the same choice shows in '＋ All cards'")
    te.locator(".my-x").first.click()
    before = set(te.evaluate("Object.keys(window.__state.cards)"))
    te.locator(".chip.add").first.click()
    te.wait_for_function("(n) => Object.keys(window.__state.cards).length > n", arg=len(before), timeout=5000)
    made = [c for k, c in te.evaluate("window.__state.cards").items() if k not in before]
    check(made and made[0]["name"].endswith(" / " + epic), f"a card from a chip ends with ' / epic': {made[0]['name'] if made else made}")
    # a priority emoji stays first
    pr = te.evaluate("""async () => {
      const t = TrelloPowerUp.iframe(); const d = await EpicTodo.load(t);
      return EpicTodo.newCardName(d, { name: '🔴 Approve with legal' }, { name: 'Retail' });
    }""")
    check(pr == "🔴 Approve with legal — Retail / " + epic, f"a priority emoji stays first: {pr}")
    pr2 = te.evaluate("""async () => {
      const t = TrelloPowerUp.iframe(); const d = await EpicTodo.load(t);
      return EpicTodo.newCardName(d, { name: 'QA on staging' }, { name: '🔴 ZYN SDK' });
    }""")
    check(pr2 == "QA on staging — 🔴 ZYN SDK / " + epic, f"a checklist's emoji stays in its place: {pr2}")
    kn = te.evaluate("""async () => {
      const t = TrelloPowerUp.iframe(); const d = await EpicTodo.load(t);
      const on = EpicTodo.newKidCardName(d, { name: '🟠 GUNIA merch' }); d.titleEpic = false;
      return [on, EpicTodo.newKidCardName(d, { name: '🟠 GUNIA merch' })];
    }""")
    check(kn == ["🟠 GUNIA merch / " + epic, "🟠 GUNIA merch"], f"checklist cards follow the checkbox too: {kn}")
    kc = te.evaluate("""async () => {
      const t = TrelloPowerUp.iframe(); const d = await EpicTodo.load(t);
      const cl = d.checklists[1];
      await EpicTodo.addChecklistCards(t, d, cl.id, '%s');
      return Object.values(window.__state.cards).filter(c => (c.checklists || []).length && c.name.indexOf(cl.name) === 0).map(c => c.name);
    }""" % MARIA)
    check(kc == ["Retail SDK - 26.11 / " + epic], f"with the checkbox on, '☰ Checklist' makes 'Checklist / Epic': {kc}")
    te.close()

    # ---------- the epic's labels on new cards ----------
    LAB = """S => { S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' };
      S.card.labels = [{ id: 'lab_smm', name: 'SMM', color: 'green' }, { id: 'lab_zyn', name: 'ZYN', color: 'orange_light' }, { id: 'lab_q4', name: 'Q4', color: 'purple' }]; }"""
    lp = open_page("section.html", LAB)
    lp.wait_for_selector(".cl")
    check(lp.locator(".lab-row").count() == 0 and lp.locator(".lab-cap").count() == 0, "no labels row above the list: the labels live in the ＋ Cards menu")
    lp.locator("section.cl").first.locator("button.my-btn").click()
    lp.wait_for_selector(".my-menu .my-labs .lab-row")
    chips = lp.locator(".my-menu button.lab-chip").all_inner_texts()
    check(chips == ["✓ SMM", "✓ ZYN", "✓ Q4"], f"the ＋ Cards menu has the epic's labels, all on by default: {chips}")
    lp.locator(".my-menu button.lab-chip").nth(2).click()
    lp.wait_for_function("(window.__state.plugin.card.labelsOff || []).indexOf('lab_q4') !== -1", timeout=3000)
    check("off" in lp.locator(".my-menu button.lab-chip").nth(2).get_attribute("class"), "a click switches a label off (saved on the epic)")
    check(lp.locator(".my-menu").count() == 1, "the menu stays open after a label is switched")
    lp.locator(".my-menu button.my-x").click()
    lp.locator("button.all-btn").click()
    lp.wait_for_selector(".my-menu.all-menu .my-labs .lab-row")
    check(lp.locator(".my-menu.all-menu button.lab-chip.off").count() == 1, "＋ All cards shows the same labels (Q4 off)")
    lp.locator(".my-menu button.my-x").click()
    lp.locator(".chip.add").first.click()
    lp.wait_for_function("Object.values(window.__state.cards).some(c => (c.idLabels || []).length)", timeout=5000)
    made = [c for c in lp.evaluate("Object.values(window.__state.cards)") if c.get("idLabels")]
    check(made and made[-1]["idLabels"] == ["lab_smm", "lab_zyn"], f"a new card gets only the labels that are on: {made[-1]['idLabels'] if made else made}")
    lp.screenshot(path=str(OUT / "labels-row.png"))
    lp.close()
    nolab = open_page("section.html", AS_MARIA)
    nolab.wait_for_selector(".cl")
    nolab.locator("section.cl").first.locator("button.my-btn").click(); nolab.wait_for_selector(".my-menu")
    check(nolab.locator(".lab-row").count() == 0, "an epic without labels: no labels block in the menu")
    nolab.close()

    check(not errors, f"no JS errors: {errors}")
    b.close()

srv.shutdown()
print("\nFAILED:" if fails else "\nALL PASSED", *fails, sep="\n  ")
sys.exit(1 if fails else 0)
