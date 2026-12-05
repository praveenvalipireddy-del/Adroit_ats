"""Individual plan: one login markets ONE profile - their own.

An Individual is a users row with role "Individual" and exactly one consultant (candidates.assigned_user_id = their
id), created together by an admin. They get Jobs, their profile, their applications, resume
tailoring (AI), the Apollo hiring team on a job and the Autofill extension (with AI answers) - no Gmail outreach,
no recruiter / admin screens, and nothing of anyone else's.

Limits come from the person's plan (plans.py: trial / pro / advanced, with admin overrides). app_meta keeps:
  individual_disabled:<uid>  "1" = can't log in
  individual_searches:<uid>  "YYYY-MM-DD:<count>" - today's live searches (the daily cap's atomic counter)
  individual_paid_searches:<uid>    "YYYY-MM-DD:<count>" - today's paid live searches
"""
from datetime import datetime, timezone

ROLE = "Individual"
DEFAULT_DAILY_LIMIT = 20
MAX_DAILY_LIMIT = 500
DEFAULT_PAID_LIMIT = 5
PAID_SOURCES = ("Naukri", "Recruiter Post", "ZipRecruiter", "Monster")     # each live search runs an Apify scrape on the owner's account

# Routes an Individual may use (Flask endpoint -> methods). Everything else is refused (403) - an allowlist, so a
# route added later stays closed to them until it is listed here.
ALLOWED = {
    "home": {"GET"}, "privacy": {"GET"}, "login": {"GET", "POST"}, "logout": {"GET"}, "dashboard": {"GET"}, "static": {"GET"},
    "api_stats": {"GET"},
    "api_consultants": {"GET"},                                  # no POST: one profile only
    "api_consultant_detail": {"GET", "PUT"},                     # no DELETE
    "api_consultant_upload_resume": {"POST"},
    "api_consultant_resume_docx": {"GET"}, "api_original_resume": {"GET"}, "api_resume_download_pdf": {"POST"},
    "api_consultants_overview": {"GET"},
    "api_jobs_search": {"POST"},
    "api_job_role_counts": {"POST"},
    "api_job_full_description": {"POST"},
    "api_job_page": {"GET"},
    "api_job_save": {"POST"},
    "api_job_apply_status": {"POST"},
    "api_applications": {"GET", "POST"},
    "api_application_update": {"PUT"},
    "api_application_events": {"GET"},
    "api_applications_export": {"GET"},
    # Resume tailoring (Resume Optimizer, job page "Tailor resume") - each route checks the profile is theirs
    "api_resume_bot_optimize": {"POST"}, "api_resume_bot_extract_text": {"POST"}, "api_resume_bot_download_docx": {"POST"},
    "api_optimized_resumes": {"GET", "POST"}, "api_optimized_resume_for_job": {"GET"}, "api_optimized_resume_download": {"GET"},
    "api_resume_editor_edit": {"POST"}, "api_jd_from_url": {"POST"}, "api_jd_cloud": {"POST"},
    "api_read_requirement": {"POST"}, "api_match_check": {"POST"},
    "api_consultant_rules": {"GET", "POST"}, "api_consultant_rule": {"PUT", "DELETE"}, "api_consultant_rule_check": {"POST"},
    # Apollo hiring team on a job (search is free; each new email is 1 Apollo credit). Not the shared Contacts list.
    "api_super_apply_check": {"POST"}, "api_super_apply_search": {"POST"}, "api_super_apply_reveal": {"POST"},
    "api_extension_key": {"POST"}, "extension_zip": {"GET"},
    "api_ext_me": {"GET"}, "api_ext_consultant": {"GET"}, "api_ext_resume": {"GET"},
    "api_ext_tailor": {"POST"}, "api_ext_match": {"POST"},
    "api_ext_answers": {"POST"}, "api_ext_answers_save": {"POST"},                                 # AI answers to the form's extra questions
    "api_ext_job_status": {"POST"}, "api_ext_version": {"GET"}, "api_ext_linkedin_messaged": {"POST"}, "api_ext_save_job": {"POST"}, "api_ext_applied": {"POST"},
    "api_individual_me": {"GET"},
    # Plan & billing (plans.py, billing.py)
    "api_plan_me": {"GET"}, "api_plan_request": {"POST"}, "api_billing_order": {"POST"}, "api_billing_verify": {"POST"},
    "api_billing_webhook": {"POST"},                             # signature-checked; never depends on who is signed in
    # Sign-up pages (a signed-in person is sent on to the app) and the welcome steps (public_routes.py)
    "signup": {"GET", "POST"}, "check_email": {"GET"}, "resend_verification": {"POST"}, "verify_email": {"GET", "POST"},
    "forgot_password": {"GET", "POST"}, "reset_password": {"GET", "POST"}, "auth_google": {"GET"}, "auth_google_callback": {"GET"},
    "welcome": {"GET"}, "api_onboarding_resume": {"POST"}, "api_onboarding_profile": {"POST"},
}

# First entry is the default. The paid sources (PAID_SOURCES) are only offered to an Individual the admin turned
# paid portals on for, and must be selected explicitly.
JOB_SOURCES = {
    "United States": ("All", "Dice", "LinkedIn", "ZipRecruiter", "Monster", "Recruiter Post", "Company site"),
    "India": ("LinkedIn", "Naukri", "Recruiter Post", "Company site"),
    "Canada": ("LinkedIn", "ZipRecruiter", "Recruiter Post", "Company site"),
}


def is_individual(user) -> bool:
    return bool(user) and (user.get("role") or "").strip() == ROLE


def allowed(endpoint: str, method: str) -> bool:
    if method == "OPTIONS":
        return True
    if method == "HEAD":                 # HEAD runs the same code as GET, so it is allowed only where GET is
        method = "GET"
    return method in ALLOWED.get(endpoint or "", set())


def sources_for(country: str, paid: bool) -> tuple:
    choices = JOB_SOURCES.get((country or "").strip().title(), ("LinkedIn",))
    return choices if paid else tuple(c for c in choices if c not in PAID_SOURCES)


def all_sources(paid: bool) -> dict:
    return {country: sources_for(country, paid) for country in JOB_SOURCES}


def job_source(country: str, source: str, paid: bool = False) -> str:
    choices = sources_for(country, paid)
    requested = (source or "").strip().lower().removesuffix(".com")
    return next((item for item in choices if item.lower() == requested), choices[0])


# --- app_meta settings ---------------------------------------------------------------------------------------

def _get(conn, key):
    cur = conn.cursor()
    cur.execute("SELECT meta_value FROM app_meta WHERE meta_key = ?", (key,))
    row = cur.fetchone()
    return row[0] if row else None


def _set(conn, key, value):
    cur = conn.cursor()
    cur.execute("SELECT meta_value FROM app_meta WHERE meta_key = ?", (key,))
    if cur.fetchone():
        cur.execute("UPDATE app_meta SET meta_value = ? WHERE meta_key = ?", (value, key))
    else:
        cur.execute("INSERT INTO app_meta (meta_key, meta_value) VALUES (?, ?)", (key, value))
    conn.commit()


def _delete(conn, uid):
    cur = conn.cursor()
    for k in ("individual_limit", "individual_disabled", "individual_searches",
              "individual_paid", "individual_paid_limit", "individual_paid_searches"):
        cur.execute("DELETE FROM app_meta WHERE meta_key = ?", (f"{k}:{int(uid)}",))
    conn.commit()


def clean_limit(value):
    """A daily limit from a form: a whole number 1..MAX_DAILY_LIMIT, else None."""
    try:
        n = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    return n if 1 <= n <= MAX_DAILY_LIMIT else None


# Limits now come from the person's plan (plans.py): plan defaults, overridden per person by the admin. The old
# per-person app_meta limits (individual_limit / individual_paid / individual_paid_limit) are no longer read.

def _limits(conn, uid):
    import plans
    return plans.entitlement(conn, uid)["limits"]


def _override(conn, uid, feature, **values):
    import plans
    ov = plans.get_overrides(conn, uid)
    entry = dict(ov.get(feature) or {})
    for k, v in values.items():
        if v is _DROP:
            entry.pop(k, None)
        else:
            entry[k] = v
    if entry:
        ov[feature] = entry
    else:
        ov.pop(feature, None)
    plans.set_overrides(conn, uid, ov, None)


_DROP = object()


def daily_limit(conn, uid) -> int:
    daily = _limits(conn, uid)["job_search"]["daily"]
    return MAX_DAILY_LIMIT if daily is None else daily


def set_daily_limit(conn, uid, limit) -> None:
    _override(conn, uid, "job_search", daily=int(limit))


def is_disabled(conn, uid) -> bool:
    return _get(conn, f"individual_disabled:{int(uid)}") == "1"


def set_disabled(conn, uid, disabled: bool) -> None:
    _set(conn, f"individual_disabled:{int(uid)}", "1" if disabled else "0")


def _today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _count_today(conn, key) -> int:
    raw = _get(conn, key) or ""
    day, _, n = raw.partition(":")
    return int(n) if day == _today() and n.isdigit() else 0


def searches_today(conn, uid) -> int:
    return _count_today(conn, f"individual_searches:{int(uid)}")


def paid_searches_today(conn, uid) -> int:
    return _count_today(conn, f"individual_paid_searches:{int(uid)}")


def has_paid(conn, uid) -> bool:
    """Premium (paid) portals are on the person's plan, or the admin turned them on for this person."""
    return _limits(conn, uid)["paid_search"]["period"] != 0


def set_paid(conn, uid, on: bool) -> None:
    import plans
    plan = plans.entitlement(conn, uid)["plan"]
    plan_default = plans.get_settings(conn)["limits"][plan]["paid_search"]
    if not on:
        _override(conn, uid, "paid_search", period=0)
    elif plan_default["period"] == 0:
        # not on this plan: allowed for this person, with a daily cap (DEFAULT_PAID_LIMIT unless one is set)
        daily = (plans.get_overrides(conn, uid).get("paid_search") or {}).get("daily") or plan_default["daily"] or DEFAULT_PAID_LIMIT
        _override(conn, uid, "paid_search", period=None, daily=daily)
    else:
        _override(conn, uid, "paid_search", period=_DROP)


def paid_limit(conn, uid) -> int:
    daily = _limits(conn, uid)["paid_search"]["daily"]
    return MAX_DAILY_LIMIT if daily is None else daily


def set_paid_limit(conn, uid, limit) -> None:
    _override(conn, uid, "paid_search", daily=int(limit))


def _reserve(conn, key, limit) -> bool:
    """Lock the counter before checking it so concurrent searches share the limit."""
    today = _today()
    cur = conn.cursor()
    cur.execute("""INSERT INTO app_meta (meta_key, meta_value) VALUES (?, ?)
                   ON CONFLICT (meta_key) DO UPDATE SET meta_value = app_meta.meta_value
                   RETURNING meta_value""", (key, f"{today}:0"))
    day, _, count = cur.fetchone()["meta_value"].partition(":")
    used = int(count) if day == today and count.isdigit() else 0
    if used >= limit:
        conn.commit()
        return False
    cur.execute("UPDATE app_meta SET meta_value = ? WHERE meta_key = ?", (f"{today}:{used + 1}", key))
    conn.commit()
    return True


def reserve_search(conn, uid) -> bool:
    return _reserve(conn, f"individual_searches:{int(uid)}", daily_limit(conn, uid))


def reserve_paid_search(conn, uid) -> bool:
    """A paid live search: needs paid portals turned on, and counts against the separate paid cap."""
    return has_paid(conn, uid) and _reserve(conn, f"individual_paid_searches:{int(uid)}", paid_limit(conn, uid))


def usage(conn, uid) -> dict:
    out = {"searches_today": searches_today(conn, uid), "daily_limit": daily_limit(conn, uid), "paid": has_paid(conn, uid)}
    if out["paid"]:
        out.update(paid_today=paid_searches_today(conn, uid), paid_limit=paid_limit(conn, uid))
    return out
