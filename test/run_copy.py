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
  if (window.__copy) S.plugin.card.epic = 'card0000000000000original';   // Teamload data copied from another epic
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
    check(not any("Check WEB&B2C" in n for n in N[0]) and len(N[0]) == 5, f"the copy: the done item is not carried over ({len(N[0])} of 6 left)")
    check(all(c["id"] != "cl9" for c in S["checklists"]), "the copy: a checklist with only done items goes too")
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
