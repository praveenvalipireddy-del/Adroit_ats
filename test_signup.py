"""Self sign-up for Individuals (accounts.py, mailer.py, public_routes.py).

Sign up with a password -> the confirmation link is emailed (development outbox) -> the account cannot sign in until
the link's Confirm button is pressed -> the 7-day trial starts then -> the welcome steps (resume, questions, review)
come before the app. Also: answers never tell whether an address has an account, one inbox = one trial, password
reset signs every device out, Continue with Google (a local stand-in for Google), and the closed-beta ceiling.
Run: python test_signup.py
"""
import io
import json
import os
import re
import sys
import tempfile
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_signup.db")
os.environ["DATABASE_URL"] = ""
os.environ["EMAIL_PROVIDER"] = "log"
os.environ["EMAIL_DEV_OUTBOX"] = os.path.join(tmp_dir, "outbox.jsonl")
os.environ["APP_URL"] = "http://localhost"
os.environ["SIGNUP_MAX_ACCOUNTS"] = "6"
os.environ["SIGNUP_ALLOWED_EMAILS"] = "invited@example.invalid"
os.environ["GOOGLE_CLIENT_ID"] = "test-client-id"
os.environ["GOOGLE_CLIENT_SECRET"] = "test-client-secret"
os.environ.pop("JOBHUNT_PROVIDER_SECRET", None)


# ---- a local stand-in for Google's token + tokeninfo endpoints
GOOGLE_PERSON = {}


class _Google(BaseHTTPRequestHandler):
    def _send(self, body):
        raw = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):          # /token
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        self._send({"id_token": "tok"})

    def do_GET(self):           # /tokeninfo
        self._send(GOOGLE_PERSON)

    def log_message(self, *a):
        pass


_srv = HTTPServer(("127.0.0.1", 0), _Google)
threading.Thread(target=_srv.serve_forever, daemon=True).start()
os.environ["GOOGLE_TEST_BASE_URL"] = f"http://127.0.0.1:{_srv.server_port}"

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import accounts  # noqa: E402
import models  # noqa: E402
import plans  # noqa: E402
import profile_reader  # noqa: E402
import ratelimit  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


def outbox():
    path = os.environ["EMAIL_DEV_OUTBOX"]
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def last_link(to, kind):
    for m in reversed(outbox()):
        if m["to"] == to and m["tag"] == kind:
            found = re.search(r"http://localhost(/\S+)", m["text"])
            return found.group(1) if found else None
    return None


def db_user(email):
    conn = models.get_db_connection()
    try:
        return accounts.find_user(conn, email)
    finally:
        conn.close()


app = app_module.app
EMAIL = "asha@example.invalid"
PW = "correct-horse-9"

# ---- the pages load for a stranger
c = app.test_client()
home = c.get("/")
check(home.status_code == 200 and b"Start 7 days free" in home.data and b"Stop sending the same resume" in home.data, "landing page shows the 7-day trial call to action")
check(b"999" in home.data, "landing page shows the Pro price from the plan settings")
check(c.get("/signup").status_code == 200 and c.get("/login").status_code == 200, "sign-up and sign-in pages load")
check(b"Continue with Google" in c.get("/signup").data, "Google button shows when the Google client is set")

# ---- bad input is refused with a reason
r = c.post("/signup", data={"name": "", "email": "nope", "password": "short"})
check(r.status_code == 400 and b"Enter your name" in r.data and b"valid email" in r.data and b"at least 8" in r.data,
      "sign-up names each bad field")
r = c.post("/signup", data={"name": "T", "email": "t@mailinator.com", "password": PW})
check(r.status_code == 400 and b"temporary inbox" in r.data, "a throwaway inbox is refused")
check(db_user("t@mailinator.com") is None, "no account was made for the throwaway inbox")

# ---- sign up
r = c.post("/signup", data={"name": "Asha Rao", "email": "Asha@Example.invalid", "password": PW})
check(r.status_code == 302 and r.headers["Location"].endswith("/check-email"), "sign-up goes to Check your email")
check(b"asha@example.invalid" in c.get("/check-email").data, "Check your email shows the address")
u = db_user(EMAIL)
check(u and u["role"] == "Individual" and not u["email_verified"], "an unconfirmed Individual account exists")
conn = models.get_db_connection()
check(plans.current_period(conn, u["id"]) is None, "the trial has NOT started before the address is confirmed")
conn.close()
link = last_link(EMAIL, "verify-email")
check(bool(link) and link.startswith("/verify-email?token="), "a confirmation link was emailed, on APP_URL")
check(PW not in json.dumps(outbox()), "no email contains the password")

# ---- cannot sign in before confirming; the link is sent again (within its limits)
r = c.post("/login", data={"email": EMAIL, "password": PW})
check(r.status_code == 302 and r.headers["Location"].endswith("/check-email"), "an unconfirmed account is sent to Check your email")
check(c.get("/dashboard").status_code == 302 and "/login" in c.get("/dashboard").headers["Location"], "and is not signed in")
r = c.post("/login", data={"email": EMAIL, "password": "wrong-password"})
check(r.status_code == 200 and b"Invalid email or password" in r.data, "a wrong password says only that the pair is wrong")

# ---- the link: opening it (a mail scanner) does not use it; pressing Confirm does
other = app.test_client()
check(other.get(link).status_code == 200, "opening the link shows the Confirm button")
check(not db_user(EMAIL)["email_verified"], "opening the link alone confirms nothing")
token = urllib.parse.parse_qs(urllib.parse.urlsplit(link).query)["token"][0]
r = c.post("/verify-email", data={"token": token})
check(r.status_code == 302 and r.headers["Location"].endswith("/dashboard"), "Confirm signs the person in")
check(db_user(EMAIL)["email_verified"] == 1, "the address is confirmed")
conn = models.get_db_connection()
ent = plans.entitlement(conn, u["id"])
conn.close()
check(ent["plan"] == "trial" and ent["status"] == "active" and ent["days_left"] == 7, "the 7-day trial starts at confirmation")
check(other.post("/verify-email", data={"token": token}).status_code == 410, "the link works once")
check(other.get("/verify-email?token=nonsense").status_code == 410, "an unknown link is refused")

# ---- welcome steps come first
r = c.get("/dashboard")
check(r.status_code == 302 and r.headers["Location"].endswith("/welcome"), "a new person is sent to the welcome steps")
w = c.get("/welcome")
check(w.status_code == 200 and b"Step 1 of 3" in w.data, "the welcome page loads")
RESUME = ("Asha Rao\nHyderabad, Telangana\n+91 98765 43210\nSenior Data Analyst at Acme Analytics (2019 - 2024)\n"
          "Skills: Python, SQL, Power BI, Tableau\n")
profile_reader.resume_bot.ai_configured = lambda: False            # no AI call in tests
r = c.post("/api/onboarding/resume", data={"resume_file": (io.BytesIO(RESUME.encode()), "asha.txt")}, content_type="multipart/form-data")
body = r.get_json()
check(r.status_code == 200 and body["filename"] == "asha.txt" and body["by_ai"] is False, "the resume is saved and read")
check("Python" in body["fields"]["primary_skills"] and "98765" in body["fields"]["phone"], "skills and phone are found without the AI")
check(body["fields"]["title"] == "" and body["fields"]["experience_years"] is None, "nothing is guessed without the AI")
check("path" not in body, "the server's file path is not sent to the browser")
r = c.post("/api/onboarding/resume", data={"resume_file": (io.BytesIO(b"MZ"), "virus.exe")}, content_type="multipart/form-data")
check(r.status_code == 400, "a file that is not a resume type is refused")
r = c.post("/api/onboarding/resume", data={"resume_file": (io.BytesIO(b"x" * (5 * 1024 * 1024 + 10)), "big.txt")}, content_type="multipart/form-data")
check(r.status_code == 413, "a resume over 5 MB is refused")
r = c.post("/api/onboarding/profile", json={"name": "Asha Rao", "country": "Mars", "title": ""})
check(r.status_code == 400 and set(r.get_json()["fields"]) == {"country", "title"}, "the questions name what is missing")
answers = {"name": "Asha Rao", "country": "India", "title": "Data Analyst", "location": "Hyderabad", "experience_years": "5",
           "phone": "+91 98765 43210", "primary_skills": "Python, SQL", "resume_summary": "Analyst."}
check(c.post("/api/onboarding/profile", json=answers).status_code == 200, "answers are saved")
check(c.get("/dashboard").status_code == 302, "still in the welcome steps until the review is confirmed")
r = c.post("/api/onboarding/profile", json={**answers, "finish": True})
check(r.status_code == 200 and r.get_json()["redirect"].endswith("/dashboard#jobs"), "confirming the review ends the welcome steps")
d = c.get("/dashboard")
check(d.status_code == 200 and b"individual-plan" in d.data, "the app opens for the Individual")
cand = models.get_candidates(user_id=u["id"], is_admin=False)[0]
check(cand["title"] == "Data Analyst" and cand["country"] == "India" and cand["experience_years"] == 5, "the profile holds the answers")
check(c.get("/welcome").status_code == 302, "the welcome steps do not show again")
# opening the Jobs tab (an automatic search: the page sends no_scrape) never uses up one of the day's live searches
import individuals  # noqa: E402
r = c.post("/api/jobs/search", json={"query": "Data Analyst", "country": "India", "source": "LinkedIn", "is_24h_only": True, "no_scrape": True})
conn = models.get_db_connection()
check(r.status_code == 200 and individuals.searches_today(conn, u["id"]) == 0, "an automatic job search with no results does not count as a live search")
conn.close()

# ---- the same address again: same answer, nothing changes, the inbox is told
n_before = len(outbox())
r = other.post("/signup", data={"name": "Mallory", "email": EMAIL, "password": "another-pass-1"})
check(r.status_code == 302 and r.headers["Location"].endswith("/check-email"), "signing up with a taken address answers the same")
check(outbox()[-1]["tag"] == "account-exists" and len(outbox()) == n_before + 1, "the owner is emailed 'you already have an account'")
check(models.authenticate_user(EMAIL, PW) is not None and models.authenticate_user(EMAIL, "another-pass-1") is None,
      "the existing account's password is untouched")
# one inbox, one trial: gmail dots and +tags are the same inbox
c2 = app.test_client()
c2.post("/signup", data={"name": "Dot", "email": "dot.person@gmail.com", "password": PW})
check(db_user("dot.person@gmail.com") is not None, "a gmail address signs up")
c2.post("/signup", data={"name": "Dot", "email": "dotperson+two@gmail.com", "password": PW})
check(db_user("dotperson+two@gmail.com") is None, "the same gmail inbox under another spelling gets no second account")

# ---- an unconfirmed sign-up can be redone (whoever confirms owns it)
c2.post("/signup", data={"name": "Dot Again", "email": "dot.person@gmail.com", "password": "second-password-2"})
check(models.authenticate_user("dot.person@gmail.com", PW) is None and
      models.authenticate_user("dot.person@gmail.com", "second-password-2") is not None, "a repeat sign-up replaces an unconfirmed account's password")

# ---- forgot password: same answer for any address; the link sets a password and signs other devices out
laptop = app.test_client()
laptop.post("/login", data={"email": EMAIL, "password": PW})
check(laptop.get("/dashboard").status_code == 200, "a second device is signed in")
r1 = other.post("/forgot-password", data={"email": EMAIL})
r2 = other.post("/forgot-password", data={"email": "nobody@example.invalid"})
check(r1.status_code == 200 and r1.data == r2.data, "forgot password answers the same for a known and an unknown address")
check(last_link("nobody@example.invalid", "reset-password") is None, "nothing is emailed to an address with no account")
reset = last_link(EMAIL, "reset-password")
check(bool(reset), "a reset link was emailed")
rtoken = urllib.parse.parse_qs(urllib.parse.urlsplit(reset).query)["token"][0]
check(other.post("/reset-password", data={"token": rtoken, "password": "short"}).status_code == 400, "a short new password is refused")
r = other.post("/reset-password", data={"token": rtoken, "password": "brand-new-pass-3"})
check(r.status_code == 302 and other.get("/dashboard").status_code == 200, "the new password is saved and this device is signed in")
check(laptop.get("/dashboard").status_code == 302, "every other device was signed out")
check(models.authenticate_user(EMAIL, PW) is None and models.authenticate_user(EMAIL, "brand-new-pass-3") is not None, "only the new password works")
check(other.post("/reset-password", data={"token": rtoken, "password": "again-again-4"}).status_code == 410, "the reset link works once")
check(outbox()[-1]["tag"] == "password-changed", "the owner is told the password changed")

# ---- asking for links too often
ratelimit.reset_all()
t = app.test_client()
t.post("/signup", data={"name": "Lim", "email": "lim@example.invalid", "password": PW})
sent = len([m for m in outbox() if m["to"] == "lim@example.invalid"])
r = t.post("/resend-verification")
check(r.headers["Location"].endswith("wait=1") and len([m for m in outbox() if m["to"] == "lim@example.invalid"]) == sent,
      "a second confirmation email inside a minute is not sent")

# ---- password guessing is slowed down
ratelimit.reset_all()
g = app.test_client()
codes = [g.post("/login", data={"email": EMAIL, "password": f"guess-{i}"}).status_code for i in range(10)]
check(codes[:8] == [200] * 8 and codes[8:] == [429, 429], "after 8 wrong passwords for an address further tries are refused for a while")
check(g.post("/login", data={"email": EMAIL, "password": "brand-new-pass-3"}).status_code == 429, "even the right password waits")
ratelimit.reset_all()

# ---- Continue with Google
def google(client, person):
    GOOGLE_PERSON.clear()
    GOOGLE_PERSON.update({"aud": "test-client-id", "email_verified": "true", **person})
    start = client.get("/auth/google")
    state = urllib.parse.parse_qs(urllib.parse.urlsplit(start.headers["Location"]).query)["state"][0]
    return client.get(f"/auth/google/callback?code=abc&state={state}")


gc = app.test_client()
r = google(gc, {"sub": "g-1", "email": "gita@example.invalid", "name": "Gita Google"})
check(r.status_code == 302 and r.headers["Location"].endswith("/dashboard"), "a new person signs up with Google")
gu = db_user("gita@example.invalid")
check(gu and gu["email_verified"] == 1 and gu["google_sub"] == "g-1" and not gu["password_hash"], "the Google account is confirmed and has no password")
check(gc.get("/dashboard").headers["Location"].endswith("/welcome"), "and goes to the welcome steps")
check(models.authenticate_user("gita@example.invalid", "") is None and models.authenticate_user("gita@example.invalid", "password") is None,
      "an account with no password cannot be signed in to with one")
r = gc.get("/auth/google/callback?code=abc&state=forged")
check("notice=google-failed" in r.headers["Location"], "a callback without our state is refused")
r = google(app.test_client(), {"sub": "g-2", "email": "unsure@example.invalid", "email_verified": "false"})
check("notice=google-unverified" in r.headers["Location"] and db_user("unsure@example.invalid") is None, "an address Google has not confirmed is not used")
r = google(app.test_client(), {"sub": "g-3", "email": EMAIL})
check(r.headers["Location"].endswith("/dashboard") and db_user(EMAIL)["google_sub"] == "g-3", "Google signs in to the existing account at that address")
admin_email = "praveen@adroit-ai.com"
r = google(app.test_client(), {"sub": "g-4", "email": admin_email})
check("notice=google-password" in r.headers["Location"], "a staff account is never signed in through Google")
app.test_client().post("/forgot-password", data={"email": "gita@example.invalid"})
check(outbox()[-1]["tag"] == "reset-google-only", "forgot password on a Google-only account explains it signs in with Google")

# ---- an account the admin creates also goes through the welcome steps, with the admin's entries filled in
adm = app.test_client()
with adm.session_transaction() as s_:
    s_["user"] = {"id": 1, "name": "Admin", "role": "Admin", "email": "praveen@adroit-ai.com"}
r = adm.post("/api/admin/recruiters", json={"name": "Made Byadmin", "email": "made@example.invalid", "password": "Made-pass-12",
                                            "role": "Individual", "title": "QA Engineer", "country": "Canada"})
check(r.status_code == 200, f"the admin creates an Individual: {r.get_json()}")
mb = app.test_client()
mb.post("/login", data={"email": "made@example.invalid", "password": "Made-pass-12"})
check(mb.get("/dashboard").headers.get("Location", "").endswith("/welcome"), "an admin-created Individual starts with the welcome steps")
wpage = mb.get("/welcome").data
check(b"QA Engineer" in wpage and b"Canada" in wpage, "what the admin entered is already filled in")

# ---- closed beta: the ceiling, and the invited address
conn = models.get_db_connection()
n = accounts.individual_count(conn)
conn.close()
f = app.test_client()
for i in range(6 - n):
    f.post("/signup", data={"name": "Fill", "email": f"fill{i}@example.invalid", "password": PW})
conn = models.get_db_connection()
check(accounts.individual_count(conn) == 6, "sign-up is open up to the ceiling")
conn.close()
r = f.post("/signup", data={"name": "Late", "email": "late@example.invalid", "password": PW})
check(r.status_code == 403 and b"beta is full" in r.data and db_user("late@example.invalid") is None, "past the ceiling sign-up is refused")
r = f.post("/signup", data={"name": "Invited", "email": "invited@example.invalid", "password": PW})
check(r.status_code == 302 and db_user("invited@example.invalid") is not None, "an invited address still gets in")
r = google(app.test_client(), {"sub": "g-9", "email": "late-google@example.invalid"})
check("notice=full" in r.headers["Location"] and db_user("late-google@example.invalid") is None, "the ceiling holds for Google sign-up too")

# ---- without product email, password sign-up is off (Google only)
os.environ["EMAIL_PROVIDER"] = "resend"                              # resend with no key = not configured
page = app.test_client().get("/signup").data
check(b'name="password"' not in page and b"Continue with Google" in page, "with no email provider only Google sign-up is offered")
os.environ["EMAIL_PROVIDER"] = "log"

_srv.shutdown()
if failures:
    print(f"FAILED ({len(failures)}):")
    for m in failures:
        print("  -", m)
    sys.exit(1)
print("OK - sign-up, email confirmation, welcome steps, password reset, Google sign-in and the beta ceiling work")
