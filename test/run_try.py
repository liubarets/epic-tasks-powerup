"""Settings → "Try new looks": the person's own row look and steps look, applied to an open epic at once."""
import functools, http.server, pathlib, threading, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
MOCK = (ROOT / "test" / "mock-powerup.js").read_text(encoding="utf-8")
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{srv.server_port}"
ME = """S => { const ci = (n, name, st) => ({ id: 'ci' + String(7000 + n).padStart(22, '0'), name, state: st || 'incomplete', pos: 900000 + n * 1000, due: null, idMember: null });
  S.checklists[1].checkItems.push(ci(1, 'Create the project: - make the sheet @maria_petrenko', 'complete'), ci(2, 'Create the project: - agree with the team @tarasbondar')); }"""
fails = []
def check(ok, msg):
    print(("PASS " if ok else "FAIL ") + msg)
    if not ok: fails.append(msg)
def prep(pg):
    pg.route("https://p.trellocdn.com/power-up.min.js", lambda r: r.fulfill(body=MOCK, content_type="application/javascript"))
    pg.route("https://p.trellocdn.com/power-up.min.css", lambda r: r.fulfill(body="", content_type="text/css"))
    pg.route("https://ds-cdn.prod-east.frontend.public.atl-paas.net/**", lambda r: r.fulfill(body=b"", content_type="font/woff2"))
    pg.add_init_script("window.__mockPatch = " + ME)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 473, "height": 1400})
    sec = ctx.new_page(); errs = []; sec.on("pageerror", lambda e: errs.append(str(e))); prep(sec)
    sec.goto(f"{BASE}/section.html"); sec.wait_for_selector(".item"); sec.wait_for_timeout(600)
    cls = lambda: sec.evaluate("document.documentElement.className")
    check("rm-plus" in cls() and "bp-float" in cls() and "pm-roll" in cls() and "st-off" in cls(), f"by default: the plate that avoids people, + To do on a person, no steps ({cls()})")
    check(sec.locator(".grp").count() == 0, "no task groups by default")
    st = ctx.new_page(); st.on("pageerror", lambda e: errs.append(str(e))); prep(st)
    st.goto(f"{BASE}/settings.html"); st.wait_for_selector("#try-rows"); st.wait_for_timeout(400)
    st.screenshot(path=str(ROOT / "test" / "out" / "settings-try.png"), full_page=True)
    st.select_option("#try-rows", "plus"); st.select_option("#try-steps", "tree"); st.wait_for_timeout(600)
    st.select_option("#try-place", "col"); st.wait_for_timeout(400)
    check("bp-col" in cls(), f"where the buttons go switches too ({cls()})")
    st.select_option("#try-place", "over"); st.wait_for_timeout(400)
    check("rm-plus" in cls() and "st-tree" in cls(), f"the open epic switches at once ({cls()})")
    check(sec.locator(".grp").count() == 1, "the 'Create the project: - …' items show as one task")
    check("Applied" in st.inner_text("#try-msg"), "settings says it's applied")
    saved = st.evaluate("window.__state.plugin.member && window.__state.plugin.member.tryout")
    check(saved == {"rowMode": "plus", "steps": "tree", "barPlace": "over"}, f"saved for this person only (member / private): {saved}")
    st.select_option("#try-rows", "now"); st.select_option("#try-steps", "off"); st.wait_for_timeout(600)
    check("rm-now" in cls() and "st-off" in cls() and sec.locator(".grp").count() == 0, "back to as now")
    check(not errs, f"no JS errors: {errs[:3]}")
    b.close()
print("ALL PASSED" if not fails else f"{len(fails)} FAILED")
sys.exit(1 if fails else 0)
