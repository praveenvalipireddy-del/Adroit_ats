"""Company career sites, space savers for the free database (career_boards.py):
1. boards in TECH_ONLY (big non-IT employers) keep only technology roles; other boards keep every role;
2. company-site jobs are kept KEEP_DAYS (21) days, except ones an application uses;
3. the starter list has no duplicate boards, every board has a company name and a careers link.
No network: http_json is a stub. Run: python test_career_tech_only.py
"""
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone

tmp_dir = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(tmp_dir, "test_tech_only.db")
os.environ["DATABASE_URL"] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config  # noqa: E402

config.DB_PATH = os.environ["DB_PATH"]
import career_boards as cb  # noqa: E402
import models  # noqa: E402

failures = []


def check(ok, msg):
    if not ok:
        failures.append(msg)


NOW = datetime.now(timezone.utc)
TITLES = ["Senior Java Developer", "Store Team Member", "Data Engineer", "Registered Nurse", "Salesforce Administrator",
          "Truck Driver", "IT Support Specialist", "Branch Manager"]


def stub(url, body=None):
    if url.endswith("/jobs") and body is None:            # Greenhouse list
        return {"jobs": [{"id": i + 1, "title": t, "location": {"name": "Austin, TX"},
                          "first_published": (NOW - timedelta(days=1)).isoformat(), "absolute_url": f"https://x/{i + 1}"}
                         for i, t in enumerate(TITLES)]}
    return {"content": "<p>Role details</p>"}               # Greenhouse job detail


cb.http_json = stub
everything = cb.fetch_board("greenhouse", "fixtureco", "Fixture Co", now=NOW)
check(len(everything) == len(TITLES), f"a normal board keeps every role: {len(everything)}")
cb.TECH_ONLY.add(("greenhouse", "fixtureco"))
tech = sorted(j["title"] for j in cb.fetch_board("greenhouse", "fixtureco", "Fixture Co", now=NOW))
check(tech == sorted(["Senior Java Developer", "Data Engineer", "Salesforce Administrator", "IT Support Specialist"]),
      f"a tech-only board keeps technology roles: {tech}")
cb.TECH_ONLY.discard(("greenhouse", "fixtureco"))
for t in ("Business Analyst", "DevOps Engineer", "ServiceNow Developer", ".NET Developer", "Cloud Architect", "QA Tester"):
    check(cb.is_tech_title(t), f"tech title: {t}")
for t in ("Cashier", "Pharmacist", "Warehouse Associate", "Teller", "Customer Service Representative",
          "Service Tech/Mechanic", "Pharmacy Tech", "Digital Marketing Coordinator"):
    check(not cb.is_tech_title(t), f"not a tech title: {t}")
for ats, slug in cb.TECH_ONLY:
    check((ats, slug) in {(a, s) for a, s, _ in cb.SEED}, f"tech-only board is in the starter list: {ats}/{slug}")

# ---- 2. 21-day retention
check(cb.KEEP_DAYS == 21, f"KEEP_DAYS: {cb.KEEP_DAYS}")
models.init_db()
conn = models.get_db_connection()
cur = conn.cursor()


def add_job(url, days_old):
    cur.execute("""INSERT INTO jobs (title, company, location, source, url, description, country, status, scraped_at)
                   VALUES ('Dev', 'Fixture Co', 'Austin, TX', 'Company site (Greenhouse)', ?, 'x', 'United States', 'Open', ?)""",
                (url, (NOW - timedelta(days=days_old)).strftime("%Y-%m-%d %H:%M:%S")))
    conn.commit()


add_job("https://x/fresh", 10)
add_job("https://x/old", 25)
check(cb.prune_old(conn, now=NOW) == 1, "a 25-day-old company-site job is removed, a 10-day-old one kept")
cur.execute("SELECT url FROM jobs WHERE source LIKE ?", ("Company site%",))
check([r["url"] if hasattr(r, "keys") else r[0] for r in cur.fetchall()] == ["https://x/fresh"], "only the fresh job is left")
conn.close()

# ---- 3. starter list sanity
keys = [(a, s.lower()) for a, s, _ in cb.SEED]
dupes = sorted({k for k in keys if keys.count(k) > 1})
check(not dupes, f"no duplicate boards: {dupes}")
for a, s, c in cb.SEED:
    check(a in cb.PORTAL_NAMES and c and cb._careers_url(a, s).startswith("https://"), f"board ok: {a}/{s}/{c}")

if failures:
    print(f"FAIL: {len(failures)} check(s) failed:")
    for f_ in failures:
        print("  -", f_)
    sys.exit(1)
print("PASS: career sites - tech-only boards keep technology roles, 21-day retention, clean starter list.")
