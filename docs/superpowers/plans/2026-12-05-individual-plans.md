# Individual Plans (Trial / Pro via Razorpay / Advanced) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Metered Individual plans with a 7-day trial, ₹999/30-day Pro bought through Razorpay Checkout, an unpriced Advanced lead form, and admin control over plans, limits, payments and usage.

**Architecture:** New `plans.py` (tables, settings, periods, entitlements, usage log) and `billing.py` (Razorpay REST via `requests`, signature checks, payment → period). Metering is wired once in `app.py` with a `before_request` check and `after_request` record keyed by Flask endpoint (`plans.METERED`), so the 13 routes are not edited one by one. UI lives in a new `static/js/billing.js` (fingerprinted URL via `_asset_version`) plus two template sections, leaving `app.js` (hand-versioned, asserted in 58 tests) untouched.

**Tech Stack:** Flask, raw SQL through `models.get_db_connection()` (SQLite + Postgres wrapper), `requests`, Razorpay Orders/Payments API + Checkout.js, Playwright for browser tests.

**Spec:** `docs/superpowers/specs/2026-12-04-individual-subscriptions-design.md`

## Global Constraints

- Money in paise (int), currency `INR`. Defaults: `trial_days` 7, `pro_price_paise` 99900, `pro_period_days` 30.
- Feature keys exactly: `job_search`, `paid_search`, `resume_tailor`, `match_check`, `ai_answers`, `contact_reveal`, `jd_read`, `application`.
- Default limits (period / daily; `None` = unlimited, `0` = not included) — spec §4:
  trial: job_search 30/10, paid_search 0, resume_tailor 5, match_check 10, ai_answers 20, contact_reveal 3, jd_read 15;
  pro: job_search 600/40, paid_search 60/5, resume_tailor 100, match_check 300, ai_answers 500, contact_reveal 50, jd_read 400;
  advanced: all None. `application` is counted only, never blocked, on every plan.
- Timestamps stored as UTC ISO text `YYYY-MM-DDTHH:MM:SS` (string-comparable in both dialects). Every new table has `id INTEGER PRIMARY KEY AUTOINCREMENT` (the Postgres wrapper appends `RETURNING id` to every INSERT).
- Only `individuals.is_individual(user)` users are metered. Recruiters/Admins never.
- Blocked → HTTP 402 `{"error": msg, "upgrade": true, "feature": key, "reason": "expired"|"limit"|"not_included"}`. Message text must say where to upgrade: "Open Plan & billing in Job Hunt to upgrade."
- Usage is recorded only when the response is 2xx and its JSON has no `"error"` key.
- Razorpay secrets via `provider_settings.get()` (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`); never in git, browser (except key_id), or logs. No real Razorpay calls in tests.
- Advanced: never show a price.
- Tests are standalone scripts (`python test_x.py`, own `check()`, exit 1 on failure), temp SQLite DB set via `DB_PATH` before importing `config`/`app` (copy the header of `test_individual_plan.py`).

## Review Focus

1. Pro renewal while still active → new period queued after the current Pro end, current period's usage unaffected (test in Task 1).
2. Same Razorpay payment arriving via both `/verify` and the webhook (or twice) → exactly one period added (Task 3).
3. Payment authorized but not captured, or amount ≠ order amount → no period, payment not `paid` (Task 3).
4. AI route fails (returns error JSON or 5xx) → no usage recorded (Task 2).
5. Expired Individual still loads dashboard, profile, applications, downloads (Task 2).

---

### Task 1: `plans.py` — schema, settings, periods, entitlement, usage

**Files:**
- Create: `plans.py`, `test_plans.py`
- Modify: `models.py` (`init_db`: call `plans.create_tables(cursor)` after `app_meta` is created)

**Interfaces (Produces):**
- `FEATURES: tuple[str,...]`, `BLOCKING_FEATURES` (all but `application`), `PLANS = ("trial","pro","advanced")`
- `create_tables(cursor) -> None` — tables `plan_periods(id, user_id, plan, starts_at, ends_at NULL, source, created_at)`, `subscriptions(id, user_id UNIQUE, assigned_recruiter_id, limit_overrides TEXT, updated_at, updated_by)`, `usage_events(id, user_id, feature, created_at, source, ref)` + index `(user_id, feature, created_at)`, `payments(...)` and `plan_requests(...)` per spec §7.
- `now_iso() -> str`; `get_settings(conn) -> dict` (`{"trial_days", "pro_price_paise", "pro_period_days", "limits": {plan: {feature: {"period": int|None, "daily": int|None}}}}`, stored as JSON in `app_meta` key `plan_settings`, merged over defaults); `save_settings(conn, settings: dict) -> dict` (validates: ints ≥0 or None; trial_days 1..90; price 100..10_000_000 paise; period_days 1..366).
- `ensure_started(conn, uid) -> None` — if the user has no `plan_periods`, insert a `trial` period from now for `trial_days` (source `trial`). Serves both new accounts and the rollout "fresh trial".
- `current_period(conn, uid) -> dict|None` (period containing now; latest `starts_at` wins)
- `add_period(conn, uid, plan, days, source) -> dict` — `pro` periods start at `max(now, latest ends_at of the user's pro periods)`; other plans start now and end any current period at now.
- `extend_current(conn, uid, days) -> dict|None`; `set_plan(conn, uid, plan, ends_at_iso_or_None, admin_id) -> dict` (ends current at now, starts new period, source `admin`).
- `remove_period_for_payment(conn, payment_id) -> None` — delete the period with source `payment:<id>`, shift later pro periods of that user earlier by its length.
- `get_overrides(conn, uid) -> dict`; `set_overrides(conn, uid, overrides: dict, admin_id) -> dict`.
- `entitlement(conn, uid) -> dict` → `{"plan", "status": "active"|"expired"|"disabled", "period": {...}|None, "days_left": int|None, "limits": {feature: {"period","daily"}}, "used": {feature: {"period": n, "today": n}}, "queued_until": iso|None}`; when expired, `plan` is the last period's plan.
- `check(conn, uid, feature) -> tuple[bool, dict|None]` (dict = 402 body).
- `record(conn, uid, feature, source="web", ref="") -> None`.
- `usage_events(conn, uid, limit=200) -> list[dict]`.

- [ ] **Step 1: Write `test_plans.py`** with checks:
  - new user → `ensure_started` → plan `trial`, `days_left == 7`, limits.resume_tailor.period == 5.
  - `record` 5× resume_tailor → `check` returns `(False, body)` with `body["reason"] == "limit"`; `application` never blocked after 1000 records.
  - `paid_search` on trial → reason `not_included`.
  - daily cap: job_search with 10 events today → blocked; events dated yesterday don't count toward today but count toward the period.
  - expired: move the trial's `ends_at` to the past → status `expired`, `check` reason `expired`.
  - `add_period(pro, 30)` while trial active → plan `pro` now, fresh usage (period usage counts only events since the pro `starts_at`).
  - second `add_period(pro, 30)` → `queued_until` = first pro end + 30 days; current period unchanged.
  - `remove_period_for_payment` of the first pro payment → the queued period now starts at the original start.
  - overrides: `{"resume_tailor": {"period": 50}}` beats plan default; `None` override = unlimited.
  - `save_settings` rejects `trial_days=0` (ValueError), accepts new defaults and `get_settings` returns them.
  - `set_plan(advanced, None)` → all limits None, status active, `days_left` None.
- [ ] **Step 2:** `python test_plans.py` → fails (no module).
- [ ] **Step 3:** Implement `plans.py` + `init_db` hook.
- [ ] **Step 4:** `python test_plans.py` → `OK`. Also `python test_individual_plan.py` still passes.
- [ ] **Step 5:** Commit.

### Task 2: Enforcement in `app.py`

**Files:**
- Modify: `app.py`, `individuals.py`
- Create: `test_plan_metering.py`
- Modify (if expectations change): `test_individual_plan.py`

**Interfaces:**
- Consumes: Task 1 `check`, `record`, `ensure_started`, `entitlement`, `get_overrides`, `set_overrides`.
- Produces in `plans.py`: `METERED = {endpoint: feature}` for `api_match_check, api_ext_match → match_check`; `api_resume_bot_optimize, api_ext_tailor, api_resume_editor_edit → resume_tailor`; `api_ext_answers → ai_answers`; `api_super_apply_reveal → contact_reveal`; `api_jd_from_url, api_jd_cloud, api_read_requirement → jd_read`; `api_ext_applied, api_job_apply_status, api_applications → application`.
- `app.py`: `_plan_user()` (session user or `_ext_user()` for `/api/ext/`), `before_request _plan_gate`, `after_request _plan_meter`.

Rules: gate only blocking features; skip `api_applications` unless POST, `api_job_apply_status` unless body `status` is `applied`; `resume_tailor` is checked on every mode but recorded only when request JSON/form `mode != "analyze"` and (for `api_ext_tailor`) response `changed` is not `False`. Source = `extension` for `/api/ext/` paths. `api_jobs_search` stays inside the route: before `reserve`, call `plans.check(conn, uid, "paid_search" if paid else "job_search")`; if blocked → no scrape, `limit_reached=True`, add `plan_block` (402 body) to the response; after a scrape, `plans.record`. `individuals.daily_limit / paid_limit / has_paid` now read `plans.entitlement` limits (job_search.daily, paid_search.daily, paid_search.period != 0), so the existing daily `_reserve` counters use plan values. Admin `POST /api/admin/individuals/<uid>` keeps its fields but writes overrides: `daily_limit → job_search.daily`; `paid: true → paid_search.period None` (and `daily = paid_limit`); `paid: false → paid_search.period 0`. `_create_individual` calls `plans.ensure_started`. Dashboard route passes `plan_entitlement` for Individuals.

- [ ] **Step 1: Write `test_plan_metering.py`** (stubs `resume_bot.analyze_for_review`, `resume_bot.optimize*`, scrapers, Apollo, `job_description_fetch`; Individual via admin create route):
  - 5 successful `/api/outreach/match-check` → 10 allowed on trial; 11th → 402 with `upgrade: true`.
  - stub AI raising → response error → `usage_events` count unchanged.
  - `/api/resume-bot/optimize` mode `analyze` records nothing; mode `apply` records one `resume_tailor`.
  - extension `/api/ext/answers` with bearer key records source `extension`.
  - expired Individual: GET `/dashboard` 200, GET `/api/consultants/<own>` 200, `/api/outreach/match-check` 402 reason `expired`, POST `/api/applications` 2xx and recorded.
  - Recruiter user: 50 match checks, no 402, no usage rows.
  - jobs search on trial with paid source → no scrape, `plan_block.reason == "not_included"`.
- [ ] **Step 2:** run → fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `python test_plan_metering.py`, `python test_individual_plan.py` → OK (update that test's numbers for the new defaults only where the change is the intended behaviour).
- [ ] **Step 5:** Commit.

### Task 3: `billing.py` + Razorpay routes

**Files:**
- Create: `billing.py`, `test_billing.py`
- Modify: `provider_settings.py` (add the 3 keys to `API_KEYS`), `app.py` (routes), `individuals.ALLOWED` (`api_billing_order`, `api_billing_verify`, `api_plan_me`, `api_plan_request`), `.env.example` (key names, empty)

**Interfaces:**
- `billing.API = "https://api.razorpay.com/v1"`; `_http(method, path, json=None) -> dict` (requests, basic auth key_id/secret, timeout 15; the single seam tests stub).
- `configured() -> bool`; `create_order(conn, user) -> dict` (`{"order_id","key_id","amount","currency","name","email"}`; inserts `payments` status `created`, `plan "pro"`, `period_days`, receipt `jh_<uid>_<epoch>`).
- `verify_checkout_signature(order_id, payment_id, signature) -> bool`; `verify_webhook_signature(raw: bytes, signature) -> bool` (both `hmac.compare_digest` of HMAC-SHA256 hex).
- `settle(conn, order_id, payment_id, by="checkout"|"webhook") -> dict` — idempotent: if payment row already `paid` return it; fetch `/payments/{id}`; require `order_id` and `amount`/`currency` to match the row; if `status == "authorized"` POST `/payments/{id}/capture`; only on `captured` → mark `paid`, `paid_at`, call `plans.add_period(conn, uid, "pro", period_days, f"payment:{row_id}")`, `models.log_activity`. Mismatch/failed → mark `failed`, return error.
- `record_manual(conn, uid, amount_paise, days, note, admin_id) -> dict` (provider `manual`, status `paid`, adds pro period).
- `mark_refunded(conn, payment_id, admin_id) -> dict` (status `refunded`, `plans.remove_period_for_payment`).
- Routes: `POST /api/billing/order`, `POST /api/billing/verify` (Individual only), `POST /api/billing/webhook` (no login; 400 on bad signature; handles `payment.captured`, `order.paid` → settle; `payment.failed` → mark failed), `GET /api/plan/me` (entitlement + settings price/days + `razorpay_ready`), `POST /api/plan/request` (Advanced lead: phone required, preferred_time, message ≤1000 chars).

- [ ] **Step 1: Write `test_billing.py`** (stub `billing._http`; set secrets via env with no `JOBHUNT_PROVIDER_SECRET`):
  - order → payments row `created`, amount 99900.
  - verify with good signature + stub payment `captured` 99900 → plan `pro`, days_left 30.
  - same verify again + webhook `payment.captured` for same payment → still exactly one pro period.
  - stub `authorized` → capture called once, then pro.
  - amount 100 in stub → no period, row `failed`, 400.
  - bad checkout signature → 400; another Individual's order → 404.
  - webhook bad signature → 400; webhook good signature for unseen payment of a known order → pro.
  - manual payment → pro; refund → period removed (plan back to expired/trial as applicable).
  - `/api/plan/request` saves a `plan_requests` row `new`; GET `/api/plan/me` has no price for advanced.
- [ ] **Step 2:** run → fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run → OK.
- [ ] **Step 5:** Commit.

### Task 4: Admin API

**Files:**
- Modify: `app.py`; Create: `test_plans_admin.py`

**Interfaces (all Admin only; non-admin → 403; each change → `models.log_activity`):**
- `GET /api/admin/plans/individuals` → `[{id, name, email, plan, status, period_end, days_left, used, limits, overrides, last_payment, assigned_recruiter_id}]` (calls `ensure_started` for each).
- `POST /api/admin/plans/individuals/<uid>` body any of `{"plan", "ends_at" (YYYY-MM-DD or null), "extend_days", "overrides", "assigned_recruiter_id", "disabled"}`.
- `GET /api/admin/plans/individuals/<uid>/usage` → `{entitlement, events}`.
- `GET/PUT /api/admin/plans/settings`.
- `GET /api/admin/plans/payments?user_id=`; `POST /api/admin/plans/payments/manual` `{user_id, amount_rupees, days, note}`; `POST /api/admin/plans/payments/<id>/refund`.
- `GET /api/admin/plans/requests`; `POST /api/admin/plans/requests/<id>` `{status}` ∈ new/contacted/converted/closed.

- [ ] **Step 1:** `test_plans_admin.py`: recruiter gets 403 on each; admin changes plan to advanced (limits None), extends trial 3 days (days_left 10), sets override, sees usage events, saves settings, records manual payment, refunds it, updates a request status; activity_logs rows written.
- [ ] **Step 2:** run → fails. **Step 3:** implement. **Step 4:** run → OK. **Step 5:** Commit.

### Task 5: UI — `billing.js`, Plan tab, admin section

**Files:**
- Create: `static/js/billing.js`, `test_plans_browser.py`
- Modify: `templates/dashboard.html`, `app.py` (`ASSET_VERSIONS["billing"]`, template vars), `static/css/style.css` (only if needed)

**What to build:**
- Individual: nav item `Plan & billing` (`data-tab="plan"`, Individual only), pane `#tab-plan`: current plan, days left, usage bars (used/limit per feature; "Unlimited" / "Not included"), three cards — Trial; **Pro ₹999 / month** with *Pay ₹999* / *Renew* (opens Razorpay Checkout from `https://checkout.razorpay.com/v1/checkout.js`, then POST verify, then reload state); **Advanced — "A Job Hunt recruiter runs your applications for you, end to end."** with *Request a call back* form (phone, best time, message) and *Contact us* text; no price. Banner on every tab when ≤2 days left or expired.
- `billing.js` pushes `'plan'` into `INDIVIDUAL_TABS`, wraps `window.switchTab` to render on `plan`/`team`, and wraps `window.fetch` so any 402 with `upgrade:true` shows a toast with an *Upgrade* button opening the Plan tab.
- Admin (inside `#tab-team`, above the roster): "Individuals & billing" with sub-tabs Individuals / Payments / Advanced requests / Plan settings, implementing every Task 4 action (Change plan, Extend, Limits, Usage drawer, Record payment, Refund, request status, editable defaults table).
- Remove the "Data Isolation Engine" KPI card.
- Script tag: `<script src="/static/js/billing.js?v={{ asset_versions.billing }}">` after app.js.

- [ ] **Step 1:** `test_plans_browser.py` (Playwright, shim-compatible `channel="msedge"`): Individual sees Plan tab with usage and Pay button; stubbed `window.Razorpay` calls handler → verify (billing._http stubbed) → page shows Pro; 402 toast shows Upgrade; Advanced form submits and admin sees the request; admin changes a plan and opens usage; no JS errors.
- [ ] **Step 2:** run → fails. **Step 3:** implement. **Step 4:** run → OK. **Step 5:** Commit.

### Task 6: Docs, config, full verification

- [ ] Add the Razorpay keys to local `.env` only (git-ignored); document env vars + webhook setup (`https://jobhunt.stepss.in/api/billing/webhook`, events `payment.captured`, `order.paid`, `payment.failed`; auto-capture on) in `README_FOR_DEVS.md`.
- [ ] Run the full suite (all `test_*.py`); only the known font-dependent `test_autofill_extension_browser.py` may fail.
- [ ] Final whole-branch review, commit, push `feature/individual-plans`.
