"""Extension 1.9.0 gaps, with the real extension in Edge on labelled fixture pages (the AI is a stub - no cost):
1. Search-style dropdowns (React-Select, as on Greenhouse / Lever / Ashby): a profile one (Country) is opened and
   picked; an unknown one is sent to the AI with its options and the AI's choice is picked.
2. Workday's "Phone Device Type" gets Mobile.
3. "Mark as applied" on the job card records Applied without Autofill's card, and keeps the answers that went on the
   form; the next form with the same question reuses them - no AI call.
4. "Update available" when the Job Hunt server has a newer extension.
Run: python test_extension_v190_browser.py
"""
import io
import json
import os
import re
import socket
import sys
import tempfile
import threading
import zipfile

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_ext_v190.db")
os.environ["DATABASE_URL"] = ""
for k in ("GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "APIFY_API_TOKEN", "APOLLO_API_KEY"):
    os.environ[k] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import autofill  # noqa: E402
import models  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
EMAIL = "v190@example.invalid"
REC = uid(models.create_user("Vik V190test", EMAIL, "V190-pass-1", role="Recruiter", region="USA,India,Canada"))
C = models.create_candidate("Cleo Combotest", "cleo.fixture@example.invalid", phone="4165550199", title="Security Analyst",
                            location="Toronto, Ontario", country="Canada", assigned_user_id=REC,
                            resume_text="Cleo Combotest - Security Analyst (labelled test fixture)")
client = app_module.app.test_client()
with client.session_transaction() as s_:
    s_["user"] = {"id": REC, "name": "Vik", "role": "Recruiter", "email": EMAIL}
KEY = client.post("/api/extension/key").get_json()["key"]

ai_calls = []


def fake_ai(system, prompt, max_tokens):
    ai_calls.append(prompt)
    ids = sorted(set(re.findall(r"\b(q[a-z0-9]{6,})\b", prompt)))
    return json.dumps({"answers": {i: "Yes" for i in ids}})


app_module._ext_ai = fake_ai

# server: saved answers are matched by the question, an option answer only when it is still an option
check(autofill.norm_question("Are you willing to work ON-SITE? *") == "are you willing to work on site", "question normalised")
conn = models.get_db_connection()
autofill.save_answers(conn, C, [{"question": "Years with Splunk?", "answer": "5"}])
got, rest = autofill.reuse_saved(autofill.load_saved(conn, C), [{"id": "qa", "label": "Years with Splunk? *", "options": []},
                                                                 {"id": "qb", "label": "Something new", "options": []}])
conn.close()
check(got == {"qa": "5"} and [q["id"] for q in rest] == ["qb"], f"reuse: {got} / {rest}")
me = client.get("/api/ext/me", headers={"Authorization": "Bearer " + KEY}).get_json()
check(me.get("extension_version") == json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "chrome_extension", "manifest.json")))["version"],
      f"the server says which extension is current: {me.get('extension_version')}")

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

# A React-Select-like dropdown: mousedown on the control opens a menu of role=option items; clicking one shows it as
# the single value. Typing filters the options.
COMBO_JS = """<script>
function makeCombo(id, options) {
  const input = document.getElementById(id);
  const control = input.closest('.select__control');
  const value = control.querySelector('.select__single-value');
  const open = () => {
    close();
    const menu = document.createElement('div'); menu.className = 'select__menu'; menu.setAttribute('role', 'listbox');
    const q = (input.value || '').toLowerCase();
    options.filter(o => o.toLowerCase().includes(q)).forEach((o, i) => {
      const d = document.createElement('div'); d.setAttribute('role', 'option'); d.id = 'react-select-' + id + '-option-' + i; d.textContent = o;
      d.addEventListener('click', () => { value.textContent = o; input.value = ''; close(); });
      menu.appendChild(d);
    });
    control.parentNode.appendChild(menu);
  };
  const close = () => document.querySelectorAll('.select__menu').forEach(m => m.remove());
  control.addEventListener('mousedown', open);
  input.addEventListener('input', open);
  input.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
}
</script>"""


def form(title, url_id):
    return f"""<!doctype html><html><head><title>{title} (Fixture)</title>
<script type="application/ld+json">{{"@type":"JobPosting","title":"{title} (Fixture)","hiringOrganization":{{"name":"Fixture Combo Co"}},
"description":"Labelled fixture application form for the extension test - search-style dropdowns like Greenhouse's new job boards."}}</script>
{COMBO_JS}</head><body><h1>{title} (Fixture)</h1><form onsubmit="return false">
<label for="fn">First Name *</label><input id="fn">
<label for="country">Country *</label>
<div class="select__container"><div class="select__control"><div class="select__single-value"></div>
  <input id="country" role="combobox" aria-autocomplete="list" aria-required="true"></div></div>
<label for="onsite">Are you willing to work on-site? *</label>
<div class="select__container"><div class="select__control"><div class="select__single-value"></div>
  <input id="onsite" role="combobox" aria-autocomplete="list" aria-required="true"></div></div>
<label for="ptype">Phone Device Type *</label><select id="ptype" required><option value="">Select One</option><option>Home</option><option>Mobile</option></select>
<button>Submit</button></form>
<script>makeCombo('country', ['India', 'United States', 'Canada']); makeCombo('onsite', ['Yes', 'No']);</script></body></html>"""


URL1 = "https://boards.greenhouse.io/fixturecombo/jobs/1"
URL2 = "https://boards.greenhouse.io/fixturecombo/jobs/2"
THANKS = URL2 + "/thanks"
# the site's page after Submit, with the usual footer text (long enough not to look like a form step)
THANKS_PAGE = ("<!doctype html><html><head><title>Application submitted</title></head><body><h1>Thank you for applying!</h1>"
               "<p>We have received your application for this role (labelled fixture page).</p><footer>"
               + "Fixture Combo Co careers - privacy notice, accessibility statement, equal opportunity employer. " * 6 + "</footer></body></html>")
js_errors, shot = [], os.path.join(tmp_dir, "v190_form.png")
try:
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(os.path.join(tmp_dir, "profile"), channel="msedge", headless=True,
                                                    args=[f"--disable-extensions-except={ext_dir}", f"--load-extension={ext_dir}"])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        ext_id = sw.url.split("/")[2]
        ctx.route(URL1, lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=form("Security Analyst", 1)))
        ctx.route(URL2, lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=form("SOC Analyst", 2)))
        ctx.route(THANKS, lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=THANKS_PAGE))
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.on("pageerror", lambda e: js_errors.append("page: " + str(e)))
        page.goto(URL1)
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
        check(panel.locator("#update-note").is_hidden(), "no update notice when the extension is current")
        panel.evaluate("() => showUpdate('99.0.0')")
        check("Update available: v99.0.0" in panel.inner_text("#update-note"), f"update notice: {panel.inner_text('#update-note')!r}")
        panel.evaluate("() => showUpdate(chrome.runtime.getManifest().version)")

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
        val = lambda sel: page.evaluate(f"document.querySelector('{sel}').closest('.select__control').querySelector('.select__single-value').textContent")  # noqa: E731
        check(val("#country") == "Canada", f"search-style Country picked from the profile: {val('#country')!r}")
        check(val("#onsite") == "Yes" and len(ai_calls) == 1, f"unknown dropdown answered by the AI from its options: {val('#onsite')!r}, AI calls {len(ai_calls)}")
        check("Yes" in ai_calls[0] and "No" in ai_calls[0] if ai_calls else False, "the AI saw the dropdown's options")
        check(page.eval_on_selector("#ptype", "e => e.value") == "Mobile", "Workday-style Phone Device Type: Mobile")
        check(page.eval_on_selector("#fn", "e => e.value") == "Cleo", "plain fields still filled")
        page.screenshot(path=shot, full_page=True)

        # Mark as applied (job card): Applied in Job Hunt + the answer kept
        panel.click("#btn-mark-applied")
        for _ in range(50):
            conn = models.get_db_connection()
            saved = autofill.load_saved(conn, C)
            cur = conn.cursor()
            cur.execute("SELECT a.stage FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.candidate_id = ? AND j.url = ?", (C, URL1))
            row = cur.fetchone()
            conn.close()
            if row and "are you willing to work on site" in saved:
                break
            panel.wait_for_timeout(200)
        check(row and row["stage"] == "Applied", f"Mark as applied recorded: {dict(row) if row else None}")
        check(saved.get("are you willing to work on site", {}).get("a") == "Yes", f"the answer on the form kept: {list(saved)}")

        # the next form with the same question: reused, no AI
        page.goto(URL2)
        page.bring_to_front()
        for _ in range(100):
            if "SOC Analyst" in panel.inner_text("#job-title"):
                break
            panel.wait_for_timeout(100)
        panel.click("#btn-autofill")
        for _ in range(300):
            if panel.locator("#result-box").is_visible() and "filled" in panel.inner_text("#result-box"):
                break
            panel.wait_for_timeout(100)
        check(val("#onsite") == "Yes" and len(ai_calls) == 1, f"same question on the next form: reused, no AI ({len(ai_calls)} AI calls)")
        check("reused from earlier applications" in panel.inner_text("#result-box"), f"result box says reused: {panel.inner_text('#result-box')!r}")

        # Submit -> the site's thank-you page: still the same job; Mark as applied records it there
        page.goto(THANKS)
        page.bring_to_front()
        panel.wait_for_timeout(1500)
        check("SOC Analyst" in panel.inner_text("#job-title"), f"thank-you page keeps the job: {panel.inner_text('#job-title')!r}")
        panel.click("#btn-mark-applied")
        for _ in range(50):
            if "Applied" in panel.inner_text("#btn-mark-applied") and "Saving" not in panel.inner_text("#btn-mark-applied"):
                break
            panel.wait_for_timeout(100)
        check(panel.inner_text("#btn-mark-applied").strip() == "✓ Applied", f"the button confirms: {panel.inner_text('#btn-mark-applied')!r}")
        conn = models.get_db_connection()
        cur = conn.cursor()
        cur.execute("SELECT a.stage FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.candidate_id = ? AND j.url = ?", (C, URL2))
        row2 = cur.fetchone()
        cur.execute("SELECT COUNT(*) AS n FROM jobs WHERE LOWER(title) LIKE ? OR LOWER(title) LIKE ?", ("%application submitted%", "%thank you%"))
        fake = cur.fetchone()["n"]
        conn.close()
        check(row2 and row2["stage"] == "Applied" and fake == 0, f"Applied on the real job, no 'Application submitted' job: {dict(row2) if row2 else None} / {fake}")
        ctx.close()
finally:
    server.shutdown()

check(not js_errors, f"JS errors: {js_errors}")
if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f_ in failures:
        print("  -", f_)
    print("screenshot:", shot)
    sys.exit(1)
print(f"PASS: extension 1.9.0 - search-style dropdowns (profile + AI with options), Phone Device Type, Mark as applied, "
      f"answers kept and reused without AI, update notice. Screenshot: {shot}")
