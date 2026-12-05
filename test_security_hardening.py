"""Security fixes made before the closed beta.

- An Individual never sees the recruiting team's own requirements or another person's privately tracked job - in
  search, on the job page, or by naming the job id - and never writes to a shared posting.
- The cookie only says who signed in: a deleted account, a changed role or a changed password takes effect at once.
- A request another website makes the browser send (cross-site POST) is not treated as signed in.
- HEAD is allowed only where GET is. Cookie flags, security headers, CORS only for the extension's routes.
- No default passwords: an account without a password can't be signed in to; the seeded admin password is refused
  in production. Short passwords are refused when an admin creates or resets an account.
Run: python test_security_hardening.py
"""
import os
import sys
import tempfile

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_security.db")
os.environ["DATABASE_URL"] = ""
os.environ["EMAIL_PROVIDER"] = "log"
os.environ["EMAIL_DEV_OUTBOX"] = os.path.join(tmp_dir, "outbox.jsonl")
os.environ.pop("JOBHUNT_PROVIDER_SECRET", None)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
config.DATABASE_URL = ""
import app as app_module  # noqa: E402
import accounts  # noqa: E402
import individuals  # noqa: E402
import models  # noqa: E402

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


app = app_module.app
uid = lambda u: u["id"] if isinstance(u, dict) else u  # noqa: E731
ADMIN = uid(models.create_user("Ada Sectest", "ada-sec@example.invalid", "Admin-Sec-11", role="Admin"))
REC = uid(models.create_user("Rita Sectest", "rita-sec@example.invalid", "Rec-Sec-1234", role="Recruiter"))


def individual(name, email):
    u = accounts.create_individual(name, email, password="Indiv-Sec-123", verified=True, country="United States")
    conn = models.get_db_connection()
    accounts.confirm(conn, u)
    accounts.set_onboarded(conn, u)
    conn.close()
    cand = models.get_candidates(user_id=u, is_admin=False)[0]["id"]
    models.update_candidate(cand, title="Data Analyst")
    c = app.test_client()
    r = c.post("/login", data={"email": email, "password": "Indiv-Sec-123"})
    assert r.status_code == 302, r.data
    return u, cand, c


A, A_CAND, a = individual("Anu Sectest", "anu-sec@example.invalid")
B, B_CAND, b = individual("Bala Sectest", "bala-sec@example.invalid")
rec = app.test_client()
rec.post("/login", data={"email": "rita-sec@example.invalid", "password": "Rec-Sec-1234"})

# ---- jobs: what each person can see
TEAM_JOB = models.save_or_update_scraped_job({"title": "Data Analyst Secretreq", "company": "VendorCo Sectest", "source": "Manual Paste",
                                              "recruiter_email": "vendor@vendorco.invalid", "description": "rate $70/hr C2C",
                                              "country": "United States"})
PUBLIC_JOB = models.save_or_update_scraped_job({"title": "Data Analyst Publicpost", "company": "OpenCo Sectest", "source": "LinkedIn",
                                                "url": "https://example.invalid/jobs/1", "country": "United States"})
r = a.post("/api/applications", json={"candidate_id": A_CAND, "job_title": "Data Analyst Privatetrack", "company": "HiddenCo Sectest",
                                      "job_url": "https://example.invalid/jobs/private", "recruiter_email": "hm@hiddenco.invalid"})
check(r.status_code == 200, "an Individual can track an application made elsewhere")
conn = models.get_db_connection()
cur = conn.cursor()
cur.execute("SELECT id, owner_user_id FROM jobs WHERE title = ?", ("Data Analyst Privatetrack",))
row = cur.fetchone()
conn.close()
A_JOB = row["id"]
check(row["owner_user_id"] == A, "the job row behind it belongs to that Individual")


def titles(client):
    res = client.post("/api/jobs/search", json={"query": "Data Analyst", "country": "United States", "source": "All"}).get_json()
    return {j["title"] for j in (res.get("jobs") or res.get("results") or [])}


ta, tb, tr = titles(a), titles(b), titles(rec)
check("Data Analyst Publicpost" in ta and "Data Analyst Publicpost" in tb, "both Individuals see the public posting")
check("Data Analyst Secretreq" not in ta and "Data Analyst Secretreq" not in tb, "no Individual sees the team's pasted requirement")
check("Data Analyst Privatetrack" in ta, "the owner sees their privately tracked job")
check("Data Analyst Privatetrack" not in tb, "another Individual does not see it")
check("Data Analyst Secretreq" in tr and "Data Analyst Privatetrack" not in tr, "the recruiter sees the team's requirement, not a person's private job")

check(b.get(f"/api/jobs/{TEAM_JOB}/page?candidate_id={B_CAND}").status_code == 404, "the team's requirement cannot be opened by id")
check(b.get(f"/api/jobs/{A_JOB}/page?candidate_id={B_CAND}").status_code == 404, "another person's private job cannot be opened by id")
check(b.post(f"/api/jobs/{A_JOB}/save", json={"candidate_id": B_CAND}).status_code == 404, "nor saved")
check(b.post("/api/super-apply/search", json={"job_id": TEAM_JOB}).status_code == 404, "nor named in a request body")
check(a.get(f"/api/jobs/{A_JOB}/page?candidate_id={A_CAND}").status_code == 200, "the owner opens their own private job")
check(a.get(f"/api/jobs/{PUBLIC_JOB}/page?candidate_id={A_CAND}").status_code == 200, "anyone opens a public posting")
# the same link tracked by B is B's own row, not A's
b.post("/api/applications", json={"candidate_id": B_CAND, "job_title": "Data Analyst Privatetrack", "company": "HiddenCo Sectest",
                                  "job_url": "https://example.invalid/jobs/private"})
conn = models.get_db_connection()
cur = conn.cursor()
cur.execute("SELECT COUNT(*) FROM jobs WHERE title = ? AND owner_user_id = ?", ("Data Analyst Privatetrack", B))
check(cur.fetchone()[0] == 1, "tracking the same link gives the second person their own row")
# an Individual marking a public posting applied does not write on the shared row
a.post(f"/api/jobs/{PUBLIC_JOB}/apply-status", json={"status": "portal", "candidate_id": A_CAND})
cur.execute("SELECT apply_status FROM jobs WHERE id = ?", (PUBLIC_JOB,))
check(not cur.fetchone()[0], "an Individual's 'applied' mark is not written on the shared posting")
cur.execute("SELECT COUNT(*) FROM applications WHERE job_id = ? AND candidate_id = ?", (PUBLIC_JOB, A_CAND))
check(cur.fetchone()[0] == 1, "it is recorded on their own application")
conn.close()

# ---- HEAD is not a way around the allowlist
check(individuals.allowed("api_vendors", "HEAD") is False and individuals.allowed("dashboard", "HEAD") is True,
      "HEAD is allowed only where GET is")
check(a.head("/api/activity").status_code == 403, "an Individual's HEAD on a staff route is refused")

# ---- the cookie only says who signed in
check(a.get("/api/plan/me").status_code == 200, "signed in")
conn = models.get_db_connection()
conn.cursor().execute("UPDATE users SET role = 'Recruiter' WHERE id = ?", (B,))
conn.commit()
b.get("/dashboard")
with b.session_transaction() as s_:
    check(s_["user"]["role"] == "Recruiter", "a role changed in the database is the role the session uses")
conn.cursor().execute("UPDATE users SET role = 'Individual' WHERE id = ?", (B,))
conn.commit()
conn.close()
models.update_user_password(A, "Changed-By-Admin-1")
accounts.end_sessions(A)
check(a.get("/api/plan/me").status_code == 403 and a.get("/dashboard").status_code == 302, "after a password change the old session is signed out")
models.delete_user(B)
check(b.get("/api/plan/me").status_code == 403 and b.get("/dashboard").status_code == 302, "a deleted account's session stops working")
forged = app.test_client()
with forged.session_transaction() as s_:
    s_["user"] = {"id": 987654, "name": "Ghost", "role": "Admin", "email": "ghost@example.invalid"}
check(forged.get("/api/admin/recruiters").status_code == 401, "a session for an account that does not exist is not signed in")

# ---- cross-site requests do not ride on the cookie
adm = app.test_client()
adm.post("/login", data={"email": "ada-sec@example.invalid", "password": "Admin-Sec-11"})
check(adm.get("/api/admin/recruiters").status_code == 200, "the admin is signed in")
evil = adm.post("/api/admin/recruiters", json={"name": "Evil", "email": "evil@example.invalid", "password": "Evil-Pass-123", "role": "Admin"},
                headers={"Origin": "https://evil.example"})
check(evil.status_code == 401, "a POST another website sends with the admin's cookie is not signed in")
conn = models.get_db_connection()
check(accounts.find_user(conn, "evil@example.invalid") is None, "and created nothing")
conn.close()
same = adm.post("/api/admin/recruiters", json={"name": "Good", "email": "good@example.invalid", "password": "Good-Pass-123", "role": "Recruiter"},
                headers={"Origin": "http://localhost"})
check(same.status_code == 200, "the same request from this site works")

# ---- passwords
short = adm.post("/api/admin/recruiters", json={"name": "S", "email": "short@example.invalid", "password": "pw", "role": "Recruiter"})
check(short.status_code == 400, "an admin cannot create an account with a 2-character password")
check(adm.post(f"/api/admin/recruiters/{REC}/reset-password", json={"new_password": "abcd"}).status_code == 400, "nor reset one to 4 characters")
conn = models.get_db_connection()
conn.cursor().execute("INSERT INTO users (name, email, password_hash, role) VALUES ('No Pass', 'nopass@example.invalid', NULL, 'Recruiter')")
conn.commit()
conn.close()
for guess in ("password", "Password@123", "Admin@2026", ""):
    check(models.authenticate_user("nopass@example.invalid", guess) is None, f"an account with no password is not opened by {guess!r}")
config.ENV = "production"
check(models.authenticate_user("praveen@adroit-ai.com", models.DEFAULT_ADMIN_PASSWORD) is None,
      "in production the admin password printed in the source never signs in")
config.ENV = "local"
check(models.authenticate_user("praveen@adroit-ai.com", models.DEFAULT_ADMIN_PASSWORD) is not None, "(it still works on a developer's machine)")

# ---- headers and cookies
r = app.test_client().get("/login")
check(r.headers.get("X-Content-Type-Options") == "nosniff" and r.headers.get("X-Frame-Options") == "SAMEORIGIN", "security headers are set")
check("Access-Control-Allow-Origin" not in r.headers, "ordinary pages do not invite other origins")
check(app.test_client().get("/api/ext/version").headers.get("Access-Control-Allow-Origin") == "*", "the extension's routes still do")
lg = app.test_client().post("/login", data={"email": "rita-sec@example.invalid", "password": "Rec-Sec-1234"})
cookie = lg.headers.get("Set-Cookie", "")
check("HttpOnly" in cookie and "SameSite=Lax" in cookie, "the session cookie is HttpOnly and SameSite=Lax")
check(app.config["SESSION_COOKIE_SECURE"] is False and app_module.IS_PRODUCTION is False, "(Secure is on only in production)")
check(app.test_client().post("/api/outreach/parse-jd", json={"raw_jd_text": "x"}).status_code == 401, "reading a pasted requirement needs a login")
check(app.test_client().get("/dev-login").status_code == 404, "the developer login is off unless it is switched on")

if failures:
    print(f"FAILED ({len(failures)}):")
    for m in failures:
        print("  -", m)
    sys.exit(1)
print("OK - job privacy, sessions, cross-site requests, passwords, headers and cookies are locked down")
