"""Extension 1.8.0: "Apply on site" opens the Job Hunt panel linked to that consultant + Job Hunt job, and a resume
tailored on the company's site is found again by the portal (no second tailoring). Labelled fixtures, no network, no AI.
1. Server: a request with job_id lands on that Job Hunt job (Save / Applied / tailored resume), whatever the company's
   site calls the job; resume_versions.same_job matches the same posting worded differently on two sites.
2. Edge + the real extension: on the Job Hunt site, clicking Apply on site hands the consultant and job to the extension
   (jh_site.js -> background); the panel picks that consultant and links the company's page to the job; Save there is
   recorded on the Job Hunt job. The web app's Apply on site buttons carry the job and consultant.
Run: python test_apply_on_site_browser.py
"""
import base64
import io
import json
import os
import socket
import sys
import tempfile
import threading
import zipfile

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_apply_on_site.db")
os.environ["DATABASE_URL"] = ""
for k in ("GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "APIFY_API_TOKEN", "APOLLO_API_KEY"):
    os.environ[k] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import models  # noqa: E402
import resume_versions  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
EMAIL, PW = "apply-site@example.invalid", "Apply-site-1"
REC = uid(models.create_user("Asha Applytest", EMAIL, PW, role="Recruiter", region="USA,India,Canada"))
C1 = models.create_candidate("First Fixturetest", "first.apply@example.invalid", title="Data Analyst", country="United States", assigned_user_id=REC)
C2 = models.create_candidate("Second Fixturetest", "second.apply@example.invalid", title="Security Analyst", country="Canada", assigned_user_id=REC)
SITE_URL = "https://careers.fixtureco.example.invalid/job/77"
jid = models.save_or_update_scraped_job({"title": "Senior Security Analyst", "company": "Fixtureco", "source": "LinkedIn", "country": "Canada",
                                         "url": "https://www.linkedin.com/jobs/view/4400000077/", "description": "Labelled fixture job in Job Hunt."})
jid = jid["id"] if isinstance(jid, dict) else jid

client = app_module.app.test_client()
anon = app_module.app.test_client()
with client.session_transaction() as s_:
    s_["user"] = {"id": REC, "name": "Asha", "role": "Recruiter", "email": EMAIL}
KEY = client.post("/api/extension/key").get_json()["key"]
H = {"Authorization": "Bearer " + KEY}

# ---- 1. server
SITE_JOB = {"title": "Senior Security Analyst - Remote", "company": "Fixtureco Technologies Ltd", "url": SITE_URL}
r = anon.post("/api/ext/save-job", headers=H, json={"candidate_id": C2, "job": SITE_JOB, "job_id": jid}).get_json()
check(r.get("job_id") == jid, f"save with job_id lands on the Job Hunt job, not a new one: {r}")
st = anon.post("/api/ext/job-status", headers=H, json={"candidate_id": C2, "job": SITE_JOB, "job_id": jid}).get_json()
check(st.get("found") and st.get("stage") == "Saved", f"status of the linked job: {st}")
vid = resume_versions.save(C2, jid, "Second_Fixturetest_Security.docx", b"PK tailored on the company site", "Security", "", "", REC)
page = client.get(f"/api/jobs/{jid}/page?candidate_id={C2}").get_json()
check(any(v["id"] == vid and v["for_job"] for v in page.get("versions", [])), "the portal's job page finds the resume tailored for this job")
check(resume_versions.same_job({"title": "Senior Security Analyst - Remote", "company": "Fixtureco Technologies Ltd"},
                               {"title": "Senior Security Analyst", "company": "Fixtureco"}), "same posting worded differently = the same job")
check(not resume_versions.same_job({"title": "Senior Security Analyst", "company": "Fixtureco"},
                                   {"title": "Security Analyst", "company": "Fixtureco"}), "a different title is a different job")
other = models.save_or_update_scraped_job({"title": "Senior Security Analyst (Contract)", "company": "FIXTURECO INC", "source": "Company site",
                                           "country": "Canada", "url": "https://jobs.fixtureco.example.invalid/2", "description": "Labelled fixture."})
other = other["id"] if isinstance(other, dict) else other
check(vid in resume_versions.ids_for_job(C2, other), "the same job saved from another site finds the tailored resume too")

# ---- 2. browser
z = client.get("/extension/jobhunt-autofill.zip")
names = zipfile.ZipFile(io.BytesIO(z.data)).namelist()
check("jobhunt-autofill/jh_site.js" in names, "jh_site.js ships in the extension")
check(json.loads(zipfile.ZipFile(io.BytesIO(z.data)).read("jobhunt-autofill/manifest.json"))["version"]
      == json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "chrome_extension", "manifest.json")))["version"], "the zip carries the current extension")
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

SITE = """<!doctype html><html><head><title>Senior Security Analyst - Remote | Fixtureco careers</title>
<script type="application/ld+json">{"@type":"JobPosting","title":"Senior Security Analyst - Remote","hiringOrganization":{"name":"Fixtureco Technologies Ltd"},
"description":"Labelled fixture page on the company's own careers site for the Apply on site test. SIEM, incident response and cloud security."}</script>
</head><body><h1>Senior Security Analyst - Remote</h1><p>Labelled fixture careers page.</p></body></html>"""

js_errors = []
try:
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(os.path.join(tmp_dir, "profile"), channel="msedge", headless=True,
                                                    args=[f"--disable-extensions-except={ext_dir}", f"--load-extension={ext_dir}"])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        ext_id = sw.url.split("/")[2]
        ctx.route(SITE_URL, lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=SITE))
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
        check(panel.input_value("#sel-consultant") == str(C1), "the panel starts on the first consultant")

        web = ctx.new_page()
        web.on("pageerror", lambda e: js_errors.append("web: " + str(e)))
        web.goto(f"{BASE}/login")
        web.fill("input[name=email]", EMAIL)
        web.fill("input[name=password]", PW)
        web.click("button[type=submit]")
        web.wait_for_url("**/dashboard**")
        check("app.js?v=5.99.31" in web.content(), "cache-buster not bumped to 5.99.31")
        card = web.evaluate(f"jobCardHtml({{id: {jid}, title: 'Senior Security Analyst', url: '{SITE_URL}'}}, null, {{id: {C2}}})")
        check(f'data-jh-apply="1" data-job-id="{jid}" data-cand-id="{C2}"' in card, "Apply on site carries the job and the consultant")
        for _ in range(50):                       # jh_site.js is registered for this site when the extension connected
            if web.evaluate("document.documentElement.getAttribute('data-jh-extension') === '1'"):
                break
            web.wait_for_timeout(200)
        check(web.evaluate("document.documentElement.getAttribute('data-jh-extension') === '1'"), "jh_site.js runs on the Job Hunt site")
        web.evaluate(f"""() => {{ const d = document.createElement('div'); d.innerHTML = {json.dumps(card)};
            document.body.prepend(d); }}""")
        with ctx.expect_page() as newp:
            web.click(f"a[data-jh-apply][data-job-id='{jid}']")
        site = newp.value
        site.wait_for_load_state()
        site.bring_to_front()
        for _ in range(100):                      # the extension page's CSP forbids wait_for_function
            if panel.input_value("#sel-consultant") == str(C2) and "Senior Security Analyst" in panel.inner_text("#job-title"):
                break
            panel.wait_for_timeout(100)
        check(panel.input_value("#sel-consultant") == str(C2), f"the panel switched to the consultant Apply on site was for: {panel.input_value('#sel-consultant')}")
        linked = None
        for _ in range(50):
            linked = panel.evaluate("() => { const r = st.jobs[st.jobKey]; return r ? r.jhJobId || null : null; }")
            if linked:
                break
            panel.wait_for_timeout(100)
        check(linked == jid, f"the company's page is linked to the Job Hunt job: {linked}")
        panel.click("#btn-save")
        panel.wait_for_timeout(1500)
        conn = models.get_db_connection()
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) AS n FROM jobs WHERE url = ?", (SITE_URL,))
        n_site = cur.fetchone()["n"]
        cur.execute("SELECT COUNT(*) AS n FROM applications WHERE candidate_id = ? AND job_id = ?", (C2, jid))
        n_app = cur.fetchone()["n"]
        conn.close()
        check(n_site == 0 and n_app == 1, f"Save on the company's site recorded on the Job Hunt job (no duplicate job): site rows {n_site}, applications {n_app}")
        ctx.close()
finally:
    server.shutdown()

check(not js_errors, f"JS errors: {js_errors}")
if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f_ in failures:
        print("  -", f_)
    sys.exit(1)
print("PASS: Apply on site - consultant + job handed to the extension, the company's page linked to the Job Hunt job, "
      "Save / status / tailored resume on that job; the same job worded differently finds the tailored resume.")
