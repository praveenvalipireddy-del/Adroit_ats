"""Extension 1.9.6: did the site really take the resume? Labelled fixtures, no network, no AI.
1. A plain, visible file box: "Resume attached" (green).
2. A custom uploader (like Avature on ServiceNow's careers site) that ignores a file set on its hidden input but
   takes a dropped file: the drop is tried and the resume shows - green.
3. A custom uploader that takes neither: the panel says the site didn't show the resume, with Download (amber) -
   never a false "Resume attached".
Run: python test_resume_upload_browser.py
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
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_resume_upload.db")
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
EMAIL = "upload-rec@example.invalid"
REC = uid(models.create_user("Uma Uploadtest", EMAIL, "Upload-1", role="Recruiter", region="USA"))
C = models.create_candidate("Ravi Uploadtest", "ravi.upload@example.invalid", title="Security Analyst", country="United States",
                            assigned_user_id=REC, resume_text="Ravi Uploadtest - Security Analyst (labelled test fixture)")
models.save_resume_file(C, "Ravi_Uploadtest.docx", b"PK fixture resume bytes")
client = app_module.app.test_client()
with client.session_transaction() as s_:
    s_["user"] = {"id": REC, "name": "Uma", "role": "Recruiter", "email": EMAIL}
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

DESC = "Labelled fixture careers page for the resume-upload test. Security analyst role, SIEM and incident response. " * 4


def page_html(title, body):
    return f"""<!doctype html><html><head><title>{title} (Fixture)</title>
<script type="application/ld+json">{{"@type":"JobPosting","title":"{title} (Fixture)","hiringOrganization":{{"name":"Fixture Upload Co"}},"description":"{DESC}"}}</script>
</head><body><h1>{title} (Fixture)</h1><form onsubmit="return false"><label for="fn">First Name</label><input id="fn">{body}</form></body></html>"""


PLAIN = page_html("Analyst Plain", '<label for="cv">Resume</label><input type="file" id="cv">')
# Avature-like: the hidden input's change is ignored; a drop on the zone uploads and shows the file name
DROP = page_html("Analyst Drop", """<div class="upload-zone" id="zone" style="border:1px solid #999;padding:20px">Upload your Resume
<input type="file" id="hidden" style="display:none"></div><div id="shown"></div>
<script>
const zone = document.getElementById('zone');
zone.addEventListener('dragover', e => e.preventDefault());
zone.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) document.getElementById('shown').textContent = 'Uploaded: ' + f.name; });
</script>""")
# takes neither
DEAF = page_html("Analyst Deaf", """<div class="upload-zone" style="border:1px solid #999;padding:20px">Upload your Resume
<input type="file" id="hidden2" style="display:none"></div>""")
URLS = {"plain": "https://careers.fixtureupload.example.invalid/jobs/1", "drop": "https://careers.fixtureupload.example.invalid/jobs/2",
        "deaf": "https://careers.fixtureupload.example.invalid/jobs/3"}

js_errors = []
try:
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(os.path.join(tmp_dir, "profile"), channel="msedge", headless=True,
                                                    args=[f"--disable-extensions-except={ext_dir}", f"--load-extension={ext_dir}"])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        ext_id = sw.url.split("/")[2]
        for key, body in (("plain", PLAIN), ("drop", DROP), ("deaf", DEAF)):
            ctx.route(URLS[key], (lambda b: lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=b))(body))
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.on("pageerror", lambda e: js_errors.append("page: " + str(e)))
        page.goto(URLS["plain"])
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

        def run(key, title):
            page.goto(URLS[key])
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
            return panel.inner_text("#result-box")

        out = run("plain", "Analyst Plain")
        check("Resume attached (Ravi_Uploadtest_Resume.docx)" in out, f"plain file box: green: {out!r}")
        out = run("drop", "Analyst Drop")
        check("Resume attached" in out and page.inner_text("#shown") == "Uploaded: Ravi_Uploadtest_Resume.docx",
              f"custom uploader: the drop worked: {page.inner_text('#shown')!r} / {out!r}")
        out = run("deaf", "Analyst Deaf")
        check("didn't show the resume" in out and "Resume attached (" not in out and "Download" in out,
              f"an uploader that takes nothing: said honestly, with Download: {out!r}")
        ctx.close()
finally:
    server.shutdown()

check(not js_errors, f"JS errors: {js_errors}")
if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f_ in failures:
        print("  -", f_)
    sys.exit(1)
print("PASS: resume upload checked - a plain file box, a custom uploader through a drop, and an honest message (with Download) "
      "when the site takes nothing.")
