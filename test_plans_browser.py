"""Plan & billing screens in a real browser (static/js/billing.js).

Individual: "Plan & billing" shows the trial, usage bars and three plans (Advanced has no price); Pay ₹999 opens
Razorpay Checkout (stubbed in the page) and the page switches to Pro; a 402 puts the reason in the banner; Advanced
"Request a call back" is sent.
Admin: Admin & Settings shows Individuals & billing - the person, their plan, Manage (change plan), Usage, Payments,
Advanced requests, Plan settings. No JS errors. Razorpay is stubbed - no network. Run: python test_plans_browser.py
"""
import hashlib
import hmac
import os
import socket
import sys
import tempfile
import threading

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_plans_browser.db")
os.environ["DATABASE_URL"] = ""
os.environ["APIFY_API_TOKEN"] = ""
os.environ.pop("JOBHUNT_PROVIDER_SECRET", None)
os.environ["RAZORPAY_KEY_ID"] = "rzp_test_fixture"
os.environ["RAZORPAY_KEY_SECRET"] = "fixture-key-secret"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import billing  # noqa: E402
import models  # noqa: E402
import resume_bot  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)

def _welcome_done(*user_ids):
    """These people have been through the welcome steps (test_signup.py covers the steps themselves)."""
    import accounts
    c_ = models.get_db_connection()
    try:
        for u_ in user_ids:
            accounts.set_onboarded(c_, u_)
    finally:
        c_.close()


orders = {}


def fake_http(method, path, json=None):
    if method == "POST" and path == "/orders":
        oid = f"order_fx{len(orders) + 1}"
        orders[oid] = json
        return {"id": oid, "amount": json["amount"], "currency": "INR"}
    if method == "GET" and path == "/payments/pay_fx1":
        return {"id": "pay_fx1", "order_id": "order_fx1", "amount": 99900, "currency": "INR", "status": "captured"}
    raise AssertionError(f"unexpected Razorpay call {method} {path}")


billing._http = fake_http
resume_bot.match_check = lambda *a, **k: {"match_pct": 50}
SIG = hmac.new(b"fixture-key-secret", b"order_fx1|pay_fx1", hashlib.sha256).hexdigest()
FAKE_CHECKOUT = """window.Razorpay = function (opts) {
  this.on = function () {};
  this.open = function () {
    window.__rzpOpened = opts;
    setTimeout(function () { opts.handler({razorpay_order_id: opts.order_id, razorpay_payment_id: 'pay_fx1', razorpay_signature: '%s'}); }, 50);
  };
};""" % SIG

uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
ADMIN_EMAIL, ADMIN_PW = "pbr-admin@example.invalid", "Pbr-Admin-1"
ADMIN = uid(models.create_user("Ada Pbrtest", ADMIN_EMAIL, ADMIN_PW, role="Admin"))
client = app_module.app.test_client()
with client.session_transaction() as s_:
    s_["user"] = {"id": ADMIN, "name": "Ada", "role": "Admin", "email": ADMIN_EMAIL}
r = client.post("/api/admin/recruiters", json={"name": "Nia Pbrtest", "email": "nia-pbr@example.invalid", "password": "Nia-pass-1",
                                               "role": "Individual", "title": "Data Analyst", "country": "India"})
NIA, NIA_CAND = r.get_json()["user"]["id"], r.get_json()["candidate_id"]
_welcome_done(NIA)

with socket.socket() as sk:
    sk.bind(("127.0.0.1", 0))
    port = sk.getsockname()[1]
server = make_server("127.0.0.1", port, app_module.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
js_errors = []
shots = [os.path.join(tmp_dir, n) for n in ("plan.png", "admin.png")]


def login(page, email, pw):
    page.goto(f"http://127.0.0.1:{port}/login")
    page.fill("input[name=email]", email)
    page.fill("input[name=password]", pw)
    page.click("button[type=submit]")
    page.wait_for_url("**/dashboard**")


try:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 950})
        page.on("pageerror", lambda e: js_errors.append(str(e)))
        page.route("https://checkout.razorpay.com/**", lambda route: route.fulfill(status=200, content_type="application/javascript", body=FAKE_CHECKOUT))
        login(page, "nia-pbr@example.invalid", "Nia-pass-1")
        page.click("#nav-plan")
        page.wait_for_selector("#plan-root .bp-plans", timeout=10000)
        txt = page.inner_text("#tab-plan")
        check("Free trial" in txt and "7 days left" in txt, f"trial and days left shown: {txt[:300]}")
        check("Tailored resumes" in txt and "0 of 5" in txt, "usage of tailored resumes shown")
        check("₹999" in txt and "Pay ₹999" in txt, "Pro price and Pay button")
        adv = page.inner_text(".bp-plan:nth-child(3)")
        check("₹" not in adv and "Request a call back" in adv, f"Advanced has no price: {adv}")
        # Advanced request
        page.click("#plan-adv-open")
        page.fill("#adv-phone", "+91 98765 43210")
        page.fill("#adv-time", "Evenings")
        page.click("#adv-send")
        page.wait_for_selector(".bp-note", timeout=10000)
        # pay
        page.click("#plan-pay")
        page.wait_for_function("document.querySelector('#plan-root') && document.querySelector('#plan-root').innerText.includes('Renew')", timeout=15000)
        txt = page.inner_text("#tab-plan")
        check("Pro" in txt and "30 days left" in txt and "Renew" in txt, f"after paying: Pro, 30 days: {txt[:300]}")
        opened = page.evaluate("window.__rzpOpened && {amount: window.__rzpOpened.amount, key: window.__rzpOpened.key, order: window.__rzpOpened.order_id}")
        check(opened == {"amount": 99900, "key": "rzp_test_fixture", "order": "order_fx1"}, f"Checkout opened with the order: {opened}")
        page.screenshot(path=shots[0], full_page=True)
        # a 402 shows the banner: use up nothing - instead end the plan and call a metered route
        conn = models.get_db_connection()
        cur = conn.cursor()
        cur.execute("UPDATE plan_periods SET ends_at = '2000-01-01T00:00:00.000000' WHERE user_id = ?", (NIA,))
        conn.commit()
        conn.close()
        page.evaluate(f"fetch('/api/outreach/match-check', {{method: 'POST', headers: {{'Content-Type': 'application/json'}}, body: JSON.stringify({{candidate_id: {NIA_CAND}, jd_text: 'SQL'}})}})")
        page.wait_for_selector("#plan-banner:not([hidden])", timeout=10000)
        check("ended" in page.inner_text("#plan-banner") and "See plans" in page.inner_text("#plan-banner"), f"banner: {page.inner_text('#plan-banner')}")

        page2 = browser.new_page(viewport={"width": 1440, "height": 950})
        page2.on("pageerror", lambda e: js_errors.append(str(e)))
        login(page2, ADMIN_EMAIL, ADMIN_PW)
        page2.click("a.nav-item[data-tab=settings]")
        page2.wait_for_selector("#billing-admin .bp-table", timeout=10000)
        t = page2.inner_text("#billing-admin")
        check("Nia Pbrtest" in t and "Individuals & billing" in t, f"admin sees the Individual: {t[:300]}")
        check("Data Isolation Engine" not in page2.inner_text("#tab-team"), "the made-up KPI card is gone")
        check("1" in page2.inner_text("#bp-req-count"), "new Advanced request counted")
        page2.click(f"[data-manage='{NIA}']")
        page2.select_option("#mg-plan", "advanced")
        page2.click("#mg-plan-save")
        page2.wait_for_function("document.querySelector('#billing-admin').innerText.includes('Advanced')", timeout=10000)
        page2.click(f"[data-usage='{NIA}']")
        page2.wait_for_selector(".bp-modal .bp-table", timeout=10000)
        check("Applications" in page2.inner_text(".bp-modal"), "usage window lists features")
        page2.click(".bp-modal .modal-close")
        page2.click(".bp-seg button[data-v=payments]")
        page2.wait_for_function("document.querySelector('#bp-admin-body').innerText.includes('Razorpay')", timeout=10000)
        check("₹999" in page2.inner_text("#bp-admin-body"), "payment listed")
        page2.click(".bp-seg button[data-v=requests]")
        page2.wait_for_function("document.querySelector('#bp-admin-body').innerText.includes('98765')", timeout=10000)
        page2.click(".bp-seg button[data-v=settings]")
        page2.wait_for_selector("#ps-save", timeout=10000)
        page2.fill("#ps-trial", "10")
        page2.click("#ps-save")
        page2.wait_for_timeout(500)
        conn = models.get_db_connection()
        import plans  # noqa: E402
        check(plans.get_settings(conn)["trial_days"] == 10, "settings saved from the screen")
        conn.close()
        page2.screenshot(path=shots[1], full_page=True)
        browser.close()
finally:
    server.shutdown()

check(not js_errors, f"JS errors: {js_errors}")
if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print(f"PASS: plan & billing screens. Screenshots: {', '.join(shots)}")
