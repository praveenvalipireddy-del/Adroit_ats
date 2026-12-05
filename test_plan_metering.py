"""Plan limits are enforced for Individuals (plans.METERED + the job search), and only for them.

1. Trial match checks: 10 allowed, the 11th is refused with 402 {upgrade: true}.
2. A failed AI call doesn't use up quota.
3. Resume tailoring: the analysis step is free, the tailored resume counts once.
4. The extension's AI answers count, marked "extension".
5. Expired: the dashboard, their profile and logging applications still work; metered features are refused.
6. Recruiters are never metered.
7. Job search: premium portals aren't on the trial -> no scrape, plan_block says why.
AI, scrapers and Apollo are stubs - no network. Run: python test_plan_metering.py
"""
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_plan_metering.db")
os.environ["DATABASE_URL"] = ""
os.environ["APIFY_API_TOKEN"] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import canada_job_scrapers  # noqa: E402
import india_job_scrapers  # noqa: E402
import models  # noqa: E402
import plans  # noqa: E402
import resume_bot  # noqa: E402
import us_job_scrapers  # noqa: E402

failures, scrapes = [], []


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


def fake_scrape(*a, **k):
    scrapes.append(k.get("sources"))
    return {"jobs": [], "count": 0, "sources": {}}


us_job_scrapers.run_multi_source_us_scrape = fake_scrape
india_job_scrapers.run_multi_source_india_scrape = fake_scrape
canada_job_scrapers.run_multi_source_canada_scrape = fake_scrape
ai_ok = {"v": True}


def fake_match(text, jd, docx_bytes=None):
    return {"match_pct": 70} if ai_ok["v"] else {"error": "AI unavailable"}


resume_bot.match_check = fake_match
resume_bot.analyze_for_review = lambda *a, **k: {"review": {"changes": []}, "match_pct": 60}
resume_bot.optimize_resume_for_jd = lambda *a, **k: {"optimized": True, "updated_resume_text": "Tailored resume"}
app_module._ext_ai = lambda system, prompt, max_tokens: '{"q1": "Because I like data."}'

uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
ADMIN_EMAIL = "meter-admin@example.invalid"
ADMIN = uid(models.create_user("Ada Metertest", ADMIN_EMAIL, "Meter-Admin-1", role="Admin"))
REC = uid(models.create_user("Rita Metertest", "rita-meter@example.invalid", "Meter-2", role="Recruiter", region="USA"))
REC_CAND = models.create_candidate("Remy Metertest", "remy-meter@example.invalid", title="QA Engineer", assigned_user_id=REC)
client = app_module.app.test_client()


def as_user(user_id, name, role, email):
    with client.session_transaction() as s_:
        s_.clear()
        s_["user"] = {"id": user_id, "name": name, "role": role, "email": email}


def usage_count(user_id, feature=None):
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        if feature:
            cur.execute("SELECT COUNT(*) FROM usage_events WHERE user_id = ? AND feature = ?", (user_id, feature))
        else:
            cur.execute("SELECT COUNT(*) FROM usage_events WHERE user_id = ?", (user_id,))
        return cur.fetchone()[0]
    finally:
        conn.close()


as_user(ADMIN, "Ada", "Admin", ADMIN_EMAIL)
r = client.post("/api/admin/recruiters", json={"name": "Mia Metertest", "email": "mia-meter@example.invalid", "password": "Mia-pass-1",
                                               "role": "Individual", "title": "Data Analyst", "country": "United States"})
MIA, MIA_CAND = r.get_json()["user"]["id"], r.get_json()["candidate_id"]
_welcome_done(MIA)
conn = models.get_db_connection()
e = plans.entitlement(conn, MIA)
conn.close()
check(e["plan"] == "trial" and e["days_left"] == 7, f"a new Individual starts the 7-day trial: {e['plan']} {e['days_left']}")
check(e["limits"]["job_search"]["daily"] == 10, f"no daily limit given -> the trial's 10 a day: {e['limits']['job_search']}")

as_user(MIA, "Mia Metertest", "Individual", "mia-meter@example.invalid")
JD = "Python SQL Power BI " * 20

# 1. match checks
codes = [client.post("/api/outreach/match-check", json={"candidate_id": MIA_CAND, "jd_text": JD}).status_code for _ in range(10)]
check(codes == [400] * 10 or codes == [200] * 10, f"first 10 match checks run: {codes}")
# the consultant has no resume -> fake_match still answers; the route returns 200
check(codes == [200] * 10, f"match checks answered: {codes}")
r = client.post("/api/outreach/match-check", json={"candidate_id": MIA_CAND, "jd_text": JD})
check(r.status_code == 402 and r.get_json().get("upgrade") is True and r.get_json().get("reason") == "limit",
      f"11th match check refused with 402: {r.status_code} {r.get_json()}")
check(usage_count(MIA, "match_check") == 10, f"10 match checks recorded: {usage_count(MIA, 'match_check')}")

# 2. failure doesn't count
before = usage_count(MIA, "jd_read")
r = client.post("/api/jd/from-url", json={"url": "not a link"})
check(r.status_code == 400, f"bad link refused: {r.status_code}")
check(usage_count(MIA, "jd_read") == before, "a failed request records no usage")

# 3. tailoring: analyze free, apply counts
r = client.post("/api/resume-bot/optimize", json={"resume_text": "My resume " * 30, "jd_text": JD, "candidate_id": MIA_CAND, "mode": "analyze"})
check(r.status_code == 200, f"analyze runs: {r.status_code} {r.get_json()}")
check(usage_count(MIA, "resume_tailor") == 0, "the analysis step records nothing")
r = client.post("/api/resume-bot/optimize", json={"resume_text": "My resume " * 30, "jd_text": JD, "candidate_id": MIA_CAND, "mode": "apply", "approved": []})
check(r.status_code == 200, f"apply runs: {r.status_code} {r.get_json()}")
check(usage_count(MIA, "resume_tailor") == 1, f"one tailored resume recorded: {usage_count(MIA, 'resume_tailor')}")

# 4. extension
key = client.post("/api/extension/key").get_json()["key"]
H = {"Authorization": f"Bearer {key}"}
r = client.post("/api/ext/answers", headers=H, json={"candidate_id": MIA_CAND, "questions": [{"id": "q1", "label": "Why this job?"}],
                                                      "job": {"title": "Data Analyst", "company": "Example Co", "description": JD}})
check(r.status_code == 200, f"extension answers: {r.status_code} {r.get_json()}")
conn = models.get_db_connection()
ev = plans.usage_events(conn, MIA)
conn.close()
check(any(x["feature"] == "ai_answers" and x["source"] == "extension" for x in ev), f"extension use marked: {ev[:3]}")

# 7. job search: premium portal on trial
as_user(MIA, "Mia Metertest", "Individual", "mia-meter@example.invalid")
scrapes.clear()
r = client.post("/api/jobs/search", json={"query": "Data Analyst", "source": "Dice", "live_scrape": True})
check(r.status_code == 200 and scrapes, f"free portal search scrapes: {scrapes}")
check(usage_count(MIA, "job_search") == 1, f"live search recorded: {usage_count(MIA, 'job_search')}")
as_user(ADMIN, "Ada", "Admin", ADMIN_EMAIL)
client.post(f"/api/admin/individuals/{MIA}", json={"paid": True})
client.post(f"/api/admin/individuals/{MIA}", json={"paid": False})
as_user(MIA, "Mia Metertest", "Individual", "mia-meter@example.invalid")
conn = models.get_db_connection()
check(plans.check(conn, MIA, "paid_search")[1]["reason"] == "not_included", "paid portals off again -> not included")
conn.close()

# 5. expired
conn = models.get_db_connection()
cur = conn.cursor()
cur.execute("UPDATE plan_periods SET ends_at = ? WHERE user_id = ?",
            (plans.to_iso(datetime.now(timezone.utc) - timedelta(minutes=5)), MIA))
conn.commit()
conn.close()
check(client.get("/dashboard").status_code == 200, "expired: dashboard still opens")
check(client.get(f"/api/consultants/{MIA_CAND}").status_code == 200, "expired: their profile still opens")
r = client.post("/api/outreach/match-check", json={"candidate_id": MIA_CAND, "jd_text": JD})
check(r.status_code == 402 and r.get_json()["reason"] == "expired" and "Plan & billing" in r.get_json()["error"],
      f"expired: metered feature refused: {r.status_code} {r.get_json()}")
r = client.post("/api/ext/answers", headers=H, json={"candidate_id": MIA_CAND, "questions": [{"id": "q1", "label": "Why?"}]})
check(r.status_code == 402, f"expired: extension AI refused too: {r.status_code}")
r = client.post("/api/applications", json={"candidate_id": MIA_CAND, "job_title": "Data Analyst", "company": "Example Co"})
check(200 <= r.status_code < 300, f"expired: can still log an application: {r.status_code} {r.get_json()}")
check(usage_count(MIA, "application") == 1, "the application is counted")
scrapes.clear()
r = client.post("/api/jobs/search", json={"query": "Data Analyst", "source": "Dice", "live_scrape": True})
check(r.status_code == 200 and not scrapes and (r.get_json().get("plan_block") or {}).get("reason") == "expired",
      f"expired: job search shows saved jobs, no scrape: {scrapes} {r.get_json().get('plan_block')}")

# 6. recruiters unmetered
as_user(REC, "Rita", "Recruiter", "rita-meter@example.invalid")
codes = {client.post("/api/outreach/match-check", json={"candidate_id": REC_CAND, "jd_text": JD}).status_code for _ in range(15)}
check(402 not in codes, f"recruiters are never limited: {codes}")
check(usage_count(REC) == 0, "no usage rows for recruiters")

if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print("OK: test_plan_metering")
