"""The public side of the product: landing page, sign-up, email confirmation, password reset, Continue with Google,
and the welcome steps a new Individual goes through before the app.

Data rules live in accounts.py, sending in mailer.py, reading a resume in profile_reader.py. app.py calls
register(app, ...) once and keeps /login.

Answers never tell whether an address has an account: sign-up, "send it again" and "forgot password" answer the same
either way, and the difference goes to the inbox.
"""
import logging
import secrets
import urllib.parse

import requests
from flask import jsonify, redirect, render_template, request, session, url_for

import accounts
import config
import individuals
import mailer
import models
import plans
import profile_reader
import ratelimit
import regions

logger = logging.getLogger(__name__)

NOTICES = {
    "reset": "Your password was changed. You are signed in on this device only.",
    "signed-out": "You are signed out.",
    "google-failed": "Google sign-in did not finish. Try again.",
    "google-password": "This account signs in with its password, not with Google.",
    "google-unverified": "Google has not confirmed that email address, so we cannot use it to sign you in.",
    "google-same-inbox": "You already have an account on this inbox under another spelling of the address. Sign in with that one.",
    "disabled": "This account is disabled. Contact us if you think this is a mistake.",
    "invite_only": accounts.REFUSAL_TEXT["invite_only"],
    "full": accounts.REFUSAL_TEXT["full"],
}

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"

_helpers = {}


def page_context():
    """What every public page needs."""
    return {"product": config.PRODUCT_NAME, "tagline": config.PRODUCT_TAGLINE, "app_url": config.APP_URL,
            "contact_email": config.CONTACT_EMAIL, "google_enabled": bool(config.google_client()[0]),
            "password_signup": mailer.enabled()}


def _conn():
    return models.get_db_connection()


def _email_allowed(kind, email) -> bool:
    """How often one address can be mailed a link: once a minute and five times a day, per kind."""
    return ratelimit.allow(f"mail-min:{kind}:{email}", 1, 60) and ratelimit.allow(f"mail-day:{kind}:{email}", 5, 86400)


def send_verification_to(user_id, email) -> bool:
    """Email a fresh confirmation link (within the per-address limits). True when one was sent."""
    if not _email_allowed("verify", email):
        return False
    conn = _conn()
    try:
        raw = accounts.make_token(conn, user_id, "verify")
    finally:
        conn.close()
    url = f"{config.APP_URL}/verify-email?token={urllib.parse.quote(raw)}"
    return mailer.send_verification(email, url, key=f"verify:{user_id}:{raw[:16]}")


def _signed_in_home():
    return redirect(url_for("dashboard"))


def register(app, sign_in, current_user, client_ip, store_resume):
    _helpers.update(sign_in=sign_in, current_user=current_user, client_ip=client_ip, store_resume=store_resume)

    # ----------------------------------------------------------------------------------------- landing page

    @app.before_request
    def _landing_host_only_shows_the_landing_page():
        host = (request.host or "").split(":")[0].lower()
        if host in config.LANDING_HOSTS and request.endpoint not in ("home", "static", "privacy") \
                and host != urllib.parse.urlsplit(config.APP_URL).hostname:
            return redirect(config.APP_URL + request.full_path.rstrip("?"), code=302)
        return None

    @app.route("/")
    def home():
        if current_user():
            return _signed_in_home()
        conn = _conn()
        try:
            settings = plans.get_settings(conn)
            refusal = accounts.signup_refusal(conn, "")
        finally:
            conn.close()
        return render_template("landing.html", trial_days=settings["trial_days"],
                               pro_price=f"{settings['pro_price_paise'] / 100:,.0f}", pro_days=settings["pro_period_days"],
                               limits=settings["limits"], refusal=refusal, **page_context())

    # ----------------------------------------------------------------------------------------- sign up

    def _signup_page(errors=None, values=None, status=200):
        conn = _conn()
        try:
            refusal = accounts.signup_refusal(conn, (values or {}).get("email", ""))
        finally:
            conn.close()
        return render_template("signup.html", errors=errors or {}, values=values or {}, refusal=refusal,
                               refusal_text=accounts.REFUSAL_TEXT.get(refusal, ""), name_max=accounts.NAME_MAX_LENGTH,
                               password_min=accounts.PASSWORD_MIN_LENGTH, **page_context()), status

    @app.route("/signup", methods=["GET", "POST"])
    def signup():
        if current_user():
            return _signed_in_home()
        if request.method == "GET":
            return _signup_page()
        name = " ".join((request.form.get("name") or "").split())
        email = accounts.normalize_email(request.form.get("email"))
        password = request.form.get("password") or ""
        values = {"name": name, "email": email}
        if not mailer.enabled():
            return _signup_page({"form": "Sign-up with a password is not available right now. Use Continue with Google."}, values, 400)
        if not ratelimit.allow(f"signup-ip:{client_ip()}", 10, 3600):
            return _signup_page({"form": "Too many sign-ups from this network. Try again in an hour."}, values, 429)
        errors = {}
        if not name:
            errors["name"] = "Enter your name."
        elif len(name) > accounts.NAME_MAX_LENGTH:
            errors["name"] = f"Use at most {accounts.NAME_MAX_LENGTH} characters for your name."
        if not accounts.valid_email(email):
            errors["email"] = "Enter a valid email address."
        elif accounts.is_disposable(email):
            errors["email"] = "Use your regular email address, not a temporary inbox."
        problem = accounts.password_problem(password)
        if problem:
            errors["password"] = problem
        if errors:
            return _signup_page(errors, values, 400)

        conn = _conn()
        try:
            existing = accounts.find_user(conn, email)
            taken = bool(existing) or accounts.same_inbox_exists(conn, email)
            refusal = "" if taken else accounts.signup_refusal(conn, email)
            if refusal:
                return _signup_page({"form": accounts.REFUSAL_TEXT[refusal]}, values, 403)
            fresh = existing and existing["role"] == individuals.ROLE and not existing["email_verified"] and not existing["google_sub"]
            if fresh:
                accounts.replace_unverified(conn, existing["id"], name, password)
        finally:
            conn.close()
        if not taken:
            uid = accounts.create_individual(name, email, password=password)
            send_verification_to(uid, email)
            logger.info("Sign-up: new account %s", uid)
        elif fresh:
            send_verification_to(existing["id"], email)
        elif ratelimit.allow(f"mail-day:exists:{email}", 1, 86400):
            # Already an account (or the same inbox under another spelling): tell the inbox, not the browser.
            mailer.send_account_exists(email, f"{config.APP_URL}/login", key=f"exists:{email}:{secrets.token_hex(4)}")
        session["pending_email"] = email
        return redirect(url_for("check_email"))

    @app.route("/check-email")
    def check_email():
        if current_user():
            return _signed_in_home()
        return render_template("check_email.html", email=session.get("pending_email") or "",
                               sent=request.args.get("sent") == "1", wait=request.args.get("wait") == "1", **page_context())

    @app.route("/resend-verification", methods=["POST"])
    def resend_verification():
        email = accounts.normalize_email(request.form.get("email") or session.get("pending_email"))
        if not accounts.valid_email(email):
            return redirect(url_for("check_email"))
        session["pending_email"] = email
        if not ratelimit.allow(f"resend-ip:{client_ip()}", 20, 3600):
            return redirect(url_for("check_email", wait=1))
        conn = _conn()
        try:
            user = accounts.find_user(conn, email)
        finally:
            conn.close()
        if user and user["role"] == individuals.ROLE and not user["email_verified"]:
            if not send_verification_to(user["id"], email):
                return redirect(url_for("check_email", wait=1))
        elif not _email_allowed("verify", email):          # same pacing whether or not there is an account
            return redirect(url_for("check_email", wait=1))
        return redirect(url_for("check_email", sent=1))

    @app.route("/verify-email", methods=["GET", "POST"])
    def verify_email():
        """GET shows a Confirm button (mail scanners open links; only a person presses the button). POST confirms."""
        token = (request.values.get("token") or "").strip()
        conn = _conn()
        try:
            if request.method == "GET":
                ok = accounts.peek_token(conn, "verify", token) is not None
                return render_template("verify_email.html", token=token, ok=ok, **page_context()), (200 if ok else 410)
            uid = accounts.use_token(conn, "verify", token)
            if not uid:
                return render_template("verify_email.html", token="", ok=False, **page_context()), 410
            accounts.confirm(conn, uid)
        finally:
            conn.close()
        user = models.get_user_by_id(uid)
        session.pop("pending_email", None)
        sign_in(user)
        models.log_activity(uid, user["name"], "Email confirmed", "Auth", uid, "Signed up and confirmed their email")
        return redirect(url_for("dashboard"))

    # ----------------------------------------------------------------------------------------- password reset

    @app.route("/forgot-password", methods=["GET", "POST"])
    def forgot_password():
        if current_user():
            return _signed_in_home()
        if request.method == "GET":
            return render_template("forgot_password.html", sent=False, error=None, **page_context())
        email = accounts.normalize_email(request.form.get("email"))
        if not accounts.valid_email(email):
            return render_template("forgot_password.html", sent=False, error="Enter a valid email address.", **page_context()), 400
        if not ratelimit.allow(f"forgot-ip:{client_ip()}", 10, 3600):
            return render_template("forgot_password.html", sent=False,
                                   error="Too many requests from this network. Try again in an hour.", **page_context()), 429
        if _email_allowed("reset", email) and mailer.enabled():
            conn = _conn()
            try:
                user = accounts.find_user(conn, email)
                raw = accounts.make_token(conn, user["id"], "reset") if user and user["password_hash"] else None
            finally:
                conn.close()
            if raw:
                mailer.send_reset(user["email"], f"{config.APP_URL}/reset-password?token={urllib.parse.quote(raw)}",
                                  key=f"reset:{user['id']}:{raw[:16]}")
            elif user and user["google_sub"]:
                mailer.send_google_only(user["email"], f"{config.APP_URL}/login", key=f"google-only:{user['id']}:{secrets.token_hex(4)}")
        return render_template("forgot_password.html", sent=True, error=None, **page_context())

    @app.route("/reset-password", methods=["GET", "POST"])
    def reset_password():
        token = (request.values.get("token") or "").strip()
        conn = _conn()
        try:
            if accounts.peek_token(conn, "reset", token) is None:
                return render_template("reset_password.html", token="", ok=False, error=None, **page_context()), 410
            if request.method == "GET":
                return render_template("reset_password.html", token=token, ok=True, error=None,
                                       password_min=accounts.PASSWORD_MIN_LENGTH, **page_context())
            password = request.form.get("password") or ""
            problem = accounts.password_problem(password)
            if problem:
                return render_template("reset_password.html", token=token, ok=True, error=problem,
                                       password_min=accounts.PASSWORD_MIN_LENGTH, **page_context()), 400
            uid = accounts.use_token(conn, "reset", token)
            if not uid:
                return render_template("reset_password.html", token="", ok=False, error=None, **page_context()), 410
            accounts.set_password(conn, uid, password)          # also signs every device out
            user = models.get_user_by_id(uid)
            if individuals.is_individual(user):
                accounts.confirm(conn, uid)                     # the link came from their inbox: the address is theirs
        finally:
            conn.close()
        mailer.send_password_changed(user["email"], f"{config.APP_URL}/forgot-password", key=f"pw-changed:{uid}:{secrets.token_hex(4)}")
        models.log_activity(uid, user["name"], "Password reset", "Auth", uid, "Chose a new password from the emailed link")
        conn = _conn()
        try:
            disabled = individuals.is_individual(user) and individuals.is_disabled(conn, uid)
        finally:
            conn.close()
        if disabled:
            return redirect(url_for("login", notice="disabled"))
        sign_in(user)
        return redirect(url_for("dashboard"))

    # ----------------------------------------------------------------------------------------- Continue with Google

    def _google_urls():
        base = (config.GOOGLE_TEST_BASE_URL or "").rstrip("/")
        if base:                                     # tests: one local server stands in for Google
            return f"{base}/auth", f"{base}/token", f"{base}/tokeninfo"
        return GOOGLE_AUTH_URL, GOOGLE_TOKEN_URL, GOOGLE_TOKENINFO_URL

    @app.route("/auth/google")
    def auth_google():
        client_id, _secret = config.google_client()
        if not client_id:
            return redirect(url_for("login"))
        state = secrets.token_urlsafe(24)
        session["google_state"] = state
        query = urllib.parse.urlencode({
            "client_id": client_id, "redirect_uri": f"{config.APP_URL}/auth/google/callback", "response_type": "code",
            "scope": "openid email profile", "state": state, "prompt": "select_account"})
        return redirect(f"{_google_urls()[0]}?{query}")

    @app.route("/auth/google/callback")
    def auth_google_callback():
        client_id, client_secret = config.google_client()
        state = session.pop("google_state", None)
        if not client_id or not state or not secrets.compare_digest(state, request.args.get("state") or "") \
                or not request.args.get("code"):
            return redirect(url_for("login", notice="google-failed"))
        _auth, token_url, info_url = _google_urls()
        try:
            tok = requests.post(token_url, timeout=10, data={
                "code": request.args["code"], "client_id": client_id, "client_secret": client_secret,
                "redirect_uri": f"{config.APP_URL}/auth/google/callback", "grant_type": "authorization_code"})
            id_token = (tok.json() or {}).get("id_token") if tok.ok else None
            info = requests.get(info_url, params={"id_token": id_token}, timeout=10) if id_token else None
            claims = info.json() if info is not None and info.ok else {}
        except (requests.RequestException, ValueError):
            claims = {}
        sub, email = str(claims.get("sub") or ""), accounts.normalize_email(claims.get("email"))
        if not sub or claims.get("aud") != client_id or not accounts.valid_email(email):
            return redirect(url_for("login", notice="google-failed"))
        if str(claims.get("email_verified")).lower() != "true":
            return redirect(url_for("login", notice="google-unverified"))

        conn = _conn()
        try:
            user = accounts.find_by_google(conn, sub)
            if not user:
                user = accounts.find_user(conn, email)
                if user and user["role"] != individuals.ROLE:
                    return redirect(url_for("login", notice="google-password"))     # staff sign in with their password
                if user:
                    accounts.link_google(conn, user["id"], sub, drop_password=not user["email_verified"])
                else:
                    if accounts.same_inbox_exists(conn, email):
                        return redirect(url_for("login", notice="google-same-inbox"))
                    refusal = accounts.signup_refusal(conn, email)
                    if refusal:
                        return redirect(url_for("login", notice=refusal))
            if user and individuals.is_disabled(conn, user["id"]):
                return redirect(url_for("login", notice="disabled"))
        finally:
            conn.close()
        if not user:
            uid = accounts.create_individual(str(claims.get("name") or ""), email, google_sub=sub, verified=True)
            logger.info("Sign-up with Google: new account %s", uid)
        else:
            uid = user["id"]
        conn = _conn()
        try:
            accounts.confirm(conn, uid)
        finally:
            conn.close()
        row = models.get_user_by_id(uid)
        sign_in(row)
        models.log_activity(uid, row["name"], "User Logged In", "Auth", uid, "Signed in with Google")
        return redirect(url_for("dashboard"))

    # ----------------------------------------------------------------------------------------- welcome steps

    def _me():
        """(user, profile row) for a signed-in Individual, else (None, None)."""
        user = current_user()
        if not individuals.is_individual(user):
            return None, None
        rows = models.get_candidates(user_id=user["id"], is_admin=False)
        return user, (rows[0] if rows else None)

    def _state(user, cand, conn):
        ent = plans.entitlement(conn, user["id"])
        return {
            "name": cand.get("name") or user.get("name") or "",
            "profile": {k: cand.get(k) if cand.get(k) is not None else "" for k in
                        ("title", "location", "experience_years", "phone", "primary_skills", "resume_summary", "visa_status")},
            "country": cand.get("country") or accounts.DEFAULT_COUNTRY,
            "resume": cand.get("resume_filename") or "",
            "countries": list(accounts.COUNTRIES),
            "trial_days_left": ent.get("days_left"), "plan": ent.get("plan"),
        }

    @app.route("/welcome")
    def welcome():
        user, cand = _me()
        if not user:
            return redirect(url_for("dashboard") if current_user() else url_for("login"))
        if not cand:                                  # self-heal: every Individual has exactly one profile row
            models.create_candidate(name=user.get("name") or "", email=user.get("email") or "", title="",
                                    country=accounts.DEFAULT_COUNTRY, status="Available", visa_status="", target_rate="",
                                    assigned_user_id=user["id"])
            user, cand = _me()
        conn = _conn()
        try:
            if accounts.is_onboarded(conn, user["id"]):
                return redirect(url_for("dashboard"))
            state = _state(user, cand, conn)
        finally:
            conn.close()
        return render_template("welcome.html", state=state, **page_context())

    @app.route("/api/onboarding/resume", methods=["POST"])
    def api_onboarding_resume():
        """Step 1: save the resume and read it into profile fields (for the person to check)."""
        user, cand = _me()
        if not user or not cand:
            return jsonify({"error": "Login required"}), 401
        if not ratelimit.allow(f"onboard-read:{user['id']}", 6, 86400):
            return jsonify({"error": "You have uploaded several resumes today. Fill the next step in by hand, or try again tomorrow."}), 429
        stored, problem = store_resume(cand["id"], request.files.get("resume_file"))
        if problem:
            return jsonify({"error": problem[0]}), problem[1]
        if not stored["text"].strip():
            return jsonify({"filename": stored["filename"], "fields": profile_reader.fallback(""), "by_ai": False,
                            "note": "We saved the file but could not read text from it (a scanned PDF?). Fill in the next step yourself, "
                                    "or upload a Word or text-based PDF resume."})
        result = profile_reader.read(stored["text"])
        return jsonify({"filename": stored["filename"], **result})

    @app.route("/api/onboarding/profile", methods=["POST"])
    def api_onboarding_profile():
        """Steps 2-3: save the answers. finish=true (step 3) also ends the welcome steps."""
        user, cand = _me()
        if not user or not cand:
            return jsonify({"error": "Login required"}), 401
        data = request.get_json(silent=True) or {}
        errors = {}
        name = " ".join(str(data.get("name") or "").split())[:accounts.NAME_MAX_LENGTH]
        title = " ".join(str(data.get("title") or "").split())[:150]
        country = str(data.get("country") or "").strip()
        if not name:
            errors["name"] = "Enter your name."
        if not title:
            errors["title"] = "Enter the job title you are looking for - your job search uses it."
        if country not in accounts.COUNTRIES:
            errors["country"] = "Choose where you are looking for work."
        years = data.get("experience_years")
        if str(years if years is not None else "").strip() == "":
            years = None
        else:
            try:
                years = int(str(years).strip())
                if not 0 <= years <= 60:
                    raise ValueError
            except ValueError:
                errors["experience_years"] = "Enter whole years, 0 to 60."
        if errors:
            return jsonify({"error": "Check the highlighted answers.", "fields": errors}), 400
        models.update_candidate(
            cand["id"], name=name, title=title, country=country, experience_years=years,
            location=str(data.get("location") or "").strip()[:120], phone=str(data.get("phone") or "").strip()[:40],
            visa_status=str(data.get("visa_status") or "").strip()[:80],
            primary_skills=", ".join(s.strip() for s in str(data.get("primary_skills") or "").split(",") if s.strip())[:1000],
            resume_summary=str(data.get("resume_summary") or "").strip()[:3000])
        conn = _conn()
        try:
            cur = conn.cursor()
            # the job market follows the account's team (regions.py): keep it in step with the country chosen here
            cur.execute("UPDATE users SET name = ?, region = ? WHERE id = ?", (name, regions.candidate_region({"country": country}), user["id"]))
            conn.commit()
            if data.get("finish"):
                accounts.set_onboarded(conn, user["id"])
        finally:
            conn.close()
        if data.get("finish"):
            models.log_activity(user["id"], name, "Finished welcome steps", "Auth", user["id"], f"Looking for {title} in {country}")
            return jsonify({"success": True, "redirect": url_for("dashboard") + "#jobs"})
        return jsonify({"success": True})
