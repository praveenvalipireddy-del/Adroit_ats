"""Fixes from the final review of Individual plans (no quota lost to our failures; no lost payments).

I1. Webhook during a Razorpay API error -> 5xx so Razorpay retries (payment not dropped).
M1. Capture raced by another caller ("already captured") -> Pro added, no error for the buyer.
I2. Web Optimize that didn't tailor (optimized: False, AI unavailable) -> not counted.
I3. Requests that did no AI / paid work are not counted: extension answers all reused or no questions (and still
    allowed when the AI quota is used up), read-requirement duplicates-only or without an AI read, a hiring-team
    reveal already saved or with no match, an extension match that fell back to the keyword check, the paste window's
    keyword cloud.
I4. A live search whose scraper crashed is not counted.
I5. Advanced (or any open-ended plan) can't pay for Pro - paying would end it.
Stubs only. Run: python test_plan_review_fixes.py
"""
import hashlib
import hmac
import json
import os
import sys
import tempfile

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_plan_review_fixes.db")
os.environ["DATABASE_URL"] = ""
os.environ["APIFY_API_TOKEN"] = ""
os.environ.pop("JOBHUNT_PROVIDER_SECRET", None)
os.environ["RAZORPAY_KEY_ID"] = "rzp_test_fixture"
os.environ["RAZORPAY_KEY_SECRET"] = "fixture-key-secret"
os.environ["RAZORPAY_WEBHOOK_SECRET"] = "fixture-webhook-secret"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import apollo_api  # noqa: E402
import app as app_module  # noqa: E402
import autofill  # noqa: E402
import billing  # noqa: E402
import hiring_contacts  # noqa: E402
import models  # noqa: E402
import plans  # noqa: E402
import resume_bot  # noqa: E402
import us_job_scrapers  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
ADMIN_EMAIL = "fix-admin@example.invalid"
ADMIN = uid(models.create_user("Ada Fixtest", ADMIN_EMAIL, "Fix-Admin-1", role="Admin"))
client = app_module.app.test_client()


def as_user(user_id, name, role, email):
    with client.session_transaction() as s_:
        s_.clear()
        s_["user"] = {"id": user_id, "name": name, "role": role, "email": email}


def new_individual(tag):
    as_user(ADMIN, "Ada", "Admin", ADMIN_EMAIL)
    r = client.post("/api/admin/recruiters", json={"name": f"{tag} Fixtest", "email": f"{tag}-fix@example.invalid", "password": "Fix-pass-1",
                                                   "role": "Individual", "title": "Data Analyst", "country": "United States"})
    d = r.get_json()
    as_user(d["user"]["id"], f"{tag} Fixtest", "Individual", f"{tag}-fix@example.invalid")
    return d["user"]["id"], d["candidate_id"]


def count(user_id, feature):
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) FROM usage_events WHERE user_id = ? AND feature = ?", (user_id, feature))
        return cur.fetchone()[0]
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


# ---------------- payments
rz = {"payments": {}, "fail_get": False, "capture_conflict": False, "n": 0}


def fake_http(method, path, json=None):
    if method == "POST" and path == "/orders":
        rz["n"] += 1
        return {"id": f"order_rf{rz['n']}", "amount": json["amount"], "currency": "INR"}
    pid = path.split("/")[2] if path.startswith("/payments/") else None
    if method == "GET" and pid:
        if rz["fail_get"]:
            raise billing.BillingError("Razorpay: server error", 502)
        return dict(rz["payments"][pid])
    if method == "POST" and path.endswith("/capture"):
        if rz["capture_conflict"]:
            rz["payments"][pid]["status"] = "captured"          # someone else captured it a moment ago
            raise billing.BillingError("Razorpay: This payment has already been captured", 502)
        rz["payments"][pid]["status"] = "captured"
        return dict(rz["payments"][pid])
    raise AssertionError(f"unexpected {method} {path}")


billing._http = fake_http


def webhook(payment):
    raw = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": payment}}}).encode()
    sig = hmac.new(b"fixture-webhook-secret", raw, hashlib.sha256).hexdigest()
    return client.post("/api/billing/webhook", data=raw, headers={"X-Razorpay-Signature": sig, "Content-Type": "application/json"})


# I1
PAY_U, _ = new_individual("payer")
oid = client.post("/api/billing/order").get_json()["order_id"]
rz["payments"]["pay_rf1"] = {"id": "pay_rf1", "order_id": oid, "amount": 99900, "currency": "INR", "status": "captured"}
rz["fail_get"] = True
r = webhook(rz["payments"]["pay_rf1"])
check(r.status_code >= 500, f"I1: webhook during a Razorpay error must ask for a retry (5xx), got {r.status_code}")
rz["fail_get"] = False
r = webhook(rz["payments"]["pay_rf1"])
check(r.status_code == 200 and pro_periods(PAY_U) == 1, f"I1: the retry activates Pro: {r.status_code} {pro_periods(PAY_U)}")

# M1
as_user(PAY_U, "payer Fixtest", "Individual", "payer-fix@example.invalid")
oid2 = client.post("/api/billing/order").get_json()["order_id"]
rz["payments"]["pay_rf2"] = {"id": "pay_rf2", "order_id": oid2, "amount": 99900, "currency": "INR", "status": "authorized"}
rz["capture_conflict"] = True
sig = hmac.new(b"fixture-key-secret", f"{oid2}|pay_rf2".encode(), hashlib.sha256).hexdigest()
r = client.post("/api/billing/verify", json={"razorpay_order_id": oid2, "razorpay_payment_id": "pay_rf2", "razorpay_signature": sig})
rz["capture_conflict"] = False
check(r.status_code == 200 and pro_periods(PAY_U) == 2, f"M1: already-captured race still adds Pro without an error: {r.status_code} {pro_periods(PAY_U)}")

# I5
ADV_U, _ = new_individual("adv")
as_user(ADMIN, "Ada", "Admin", ADMIN_EMAIL)
client.post(f"/api/admin/plans/individuals/{ADV_U}", json={"plan": "advanced", "ends_at": None})
as_user(ADV_U, "adv Fixtest", "Individual", "adv-fix@example.invalid")
r = client.post("/api/billing/order")
check(r.status_code == 409, f"I5: Advanced can't buy Pro (it would end Advanced): {r.status_code}")
me = client.get("/api/plan/me").get_json()
check(me.get("can_buy_pro") is False, f"I5: plan/me tells the page not to offer Pay: {me.get('can_buy_pro')}")
conn = models.get_db_connection()
check(plans.entitlement(conn, ADV_U)["plan"] == "advanced", "I5: still Advanced")
conn.close()

# ---------------- metering
U, CAND = new_individual("meter")
JD = "Python SQL Power BI " * 20

# I2
resume_bot.optimize_resume_for_jd = lambda *a, **k: {"optimized": False, "ai_unavailable_reason": "AI overloaded", "updated_resume_text": ""}
r = client.post("/api/resume-bot/optimize", json={"resume_text": "My resume " * 30, "jd_text": JD, "candidate_id": CAND, "mode": "apply", "approved": []})
check(r.status_code == 200 and count(U, "resume_tailor") == 0, f"I2: Optimize that didn't tailor isn't counted: {r.status_code} {count(U, 'resume_tailor')}")

# I3 extension answers
key = client.post("/api/extension/key").get_json()["key"]
H = {"Authorization": f"Bearer {key}"}
ai_calls = []
app_module._ext_ai = lambda system, prompt, max_tokens: ai_calls.append(1) or '{"q1": "Because I like data."}'
r = client.post("/api/ext/answers", headers=H, json={"candidate_id": CAND, "questions": [], "job": {"title": "x"}})
check(r.status_code == 200 and count(U, "ai_answers") == 0, f"I3: no questions -> not counted: {count(U, 'ai_answers')}")
orig_load, orig_reuse = autofill.load_saved, autofill.reuse_saved
autofill.reuse_saved = lambda saved, questions: ({q["id"]: "saved answer" for q in questions}, [])
r = client.post("/api/ext/answers", headers=H, json={"candidate_id": CAND, "questions": [{"id": "q1", "label": "Why?"}], "job": {"title": "x"}})
check(r.status_code == 200 and not ai_calls and count(U, "ai_answers") == 0, f"I3: all answers reused -> no AI, not counted: {count(U, 'ai_answers')}")
# AI quota used up: reusing saved answers still works, a new question is refused
conn = models.get_db_connection()
plans.set_overrides(conn, U, {"ai_answers": {"period": 0}}, ADMIN)
conn.close()
r = client.post("/api/ext/answers", headers=H, json={"candidate_id": CAND, "questions": [{"id": "q1", "label": "Why?"}], "job": {"title": "x"}})
check(r.status_code == 200, f"I3: reusing saved answers works with no AI quota: {r.status_code}")
autofill.reuse_saved = orig_reuse
r = client.post("/api/ext/answers", headers=H, json={"candidate_id": CAND, "questions": [{"id": "q9", "label": "New question?"}], "job": {"title": "x"}})
check(r.status_code == 402 and not ai_calls, f"I3: a new question needs AI quota: {r.status_code}")
conn = models.get_db_connection()
plans.set_overrides(conn, U, {}, ADMIN)
conn.close()

# I3 read requirement
r = client.post("/api/outreach/read-requirement", json={"candidate_id": CAND, "duplicates_only": True, "title": "x"})
check(r.status_code == 200 and count(U, "jd_read") == 0, f"I3: duplicates-only check isn't counted: {count(U, 'jd_read')}")
orig_ai_conf = resume_bot.ai_configured
resume_bot.ai_configured = lambda: False
r = client.post("/api/outreach/read-requirement", json={"candidate_id": CAND, "raw_text": "Data Analyst at Example Co, SQL, Python " * 5})
resume_bot.ai_configured = orig_ai_conf
check(r.status_code == 200 and count(U, "jd_read") == 0, f"I3: no AI read -> not counted: {r.status_code} {count(U, 'jd_read')}")

# I3 jd cloud (keyword check, fires while typing)
r = client.post("/api/jd/cloud", json={"jd_text": JD, "candidate_id": CAND})
check(r.status_code == 200 and count(U, "jd_read") == 0, f"I3: the keyword cloud isn't counted: {r.status_code} {count(U, 'jd_read')}")

# I3 reveal
JOB = models.add_job(title="Data Analyst", company="Example Co", location="Remote", source="Dice", job_url="https://example.invalid/job/rf1") \
    if hasattr(models, "add_job") else None
if JOB is None:
    conn = models.get_db_connection()
    cur = conn.cursor()
    cur.execute("INSERT INTO jobs (title, company, location, source, url) VALUES ('Data Analyst', 'Example Co', 'Remote', 'Dice', 'https://example.invalid/job/rf1')")
    JOB = cur.lastrowid
    conn.commit()
    conn.close()
apollo_api.reveal = lambda person_id: {"matched": False}
r = client.post("/api/super-apply/reveal", json={"job_id": JOB, "person_id": "p-none"})
check(r.status_code == 200 and count(U, "contact_reveal") == 0, f"I3: Apollo found nobody -> not counted: {r.status_code} {r.get_json()} {count(U, 'contact_reveal')}")
orig_by = hiring_contacts.by_apollo_ids
hiring_contacts.by_apollo_ids = lambda conn, ids: {ids[0]: {"email": "a@example.invalid", "verified": True, "email_status": "verified", "revealed_by_name": "Ada", "name": "A", "title": "HR", "company": "Example Co", "linkedin_url": ""}}
r = client.post("/api/super-apply/reveal", json={"job_id": JOB, "person_id": "p-saved"})
hiring_contacts.by_apollo_ids = orig_by
check(r.status_code == 200 and count(U, "contact_reveal") == 0, f"I3: already saved -> no credit, not counted: {r.status_code} {count(U, 'contact_reveal')}")

# I3 extension match fallback
def ai_down(*a, **k):
    raise RuntimeError("AI overloaded")


resume_bot.analyze_for_review = ai_down
r = client.post("/api/ext/match", headers=H, json={"candidate_id": CAND, "job": {"title": "Data Analyst", "description": JD}})
check(r.status_code == 200 and count(U, "match_check") == 0, f"I3: keyword fallback isn't counted: {r.status_code} {count(U, 'match_check')}")

# I4
def crash(*a, **k):
    raise RuntimeError("portal down")


us_job_scrapers.run_multi_source_us_scrape = crash
r = client.post("/api/jobs/search", json={"query": "Data Analyst", "source": "Dice", "live_scrape": True})
check(r.status_code == 200 and count(U, "job_search") == 0, f"I4: a crashed scrape isn't counted: {r.status_code} {count(U, 'job_search')}")

if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print("OK: test_plan_review_fixes")
