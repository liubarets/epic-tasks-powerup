"""Repeating cards: a stale tab can't drop series; two pages copying at once leave one copy."""
import functools, http.server, pathlib, threading, sys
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
  const src = { id: 'card00000000000000000src1', shortLink: 'SRC1', name: 'Weekly sync', idList: 'L_prog', idMembers: [], idLabels: [], closed: false, pos: 1, badges: { attachments: 0 } };
  S.cards.SRC1 = src; S.plugin[src.id] = { rs: 'abc' };
  S.plugin.board.rep = { s: { abc: { c: src.id, n: 1, s: 49, l: 49, p: 't' }, xyz: { c: src.id, n: 4, s: 49, l: 49, p: 't' } } };
}"""
def page(b):
    pg = b.new_page(viewport={"width": 473, "height": 1200})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))
    pg.add_init_script("window.__mockPatch = " + SETUP)
    pg.goto(f"{BASE}/section.html"); pg.wait_for_selector(".item"); pg.wait_for_timeout(800)
    return pg, errs
RUN = "async () => { const t = TrelloPowerUp.iframe(); return await window.EpicRepeat.run(t, 50, 'L_todo', { now: true }); }"
COPIES = "() => Object.values(window.__state.cards).filter(c => c.idList === 'L_todo' && (window.__state.plugin[c.id] || {}).rs === 'abc')"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    # 1. a tab whose Power-Up data is old (no series "xyz" in it) runs the copies: "xyz" survives
    pg, errs = page(b)
    pg.evaluate("window.__staleBoard = { rep: { s: { abc: JSON.parse(JSON.stringify(window.__state.plugin.board.rep.s.abc)) } } }")
    made = pg.evaluate(RUN)
    rep = pg.evaluate("window.__state.plugin.board.rep.s")
    check(made == 1 and len(pg.evaluate(COPIES)) == 1, f"the copy is made ({made})")
    check("xyz" in rep, f"a stale tab writing the series keeps the ones it didn't know about ({sorted(rep)})")
    check(rep["abc"]["l"] == 50, "and records the sprint for the one it copied")
    check(not errs, f"no JS errors: {errs[:3]}")
    pg.close()
    # 2. someone else's copy appears between the first look and the copy: no second copy
    pg, errs = page(b)
    pg.evaluate("""() => { let n = 0; window.__onListCards = (id, S, add) => { n++; if (id === 'L_todo' && n === 2) add('card0000000000000000other', 'Weekly sync', 'L_todo', { rs: 'abc' }); }; }""")
    made = pg.evaluate(RUN)
    check(made == 0 and len(pg.evaluate(COPIES)) == 1, f"another page's copy found just before copying: none made here ({made}, {len(pg.evaluate(COPIES))})")
    check(pg.evaluate("window.__state.plugin.board.rep.s.abc.c") == "card0000000000000000other", "the series points at that copy")
    pg.close()
    # 3. both copied at the same moment: the older copy stays, this page archives its own
    pg, errs = page(b)
    pg.evaluate("""() => { let n = 0; window.__onListCards = (id, S, add) => { n++; if (id === 'L_todo' && n === 3) add('0000000000000000000000aa', 'Weekly sync', 'L_todo', { rs: 'abc' }); }; }""")
    made = pg.evaluate(RUN)
    open_ = [c for c in pg.evaluate(COPIES) if not c["closed"]]
    check(len(open_) == 1 and open_[0]["id"] == "0000000000000000000000aa", f"two copies at once: one stays open, the older ({[c['id'] for c in open_]})")
    check(pg.evaluate("window.__state.plugin.board.rep.s.abc.c") == "0000000000000000000000aa", "the series points at the one that stayed")
    check(not errs, f"no JS errors: {errs[:3]}")
    pg.close()
    b.close()
print("ALL PASSED" if not fails else f"{len(fails)} FAILED")
sys.exit(1 if fails else 0)
