"""Individual plans (plans.py): trial / pro / advanced periods, per-plan limits, overrides, usage log.

1. A new Individual starts a 7-day trial with the trial limits (resume_tailor 5 ...).
2. A limit is reached -> blocked ("limit"); features not on the plan -> "not_included"; daily caps; applications are
   counted but never blocked.
3. Trial ends -> "expired".
4. Pro: a payment period starts now with fresh usage; paying again while Pro queues the next 30 days after it;
   removing a payment's period moves the queued one earlier.
5. Per-person overrides beat plan defaults (None = unlimited); settings are validated; Advanced = unlimited.
Run: python test_plans.py
"""
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_plans.db")
os.environ["DATABASE_URL"] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import models  # noqa: E402

models.init_db()
import plans  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S")


def new_user(tag):
    u = models.create_user(f"Plan {tag}", f"plan-{tag}@example.invalid", "Plan-pass-1", role="Individual")
    return u["id"] if isinstance(u, dict) else u


conn = models.get_db_connection()

# 1. trial
U = new_user("one")
plans.ensure_started(conn, U)
plans.ensure_started(conn, U)          # idempotent: still one trial period
e = plans.entitlement(conn, U)
check(e["plan"] == "trial", f"new user should be on trial, got {e['plan']}")
check(e["status"] == "active", f"trial should be active, got {e['status']}")
check(e["days_left"] == 7, f"trial should have 7 days left, got {e['days_left']}")
check(e["limits"]["resume_tailor"]["period"] == 5, "trial resume_tailor limit should be 5")
cur = conn.cursor()
cur.execute("SELECT COUNT(*) AS n FROM plan_periods WHERE user_id = ?", (U,))
check(cur.fetchone()["n"] == 1, "ensure_started twice must create one period")

# 2. limits
for _ in range(5):
    ok, _b = plans.check(conn, U, "resume_tailor")
    check(ok, "tailor within limit should be allowed")
    plans.record(conn, U, "resume_tailor", "web", "job 1")
ok, body = plans.check(conn, U, "resume_tailor")
check(not ok and body and body["reason"] == "limit", f"6th tailor should be blocked by limit, got {body}")
check(body and body.get("upgrade") is True and body.get("feature") == "resume_tailor", "402 body shape")
check(body and "Plan & billing" in body.get("error", ""), "message must say where to upgrade")
ok, body = plans.check(conn, U, "paid_search")
check(not ok and body["reason"] == "not_included", f"paid_search not on trial, got {body}")
for _ in range(1000):
    plans.record(conn, U, "application")
check(plans.check(conn, U, "application")[0], "applications are never blocked")

# daily cap: 10 job searches today -> blocked; yesterday's don't count today but do count in the period
U2 = new_user("two")
plans.ensure_started(conn, U2)
cur.execute("UPDATE plan_periods SET starts_at = ? WHERE user_id = ?", (iso(datetime.now(timezone.utc) - timedelta(days=2)), U2))
conn.commit()
yesterday = iso(datetime.now(timezone.utc) - timedelta(days=1))
for _ in range(5):
    cur.execute("INSERT INTO usage_events (user_id, feature, created_at, source, ref) VALUES (?, 'job_search', ?, 'web', '')", (U2, yesterday))
conn.commit()
for _ in range(9):
    plans.record(conn, U2, "job_search")
check(plans.check(conn, U2, "job_search")[0], "9 today (daily 10) should be allowed")
plans.record(conn, U2, "job_search")
ok, body = plans.check(conn, U2, "job_search")
check(not ok and body["reason"] == "limit", "10 today should hit the daily cap")
used = plans.entitlement(conn, U2)["used"]["job_search"]
check(used == {"period": 15, "today": 10}, f"usage counts wrong: {used}")

# 3. expired
cur.execute("UPDATE plan_periods SET ends_at = ? WHERE user_id = ?", (iso(datetime.now(timezone.utc) - timedelta(hours=1)), U2))
conn.commit()
e = plans.entitlement(conn, U2)
check(e["status"] == "expired" and e["plan"] == "trial", f"ended trial should be expired trial, got {e['status']} {e['plan']}")
ok, body = plans.check(conn, U2, "match_check")
check(not ok and body["reason"] == "expired", f"expired blocks metered features, got {body}")
check(plans.check(conn, U2, "application")[0], "expired user can still record applications")

# 4. pro
P1 = plans.add_period(conn, U, "pro", 30, "payment:1")
e = plans.entitlement(conn, U)
check(e["plan"] == "pro", f"after payment plan should be pro, got {e['plan']}")
check(e["days_left"] == 30, f"pro should have 30 days, got {e['days_left']}")
check(e["used"]["resume_tailor"]["period"] == 0, "pro period starts with fresh usage")
check(e["limits"]["resume_tailor"]["period"] == 100, "pro tailor limit 100")
check(plans.check(conn, U, "paid_search")[0], "paid_search is on pro")
P2 = plans.add_period(conn, U, "pro", 30, "payment:2")
e = plans.entitlement(conn, U)
check(e["period"]["id"] == P1["id"], "renewing early keeps the current period")
check(P2["starts_at"] == P1["ends_at"], "renewal queues after the current pro period")
check(e["queued_until"] == P2["ends_at"], f"queued_until should be the renewal end, got {e['queued_until']}")
plans.remove_period_for_payment(conn, 1)
cur.execute("SELECT starts_at FROM plan_periods WHERE source = 'payment:2'")
check(cur.fetchone()["starts_at"] == P1["starts_at"], "removing payment 1 moves payment 2's period to its start")
check(plans.entitlement(conn, U)["plan"] == "pro", "still pro on the moved period")

# extend
U3 = new_user("three")
plans.ensure_started(conn, U3)
plans.extend_current(conn, U3, 3)
check(plans.entitlement(conn, U3)["days_left"] == 10, "extend trial by 3 -> 10 days")

# 5. overrides
plans.set_overrides(conn, U3, {"resume_tailor": {"period": 50}, "match_check": {"period": None}}, 1)
e = plans.entitlement(conn, U3)
check(e["limits"]["resume_tailor"]["period"] == 50, "override beats default")
check(e["limits"]["match_check"]["period"] is None, "None override = unlimited")
check(e["limits"]["ai_answers"]["period"] == 20, "other features keep defaults")

try:
    plans.save_settings(conn, dict(plans.get_settings(conn), trial_days=0))
    check(False, "trial_days=0 must be rejected")
except ValueError:
    pass
s = plans.get_settings(conn)
s["trial_days"] = 14
s["limits"]["trial"]["resume_tailor"]["period"] = 8
plans.save_settings(conn, s)
s2 = plans.get_settings(conn)
check(s2["trial_days"] == 14 and s2["limits"]["trial"]["resume_tailor"]["period"] == 8, "settings saved")
check(s2["pro_price_paise"] == 99900 and s2["pro_period_days"] == 30, "price defaults kept")

plans.set_plan(conn, U3, "advanced", None, 1)
e = plans.entitlement(conn, U3)
check(e["plan"] == "advanced" and e["status"] == "active" and e["days_left"] is None, f"advanced open-ended: {e['plan']} {e['days_left']}")
check(e["limits"]["contact_reveal"]["period"] is None and e["limits"]["paid_search"]["period"] is None, "advanced unlimited")
check(len(plans.usage_events(conn, U)) > 0, "usage events listed")

conn.close()
if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print("OK: test_plans")
