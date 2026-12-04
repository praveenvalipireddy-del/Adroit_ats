"""Extension 1.10.0, with the real extension in Edge on labelled fixture pages (the AI is a stub - no cost):
1. A form inside an open shadow root (as LinkedIn's newer windows and web-component careers pages draw them):
   name, email and a Yes/No question filled; the Next button found.
2. A date box for the start date: the notice period as a date ("2 weeks" -> today + 14 days).
3. A Lever-style place box (it clears itself unless a suggestion is picked): the city typed, the suggestion clicked.
Run: python test_extension_v1100_browser.py
"""
import io
import json
import os
import socket
import sys
import tempfile
import threading
import zipfile
from datetime import date, timedelta

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_ext_v1100.db")
os.environ["DATABASE_URL"] = ""
for k in ("GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "APIFY_API_TOKEN", "APOLLO_API_KEY"):
    os.environ[k] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import models  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
EMAIL = "v1100@example.invalid"
REC = uid(models.create_user("Tess V1100test", EMAIL, "V1100-pass-1", role="Recruiter", region="USA,India,Canada"))
C = models.create_candidate("Nina Shadowtest", "nina.fixture@example.invalid", phone="4165550177", title="Security Analyst",
                            location="Toronto, Ontario", country="Canada", assigned_user_id=REC,
                            resume_text="Nina Shadowtest - Security Analyst (labelled test fixture)")
client = app_module.app.test_client()
with client.session_transaction() as s_:
    s_["user"] = {"id": REC, "name": "Tess", "role": "Recruiter", "email": EMAIL}
client.put(f"/api/consultants/{C}", json={"autofill_answers": {"city": "Toronto", "state": "Ontario", "notice_period": "2 weeks",
                                                                "work_authorized_ca": "Yes", "needs_sponsorship_ca": "No"}})
KEY = client.post("/api/extension/key").get_json()["key"]
app_module._ext_ai = lambda system, prompt, max_tokens: '{"answers": {}}'

z = client.get("/extension/jobhunt-autofill.zip")
with socket.socket() as sk:
    sk.bind(("127.0.0.1", 0))
    port = sk.getsockname()[1]
server = make_server("127.0.0.1", port, app_module.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{port}"
ext_dir = os.path.join(tmp_dir, "ext")
zipfile.ZipFile(io.BytesIO(z.data)).extractall(ext_dir)
ext_dir = os.path.join(ext_dir, "jobhunt-autofill")
with open(os.path.join(ext_dir, "config.js"), "w") as f:
    f.write(f"const JH_DEFAULT_SERVER = {json.dumps(BASE)};\n")

DESC = "Labelled fixture application page for the extension test. Security analyst role, SIEM and incident response work. " * 4
URL = "https://jobs.lever.co/fixtureshadow/11111111-2222-3333-4444-555555555555/apply"
PAGE = f"""<!doctype html><html><head><title>Security Analyst (Fixture)</title>
<script type="application/ld+json">{{"@type":"JobPosting","title":"Security Analyst (Fixture)","hiringOrganization":{{"name":"Fixture Shadow Co"}},
"jobLocation":{{"address":{{"addressLocality":"Toronto","addressRegion":"ON"}}}},"description":"{DESC}"}}</script>
</head><body><h1>Security Analyst (Fixture)</h1>
<form onsubmit="return false">
  <label for="start">Earliest start date</label><input type="date" id="start">
  <label for="loc">Current location</label><input id="loc" name="location" class="location-input" autocomplete="off">
  <div class="dropdown-results" id="results"></div>
</form>
<div id="host"></div>
<script>
// a Lever-style place box: suggestions after typing; leaving it without picking one clears it
const loc = document.getElementById('loc'), results = document.getElementById('results');
let picked = '';
loc.addEventListener('input', () => {{
  picked = '';
  results.innerHTML = '';
  const q = loc.value.toLowerCase();
  if (q.length < 2) return;
  setTimeout(() => {{
    ['Toronto, Ontario, Canada', 'Toronto, Ohio, United States'].filter(x => x.toLowerCase().startsWith(q)).forEach(x => {{
      const d = document.createElement('div'); d.className = 'dropdown-location'; d.textContent = x;
      d.addEventListener('click', () => {{ picked = x; loc.value = x; results.innerHTML = ''; }});
      results.appendChild(d);
    }});
  }}, 300);
}});
loc.addEventListener('blur', () => setTimeout(() => {{ if (!picked) loc.value = ''; }}, 50));
// a form inside an open shadow root
const sh = document.getElementById('host').attachShadow({{ mode: 'open' }});
sh.innerHTML = '<div role="dialog"><label for="fn">First name</label><input id="fn">' +
  '<label for="em">Email address</label><input id="em" type="email">' +
  '<fieldset><legend>Are you willing to relocate?</legend><label><input type="radio" name="rel" value="y">Yes</label>' +
  '<label><input type="radio" name="rel" value="n">No</label></fieldset><button type="button">Next</button></div>';
</script></body></html>"""

js_errors = []
try:
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(os.path.join(tmp_dir, "profile"), channel="msedge", headless=True,
                                                    args=[f"--disable-extensions-except={ext_dir}", f"--load-extension={ext_dir}"])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        ext_id = sw.url.split("/")[2]
        ctx.route(URL, lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=PAGE))
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.on("pageerror", lambda e: js_errors.append("page: " + str(e)))
        page.goto(URL)
        panel = ctx.new_page()
        panel.on("pageerror", lambda e: js_errors.append("panel: " + str(e)))
        panel.goto(f"chrome-extension://{ext_id}/panel.html")
        for _ in range(50):
            if panel.input_value("#in-server"):
                break
            panel.wait_for_timeout(100)
        panel.fill("#in-key", KEY)
        panel.click("#btn-connect")
        panel.wait_for_selector("#view-main:not([hidden])", timeout=10000)
        client.put(f"/api/consultants/{C}", json={"autofill_answers": {"city": "Toronto", "state": "Ontario", "notice_period": "2 weeks",
                                                                        "willing_to_relocate": "Yes", "work_authorized_ca": "Yes"}})
        panel.evaluate("() => loadProfile()")
        page.bring_to_front()
        for _ in range(100):                    # the extension page's CSP forbids wait_for_function
            if "Security Analyst" in panel.inner_text("#job-title"):
                break
            panel.wait_for_timeout(100)
        panel.click("#btn-autofill")
        for _ in range(300):
            if panel.locator("#result-box").is_visible() and "filled" in panel.inner_text("#result-box"):
                break
            panel.wait_for_timeout(100)
        sh = "document.getElementById('host').shadowRoot"
        check(page.evaluate(f"{sh}.getElementById('fn').value") == "Nina" and page.evaluate(f"{sh}.getElementById('em').value") == "nina.fixture@example.invalid",
              f"form inside a shadow root filled: {page.evaluate(sh + '.getElementById(' + chr(39) + 'fn' + chr(39) + ').value')!r}")
        check(page.evaluate(f"{sh}.querySelector('input[name=rel][value=y]').checked"), "Yes/No inside a shadow root answered from the profile")
        check(page.eval_on_selector("#start", "e => e.value") == (date.today() + timedelta(days=14)).isoformat(),
              f"start date from '2 weeks': {page.eval_on_selector('#start', 'e => e.value')!r}")
        page.evaluate("document.getElementById('loc').blur()")
        page.wait_for_timeout(300)
        check(page.eval_on_selector("#loc", "e => e.value") == "Toronto, Ontario, Canada",
              f"Lever-style place box: the suggestion picked (stays after leaving the box): {page.eval_on_selector('#loc', 'e => e.value')!r}")
        check("Next page" in panel.inner_text("#result-box"), f"the Next button inside the shadow root is found: {panel.inner_text('#result-box')!r}")
        ctx.close()
finally:
    server.shutdown()

check(not js_errors, f"JS errors: {js_errors}")
if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f_ in failures:
        print("  -", f_)
    sys.exit(1)
print("PASS: extension 1.10.0 - a form inside a shadow root (fields, Yes/No, Next), the start date from the notice period, "
      "Lever-style location suggestion picked.")
