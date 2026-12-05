"""The product's own email (confirm your address, reset your password, account notices), sent through Resend.

Settings (server .env, or the AWS provider secret for the key):
  EMAIL_PROVIDER   "resend" = send through Resend; "log" = don't send, append each message to EMAIL_DEV_OUTBOX
                   (default data/dev_outbox.jsonl) so a developer or a test can open the link. Empty: "log" outside
                   production, and in production NO email at all - password sign-up is then hidden (Google only).
  RESEND_API_KEY   the Resend API key (sending access is enough)
  EMAIL_FROM       e.g. "Job Hunt <no-reply@mail.stepss.in>" - an address on a domain verified in Resend
  EMAIL_REPLY_TO   optional
  APP_URL          the portal's public address; every link in an email starts with it (never the request's host)

Nothing here logs a message body, a link or the API key.
"""
import html
import json
import logging
import os
import time

import requests

import config
import provider_settings

logger = logging.getLogger(__name__)
RESEND_URL = "https://api.resend.com/emails"
TIMEOUT_SECONDS = 15


def product_name() -> str:
    return config.PRODUCT_NAME


def _setting(name) -> str:
    return (provider_settings.get(name) or os.getenv(name) or "").strip().strip('"')


def provider() -> str:
    chosen = (os.getenv("EMAIL_PROVIDER") or "").strip().lower()
    if chosen in ("resend", "log"):
        return chosen
    return "" if config.ENV == "production" else "log"


def enabled() -> bool:
    """Can a message reach a person (or, in development, the outbox file)?"""
    p = provider()
    if p == "resend":
        return bool(_setting("RESEND_API_KEY") and _setting("EMAIL_FROM"))
    return p == "log"


def outbox_path() -> str:
    return os.getenv("EMAIL_DEV_OUTBOX") or os.path.join(config.BASE_DIR, "data", "dev_outbox.jsonl")


def _sender() -> str:
    sender = _setting("EMAIL_FROM")
    return sender if "<" in sender else f"{product_name()} <{sender}>"


def send(to: str, subject: str, text: str, html_body: str, idempotency_key: str = "", tag: str = "") -> bool:
    """Send one message. True when the provider accepted it (or it was written to the outbox). Never raises."""
    p = provider()
    if p == "log":
        try:
            path = outbox_path()
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "a", encoding="utf-8") as f:
                f.write(json.dumps({"at": int(time.time()), "to": to, "subject": subject, "text": text, "tag": tag}) + "\n")
            logger.info("Email (%s) written to the development outbox instead of being sent", tag or "message")
            return True
        except OSError:
            logger.exception("Could not write the development email outbox")
            return False
    if p != "resend" or not enabled():
        logger.warning("Email (%s) not sent: product email is not configured", tag or "message")
        return False
    body = {"from": _sender(), "to": [to], "subject": subject, "text": text, "html": html_body}
    reply_to = _setting("EMAIL_REPLY_TO")
    if reply_to:
        body["reply_to"] = reply_to
    if tag:
        body["tags"] = [{"name": "kind", "value": "".join(c if c.isalnum() or c in "_-" else "_" for c in tag)[:256]}]
    headers = {"Authorization": f"Bearer {_setting('RESEND_API_KEY')}", "Content-Type": "application/json"}
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key[:256]
    for attempt in (1, 2):                              # one retry on a network error / 429 / 5xx
        try:
            resp = requests.post(RESEND_URL, headers=headers, json=body, timeout=TIMEOUT_SECONDS)
        except requests.RequestException as ex:
            logger.warning("Email (%s) attempt %s failed: %s", tag, attempt, type(ex).__name__)
            continue
        if resp.ok:
            return True
        name = ""
        try:
            name = str(resp.json().get("name") or "")[:60]
        except ValueError:
            pass
        logger.warning("Email (%s) refused by the provider: HTTP %s %s", tag, resp.status_code, name)
        if resp.status_code != 429 and resp.status_code < 500:
            return False                                 # a key / sender / address problem: trying again won't help
    return False


# --- the messages --------------------------------------------------------------------------------------------

def _layout(heading: str, purpose: str, button: tuple = None, notes=()) -> str:
    """One plain, phone-friendly HTML email: a heading, a sentence, at most one button, small notes."""
    e = html.escape
    btn = ""
    if button:
        label, url = button
        btn = (f'<p style="margin:28px 0;"><a href="{e(url, quote=True)}" style="background:#2563eb;color:#ffffff;'
               f'text-decoration:none;font-weight:600;padding:13px 22px;border-radius:10px;display:inline-block;">{e(label)}</a></p>'
               f'<p style="font-size:13px;color:#64748b;margin:0 0 20px;">If the button does not work, copy this link into your '
               f'browser:<br><span style="word-break:break-all;">{e(url)}</span></p>')
    small = "".join(f'<p style="font-size:13px;color:#64748b;margin:6px 0;">{e(n)}</p>' for n in notes)
    return (f'<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">'
            f'<div style="max-width:520px;margin:0 auto;padding:28px 16px;">'
            f'<p style="font-weight:700;font-size:18px;margin:0 0 18px;">{e(product_name())}</p>'
            f'<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:26px 24px;">'
            f'<h1 style="font-size:22px;margin:0 0 10px;">{e(heading)}</h1>'
            f'<p style="font-size:16px;line-height:1.5;color:#334155;margin:0;">{e(purpose)}</p>{btn}{small}</div>'
            f'<p style="font-size:12px;color:#64748b;margin:16px 4px 0;">You are getting this because of an action on your '
            f'{e(product_name())} account.</p></div></body></html>')


def _text(heading: str, purpose: str, button: tuple = None, notes=()) -> str:
    lines = [heading, "", purpose]
    if button:
        lines += ["", f"{button[0]}: {button[1]}"]
    lines += [""] + list(notes) if notes else []
    return "\n".join(lines)


NOT_YOU = "If this was not you, you can ignore this email."


def _send_template(to, tag, key, subject, heading, purpose, button=None, notes=()):
    return send(to, subject, _text(heading, purpose, button, notes), _layout(heading, purpose, button, notes),
                idempotency_key=key, tag=tag)


def send_verification(to, url, key=""):
    n = product_name()
    return _send_template(to, "verify-email", key, f"Confirm your email for {n}", "Confirm your email address",
                          f"One tap and your {n} account is ready. Your 7-day free trial starts when you confirm.",
                          ("Confirm email", url), ("This link works once and expires in 24 hours.", NOT_YOU))


def send_reset(to, url, key=""):
    n = product_name()
    return _send_template(to, "reset-password", key, f"Reset your {n} password", "Choose a new password",
                          "Someone asked to reset the password for this account. If that was you, use the button below.",
                          ("Choose a new password", url), ("This link works once and expires in 1 hour.", NOT_YOU))


def send_google_only(to, sign_in_url, key=""):
    n = product_name()
    return _send_template(to, "reset-google-only", key, f"Signing in to {n}", "You sign in with Google",
                          "Someone asked to reset the password for this account, but it has no password: it signs in with Google.",
                          ("Sign in with Google", sign_in_url), (NOT_YOU,))


def send_password_changed(to, reset_url, key=""):
    n = product_name()
    return _send_template(to, "password-changed", key, f"Your {n} password was changed", "Your password was changed",
                          "The password for this account was just changed. Every device was signed out.",
                          None, (f"If you did not do this, reset your password now: {reset_url}",))


def send_account_exists(to, sign_in_url, key=""):
    n = product_name()
    return _send_template(to, "account-exists", key, f"You already have a {n} account", "You already have an account",
                          "Someone tried to sign up with this address, which already has an account. Sign in instead; "
                          "use Forgot password on the sign-in page if you need a new password.",
                          ("Sign in", sign_in_url), (NOT_YOU,))
