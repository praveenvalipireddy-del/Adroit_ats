"""Individual plans: Trial -> Pro (paid, Razorpay) / Advanced (a recruiter runs the applications), with usage limits.

Design: docs/superpowers/specs/2026-12-04-individual-subscriptions-design.md

- Access is a list of periods (plan_periods). The current period is the one containing now; its plan is the user's
  plan, and usage is counted from its start. No current period = expired: the person can still log in and see their
  own data, but metered features (FEATURES) stop.
- Trial: one period of trial_days, started the first time we look at an Individual (new accounts and, at rollout,
  existing ones). Pro: each payment adds pro_period_days, queued after any Pro time already bought, so every paid
  month has its own fresh limits. Advanced: set by an admin, may be open-ended.
- Limits per plan come from settings (app_meta "plan_settings", admin-editable), per feature: "period" (within the
  current period) and "daily" (per UTC day). None = unlimited, 0 = not included. A person's overrides beat them.
- Every metered use is one usage_events row (who, what, when, web/extension), so the admin sees history.
- Only Individuals are metered (the caller decides); "application" is counted, never blocked.
Times are UTC text with microseconds (fixed width, so string order is time order in SQLite and Postgres).
"""
import copy
import json
import math
from datetime import datetime, timedelta, timezone

PLANS = ("trial", "pro", "advanced")
FEATURES = ("job_search", "paid_search", "resume_tailor", "match_check", "ai_answers", "contact_reveal", "jd_read",
            "application")
BLOCKING_FEATURES = tuple(f for f in FEATURES if f != "application")

FEATURE_LABELS = {
    "job_search": "Live job searches", "paid_search": "Premium portal searches", "resume_tailor": "Tailored resumes",
    "match_check": "Match checks", "ai_answers": "AI answers to application questions",
    "contact_reveal": "Hiring-team emails revealed", "jd_read": "Job descriptions read from links",
    "application": "Applications",
}
PLAN_LABELS = {"trial": "Free trial", "pro": "Pro", "advanced": "Advanced"}
UPGRADE_HINT = "Open Plan & billing in Job Hunt to upgrade."


def _lim(period=None, daily=None):
    return {"period": period, "daily": daily}


DEFAULT_SETTINGS = {
    "trial_days": 7,
    "pro_price_paise": 99900,
    "pro_period_days": 30,
    "limits": {
        "trial": {"job_search": _lim(30, 10), "paid_search": _lim(0), "resume_tailor": _lim(5), "match_check": _lim(10),
                  "ai_answers": _lim(20), "contact_reveal": _lim(3), "jd_read": _lim(15), "application": _lim()},
        "pro": {"job_search": _lim(600, 40), "paid_search": _lim(60, 5), "resume_tailor": _lim(100),
                "match_check": _lim(300), "ai_answers": _lim(500), "contact_reveal": _lim(50), "jd_read": _lim(400),
                "application": _lim()},
        "advanced": {f: _lim() for f in FEATURES},
    },
}

# Flask endpoint -> feature, metered by app.py's before/after request hooks (job search is metered inside its route).
METERED = {
    "api_match_check": "match_check", "api_ext_match": "match_check",
    "api_resume_bot_optimize": "resume_tailor", "api_ext_tailor": "resume_tailor", "api_resume_editor_edit": "resume_tailor",
    "api_ext_answers": "ai_answers",
    "api_super_apply_reveal": "contact_reveal",
    "api_jd_from_url": "jd_read", "api_read_requirement": "jd_read",     # not /api/jd/cloud: a free keyword check run while typing
    "api_ext_applied": "application", "api_job_apply_status": "application", "api_applications": "application",
}

# Checked inside the route (only when the costly part is needed), not by the before-request gate.
GATE_IN_ROUTE = {"api_ext_answers"}

_FMT = "%Y-%m-%dT%H:%M:%S.%f"


def _now():
    return datetime.now(timezone.utc)


def now_iso():
    return _now().strftime(_FMT)


def to_iso(dt):
    return dt.astimezone(timezone.utc).strftime(_FMT)


def parse_iso(s):
    if not s:
        return None
    s = str(s)
    for fmt in (_FMT, "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    raise ValueError(f"Not a date: {s}")


def _row(r):
    return dict(r) if r is not None else None


# --- schema --------------------------------------------------------------------------------------------------

def create_tables(cursor):
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS plan_periods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        plan TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        ends_at TEXT,
        source TEXT,
        created_at TEXT
    );
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_plan_periods_user ON plan_periods (user_id, starts_at)")
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER UNIQUE NOT NULL,
        assigned_recruiter_id INTEGER,
        limit_overrides TEXT,
        updated_at TEXT,
        updated_by INTEGER
    );
    """)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        feature TEXT NOT NULL,
        created_at TEXT NOT NULL,
        source TEXT,
        ref TEXT
    );
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_usage_events_user ON usage_events (user_id, feature, created_at)")
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        provider TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'one_time',
        razorpay_order_id TEXT UNIQUE,
        razorpay_payment_id TEXT UNIQUE,
        amount_paise INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL,
        plan TEXT NOT NULL DEFAULT 'pro',
        period_days INTEGER NOT NULL,
        created_at TEXT,
        paid_at TEXT,
        note TEXT,
        created_by INTEGER
    );
    """)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS plan_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        phone TEXT,
        preferred_time TEXT,
        message TEXT,
        status TEXT NOT NULL DEFAULT 'new',
        created_at TEXT,
        updated_at TEXT,
        handled_by INTEGER
    );
    """)


# --- settings ------------------------------------------------------------------------------------------------

def _meta_get(conn, key):
    cur = conn.cursor()
    cur.execute("SELECT meta_value FROM app_meta WHERE meta_key = ?", (key,))
    row = cur.fetchone()
    return row[0] if row else None


def _meta_set(conn, key, value):
    cur = conn.cursor()
    cur.execute("SELECT meta_value FROM app_meta WHERE meta_key = ?", (key,))
    if cur.fetchone():
        cur.execute("UPDATE app_meta SET meta_value = ? WHERE meta_key = ?", (value, key))
    else:
        cur.execute("INSERT INTO app_meta (meta_key, meta_value) VALUES (?, ?)", (key, value))
    conn.commit()


def _clean_limit(v, what):
    if v is None or v == "":
        return None
    try:
        n = int(v)
    except (TypeError, ValueError):
        raise ValueError(f"{what} must be a whole number or empty (unlimited).")
    if n < 0 or n > 1_000_000:
        raise ValueError(f"{what} must be between 0 and 1,000,000.")
    return n


def _clean_int(v, lo, hi, what):
    try:
        n = int(v)
    except (TypeError, ValueError):
        raise ValueError(f"{what} must be a whole number.")
    if not lo <= n <= hi:
        raise ValueError(f"{what} must be from {lo} to {hi}.")
    return n


def _merge_settings(stored):
    out = copy.deepcopy(DEFAULT_SETTINGS)
    if not isinstance(stored, dict):
        return out
    for k in ("trial_days", "pro_price_paise", "pro_period_days"):
        if k in stored:
            out[k] = stored[k]
    for plan in PLANS:
        for f in FEATURES:
            v = ((stored.get("limits") or {}).get(plan) or {}).get(f)
            if isinstance(v, dict):
                out["limits"][plan][f].update({k: v[k] for k in ("period", "daily") if k in v})
    return out


def get_settings(conn):
    raw = _meta_get(conn, "plan_settings")
    try:
        stored = json.loads(raw) if raw else None
    except ValueError:
        stored = None
    return _merge_settings(stored)


def save_settings(conn, settings):
    """Validate and store the admin's plan settings; raises ValueError with a readable message."""
    s = _merge_settings(settings)
    clean = {
        "trial_days": _clean_int(s["trial_days"], 1, 90, "Trial days"),
        "pro_price_paise": _clean_int(s["pro_price_paise"], 100, 10_000_000, "Pro price"),
        "pro_period_days": _clean_int(s["pro_period_days"], 1, 366, "Pro period days"),
        "limits": {},
    }
    for plan in PLANS:
        clean["limits"][plan] = {}
        for f in FEATURES:
            v = s["limits"][plan][f]
            what = f"{PLAN_LABELS[plan]} - {FEATURE_LABELS[f]}"
            clean["limits"][plan][f] = {"period": _clean_limit(v.get("period"), what),
                                        "daily": _clean_limit(v.get("daily"), what + " (per day)")}
    _meta_set(conn, "plan_settings", json.dumps(clean))
    return clean


# --- subscriptions (overrides, assigned recruiter) -----------------------------------------------------------

def _sub(conn, uid):
    cur = conn.cursor()
    cur.execute("SELECT * FROM subscriptions WHERE user_id = ?", (int(uid),))
    return _row(cur.fetchone())


def _upsert_sub(conn, uid, admin_id, **fields):
    cur = conn.cursor()
    if _sub(conn, uid) is None:
        cur.execute("INSERT INTO subscriptions (user_id, updated_at, updated_by) VALUES (?, ?, ?)",
                    (int(uid), now_iso(), admin_id))
    for k, v in fields.items():
        cur.execute(f"UPDATE subscriptions SET {k} = ?, updated_at = ?, updated_by = ? WHERE user_id = ?",
                    (v, now_iso(), admin_id, int(uid)))
    conn.commit()


def get_overrides(conn, uid):
    sub = _sub(conn, uid)
    try:
        data = json.loads(sub["limit_overrides"]) if sub and sub.get("limit_overrides") else {}
    except ValueError:
        data = {}
    return data if isinstance(data, dict) else {}


def set_overrides(conn, uid, overrides, admin_id):
    """Replace a person's overrides: {feature: {"period": n|None, "daily": n|None}} (a missing key = plan default)."""
    clean = {}
    for f, v in (overrides or {}).items():
        if f not in FEATURES:
            raise ValueError(f"Unknown feature: {f}")
        if not isinstance(v, dict):
            continue
        entry = {k: _clean_limit(v[k], FEATURE_LABELS[f]) for k in ("period", "daily") if k in v}
        if entry:
            clean[f] = entry
    _upsert_sub(conn, uid, admin_id, limit_overrides=json.dumps(clean))
    return clean


def get_assigned_recruiter(conn, uid):
    sub = _sub(conn, uid)
    return sub.get("assigned_recruiter_id") if sub else None


def set_assigned_recruiter(conn, uid, recruiter_id, admin_id):
    _upsert_sub(conn, uid, admin_id, assigned_recruiter_id=recruiter_id)


# --- periods -------------------------------------------------------------------------------------------------

def _periods(conn, uid):
    cur = conn.cursor()
    cur.execute("SELECT * FROM plan_periods WHERE user_id = ? ORDER BY starts_at, id", (int(uid),))
    return [dict(r) for r in cur.fetchall()]


def _insert_period(conn, uid, plan, starts_at, ends_at, source):
    cur = conn.cursor()
    cur.execute("INSERT INTO plan_periods (user_id, plan, starts_at, ends_at, source, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (int(uid), plan, starts_at, ends_at, source, now_iso()))
    pid = cur.lastrowid
    conn.commit()
    return {"id": pid, "user_id": int(uid), "plan": plan, "starts_at": starts_at, "ends_at": ends_at, "source": source}


def ensure_started(conn, uid):
    """Start the free trial for a person who has no plan history yet (new accounts; existing ones at rollout)."""
    if _periods(conn, uid):
        return
    days = get_settings(conn)["trial_days"]
    now = _now()
    _insert_period(conn, uid, "trial", to_iso(now), to_iso(now + timedelta(days=days)), "trial")


def _current(periods, now_s):
    live = [p for p in periods if p["starts_at"] <= now_s and (p["ends_at"] is None or p["ends_at"] > now_s)]
    return max(live, key=lambda p: (p["starts_at"], p["id"])) if live else None


def current_period(conn, uid):
    return _current(_periods(conn, uid), now_iso())


def _end_current_now(conn, uid, now_s):
    cur_p = _current(_periods(conn, uid), now_s)
    if cur_p:
        cur = conn.cursor()
        cur.execute("UPDATE plan_periods SET ends_at = ? WHERE id = ?", (now_s, cur_p["id"]))
        conn.commit()


def add_period(conn, uid, plan, days, source):
    """Add `days` of `plan`. Pro time is queued after any Pro already bought; otherwise it starts now."""
    now_s = now_iso()
    start = now_s
    if plan == "pro":
        pro_ends = [p["ends_at"] for p in _periods(conn, uid) if p["plan"] == "pro" and p["ends_at"] and p["ends_at"] > now_s]
        if pro_ends:
            start = max(pro_ends)
    if start == now_s:
        _end_current_now(conn, uid, now_s)
    end = to_iso(parse_iso(start) + timedelta(days=int(days)))
    return _insert_period(conn, uid, plan, start, end, source)


def extend_current(conn, uid, days):
    """Lengthen the current period (same quota); later queued periods move by the same amount."""
    now_s = now_iso()
    cur_p = _current(_periods(conn, uid), now_s)
    if not cur_p or cur_p["ends_at"] is None:
        return cur_p
    delta = timedelta(days=int(days))
    cur = conn.cursor()
    for p in _periods(conn, uid):
        if p["id"] != cur_p["id"] and p["starts_at"] >= cur_p["ends_at"]:
            cur.execute("UPDATE plan_periods SET starts_at = ?, ends_at = ? WHERE id = ?",
                        (to_iso(parse_iso(p["starts_at"]) + delta),
                         to_iso(parse_iso(p["ends_at"]) + delta) if p["ends_at"] else None, p["id"]))
    new_end = to_iso(parse_iso(cur_p["ends_at"]) + delta)
    cur.execute("UPDATE plan_periods SET ends_at = ? WHERE id = ?", (new_end, cur_p["id"]))
    conn.commit()
    return dict(cur_p, ends_at=new_end)


def set_plan(conn, uid, plan, ends_at, admin_id):
    """Admin: switch plan now. ends_at: ISO / YYYY-MM-DD, or None for open-ended."""
    if plan not in PLANS:
        raise ValueError("Unknown plan.")
    now_s = now_iso()
    end = None
    if ends_at:
        end_dt = parse_iso(ends_at)
        if len(str(ends_at)) == 10:            # a date: valid through the end of that day
            end_dt = end_dt + timedelta(days=1)
        end = to_iso(end_dt)
        if end <= now_s:
            raise ValueError("The end date must be in the future.")
    _end_current_now(conn, uid, now_s)
    return _insert_period(conn, uid, plan, now_s, end, f"admin:{admin_id}")


def remove_period_for_payment(conn, payment_id):
    """A refunded payment: remove its period; later Pro periods of that person move earlier by its length."""
    cur = conn.cursor()
    cur.execute("SELECT * FROM plan_periods WHERE source = ?", (f"payment:{int(payment_id)}",))
    p = _row(cur.fetchone())
    if not p:
        return
    length = parse_iso(p["ends_at"]) - parse_iso(p["starts_at"])
    cur.execute("DELETE FROM plan_periods WHERE id = ?", (p["id"],))
    for q in _periods(conn, p["user_id"]):
        if q["plan"] == "pro" and q["starts_at"] >= p["starts_at"]:
            cur.execute("UPDATE plan_periods SET starts_at = ?, ends_at = ? WHERE id = ?",
                        (to_iso(parse_iso(q["starts_at"]) - length),
                         to_iso(parse_iso(q["ends_at"]) - length) if q["ends_at"] else None, q["id"]))
    conn.commit()


# --- entitlement ---------------------------------------------------------------------------------------------

def _limits(conn, uid, plan, settings):
    limits = copy.deepcopy(settings["limits"][plan])
    for f, v in get_overrides(conn, uid).items():
        if f in limits and isinstance(v, dict):
            limits[f].update({k: v[k] for k in ("period", "daily") if k in v})
    return limits


def _usage(conn, uid, since):
    today = _now().strftime("%Y-%m-%dT00:00:00.000000")
    used = {f: {"period": 0, "today": 0} for f in FEATURES}
    cur = conn.cursor()
    cur.execute("""SELECT feature,
                          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS period_n,
                          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS today_n
                   FROM usage_events WHERE user_id = ? AND created_at >= ? GROUP BY feature""",
                (since, today, int(uid), min(since, today)))
    for r in cur.fetchall():
        r = dict(r)
        if r["feature"] in used:
            used[r["feature"]] = {"period": int(r["period_n"] or 0), "today": int(r["today_n"] or 0)}
    return used


def entitlement(conn, uid):
    import individuals
    ensure_started(conn, uid)
    settings = get_settings(conn)
    now_s = now_iso()
    periods = _periods(conn, uid)
    cur_p = _current(periods, now_s)
    if cur_p:
        plan, status, shown = cur_p["plan"], "active", cur_p
    else:
        past = [p for p in periods if p["starts_at"] <= now_s]
        shown = max(past, key=lambda p: (p["ends_at"] or "", p["id"])) if past else None
        plan, status = (shown["plan"] if shown else "trial"), "expired"
    if individuals.is_disabled(conn, uid):
        status = "disabled"
    days_left = None
    if cur_p and cur_p["ends_at"]:
        days_left = max(0, math.ceil((parse_iso(cur_p["ends_at"]) - _now()).total_seconds() / 86400))
    queued = [p["ends_at"] for p in periods if p["starts_at"] > now_s and p["ends_at"]]
    return {
        "plan": plan, "plan_label": PLAN_LABELS[plan], "status": status, "period": shown, "days_left": days_left,
        "queued_until": max(queued) if queued else None,
        "limits": _limits(conn, uid, plan, settings),
        "used": _usage(conn, uid, shown["starts_at"] if shown else now_s),
    }


def block_body(feature, reason, message):
    return {"error": f"{message} {UPGRADE_HINT}", "upgrade": True, "feature": feature, "reason": reason}


def check(conn, uid, feature):
    """(True, None) when the person may use `feature` now, else (False, 402 body)."""
    if feature not in BLOCKING_FEATURES:
        return True, None
    e = entitlement(conn, uid)
    label = FEATURE_LABELS[feature]
    if e["status"] != "active":
        word = "free trial" if e["plan"] == "trial" else f"{e['plan_label']} plan"
        return False, block_body(feature, "expired", f"Your {word} has ended.")
    lim, used = e["limits"][feature], e["used"][feature]
    if lim["period"] == 0:
        return False, block_body(feature, "not_included", f"{label} are not included in the {e['plan_label']} plan.")
    if lim["period"] is not None and used["period"] >= lim["period"]:
        return False, block_body(feature, "limit", f"You've used all {lim['period']} {label.lower()} in your {e['plan_label']} plan.")
    if lim["daily"] is not None and used["today"] >= lim["daily"]:
        return False, block_body(feature, "limit", f"You've used today's {lim['daily']} {label.lower()} - more tomorrow.")
    return True, None


def record(conn, uid, feature, source="web", ref=""):
    cur = conn.cursor()
    cur.execute("INSERT INTO usage_events (user_id, feature, created_at, source, ref) VALUES (?, ?, ?, ?, ?)",
                (int(uid), feature, now_iso(), source, (ref or "")[:300]))
    conn.commit()


def usage_events(conn, uid, limit=200):
    cur = conn.cursor()
    cur.execute("SELECT id, feature, created_at, source, ref FROM usage_events WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
                (int(uid), int(limit)))
    return [dict(r) for r in cur.fetchall()]
