"""The public privacy policy (/privacy) - needed for the Chrome Web Store listing of the Autofill extension.
Open without a login, also to a signed-in Individual (their route allowlist); names the publisher, the contact and
what the extension does; readable at phone width with no JavaScript errors (Edge).
Run: python test_privacy_page.py
"""
import os
import socket
import sys
import tempfile
import threading

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_privacy.db")
os.environ["DATABASE_URL"] = ""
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


client = app_module.app.test_client()
r = client.get("/privacy")
check(r.status_code == 200, f"public without a login: {r.status_code}")
for text in (b"Privacy Policy", b"Job Hunt", b"praveen.ai7075@gmail.com", b"Vikas Nagar, Parkal", b"never submits a form",
             b"do not sell"):
    check(text in r.data, f"page says {text!r}")
uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
ind = uid(models.create_user("Ivo Privacytest", "ivo-privacy@example.invalid", "Ivo-pass-1", role="Individual", region="USA"))
with client.session_transaction() as s_:
    s_["user"] = {"id": ind, "name": "Ivo", "role": "Individual", "email": "ivo-privacy@example.invalid"}
check(client.get("/privacy").status_code == 200, "a signed-in Individual can open it too")

with socket.socket() as sk:
    sk.bind(("127.0.0.1", 0))
    port = sk.getsockname()[1]
server = make_server("127.0.0.1", port, app_module.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
js_errors = []
try:
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="msedge", headless=True)
        page = b.new_page(viewport={"width": 390, "height": 800})
        page.on("pageerror", lambda e: js_errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{port}/privacy")
        check(page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "no sideways scrolling on a phone")
        b.close()
finally:
    server.shutdown()

check(not js_errors, f"JS errors: {js_errors}")
if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f_ in failures:
        print("  -", f_)
    sys.exit(1)
print("PASS: privacy policy page - public, open to Individuals, publisher + contact + extension behaviour, phone width.")
