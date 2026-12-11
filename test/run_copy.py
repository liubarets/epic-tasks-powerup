"""A copied epic (a new sprint): done items stay behind, "Next sprint" marks are dropped; once, and only on the copy."""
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
SETUP = """S => {
  const ci = (n, name, st) => ({ id: 'ci' + String(8000 + n).padStart(22, '0'), name, state: st || 'incomplete', pos: 800000 + n * 1000, due: null, idMember: null });
  S.checklists[1].checkItems[1].name = '↪️ Approve with legal @maria_petrenko';
  S.checklists[1].name = '↪️ Retail SDK - 26.11';
  S.checklists.push({ id: 'cl9', name: 'Launch prep 20.11', pos: 9, checkItems: [ci(1, 'Brief @maria_petrenko', 'complete'), ci(2, 'Visuals @tarasbondar', 'complete')] });
  if (!window.__copy) return;
  // the original epic: the same checklists (own ids), and who had which card there
  const mid = n => 'mem' + String(n).padStart(21, '0'), key = (i, m) => String(i).slice(-10) + ':' + String(m).slice(-8);
  const oid = 'card0000000000000original';
  const orig = JSON.parse(JSON.stringify(S.checklists));
  orig.forEach((cl, ci) => { cl.id = 'ocl' + ci; cl.checkItems.forEach((it, ii) => { it.id = 'oi' + String(ci * 100 + ii).padStart(22, '0'); }); });
  S.cards.ORIG = { id: oid, shortLink: 'ORIG', name: 'Epic', idList: 'L_epics', idMembers: [], closed: false, checklists: orig };
  const add = (sl, name, list, m) => { S.cards[sl] = { id: 'card' + sl.padStart(20, '0'), shortLink: sl, name, idList: list, idMembers: [mid(m)], closed: false, pos: 1 }; };
  add('SO1', 'Speeches — sofia', 'L_prog', 4);   // Sofia took "Spring merch - speeches" but isn't @tagged in it
  add('OL1', 'Video big — olena', 'L_done', 2); add('TA1', 'Video big — taras', 'L_prog', 3); add('MA1', 'Approve — maria', 'L_done', 1);
  const L = {};
  L[key(orig[0].checkItems[4].id, mid(2))] = 'OL1'; L[key(orig[0].checkItems[4].id, mid(3))] = 'TA1'; L[key(orig[0].checkItems[0].id, mid(1))] = 'MA1';
  L[key(orig[0].checkItems[5].id, mid(4))] = 'SO1';
  // Sofia's checklist card for Spring merch was archived (cancelled) with her "Video for big entry" item ticked: it doesn't count
  S.cards.SOK = { id: 'card' + 'SOK'.padStart(20, '0'), shortLink: 'SOK', name: 'Spring merch', idList: 'L_prog', idMembers: [mid(4)], closed: true, pos: 1,
    checklists: [{ id: 'kcl1', name: 'Spring merch', pos: 1, checkItems: [{ id: 'kit00000000000000000big1', name: 'Video big', state: 'complete', pos: 1 }] }] };
  const G = {}; G[String(orig[0].id).slice(-10) + ':' + mid(4).slice(-8)] = { s: 'SOK', i: { [String(orig[0].checkItems[4].id).slice(-10)]: 'big1'.padStart(8, '0').slice(-8) } };
  G[String(orig[0].id).slice(-10) + ':' + mid(4).slice(-8)].i[String(orig[0].checkItems[4].id).slice(-10)] = 'kit00000000000000000big1'.slice(-8);
  S.plugin[oid] = { epic: oid, links: L, groups: G };
  // Trello's copy unticks every item of the copy
  S.checklists.forEach(cl => cl.checkItems.forEach(it => { it.state = 'incomplete'; }));
  S.plugin.card.epic = oid;   // Teamload data copied from the original
}"""
def page(b, copy):
    pg = b.new_page(viewport={"width": 473, "height": 1600})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))
    pg.add_init_script(f"window.__copy = {json.dumps(copy)}; window.__mockPatch = " + SETUP)
    pg.goto(f"{BASE}/section.html"); pg.wait_for_selector(".item"); pg.wait_for_timeout(1500)
    return pg, errs
names = lambda pg: [[i["name"] for i in c["checkItems"]] for c in pg.evaluate("window.__state.checklists")]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    # the epic itself: nothing changes
    pg, errs = page(b, False)
    N = names(pg)
    check(any("Check WEB&B2C" in n for n in N[0]) and len(N) == 3, f"the original epic keeps its done items and checklists ({[len(x) for x in N]})")
    check(any(n.startswith("↪️") for n in N[1]), "… and its Next sprint marks")
    check(not errs, f"no JS errors: {errs[:3]}")
    pg.close()
    # its copy (the new sprint)
    pg, errs = page(b, True)
    S = pg.evaluate("window.__state")
    N = names(pg)
    check(not any("Check WEB&B2C" in n for n in N[0]), f"the copy: the done item is not carried over ({N[0]})")
    check(not any(n.startswith("Approve with legal") for n in N[0]), "the copy: an item everyone on it finished (cards in Done) is not carried over, even unticked")
    big = [n for n in N[0] if "Video for big entry" in n]
    check(len(big) == 1 and "@olenashevchenko0711" not in big[0] and "@tarasbondar" in big[0] and "@sofia_melnyk" in big[0],
          f"the copy: someone who finished loses the tag, the others keep it, the item stays ({big})")
    sp = [n for n in N[0] if "speeches for frontliners" in n]
    check(len(sp) == 1 and "@sofia_melnyk" in sp[0] and "@v_kim" in sp[0], f"the copy: someone with a card but no @tag (not finished) gets the tag written in ({sp})")
    check(len(N[0]) == 4, f"the copy: 4 of 6 items left in Spring merch ({len(N[0])})")
    cl9 = [c for c in S["checklists"] if c["id"] == "cl9"]
    check(len(cl9) == 1 and not cl9[0]["checkItems"], "the copy: a checklist with only done items stays, empty")
    check(not any(n.startswith("↪️") for n in sum(N, [])), f"the copy: Next sprint items lose the mark ({N[1]})")
    check(not S["checklists"][1]["name"].startswith("↪️"), f"the copy: a Next sprint checklist loses the mark ({S['checklists'][1]['name']!r})")
    check(any("Approve with legal" in n for n in N[1]), "the copy: open items stay")
    check(S["plugin"]["card"].get("epic") == S["card"]["id"] and not S["plugin"]["card"].get("links"), "the copy is claimed: its own Teamload data, no links of the original")
    shown = pg.locator(".item").all_inner_texts()
    check(len(shown) == sum(len(x) for x in N) and not any("Brief" in x for x in shown), f"the section shows the tidied copy at once ({len(shown)} rows)")
    # tidied once: a done item later on stays (it's this sprint's)
    pg.evaluate("window.__state.checklists[0].checkItems[0].state = 'complete'")
    pg.evaluate("window.EpicSection.refresh()"); pg.wait_for_timeout(1500)
    check(pg.evaluate("window.__state.checklists[0].checkItems[0].state") == "complete" and len(names(pg)[0]) == len(N[0]),
          "tidied only once: an item done later in this sprint stays")
    check(not errs, f"no JS errors: {errs[:3]}")
    pg.close()
    b.close()
print("ALL PASSED" if not fails else f"{len(fails)} FAILED")
sys.exit(1 if fails else 0)
