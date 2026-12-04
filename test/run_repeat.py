"""Repeating cards (js/repeat.js, repeat.html): the Repeat settings, the badges, and copies in every N-th sprint's
TO DO column, against a mocked Trello. Run from the repo root:  python3 test/run_repeat.py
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
# Weekly sprints; a "Weekly planning" card in TO DO SP49 with a half-ticked checklist, a label and 1 point.
BOARD = """S => {
  S.me = { id: 'mem' + '1'.padStart(21, '0'), username: 'maria_petrenko', fullName: 'Maria Petrenko' };
  S.lists = [{ id: 'L_s49', name: 'SPRINT 49' }, { id: 'L_s50', name: 'SPRINT 50' }, { id: 'L_s51', name: 'SPRINT 51' },
             { id: 'L_t49', name: 'TO DO SP49' }, { id: 'L_prog', name: 'IN PROGRESS' }, { id: 'L_done', name: 'DONE' }];
  S.plugin.board.cfg = { todoListId: null, doneListIds: ['L_done'], position: 'top', autoComplete: true };
  S.board.customFields = [{ id: 'f_sp', name: 'Story points', type: 'number' }];
  S.cards.W = { id: 'cardW'.padStart(24, '0'), shortLink: 'W', name: 'Weekly planning', idList: 'L_t49', idMembers: [S.me.id],
    idLabels: ['lab_green'], closed: false, pos: 1, desc: 'Plan the week', badges: { attachments: 0 },
    customFieldItems: [{ idCustomField: 'f_sp', value: { number: '1' } }],
    checklists: [{ id: 'clW', name: 'Steps', pos: 1, checkItems: [
      { id: 'itW1'.padStart(24, '0'), name: 'Agenda', state: 'complete', pos: 1 },
      { id: 'itW2'.padStart(24, '0'), name: 'Capacity', state: 'incomplete', pos: 2 }] }] };
  WHO
}"""

def patch(who):
    return BOARD.replace("WHO", who)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 720, "height": 900}, device_scale_factor=2)
    errors = []

    def open_page(path, pt=None, w=None):
        pg = ctx.new_page()
        if w: pg.set_viewport_size(w)
        pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
        pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
        pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))   # Trello's font: not reachable here
        pg.on("pageerror", lambda e: errors.append(f"{path}: {e}"))
        pg.on("console", lambda m: errors.append(f"{path}: {m.text}") if m.type == "error" else None)
        if pt:
            pg.add_init_script("window.__mockPatch = " + pt)
        pg.goto(f"{BASE}/{path}")
        return pg

    # ---------- the Repeat popup on the card ----------
    pp = open_page("repeat.html", patch("S.card = S.cards.W;"), {"width": 304, "height": 520})
    pp.wait_for_selector("button.rp-opt")
    opts = pp.locator("button.rp-opt").all_inner_texts()
    check(opts == ["Off", "1", "2", "3", "4", "5", "6", "8", "12"] and "on" in pp.locator("button.rp-off").get_attribute("class"),
          f"Off + periods 1–12 weeks, 'Off' chosen for a card that doesn't repeat: {opts}")
    pp.locator("button.rp-opt[data-n=\"2\"]").click()
    nxt = pp.inner_text(".rp-next")
    check("TO DO SP51" in nxt and "SP53" in nxt, f"counts from the card's sprint (49): {nxt}")
    check("maria" in pp.inner_text(".rp-who").lower(), "for: the card's members")
    pp.screenshot(path=str(OUT / "repeat-popup.png"))
    pp.click("button.rp-save")
    pp.wait_for_function("window.__state.closed >= 1", timeout=3000)
    st = pp.evaluate("window.__state")
    rep = st["plugin"]["board"].get("rep", {}).get("s", {})
    sid = (st["plugin"].get("cardW".zfill(24)) or {}).get("rs")
    check(sid and rep.get(sid) == {"c": "cardW".zfill(24), "n": 2, "s": 49, "l": 49, "p": "t"},
          f"saved: the series on the board, its id on the card: {sid} {rep}")
    pp.close()
    REP = json.dumps({"s": {sid: rep[sid]}}) if sid else "{}"
    WITH_REP = "S.plugin.board.rep = " + REP + "; S.plugin[S.cards.W.id] = { rs: '" + str(sid) + "' };"

    # ---------- badges ----------
    ip = open_page("index.html", patch(WITH_REP + " S.card = S.cards.W;"))
    ip.wait_for_function("!!window.__caps")
    got = ip.evaluate("""async () => { const t = TrelloPowerUp.iframe();
      await new Promise(r => setTimeout(r, 3100));
      const front = await window.__caps['card-badges'](t);
      const detail = await window.__caps['card-detail-badges'](t);
      window.__state.card = { id: 'card00000000000000000epic', name: 'Epic', idList: 'L_s49', badges: { checkItems: 3 } };
      await new Promise(r => setTimeout(r, 3100));
      const onEpic = await window.__caps['card-detail-badges'](t);
      return { front: front.map(x => x.text), detail: detail.map(x => [x.title, x.text, x.color]), onEpic: onEpic.map(x => x.title) }; }""")
    check("2w" in got["front"], f"a repeat badge on the card on the board: {got['front']}")
    check(["Repeat", "Every 2 weeks", None] in got["detail"], f"'Repeat' in the card, next to Story points: {got['detail']}")
    check("Repeat" not in got["onEpic"], f"no Repeat on an epic (a card in a SPRINT list): {got['onEpic']}")
    ip.close()

    # ---------- copies: with the first card of sprint 51 (TO DO SP51 is made), from an archived card ----------
    ARCH = WITH_REP + " S.cards.W.closed = true; S.cards.W.idList = 'L_done';"
    sp = open_page("section.html", patch(ARCH + " S.card.idList = 'L_s51';"))
    sp.wait_for_selector(".chip.add")
    sp.locator(".chip.add").first.click()
    sp.wait_for_function("window.__state.copies >= 1", timeout=6000)
    sp.wait_for_timeout(800)
    st = sp.evaluate("window.__state")
    t51 = [l for l in st["lists"] if l["name"] == "TO DO SP51"]
    copies = [c for c in st["cards"].values() if c.get("name") == "Weekly planning" and c["id"] != "cardW".zfill(24)]
    cp = copies[0] if copies else {}
    items = [i["state"] for cl in cp.get("checklists", []) for i in cl["checkItems"]]
    check(t51 and cp.get("idList") == t51[0]["id"], f"the copy is in the new TO DO SP51: {cp.get('idList')}")
    check(cp.get("idMembers") == [MARIA] and cp.get("idLabels") == ["lab_green"] and items == ["incomplete", "incomplete"] and
          (cp.get("customFieldItems") or [{}])[0].get("value", {}).get("number") == "1",
          f"members, labels, points kept; checklist unticked: {cp.get('idMembers')} {cp.get('idLabels')} {items}")
    check((st["plugin"].get(cp.get("id")) or {}).get("rs") == sid, "the copy belongs to the series")
    sr = st["plugin"]["board"]["rep"]["s"][sid]
    check(sr["l"] == 51 and sr["c"] == cp.get("id"), f"the series moves on: last 51, the copy is copied next: {sr}")
    sp.close()

    # the same, but the copy for SP51 is already in the column: none is added
    DUP = WITH_REP + " S.lists.push({ id: 'L_t51', name: 'TO DO SP51' }); S.card.idList = 'L_s51';" + \
          " S.cards.X = { id: 'cardX'.padStart(24, '0'), shortLink: 'X', name: 'Weekly planning', idList: 'L_t51', idMembers: [], closed: false, pos: 5, badges: {} };" + \
          " S.plugin[S.cards.X.id] = { rs: '" + str(sid) + "' };"
    dp = open_page("section.html", patch(DUP))
    dp.wait_for_selector(".chip.add")
    dp.wait_for_timeout(1500)
    st = dp.evaluate("window.__state")
    check(not st.get("copies") and st["plugin"]["board"]["rep"]["s"][sid]["l"] == 51,
          f"a copy already in TO DO SP51 counts: none added, the series notes it ({st.get('copies')})")
    dp.close()

    # the newest copy was deleted (not archived): an earlier copy (h) is copied instead, the series goes on
    GONE = WITH_REP + " S.plugin.board.rep.s['" + str(sid) + "'].c = 'deleted0000000000000000'; S.plugin.board.rep.s['" + str(sid) + "'].h = [S.cards.W.id]; S.card.idList = 'L_s51';"
    gp = open_page("section.html", patch(GONE))
    gp.wait_for_selector(".chip.add")
    gp.locator(".chip.add").first.click()
    gp.wait_for_function("window.__state.copies >= 1", timeout=6000)
    gp.wait_for_timeout(800)
    st = gp.evaluate("window.__state")
    sr = st["plugin"]["board"]["rep"]["s"][sid]
    check(sr["l"] == 51 and sr["c"] != "deleted0000000000000000" and "deleted0000000000000000" in (sr.get("h") or []),
          f"a deleted newest copy doesn't stop the series: {sr}")
    gp.close()

    # sprint 50 is not due for an every-2-weeks card
    s50 = open_page("section.html", patch(WITH_REP + " S.card.idList = 'L_s50';"))
    s50.wait_for_selector(".chip.add")
    s50.locator(".chip.add").first.click()
    s50.wait_for_function("window.__state.lists.some(l => l.name === 'TO DO SP50')", timeout=5000)
    s50.wait_for_timeout(1200)
    check(not s50.evaluate("window.__state.copies"), "TO DO SP50: not due, no copy")
    s50.close()

    # ---------- the board: the newest TO DO column gets what's due (made by hand, no epic opened) ----------
    bd = open_page("index.html", patch(WITH_REP + " S.lists.push({ id: 'L_t51', name: 'TO DO SP51' });"))
    bd.wait_for_function("!!window.__caps")
    bd.evaluate("async () => { await window.__caps['board-buttons'](TrelloPowerUp.iframe()); }")
    bd.wait_for_function("window.__state.copies >= 1", timeout=5000)
    check(True, "opening the board adds the copy due in the newest TO DO column")
    bd.close()

    # ---------- a copy already made for a later sprint is named, so the next sprint doesn't look skipped ----------
    made = open_page("repeat.html", patch(WITH_REP + " S.card = S.cards.W; S.plugin.board.rep.s[Object.keys(S.plugin.board.rep.s)[0]].l = 51;"), {"width": 304, "height": 560})
    made.wait_for_selector(".rp-next")
    txt = made.inner_text(".rp-next")
    check("Already copied to TO DO SP51" in txt and "Next copy in TO DO SP53" in txt, f"the copy already made is named: {txt}")
    made.close()

    # ---------- "Don't repeat" on a copy ends the series ----------
    cancel = open_page("repeat.html", patch(WITH_REP + " S.card = S.cards.W;"), {"width": 304, "height": 520})
    cancel.wait_for_selector("button.rp-opt.on")
    check(cancel.locator("button.rp-opt.on").inner_text() == "2", "the popup shows the series' period")
    cancel.locator("button.rp-off").click()
    check(cancel.locator(".rp-next").count() == 0, "no 'next copy' line when it doesn't repeat")
    cancel.click("button.rp-save")
    cancel.wait_for_function("window.__state.closed >= 1", timeout=3000)
    st = cancel.evaluate("window.__state")
    check(st["plugin"]["board"]["rep"]["s"] == {} and "rs" not in (st["plugin"].get("cardW".zfill(24)) or {}), "'Don't repeat' ends the series")
    cancel.close()

    real = [e for e in errors if "favicon" not in e]
    check(not real, f"no JS errors: {real}")
    b.close()

srv.shutdown()
print("\nFAILED:" if fails else "\nALL PASSED", *fails, sep="\n  ")
sys.exit(1 if fails else 0)
