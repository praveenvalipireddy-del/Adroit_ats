"""Razorpay one-time payments for the Individual Pro plan (design: docs/superpowers/specs/2026-12-04-...).

Flow: create_order -> Razorpay Checkout in the browser -> settle() from /api/billing/verify (and again, harmlessly,
from the webhook). Pro is added only when Razorpay says the payment is captured and its order, amount and currency
match ours; an authorized payment is captured here first. Each paid payment adds one Pro period (plans.add_period,
source "payment:<id>"), exactly once - the payments row is the lock.

Keys (provider_settings: .env locally, AWS Secrets Manager in production): RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET,
RAZORPAY_WEBHOOK_SECRET. Only the key id ever reaches the browser; nothing secret is logged.
"""
import hashlib
import hmac
import logging
import time

import requests

import plans
import provider_settings

API = "https://api.razorpay.com/v1"
logger = logging.getLogger(__name__)


class BillingError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _key(name):
    return (provider_settings.get(name) or "").strip()


def configured():
    return bool(_key("RAZORPAY_KEY_ID") and _key("RAZORPAY_KEY_SECRET"))


def _http(method, path, json=None):
    """The one place that talks to Razorpay (tests replace it)."""
    r = requests.request(method, API + path, json=json, auth=(_key("RAZORPAY_KEY_ID"), _key("RAZORPAY_KEY_SECRET")), timeout=15)
    try:
        data = r.json()
    except ValueError:
        data = {}
    if r.status_code >= 400:
        desc = ((data.get("error") or {}).get("description") if isinstance(data, dict) else "") or f"HTTP {r.status_code}"
        raise BillingError(f"Razorpay: {desc}", 502)
    return data


def _hmac_hex(secret, msg):
    return hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()


def verify_checkout_signature(order_id, payment_id, signature):
    secret = _key("RAZORPAY_KEY_SECRET")
    if not (secret and order_id and payment_id and signature):
        return False
    return hmac.compare_digest(_hmac_hex(secret, f"{order_id}|{payment_id}".encode()), str(signature))


def verify_webhook_signature(raw, signature):
    secret = _key("RAZORPAY_WEBHOOK_SECRET")
    if not (secret and signature):
        return False
    return hmac.compare_digest(_hmac_hex(secret, raw or b""), str(signature))


def _payment_by(conn, column, value):
    cur = conn.cursor()
    cur.execute(f"SELECT * FROM payments WHERE {column} = ?", (value,))
    row = cur.fetchone()
    return dict(row) if row else None


def can_buy_pro(entitlement):
    """Paying would end an active plan that has no end date (Advanced, or Pro granted open-ended by an admin)."""
    period = entitlement.get("period") or {}
    return not (entitlement.get("status") == "active" and (entitlement.get("plan") == "advanced" or not period.get("ends_at")))


def create_order(conn, user):
    if not configured():
        raise BillingError("Online payment is not set up yet. Please contact us to upgrade.", 503)
    if not can_buy_pro(plans.entitlement(conn, user["id"])):
        raise BillingError("Your current plan already covers this - no payment needed.", 409)
    s = plans.get_settings(conn)
    amount, days = int(s["pro_price_paise"]), int(s["pro_period_days"])
    receipt = f"jh_{int(user['id'])}_{int(time.time())}"
    order = _http("POST", "/orders", {"amount": amount, "currency": "INR", "receipt": receipt,
                                      "notes": {"app": "jobhunt", "user_id": str(user["id"]), "plan": "pro"}})
    cur = conn.cursor()
    cur.execute("""INSERT INTO payments (user_id, provider, kind, razorpay_order_id, amount_paise, currency, status, plan,
                                         period_days, created_at)
                   VALUES (?, 'razorpay', 'one_time', ?, ?, 'INR', 'created', 'pro', ?, ?)""",
                (int(user["id"]), order["id"], amount, days, plans.now_iso()))
    conn.commit()
    return {"order_id": order["id"], "key_id": _key("RAZORPAY_KEY_ID"), "amount": amount, "currency": "INR",
            "name": user.get("name") or "", "email": user.get("email") or "", "period_days": days}


def _mark(conn, row_id, status, payment_id=None):
    cur = conn.cursor()
    if payment_id:
        cur.execute("UPDATE payments SET status = ?, razorpay_payment_id = ? WHERE id = ?", (status, payment_id, row_id))
    else:
        cur.execute("UPDATE payments SET status = ? WHERE id = ?", (status, row_id))
    conn.commit()


def settle(conn, order_id, payment_id, by="checkout"):
    """Confirm a payment with Razorpay and add the Pro period once. Returns the payments row; raises BillingError."""
    row = _payment_by(conn, "razorpay_order_id", order_id)
    if not row:
        raise BillingError("Payment not found.", 404)
    if row["status"] == "paid":
        return row                                         # already settled (verify + webhook, or a retry)
    if row["status"] == "refunded":
        raise BillingError("This payment was refunded.", 409)
    p = _http("GET", f"/payments/{payment_id}")
    if p.get("order_id") != order_id or int(p.get("amount") or 0) != int(row["amount_paise"]) or p.get("currency") != row["currency"]:
        _mark(conn, row["id"], "failed", payment_id)
        logger.warning("Payment %s does not match order %s (by %s)", payment_id, order_id, by)
        raise BillingError("The payment does not match this order. If money was taken, contact us with your payment id.")
    if p.get("status") == "authorized":
        try:
            p = _http("POST", f"/payments/{payment_id}/capture", {"amount": int(row["amount_paise"]), "currency": row["currency"]})
        except BillingError:
            p = _http("GET", f"/payments/{payment_id}")       # captured a moment ago by the other caller (verify / webhook)?
    if p.get("status") != "captured":
        if p.get("status") == "failed":
            _mark(conn, row["id"], "failed", payment_id)
        raise BillingError("The payment has not gone through yet. If money was taken, Pro starts within a few minutes.", 409)
    # claim the row: only one caller moves it from not-paid to paid, and only that caller adds the period
    cur = conn.cursor()
    cur.execute("UPDATE payments SET status = 'paid', razorpay_payment_id = ?, paid_at = ? WHERE id = ? AND status IN ('created', 'failed')",
                (payment_id, plans.now_iso(), row["id"]))
    claimed = cur.rowcount == 1
    conn.commit()
    if claimed:
        plans.add_period(conn, row["user_id"], row["plan"], row["period_days"], f"payment:{row['id']}")
        _log(row["user_id"], "Pro payment", f"₹{row['amount_paise'] / 100:.0f} paid online ({payment_id}), {row['period_days']} days of Pro")
    return _payment_by(conn, "id", row["id"])


def handle_webhook(conn, event):
    """Razorpay webhook body (already signature-checked). Unknown orders are acknowledged and ignored."""
    name = event.get("event") or ""
    pay = (((event.get("payload") or {}).get("payment") or {}).get("entity")) or {}
    order_id, payment_id = pay.get("order_id"), pay.get("id")
    if not order_id or not payment_id or not _payment_by(conn, "razorpay_order_id", order_id):
        return "ignored"
    if name in ("payment.captured", "order.paid", "payment.authorized"):
        try:
            settle(conn, order_id, payment_id, by="webhook")
            return "settled"
        except BillingError as e:
            if e.status >= 500:
                raise                      # Razorpay API trouble: the route answers 5xx so Razorpay retries the webhook
            return f"not settled: {e}"
    if name == "payment.failed":
        row = _payment_by(conn, "razorpay_order_id", order_id)
        if row and row["status"] == "created":
            _mark(conn, row["id"], "failed", payment_id)
        return "failed"
    return "ignored"


def record_manual(conn, uid, amount_paise, days, note, admin_id):
    """Admin: a payment made outside the app (bank transfer, UPI to us) -> Pro for `days`."""
    amount_paise, days = int(amount_paise), int(days)
    if amount_paise < 0 or not 1 <= days <= 366:
        raise BillingError("Amount must be 0 or more and days from 1 to 366.")
    now = plans.now_iso()
    cur = conn.cursor()
    cur.execute("""INSERT INTO payments (user_id, provider, kind, amount_paise, currency, status, plan, period_days, created_at,
                                         paid_at, note, created_by)
                   VALUES (?, 'manual', 'one_time', ?, 'INR', 'paid', 'pro', ?, ?, ?, ?, ?)""",
                (int(uid), amount_paise, days, now, now, (note or "")[:500], admin_id))
    pid = cur.lastrowid
    conn.commit()
    plans.add_period(conn, uid, "pro", days, f"payment:{pid}")
    return _payment_by(conn, "id", pid)


def mark_refunded(conn, payment_id, admin_id):
    """Admin: the money was refunded (in the Razorpay dashboard) -> remove that payment's Pro time."""
    row = _payment_by(conn, "id", int(payment_id))
    if not row:
        raise BillingError("Payment not found.", 404)
    if row["status"] != "paid":
        raise BillingError("Only a paid payment can be marked refunded.")
    _mark(conn, row["id"], "refunded")
    plans.remove_period_for_payment(conn, row["id"])
    return _payment_by(conn, "id", row["id"])


def list_payments(conn, user_id=None, limit=500):
    cur = conn.cursor()
    sql = """SELECT p.*, u.name AS user_name, u.email AS user_email FROM payments p LEFT JOIN users u ON u.id = p.user_id"""
    params = []
    if user_id:
        sql += " WHERE p.user_id = ?"
        params.append(int(user_id))
    sql += " ORDER BY p.created_at DESC, p.id DESC LIMIT ?"
    params.append(int(limit))
    cur.execute(sql, params)
    return [dict(r) for r in cur.fetchall()]


def _log(uid, action, details):
    try:
        import models
        u = models.get_user_by_id(uid) or {}
        models.log_activity(uid, u.get("name") or "", action, "Billing", uid, details)
    except Exception:
        logger.exception("Billing activity log failed")
