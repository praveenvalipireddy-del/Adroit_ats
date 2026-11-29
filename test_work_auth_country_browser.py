"""Work authorization by country (gap 9). Labelled fixtures, no network, the AI is a stub (never called for these).
1. Server: the profile's per-country table (the old single answer = the home country's row); saving mirrors the
   home row into the old single answers; the missing list reads the home row; work-authorization questions never go
   to the AI and are never saved / reused.
2. Edge, Job Hunt: the consultant form shows the table with the Home row from Country; an Individual's My profile too.
3. Edge, the real extension: a US job -> the US row (a question naming the US, and one naming no country); a question
   naming India (Not set) is left red and not sent to the AI; a Canadian job -> the Canada row.
Run: python test_work_auth_country_browser.py
"""
import io
import json
import os
import socket
import sys
import tempfile
import threading
import zipfile

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_work_auth.db")
os.environ["DATABASE_URL"] = ""
for k in ("GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "APIFY_API_TOKEN", "APOLLO_API_KEY"):
    os.environ[k] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import autofill  # noqa: E402
import individuals  # noqa: E402
import models  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
EMAIL, PW = "wa-rec@example.invalid", "Wa-pass-1"
REC = uid(models.create_user("Wren Authtest", EMAIL, PW, role="Recruiter", region="USA,India,Canada"))
C = models.create_candidate("Vala Authtest", "vala.fixture@example.invalid", phone="4165550123", title="Security Analyst",
                            location="Toronto, Ontario", country="Canada", assigned_user_id=REC)
client = app_module.app.test_client()
with client.session_transaction() as s_:
    s_["user"] = {"id": REC, "name": "Wren", "role": "Recruiter", "email": EMAIL}

# ---- 1. server
r = client.put(f"/api/consultants/{C}", json={"autofill_answers": {"work_authorized": "Yes", "needs_sponsorship": "No"}})
cand = models.get_candidate_by_id(C)
p = autofill.profile(cand)
check(p["home_country"] == "Canada" and p["work_auth"]["Canada"] == {"authorized": "Yes", "sponsorship": "No"}
      and p["work_auth"]["United States"] == {"authorized": "", "sponsorship": ""}, f"old single answer = the home row: {p['work_auth']}")
client.put(f"/api/consultants/{C}", json={"autofill_answers": {"work_authorized_ca": "Yes", "needs_sponsorship_ca": "No",
                                                                "work_authorized_us": "No", "needs_sponsorship_us": "Yes"}})
saved = autofill.load_answers(models.get_candidate_by_id(C))
check(saved.get("work_authorized") == "Yes" and saved.get("needs_sponsorship") == "No", f"home row mirrored into the old answers: {saved}")
p = autofill.profile(models.get_candidate_by_id(C))
check(p["work_auth"]["United States"] == {"authorized": "No", "sponsorship": "Yes"} and not any(k.endswith("_us") for k in p), f"US row: {p['work_auth']}")
check("Authorized to work in the home country? (Yes / No)" not in autofill.missing(models.get_candidate_by_id(C)), "home row counts as answered")
conn = models.get_db_connection()
check(autofill.save_answers(conn, C, [{"question": "Are you legally authorized to work in the United States?", "answer": "Yes"}]) == 0,
      "a work-authorization answer is never saved for reuse")
conn.close()
ai_calls = []
app_module._ext_ai = lambda system, prompt, max_tokens: ai_calls.append(prompt) or '{"answers": {}}'
KEY = client.post("/api/extension/key").get_json()["key"]
H = {"Authorization": "Bearer " + KEY}
d = client.post("/api/ext/answers", headers=H, json={"candidate_id": C, "questions": [{"id": "qauth01", "label": "Do you require visa sponsorship?", "options": ["Yes", "No"]}]}).get_json()
check(d["answers"] == {} and not ai_calls, f"the AI never answers work authorization: {d} / {len(ai_calls)} calls")

# ---- 2 + 3. browser
IND = uid(models.create_user("Ida Authtest", "wa-ind@example.invalid", "Ida-pass-1", role="Individual", region="India"))
IC = models.create_candidate("Ida Authtest", "wa-ind@example.invalid", title="Data Analyst", country="India", assigned_user_id=IND)
models.update_candidate(IC, autofill_answers=json.dumps({"work_authorized": "Yes"}))      # an answer from before the table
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


def job_form(title, where, questions):
    return f"""<!doctype html><html><head><title>{title} (Fixture)</title>
<script type="application/ld+json">{{"@type":"JobPosting","title":"{title} (Fixture)","hiringOrganization":{{"name":"Fixture Auth Co"}},
"jobLocation":{{"address":{{"addressLocality":"{where[0]}","addressRegion":"{where[1]}"}}}},
"description":"Labelled fixture application form for the work-authorization-by-country test. Security analyst role monitoring SIEM alerts, triaging incidents and hardening cloud workloads. Security analyst role monitoring SIEM alerts, triaging incidents and hardening cloud workloads. Security analyst role monitoring SIEM alerts, triaging incidents and hardening cloud workloads. Security analyst role monitoring SIEM alerts, triaging incidents and hardening cloud workloads. "}}</script>
</head><body><h1>{title} (Fixture)</h1><form onsubmit="return false"><label for="fn">First Name *</label><input id="fn">{questions}<button>Submit</button></form></body></html>"""


US_Q = """
<fieldset><legend>Are you legally authorized to work in the United States? *</legend>
<label><input type="radio" name="au" value="y">Yes</label><label><input type="radio" name="au" value="n">No</label></fieldset>
<label for="sp">Will you now or in the future require visa sponsorship? *</label><select id="sp" required><option value="">Select...</option><option>Yes</option><option>No</option></select>
<label for="ind">Are you authorized to work in India? *</label><select id="ind" required><option value="">Select...</option><option>Yes</option><option>No</option></select>"""
CA_Q = """
<label for="au2">Are you legally authorized to work? *</label><select id="au2" required><option value="">Select...</option><option>Yes</option><option>No</option></select>"""
US_URL = "https://boards.greenhouse.io/fixtureauth/jobs/1"
CA_URL = "https://boards.greenhouse.io/fixtureauth/jobs/2"

js_errors = []
try:
    with sync_playwright() as pw:
        # -- 2. Job Hunt screens
        b = pw.chromium.launch(channel="msedge", headless=True)
        web = b.new_page(viewport={"width": 1440, "height": 950})
        web.on("pageerror", lambda e: js_errors.append("web: " + str(e)))
        web.goto(f"{BASE}/login")
        web.fill("input[name=email]", EMAIL)
        web.fill("input[name=password]", PW)
        web.click("button[type=submit]")
        web.wait_for_url("**/dashboard**")
        check("app.js?v=5.99.32" in web.content(), "cache-buster not bumped to 5.99.32")
        web.evaluate(f"() => openConsultantModal(state.consultants.find(c => c.id === {C}))")
        web.evaluate("() => { document.getElementById('af-section').open = true; }")      # the person opens "Application answers"
        web.wait_for_selector("#af-fields .wa-table")
        home = web.inner_text("#af-fields .wa-table tbody tr:nth-child(2)")
        check("Canada" in home and "Home" in home, f"Home row = the consultant's country: {home!r}")
        vals = web.evaluate("() => readAutofillFields()")
        check(vals.get("work_authorized_us") == "No" and vals.get("needs_sponsorship_us") == "Yes" and vals.get("work_authorized_ca") == "Yes"
              and "work_authorized_in" not in vals, f"the form reads the table (India Not set): {vals}")
        web.select_option("#c-country", "United States")
        check("Home" in web.inner_text("#af-fields .wa-table tbody tr:nth-child(1)") and
              web.evaluate("() => readAutofillFields().work_authorized_us") == "No", "changing Country moves Home and keeps the picks")
        web.screenshot(path=os.path.join(tmp_dir, "wa_form.png"))
        ind = b.new_page(viewport={"width": 1440, "height": 950})
        ind.on("pageerror", lambda e: js_errors.append("individual: " + str(e)))
        ind.goto(f"{BASE}/login")
        ind.fill("input[name=email]", "wa-ind@example.invalid")
        ind.fill("input[name=password]", "Ida-pass-1")
        ind.click("button[type=submit]")
        ind.wait_for_url("**/dashboard**")
        ind.click("a.nav-item[data-tab=myprofile]")
        ind.wait_for_selector("#mp-workauth .wa-table")
        check(ind.input_value("#mp-workauth select[data-key=work_authorized_in]") == "Yes", "My profile: the old answer shows on the India (home) row")
        ind.select_option("#mp-workauth select[data-key=work_authorized_us]", "No")
        ind.click("#mp-save")
        ind.wait_for_function("document.getElementById('mp-msg').textContent === 'Saved.'", timeout=10000)
        a = autofill.load_answers(models.get_candidate_by_id(IC))
        check(a.get("work_authorized_us") == "No" and a.get("work_authorized_in") == "Yes", f"My profile saves the table: {a}")
        b.close()

        # -- 3. the real extension
        ctx = pw.chromium.launch_persistent_context(os.path.join(tmp_dir, "profile"), channel="msedge", headless=True,
                                                    args=[f"--disable-extensions-except={ext_dir}", f"--load-extension={ext_dir}"])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        ext_id = sw.url.split("/")[2]
        ctx.route(US_URL, lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=job_form("Security Analyst US", ("Dallas", "TX"), US_Q)))
        ctx.route(CA_URL, lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=job_form("Security Analyst CA", ("Toronto", "ON"), CA_Q)))
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.on("pageerror", lambda e: js_errors.append("page: " + str(e)))
        page.goto(US_URL)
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
        panel.select_option("#sel-consultant", str(C))

        def autofill_on(url, title):
            page.goto(url)
            page.bring_to_front()
            for _ in range(100):                # the extension page's CSP forbids wait_for_function
                if title in panel.inner_text("#job-title"):
                    break
                panel.wait_for_timeout(100)
            panel.click("#btn-autofill")
            for _ in range(300):
                if panel.locator("#result-box").is_visible() and "filled" in panel.inner_text("#result-box"):
                    break
                panel.wait_for_timeout(100)

        ai_calls.clear()
        autofill_on(US_URL, "Security Analyst US")
        check(page.evaluate("document.querySelector('input[name=au][value=n]').checked"), "US job, US named: authorized = No (US row)")
        check(page.eval_on_selector("#sp", "e => e.value") == "Yes", "US job, no country named: sponsorship = Yes (the job's country)")
        check(page.eval_on_selector("#ind", "e => e.value") == "" and "authorized to work in India" in panel.inner_text("#result-box"),
              f"India named, Not set: left for you: {page.eval_on_selector('#ind', 'e => e.value')!r} / {panel.inner_text('#result-box')!r}")
        check(not ai_calls, f"no AI call for work authorization: {len(ai_calls)}")
        autofill_on(CA_URL, "Security Analyst CA")
        check(page.eval_on_selector("#au2", "e => e.value") == "Yes", "Canadian job, no country named: authorized = Yes (Canada row)")
        check(not ai_calls, f"still no AI call: {len(ai_calls)}")
        ctx.close()
finally:
    server.shutdown()

check(not js_errors, f"JS errors: {js_errors}")
if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f_ in failures:
        print("  -", f_)
    sys.exit(1)
print("PASS: work authorization by country - table (home row from the old answer), saved from the form and My profile, "
      "the job's / named country's row filled, Not set left for the person, never the AI or a saved answer.")
