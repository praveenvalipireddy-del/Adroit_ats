"""Self sign-up for Individuals: account rows, email confirmation and password-reset links, who may sign up.

A person signs up with name + email + password (or with Google). A password account is not usable until the address
is confirmed from the emailed link; a Google account is confirmed by Google. Either way the result is the same pair
an admin used to create by hand (individuals.py): a users row with role "Individual" and their one profile
(candidates.assigned_user_id). The 7-day trial (plans.py) starts when the address is confirmed, not at sign-up, so
nobody loses trial days waiting for an email.

Links: a random token is emailed; only its SHA-256 is stored (email_tokens), it works once and expires
(VERIFY_LINK_HOURS / RESET_LINK_MINUTES).

Closed beta (who may create an account) - settings in the server's .env:
  SIGNUP_ALLOWED_EMAILS   comma-separated addresses that may always sign up
  SIGNUP_MAX_ACCOUNTS     sign-up is open until this many Individuals exist (default 100; 0 = no ceiling)
  With a list and SIGNUP_MAX_ACCOUNTS=0 written out, sign-up is invite-only: only the listed addresses get in.
"""
import hashlib
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

from werkzeug.security import generate_password_hash

VERIFY_LINK_HOURS = 24
RESET_LINK_MINUTES = 60
PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 128
NAME_MAX_LENGTH = 80
DEFAULT_MAX_ACCOUNTS = 100
COUNTRIES = ("India", "United States", "Canada")
DEFAULT_COUNTRY = "India"

# Throwaway-inbox domains: a new address there is refused (one free trial per real person).
DISPOSABLE_DOMAINS = frozenset("""mailinator.com guerrillamail.com guerrillamail.net sharklasers.com 10minutemail.com tempmail.com
temp-mail.org yopmail.com trashmail.com getnada.com dispostable.com maildrop.cc throwawaymail.com fakeinbox.com
mailnesia.com mintemail.com tempail.com emailondeck.com moakt.com mohmal.com tmpmail.org tempr.email discard.email
spamgourmet.com mytemp.email burnermail.io""".split())

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")


def create_tables(cursor):
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS email_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        token_hash TEXT UNIQUE NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT
    );
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens (user_id, kind)")


# --- small helpers -------------------------------------------------------------------------------------------

def _conn():
    import models
    return models.get_db_connection()


def _now():
    return datetime.now(timezone.utc)


def _iso(dt):
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def normalize_email(email) -> str:
    return str(email or "").strip().lower()


def valid_email(email) -> bool:
    return bool(_EMAIL_RE.match(email or "")) and len(email) <= 200


def canonical_email(email) -> str:
    """One inbox, one form: 'J.Doe+trial@Gmail.com' and 'jdoe@gmail.com' are the same person. Used only to stop a
    second free trial on the same inbox; the address as typed is what is stored and mailed."""
    local, _, domain = normalize_email(email).partition("@")
    local = local.split("+", 1)[0]
    if domain in ("gmail.com", "googlemail.com"):
        local, domain = local.replace(".", ""), "gmail.com"
    return f"{local}@{domain}"


def is_disposable(email) -> bool:
    return normalize_email(email).rpartition("@")[2] in DISPOSABLE_DOMAINS


def password_problem(password) -> str:
    """'' when the password is acceptable, else what to tell the person."""
    if len(password or "") < PASSWORD_MIN_LENGTH:
        return f"Use at least {PASSWORD_MIN_LENGTH} characters."
    if len(password) > PASSWORD_MAX_LENGTH:
        return f"Use at most {PASSWORD_MAX_LENGTH} characters."
    return ""


# --- sessions ------------------------------------------------------------------------------------------------

def session_user(user_id):
    """What the session carries for this person, read fresh: id, name, email, role, avatar_url, created_at (as text)
    plus auth_version. None when the account is gone."""
    try:
        uid = int(user_id)
    except (TypeError, ValueError):
        return None
    conn = _conn()
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, name, email, role, avatar_url, created_at, auth_version FROM users WHERE id = ?", (uid,))
        row = cur.fetchone()
    finally:
        conn.close()
    if not row:
        return None
    out = dict(row)
    out["created_at"] = str(out["created_at"])[:19] if out.get("created_at") is not None else None
    out["auth_version"] = int(out.get("auth_version") or 0)
    return out


def auth_version(user_id) -> int:
    row = session_user(user_id)
    return row["auth_version"] if row else 0


def end_sessions(user_id) -> None:
    """Sign this person out everywhere (their password changed, or was reset)."""
    conn = _conn()
    try:
        conn.cursor().execute("UPDATE users SET auth_version = COALESCE(auth_version, 0) + 1 WHERE id = ?", (int(user_id),))
        conn.commit()
    finally:
        conn.close()


# --- who may sign up -----------------------------------------------------------------------------------------

def _allowed_emails():
    return {normalize_email(e) for e in (os.getenv("SIGNUP_ALLOWED_EMAILS") or "").split(",") if e.strip()}


def _max_accounts():
    raw = (os.getenv("SIGNUP_MAX_ACCOUNTS") or "").strip()
    if not raw:
        return DEFAULT_MAX_ACCOUNTS
    try:
        return max(0, int(raw))
    except ValueError:
        return DEFAULT_MAX_ACCOUNTS


def individual_count(conn) -> int:
    cur = conn.cursor()
    cur.execute("SELECT COUNT(*) FROM users WHERE role = 'Individual'")
    return int(cur.fetchone()[0])


def signup_refusal(conn, email) -> str:
    """'' when this address may create an account; 'invite_only' or 'full' when it may not."""
    allowed = _allowed_emails()
    if normalize_email(email) in allowed:
        return ""
    cap = _max_accounts()
    if cap == 0:
        return "invite_only" if allowed else ""
    return "full" if individual_count(conn) >= cap else ""


REFUSAL_TEXT = {
    "invite_only": "Sign-up is by invitation for now. Ask us for an invite and use the address we invited.",
    "full": "The beta is full for now. Leave us your email and we will let you in as places open.",
}


# --- account rows --------------------------------------------------------------------------------------------

def find_user(conn, email):
    """The users row for this address (any letter case), with the sign-up columns, or None."""
    cur = conn.cursor()
    cur.execute("SELECT id, name, email, role, password_hash, email_verified, google_sub FROM users WHERE LOWER(email) = ?",
                (normalize_email(email),))
    row = cur.fetchone()
    return dict(row) if row else None


def find_by_google(conn, sub):
    cur = conn.cursor()
    cur.execute("SELECT id, name, email, role, password_hash, email_verified, google_sub FROM users WHERE google_sub = ?", (str(sub),))
    row = cur.fetchone()
    return dict(row) if row else None


def same_inbox_exists(conn, email, except_user_id=None) -> bool:
    """Is there already an Individual on this inbox under another spelling (dots / +tag)?"""
    want = canonical_email(email)
    cur = conn.cursor()
    cur.execute("SELECT id, email FROM users WHERE role = 'Individual'")
    return any(canonical_email(r["email"]) == want and r["id"] != except_user_id for r in cur.fetchall())


def create_individual(name, email, password=None, google_sub=None, verified=False, country=DEFAULT_COUNTRY) -> int:
    """A new Individual login and their one (empty) profile. The trial is NOT started here (see confirm)."""
    import models
    import regions
    email = normalize_email(email)
    name = " ".join(str(name or "").split())[:NAME_MAX_LENGTH] or email.split("@")[0]
    conn = _conn()
    try:
        cur = conn.cursor()
        cur.execute("INSERT INTO users (name, email, password_hash, role, avatar_url, region, email_verified, google_sub) "
                    "VALUES (?, ?, ?, 'Individual', '', ?, ?, ?)",
                    (name, email, generate_password_hash(password) if password else None,
                     regions.candidate_region({"country": country}), 1 if verified else 0, google_sub))
        conn.commit()
        uid = cur.lastrowid
    finally:
        conn.close()
    models.create_candidate(name=name, email=email, title="", country=country, status="Available",
                            visa_status="", target_rate="", assigned_user_id=uid)
    conn = _conn()
    try:
        set_onboarded(conn, uid, False)          # the welcome steps come before the app
    finally:
        conn.close()
    return uid


def replace_unverified(conn, user_id, name, password) -> None:
    """A second sign-up at an address nobody confirmed: the new name and password replace the old ones (whoever
    confirms the address owns the account), and links sent before stop working."""
    cur = conn.cursor()
    cur.execute("UPDATE users SET name = ?, password_hash = ?, auth_version = COALESCE(auth_version, 0) + 1 WHERE id = ? AND email_verified = 0",
                (" ".join(str(name or "").split())[:NAME_MAX_LENGTH], generate_password_hash(password), int(user_id)))
    cur.execute("UPDATE candidates SET name = ? WHERE assigned_user_id = ?", (" ".join(str(name or "").split())[:NAME_MAX_LENGTH], int(user_id)))
    cur.execute("UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL", (_iso(_now()), int(user_id)))
    conn.commit()


def confirm(conn, user_id) -> None:
    """The address is proven (link opened, password reset from the inbox, or Google said so): mark it and start the
    free trial if this person has no plan yet."""
    import plans
    conn.cursor().execute("UPDATE users SET email_verified = 1 WHERE id = ?", (int(user_id),))
    conn.commit()
    plans.ensure_started(conn, int(user_id))


def link_google(conn, user_id, sub, drop_password=False) -> None:
    cur = conn.cursor()
    if drop_password:      # an unconfirmed password may have been set by someone else at this address
        cur.execute("UPDATE users SET google_sub = ?, password_hash = NULL, auth_version = COALESCE(auth_version, 0) + 1 WHERE id = ?", (str(sub), int(user_id)))
    else:
        cur.execute("UPDATE users SET google_sub = ? WHERE id = ?", (str(sub), int(user_id)))
    conn.commit()


def set_password(conn, user_id, password) -> None:
    conn.cursor().execute("UPDATE users SET password_hash = ?, auth_version = COALESCE(auth_version, 0) + 1 WHERE id = ?",
                          (generate_password_hash(password), int(user_id)))
    conn.commit()


# --- emailed links -------------------------------------------------------------------------------------------

def _hash(raw) -> str:
    return hashlib.sha256(str(raw).encode("utf-8")).hexdigest()


def make_token(conn, user_id, kind) -> str:
    """A new one-time link token for this person ('verify' or 'reset'). Earlier unused ones of that kind stop working."""
    ttl = timedelta(hours=VERIFY_LINK_HOURS) if kind == "verify" else timedelta(minutes=RESET_LINK_MINUTES)
    raw = secrets.token_urlsafe(32)
    now = _now()
    cur = conn.cursor()
    cur.execute("UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND kind = ? AND used_at IS NULL", (_iso(now), int(user_id), kind))
    cur.execute("INSERT INTO email_tokens (user_id, kind, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
                (int(user_id), kind, _hash(raw), _iso(now), _iso(now + ttl)))
    conn.commit()
    return raw


def peek_token(conn, kind, raw):
    """The user id a still-valid token belongs to, without using it up; None otherwise."""
    if not raw:
        return None
    cur = conn.cursor()
    cur.execute("SELECT user_id, expires_at, used_at FROM email_tokens WHERE token_hash = ? AND kind = ?", (_hash(raw), kind))
    row = cur.fetchone()
    if not row or row["used_at"] or str(row["expires_at"]) <= _iso(_now()):
        return None
    return int(row["user_id"])


def use_token(conn, kind, raw):
    """Use the token up. Returns its user id, or None when it is unknown, expired or already used (only one of two
    simultaneous tries gets the id)."""
    if not raw:
        return None
    now = _iso(_now())
    cur = conn.cursor()
    cur.execute("UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?",
                (now, _hash(raw), kind, now))
    changed = cur.rowcount
    conn.commit()
    if changed != 1:
        return None
    cur.execute("SELECT user_id FROM email_tokens WHERE token_hash = ?", (_hash(raw),))
    row = cur.fetchone()
    return int(row["user_id"]) if row else None


# --- onboarding flag (individuals.py keeps per-person flags in app_meta) ---------------------------------------

def is_onboarded(conn, user_id) -> bool:
    """False for a new Individual (signed up, or just created by an admin) who has not finished the welcome steps.
    People who were using the app before the welcome steps existed have no flag and never see them."""
    import individuals
    return individuals._get(conn, f"individual_onboarded:{int(user_id)}") != "0"


def set_onboarded(conn, user_id, done=True) -> None:
    import individuals
    individuals._set(conn, f"individual_onboarded:{int(user_id)}", "1" if done else "0")
