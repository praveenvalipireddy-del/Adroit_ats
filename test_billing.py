"""Razorpay one-time payments for Pro (billing.py) + the Advanced request form.

1. Pay ₹999: the server creates a Razorpay order (99900 paise) and remembers it.
2. Checkout returns a signed payment -> the server checks the signature AND asks Razorpay: Pro only once the money is
   captured and the amount/currency match the order. "authorized" -> the server captures it first.
3. The same payment arriving twice (verify again, or the webhook) adds Pro once.
4. Wrong amount / bad signature / someone else's order / bad webhook signature -> refused, no Pro.
5. The webhook alone (browser closed) activates Pro.
6. Admin's manual payment adds Pro; a refund removes that month.
7. Advanced: a call-back request is saved; no price anywhere for Advanced.
Razorpay is a stub (billing._http) - no network. Run: python test_billing.py
"""
import hashlib
import hmac
import json
import os
import sys
import tempfile

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_billing.db")
os.environ["DATABASE_URL"] = ""
os.environ.pop("JOBHUNT_PROVIDER_SECRET", None)
os.environ["RAZORPAY_KEY_ID"] = "rzp_test_fixture"
os.environ["RAZORPAY_KEY_SECRET"] = "fixture-key-secret"
os.environ["RAZORPAY_WEBHOOK_SECRET"] = "fixture-webhook-secret"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import billing  # noqa: E402
import models  # noqa: E402
import plans  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


# ---- Razorpay stub
rz = {"orders": {}, "payments": {}, "calls": []}


def fake_http(method, path, json=None):
    rz["calls"].append((method, path, json))
    if method == "POST" and path == "/orders":
        oid = f"order_fx{len(rz['orders']) + 1}"
        rz["orders"][oid] = dict(json, id=oid, status="created")
        return rz["orders"][oid]
    if method == "GET" and path.startswith("/payments/"):
        return dict(rz["payments"][path.split("/")[2]])
    if method == "POST" and path.endswith("/capture"):
        pid = path.split("/")[2]
        rz["payments"][pid]["status"] = "captured"
        return dict(rz["payments"][pid])
    raise AssertionError(f"unexpected Razorpay call {method} {path}")


billing._http = fake_http


def sign(order_id, payment_id, secret="fixture-key-secret"):
    return hmac.new(secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


def webhook(event, payment, secret="fixture-webhook-secret"):
    raw = json.dumps({"event": event, "payload": {"payment": {"entity": payment}}}).encode()
    sig = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return client.post("/api/billing/webhook", data=raw, headers={"X-Razorpay-Signature": sig, "Content-Type": "application/json"})


uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
ADMIN_EMAIL = "bill-admin@example.invalid"
ADMIN = uid(models.create_user("Ada Billtest", ADMIN_EMAIL, "Bill-Admin-1", role="Admin"))
client = app_module.app.test_client()


def as_user(user_id, name, role, email):
    with client.session_transaction() as s_:
        s_.clear()
        s_["user"] = {"id": user_id, "name": name, "role": role, "email": email}


def new_individual(tag):
    as_user(ADMIN, "Ada", "Admin", ADMIN_EMAIL)
    r = client.post("/api/admin/recruiters", json={"name": f"{tag} Billtest", "email": f"{tag}-bill@example.invalid", "password": "Bill-pass-1",
                                                   "role": "Individual", "title": "Data Analyst", "country": "India"})
    return r.get_json()["user"]["id"]


def plan_of(user_id):
    conn = models.get_db_connection()
    try:
        return plans.entitlement(conn, user_id)
    finally:
        conn.close()


def pro_periods(user_id):
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) FROM plan_periods WHERE user_id = ? AND plan = 'pro'", (user_id,))
        return cur.fetchone()[0]
    finally:
        conn.close()


def pay_status(order_id):
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT status FROM payments WHERE razorpay_order_id = ?", (order_id,))
        row = cur.fetchone()
        return row[0] if row else None
    finally:
        conn.close()


PAM = new_individual("pam")
as_user(PAM, "Pam Billtest", "Individual", "pam-bill@example.invalid")

me = client.get("/api/plan/me").get_json()
check(me["entitlement"]["plan"] == "trial" and me["razorpay_ready"] is True, f"plan/me: {me.get('entitlement', {}).get('plan')} {me.get('razorpay_ready')}")
check(me["pro"]["price_paise"] == 99900 and me["pro"]["period_days"] == 30, f"Pro price shown: {me.get('pro')}")
check("advanced" not in json.dumps(me.get("pro")) and "price" not in json.dumps(me.get("advanced", {})), "no price for Advanced")

# 1. order
r = client.post("/api/billing/order")
o = r.get_json()
check(r.status_code == 200 and o["amount"] == 99900 and o["currency"] == "INR" and o["key_id"] == "rzp_test_fixture", f"order: {o}")
check("secret" not in json.dumps(o).lower(), "the key secret never reaches the browser")
sent = [c for c in rz["calls"] if c[1] == "/orders"][-1][2]
check(sent["notes"].get("app") == "jobhunt" and sent["receipt"].startswith("jh_"),
      f"orders are tagged so they're told apart on a Razorpay account shared with another portal: {sent}")
O1 = o["order_id"]
check(pay_status(O1) == "created", "payment row saved as created")

# 2. verify -> captured -> pro
rz["payments"]["pay_fx1"] = {"id": "pay_fx1", "order_id": O1, "amount": 99900, "currency": "INR", "status": "captured"}
r = client.post("/api/billing/verify", json={"razorpay_order_id": O1, "razorpay_payment_id": "pay_fx1", "razorpay_signature": sign(O1, "pay_fx1")})
check(r.status_code == 200, f"verify ok: {r.status_code} {r.get_json()}")
e = plan_of(PAM)
check(e["plan"] == "pro" and e["days_left"] == 30, f"Pro for 30 days: {e['plan']} {e['days_left']}")
check(pay_status(O1) == "paid", "payment marked paid")

# 3. idempotent
client.post("/api/billing/verify", json={"razorpay_order_id": O1, "razorpay_payment_id": "pay_fx1", "razorpay_signature": sign(O1, "pay_fx1")})
r = webhook("payment.captured", rz["payments"]["pay_fx1"])
check(r.status_code == 200, f"webhook for the same payment accepted: {r.status_code}")
check(pro_periods(PAM) == 1, f"one payment -> one Pro month: {pro_periods(PAM)}")

# authorized -> captured by the server; renewal queues
O2 = client.post("/api/billing/order").get_json()["order_id"]
rz["payments"]["pay_fx2"] = {"id": "pay_fx2", "order_id": O2, "amount": 99900, "currency": "INR", "status": "authorized"}
rz["calls"].clear()
r = client.post("/api/billing/verify", json={"razorpay_order_id": O2, "razorpay_payment_id": "pay_fx2", "razorpay_signature": sign(O2, "pay_fx2")})
captures = [c for c in rz["calls"] if c[1].endswith("/capture")]
check(r.status_code == 200 and len(captures) == 1 and captures[0][2] == {"amount": 99900, "currency": "INR"},
      f"authorized payment captured once by the server: {r.status_code} {captures}")
e = plan_of(PAM)
check(pro_periods(PAM) == 2 and e["queued_until"] is not None and e["days_left"] == 30, f"renewal queued after the current month: {e['queued_until']}")

# 4. refusals
O3 = client.post("/api/billing/order").get_json()["order_id"]
rz["payments"]["pay_fx3"] = {"id": "pay_fx3", "order_id": O3, "amount": 100, "currency": "INR", "status": "captured"}
r = client.post("/api/billing/verify", json={"razorpay_order_id": O3, "razorpay_payment_id": "pay_fx3", "razorpay_signature": sign(O3, "pay_fx3")})
check(r.status_code == 400 and pro_periods(PAM) == 2 and pay_status(O3) == "failed", f"wrong amount refused: {r.status_code} {pay_status(O3)}")
O4 = client.post("/api/billing/order").get_json()["order_id"]
rz["payments"]["pay_fx4"] = {"id": "pay_fx4", "order_id": O4, "amount": 99900, "currency": "INR", "status": "captured"}
r = client.post("/api/billing/verify", json={"razorpay_order_id": O4, "razorpay_payment_id": "pay_fx4", "razorpay_signature": "0" * 64})
check(r.status_code == 400 and pro_periods(PAM) == 2, f"bad signature refused: {r.status_code}")
ROB = new_individual("rob")
as_user(ROB, "Rob Billtest", "Individual", "rob-bill@example.invalid")
r = client.post("/api/billing/verify", json={"razorpay_order_id": O4, "razorpay_payment_id": "pay_fx4", "razorpay_signature": sign(O4, "pay_fx4")})
check(r.status_code == 404 and plan_of(ROB)["plan"] == "trial", f"someone else's order refused: {r.status_code}")
r = webhook("payment.captured", rz["payments"]["pay_fx4"], secret="wrong")
check(r.status_code == 400, f"webhook with a bad signature refused: {r.status_code}")

# 5. webhook alone
r = webhook("payment.captured", rz["payments"]["pay_fx4"])
check(r.status_code == 200 and pro_periods(PAM) == 3, f"webhook alone activates Pro (browser closed): {r.status_code} {pro_periods(PAM)}")
r = webhook("payment.captured", {"id": "pay_unknown", "order_id": "order_unknown", "amount": 99900, "currency": "INR", "status": "captured"})
check(r.status_code == 200, "webhook for an order we don't know is acknowledged (ignored)")

# not configured -> clear message
as_user(PAM, "Pam Billtest", "Individual", "pam-bill@example.invalid")
os.environ["RAZORPAY_KEY_ID"] = ""
r = client.post("/api/billing/order")
check(r.status_code == 503 and "not set up" in r.get_json()["error"], f"no keys -> 503: {r.status_code}")
os.environ["RAZORPAY_KEY_ID"] = "rzp_test_fixture"

# 6. manual + refund (billing functions; admin routes come later)
conn = models.get_db_connection()
try:
    p = billing.record_manual(conn, ROB, 99900, 30, "UPI to company account", ADMIN)
    check(plan_of(ROB)["plan"] == "pro", "manual payment -> Pro")
    billing.mark_refunded(conn, p["id"], ADMIN)
    e = plan_of(ROB)
    check(e["plan"] != "pro" or e["status"] != "active", f"refund removes that month: {e['plan']} {e['status']}")
finally:
    conn.close()

# 7. Advanced request
as_user(PAM, "Pam Billtest", "Individual", "pam-bill@example.invalid")
r = client.post("/api/plan/request", json={"phone": "", "message": "Please call"})
check(r.status_code == 400, "a phone number is required")
r = client.post("/api/plan/request", json={"phone": "+91 98765 43210", "preferred_time": "Evenings", "message": "Please handle my applications"})
check(r.status_code == 200, f"Advanced request saved: {r.status_code} {r.get_json()}")
conn = models.get_db_connection()
cur = conn.cursor()
cur.execute("SELECT status, phone FROM plan_requests WHERE user_id = ?", (PAM,))
row = cur.fetchone()
conn.close()
check(row and row[0] == "new" and row[1] == "+91 98765 43210", f"request stored as new: {row and tuple(row)}")

if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print("OK: test_billing")
