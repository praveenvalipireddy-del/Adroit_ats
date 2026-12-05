# Individual plans: trial, ₹999 Pro via Razorpay, Advanced (assisted), admin control

Date: 2026-12-04 · Status: approved 2026-12-05

## 1. Why

Job Hunt's Individual plan (`individuals.py`) lets one person market their own profile: job search, resume tailoring,
the Autofill extension, the Apollo hiring team. Today an admin creates each Individual by hand and the only control is a
daily job-search cap. We want to turn it into a product people pay for:

- every new Individual starts on a **free trial** (7 days by default) with small caps,
- after the trial they **upgrade to Pro (₹999 / month)** by paying through **Razorpay** inside the app,
- an **Advanced** plan (one of our recruiters runs their applications) is offered with **no price**, only
  "Contact us / We'll reach out to you",
- the **admin controls** plan limits, payments and plan activation, and **sees who used what**.

Success: an admin creates an Individual → they use the trial → they hit a limit or the trial ends → they pay ₹999 in
the app → Pro is active immediately with higher limits; the admin sees the payment and the person's usage, and can
override anything by hand.

## 2. Goals, non-goals, anti-goals

**Goals**
- Plans: `trial`, `pro`, `advanced` (plus admin-only states below), with per-plan default limits the admin edits.
- Metered features (§4) enforced on the server, on both the website and the extension routes.
- Razorpay one-time payment ("Pay ₹999") giving 30 days of Pro; renew the same way; extends from the current end date.
- Upgrade page/card for Individuals showing Trial / Pro / Advanced, their usage and days left.
- Advanced: "Request a call" button that records a lead and shows it to the admin. No price shown anywhere.
- Admin: Individuals table with plan, status, period end, usage vs limits; per-user overrides; plan defaults editor;
  payments list; Advanced requests list; manual activate/extend/change plan; usage history per person.
- A usage log row per metered action (who, what, when), so history is visible, not only today's count.

**Non-goals (later)**
- Self sign-up (admin still creates accounts). Nothing in this design should block adding it.
- Auto-renewing subscriptions (Razorpay Subscriptions / UPI AutoPay). The data model allows adding it (§6).
- Invoices / GST tax invoices, coupons, refunds through the app (refunds are done in the Razorpay dashboard and the
  admin marks the payment refunded by hand).
- Giving the Advanced plan's recruiter in-app access to the Individual's profile (see §7, builder's note).
- Changes for Recruiter/Admin users: they are not metered.

**Anti-goals (a failure even if it "works")**
- Charging someone without Pro being activated (or activating Pro without a verified payment).
- Counting usage when the action failed (e.g. AI error) — users must not lose quota to our errors.
- Blocking an expired user from **seeing** their own data (profile, applications, resumes). Only metered actions stop.
- Razorpay key secret in git, in the browser, or in logs. The repo is public.
- Showing any price for Advanced.

## 3. Constraints

- Flask app, raw SQL through `models.get_db_connection()`; SQLite locally, Postgres in production. New tables are
  added with `CREATE TABLE IF NOT EXISTS` in `models.init_db()` and must work in both dialects (follow existing tables).
- Deployed on AWS (`docker-compose.aws.yml`, Caddy, `https://jobhunt.stepss.in`). One gunicorn worker, 4 threads.
- Provider keys are read through `provider_settings.get()` (env locally, AWS Secrets Manager in prod). Add
  `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` to `provider_settings.API_KEYS`.
  Test keys go only into the local `.env` (git-ignored).
- Individuals are restricted by the endpoint allowlist `individuals.ALLOWED`; new Individual routes must be listed.
- Tests are standalone scripts (`python test_x.py`) with their own `check()`; browser tests use Playwright. No real
  Razorpay calls in tests — stub the HTTP calls; signature checks are tested with a known secret.
- Money in paise (integers). Currency INR.

## 4. What is metered

Each metered feature has a key, a counting point, and is checked **before** the costly work and recorded **after
it succeeds** (reserve-then-confirm or check-then-record; a failure must not consume quota).

| Key | Feature | Routes (Flask endpoints) | Why it costs |
|---|---|---|---|
| `job_search` | Live job searches (free portals) | `api_jobs_search` (only when it actually scrapes) | server load |
| `paid_search` | Paid-portal searches (Naukri, ZipRecruiter, Monster, Recruiter Post) | `api_jobs_search` | Apify credits |
| `resume_tailor` | Tailored resume generated (site + extension) | `api_resume_bot_optimize`, `api_ext_tailor`, `api_resume_editor_edit` | AI |
| `match_check` | Match / skills check | `api_match_check`, `api_ext_match` | AI |
| `ai_answers` | AI answers to application questions | `api_ext_answers` | AI |
| `contact_reveal` | Hiring-team email revealed | `api_super_apply_reveal` | Apollo credit |
| `jd_read` | Read a job description from a link / requirement | `api_jd_from_url`, `api_jd_cloud`, `api_read_requirement` | AI / fetch |
| `application` | Applications marked applied | `api_ext_applied`, `api_job_apply_status` (when set to applied), `api_applications` POST | value measure — **counted only, never blocked** (logging an application is the user's own record) |

Downloads (PDF/Word) of an already-tailored resume are **not** metered — the cost was the tailoring.

Each limit has a **period**: the plan's current period (trial window or the paid 30 days). `job_search` and
`paid_search` additionally keep the existing **daily** caps (`individuals.reserve_search` / `reserve_paid_search`).
A limit value of empty/`null` = unlimited; `0` = not included.

Starting defaults (admin can change them; my proposal, to be tuned):

| Key | Trial (7 days) | Pro (per 30 days) | Advanced |
|---|---|---|---|
| job_search | 30 (daily 10) | 600 (daily 40) | unlimited |
| paid_search | 0 | 60 (daily 5) | unlimited |
| resume_tailor | 5 | 100 | unlimited |
| match_check | 10 | 300 | unlimited |
| ai_answers | 20 | 500 | unlimited |
| contact_reveal | 3 | 50 | unlimited |
| jd_read | 15 | 400 | unlimited |
| application | counted only | counted only | counted only |

## 5. Plans and states

Per Individual, one **subscription** record:

- **Periods, not one window.** Access is a list of `plan_periods` rows: `user_id`, `plan`, `starts_at`, `ends_at`
  (null = open-ended, Advanced only), `source` (`trial` | `payment:<id>` | `admin`). The **current period** is the
  one containing *now*; its plan is the user's plan, and usage is counted from its `starts_at` to *now*.
  Trial: one period of `trial_days` from account creation. Each Pro payment adds a 30-day period starting at
  `max(now, end of the last Pro period)`; so renewing early queues the next month and each month gets its own fresh
  limits (no "60 days on one month's limits"). Admin *Extend* lengthens the current period (same quota);
  admin *Change plan* ends the current period now and starts a new one.
- `status`: `active` (a current period exists) | `expired` (none) | `disabled` (existing `individual_disabled`).
- `limit_overrides` (on `subscriptions`): per-user values that beat the plan default, per feature, as
  `{"feature": {"period": n|null, "daily": n|null}}`; a missing key = plan default.
- `assigned_recruiter_id` (Advanced only, informational in v1).

"Expired" is computed: `period_end < now` → metered actions blocked with a clear message and an Upgrade link;
login and read-only pages keep working.

Admin-editable settings (global): `trial_days` (default 7), `pro_price_paise` (default 99900), `pro_period_days`
(default 30), and the per-plan default limits table (§4).

## 6. Approaches considered

- **A. One-time payment per month via Razorpay Orders + Checkout (chosen).** User clicks Pay ₹999, the server
  creates a Razorpay order, Checkout.js collects UPI/card/netbanking, the server verifies the signature and extends
  Pro by 30 days. Simple; works with every Indian payment method; no mandate failures. Trade-off: renewal is manual.
- **B. Razorpay Subscriptions (auto-debit).** Better retention, but needs plans in Razorpay, mandates, more webhook
  states and failed-mandate handling. Deferred; the `payments` table carries `provider` and `kind` columns so B can be
  added later beside A.
- **C. Admin sends Payment Links by hand.** Least code, but no in-app upgrade. Rejected. (The admin can still
  mark an off-app payment manually.)

The user agreed to A and to the defaults in §4–§5.

## 7. Design

### Data (new tables, created in `init_db`)

- `subscriptions` — `user_id` (unique), `assigned_recruiter_id`, `limit_overrides` (JSON text), `updated_at`,
  `updated_by`.
- `plan_periods` — see §5.
- `plan_settings` — the per-plan defaults and global settings (or keep them in `app_meta` as JSON; builder's choice,
  but one place).
- `usage_events` — `id`, `user_id`, `feature` (key from §4), `created_at`, `source` (`web` | `extension`),
  `ref` (optional: job id / url, short). Index on `(user_id, feature, created_at)`. Period counts are `COUNT(*)`
  within the current period.
- `payments` — `id`, `user_id`, `provider` (`razorpay` | `manual`), `kind` (`one_time`), `razorpay_order_id`
  (unique), `razorpay_payment_id` (unique, nullable), `amount_paise`, `currency`, `status`
  (`created` | `paid` | `failed` | `refunded`), `plan`, `period_days`, `created_at`, `paid_at`, `note`
  (admin's note for manual entries).
- `plan_requests` — Advanced leads: `id`, `user_id`, `phone`, `message`, `preferred_time`, `status`
  (`new` | `contacted` | `converted` | `closed`), `created_at`, `handled_by`.

Existing app_meta keys (`individual_limit`, `individual_paid`, …) are migrated once into the new model on startup so
current Individuals keep working: only `individual_disabled` carries over; old caps are not copied (see §9), and each gets a
first period starting at migration time (plan: see §9).

### Enforcement

A small module `plans.py`:
- `entitlement(conn, user)` → plan, status, period, effective limits, used counts.
- `check(conn, user, feature)` → ok / reason (`expired`, `limit`, `not_included`) + message.
- `record(conn, user, feature, source, ref)` → insert `usage_events`.
- One decorator/helper used by each route in §4: check before work, record after success. Concurrency: two
  simultaneous requests at the limit edge may both pass — acceptable (worst case one extra use); use the existing
  `_reserve` locking pattern only for searches, which already have it.
- Non-Individual users are never metered.
- Blocked responses: HTTP 402 with `{"error": message, "upgrade": true, "feature": key}`; the web UI and the
  extension show the message and an Upgrade link (`/dashboard#plan`). The extension already shows server errors;
  it needs the link (small extension change + version bump).

### Razorpay flow (one-time)

1. `POST /api/billing/order` (Individual) → server creates an order via Razorpay Orders API
   (`amount=pro_price_paise`, `currency=INR`, `receipt=jh_<uid>_<ts>`, `notes={user_id}`), saves `payments` row
   `created`, returns `order_id`, `key_id`, amount, name/email prefill.
2. Browser opens Razorpay Checkout.js (loaded from `https://checkout.razorpay.com/v1/checkout.js`).
3. On success Checkout returns `razorpay_payment_id`, `razorpay_order_id`, `razorpay_signature` →
   `POST /api/billing/verify` → server verifies HMAC-SHA256(`order_id|payment_id`, key_secret), confirms the order
   belongs to this user, then **fetches the payment from the Razorpay API** and checks `order_id`, `amount` and
   `currency` equal the stored order (the price may have changed since). If the payment is only `authorized`, the
   server **captures** it (Capture API, same amount). Pro is added **only once the payment is `captured`**; then
   mark `paid`, add the period (§5), log activity. Idempotent on `razorpay_payment_id` (unique).
4. **Webhook** `POST /api/billing/webhook` (public, no login, CSRF-exempt): verifies `X-Razorpay-Signature` with
   `RAZORPAY_WEBHOOK_SECRET` over the raw body; handles `payment.captured` / `order.paid` the same way as step 3
   (idempotent) so a closed browser tab still activates Pro; `payment.failed` marks failed.
5. **Refunds** are made in the Razorpay dashboard; the admin then marks the payment *Refunded* in the app, which
   removes that payment's period (later queued periods move earlier) after a confirm.
6. Admin can also **record a manual payment** (bank transfer/UPI outside the app): amount, note → extends the period.

Secret never leaves the server; only `key_id` goes to the browser.

### Individual's UI

- A **Plan** card/page (Individual only): current plan, days left, usage bars per feature (used / limit), and three
  plan cards: Trial (current or ended), **Pro ₹999/month — Pay now / Renew**, **Advanced — "Our recruiter handles
  your applications end to end." [Contact us] / [Request a call back]** (form: phone, best time, message). No price.
- A slim banner when ≤2 days are left or when expired.
- Limit-reached messages in context (job search, tailor, extension panel) link to the Plan page.

### Admin UI (Team tab today; make it an "Individuals & Billing" section)

Review of what's there now: the Team tab is one roster table (Recruiter / Login / Role / Team / Bench / Reset
Password / Delete), KPI cards with partly decorative text ("Data Isolation Engine — Active & Scoped"), and
education-college tools. Individual limits are changed via an API with a minimal UI (`app.js` ~line 9009).
Add:
- **Individuals table**: name, email, plan, status, period end / days left, usage summary (e.g. tailored 3/5),
  last payment, actions: *Change plan*, *Extend*, *Limits*, *Usage*, *Disable*.
- **Change plan / extend** dialog: plan, period end (date), assigned recruiter (Advanced), note → activity log.
- **Limits** dialog: per-feature override for this person (blank = plan default).
- **Usage** drawer: per-feature counts this period + recent `usage_events` list (when, what, web/extension).
- **Plan settings**: trial days, Pro price and period, default limits per plan (the §4 table, editable).
- **Payments**: list (date, user, amount, status, Razorpay ids, manual/online), filter by user; *Record manual payment*.
- **Advanced requests**: list with status changes (new → contacted → converted/closed).
- Every admin change is written to `activity_logs`.

Remove the made-up "Data Isolation Engine" KPI card while touching this tab (project rule: no invented data).

### Builder's notes / my calls

- Advanced's assigned recruiter is recorded only; giving that recruiter access to the Individual's profile needs
  multi-owner consultants (today `candidates.assigned_user_id` is one user) — follow-up.
- Emails/WhatsApp notifications (trial ending, payment receipt, new Advanced lead) are not in v1; the admin sees
  leads in the app. Razorpay sends its own payment receipt email.
- The webhook needs a webhook secret created in the Razorpay dashboard pointing at
  `https://jobhunt.stepss.in/api/billing/webhook`; until it's set, step 3 (verify) alone activates Pro.

## 8. Testing

- `test_plans.py`: defaults, overrides, period math (trial end, renew extends from end), expired blocks metered
  features only, failure doesn't consume, non-Individuals unmetered, legacy app_meta migration.
- `test_billing.py`: order creation (Razorpay HTTP stubbed), signature verify good/bad, wrong user's order refused,
  idempotent verify + webhook, webhook bad signature 400, manual payment.
- Route coverage: each §4 endpoint returns 402 at the limit for an Individual and records one event on success.
- Browser: Plan page shows usage and Pay button (Checkout stubbed), admin changes a plan and sees usage/payments.
- Allowlist test: new Individual routes are listed; admin billing routes refuse non-admins.

## 9. Decisions

- Existing Individuals at rollout: **fresh 7-day trial** from migration time (user decided 2026-12-05).
  Their old per-user caps are **not** copied (copying the stored-or-default 20/day would pin paying users below Pro);
  plan defaults apply and the admin can set overrides. `individual_disabled` carries over.
- Default limit numbers in §4 are a starting guess; the admin tunes them in Plan settings.
