"""Admin control of Individual plans (/api/admin/plans/*).

Recruiters and Individuals are refused. The admin lists Individuals with plan + usage, changes a plan
(Advanced = unlimited, recruiter assigned), extends a trial, sets a person's limits, reads their usage history,
edits plan defaults, records a manual payment and refunds it, and moves Advanced requests along. Every change is in
the activity log. Run: python test_plans_admin.py
"""
import os
import sys
import tempfile

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_plans_admin.db")
os.environ["DATABASE_URL"] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import models  # noqa: E402
import plans  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
ADMIN_EMAIL = "padm-admin@example.invalid"
ADMIN = uid(models.create_user("Ada Padmtest", ADMIN_EMAIL, "Padm-Admin-1", role="Admin"))
REC = uid(models.create_user("Rita Padmtest", "rita-padm@example.invalid", "Padm-2", role="Recruiter", region="India"))
client = app_module.app.test_client()


def as_user(user_id, name, role, email):
    with client.session_transaction() as s_:
        s_.clear()
        s_["user"] = {"id": user_id, "name": name, "role": role, "email": email}


as_user(ADMIN, "Ada", "Admin", ADMIN_EMAIL)
r = client.post("/api/admin/recruiters", json={"name": "Kim Padmtest", "email": "kim-padm@example.invalid", "password": "Kim-pass-1",
                                               "role": "Individual", "title": "Java Developer", "country": "India"})
KIM = r.get_json()["user"]["id"]
KIM_CAND = r.get_json()["candidate_id"]

ROUTES = [("GET", "/api/admin/plans/individuals"), ("POST", f"/api/admin/plans/individuals/{KIM}"),
          ("GET", f"/api/admin/plans/individuals/{KIM}/usage"), ("GET", "/api/admin/plans/settings"),
          ("PUT", "/api/admin/plans/settings"), ("GET", "/api/admin/plans/payments"),
          ("POST", "/api/admin/plans/payments/manual"), ("POST", "/api/admin/plans/payments/1/refund"),
          ("GET", "/api/admin/plans/requests"), ("POST", "/api/admin/plans/requests/1")]
as_user(REC, "Rita", "Recruiter", "rita-padm@example.invalid")
for m, p in ROUTES:
    check(client.open(p, method=m, json={}).status_code == 403, f"recruiter refused: {m} {p}")
as_user(KIM, "Kim", "Individual", "kim-padm@example.invalid")
for m, p in ROUTES:
    check(client.open(p, method=m, json={}).status_code == 403, f"Individual refused: {m} {p}")
# Kim uses a little and asks for Advanced
client.post("/api/applications", json={"candidate_id": KIM_CAND, "job_title": "Java Developer", "company": "Example Co"})
client.post("/api/plan/request", json={"phone": "9876543210", "message": "Call me"})

as_user(ADMIN, "Ada", "Admin", ADMIN_EMAIL)
rows = client.get("/api/admin/plans/individuals").get_json()
kim = next((x for x in rows if x["id"] == KIM), None)
check(kim and kim["plan"] == "trial" and kim["status"] == "active" and kim["days_left"] == 7, f"listed on trial: {kim}")
check(kim and kim["used"]["application"]["period"] == 1 and kim["limits"]["resume_tailor"]["period"] == 5, "usage + limits listed")
check(all(x["id"] != REC for x in rows), "only Individuals listed")

r = client.post(f"/api/admin/plans/individuals/{KIM}", json={"extend_days": 3})
check(r.status_code == 200 and r.get_json()["days_left"] == 10, f"extend trial 3 days: {r.get_json()}")
r = client.post(f"/api/admin/plans/individuals/{KIM}", json={"overrides": {"resume_tailor": {"period": 25}}})
check(r.status_code == 200 and r.get_json()["limits"]["resume_tailor"]["period"] == 25, "override saved")
r = client.post(f"/api/admin/plans/individuals/{KIM}", json={"overrides": {"resume_tailor": {"period": -1}}})
check(r.status_code == 400, "negative limit refused")
r = client.post(f"/api/admin/plans/individuals/{KIM}", json={"plan": "advanced", "ends_at": None, "assigned_recruiter_id": REC})
d = r.get_json()
check(r.status_code == 200 and d["plan"] == "advanced" and d["days_left"] is None and d["assigned_recruiter_id"] == REC,
      f"Advanced, open-ended, recruiter assigned: {d}")
check(d["limits"]["contact_reveal"]["period"] is None, "Advanced is unlimited")
r = client.post(f"/api/admin/plans/individuals/{KIM}", json={"plan": "pro", "ends_at": "2001-01-01"})
check(r.status_code == 400, "an end date in the past is refused")
r = client.post(f"/api/admin/plans/individuals/{KIM}", json={"plan": "gold"})
check(r.status_code == 400, "unknown plan refused")

u = client.get(f"/api/admin/plans/individuals/{KIM}/usage").get_json()
check(u["entitlement"]["plan"] == "advanced" and any(e["feature"] == "application" for e in u["events"]), f"usage history: {u.get('events')}")

s = client.get("/api/admin/plans/settings").get_json()
check(s["trial_days"] == 7 and s["pro_price_paise"] == 99900, f"settings: {s.get('trial_days')} {s.get('pro_price_paise')}")
s["trial_days"] = 10
s["limits"]["pro"]["resume_tailor"]["period"] = 150
r = client.put("/api/admin/plans/settings", json=s)
check(r.status_code == 200 and r.get_json()["trial_days"] == 10, "settings saved")
check(client.put("/api/admin/plans/settings", json=dict(s, trial_days=0)).status_code == 400, "invalid settings refused")

r = client.post("/api/admin/plans/payments/manual", json={"user_id": KIM, "amount_rupees": 999, "days": 30, "note": "Bank transfer"})
pay = r.get_json()
check(r.status_code == 200 and pay["status"] == "paid" and pay["amount_paise"] == 99900, f"manual payment: {pay}")
pays = client.get(f"/api/admin/plans/payments?user_id={KIM}").get_json()
check(len(pays) == 1 and pays[0]["provider"] == "manual", f"payments listed: {pays}")
r = client.post(f"/api/admin/plans/payments/{pay['id']}/refund")
check(r.status_code == 200 and r.get_json()["status"] == "refunded", f"refund: {r.get_json()}")
check(client.post(f"/api/admin/plans/payments/{pay['id']}/refund").status_code == 400, "can't refund twice")

reqs = client.get("/api/admin/plans/requests").get_json()
check(len(reqs) == 1 and reqs[0]["user_name"] == "Kim Padmtest" and reqs[0]["status"] == "new", f"requests: {reqs}")
r = client.post(f"/api/admin/plans/requests/{reqs[0]['id']}", json={"status": "contacted"})
check(r.status_code == 200 and r.get_json()["status"] == "contacted", "request moved to contacted")
check(client.post(f"/api/admin/plans/requests/{reqs[0]['id']}", json={"status": "lost"}).status_code == 400, "unknown status refused")

r = client.post(f"/api/admin/plans/individuals/{KIM}", json={"disabled": True})
check(r.status_code == 200 and r.get_json()["status"] == "disabled", "admin disables")

conn = models.get_db_connection()
cur = conn.cursor()
cur.execute("SELECT COUNT(*) FROM activity_logs WHERE user_id = ? AND target_type = 'Billing'", (ADMIN,))
n = cur.fetchone()[0]
conn.close()
check(n >= 6, f"admin changes are logged: {n}")

if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print("OK: test_plans_admin")
