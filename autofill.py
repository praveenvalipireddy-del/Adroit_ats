"""Job Hunt Autofill - the server side of the Chrome extension (chrome_extension/).

The extension's side panel reads the job on a careers page (Greenhouse, Lever, Keka, Workday ...),
fills the application form with the chosen consultant's details, attaches their resume and asks the
AI only for the questions that aren't standard. It never clicks Submit - the recruiter does.

- AUTOFILL_FIELDS: the "Autofill answers" a recruiter fills once per consultant (stored as JSON in
  candidates.autofill_answers). Unknown keys are dropped; values are clipped.
- Connection key: the extension can't use the browser login cookie, so the recruiter copies a key from
  Job Hunt into the extension. It is signed with the app secret, expires after 90 days, and stops
  working when the user's password changes (part of the password hash is inside the signature).
- profile(): everything the form filler needs - the consultant's record + their autofill answers,
  with names split and nothing invented (an empty answer stays empty and the field is left for you).
- answer_questions(): the AI writes answers for the non-standard questions, from the consultant's
  resume and answers only; anything it can't support from them is returned empty, never made up.
"""
import hashlib
import json
import re
from typing import Dict, List, Optional
from urllib.parse import urlparse

from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

KEY_SALT = "jobhunt-autofill-extension"
KEY_MAX_AGE = 90 * 24 * 3600

# key -> (label shown in Job Hunt, max length). Order = the order of the form in Job Hunt.
AUTOFILL_FIELDS = {
    "linkedin_url": ("LinkedIn profile URL", 300),
    "portfolio_url": ("GitHub / portfolio / website", 300),
    "address_line": ("Street address", 200),
    "city": ("City", 100),
    "state": ("State / province", 100),
    "postal_code": ("ZIP / postal code", 20),
    "current_company": ("Current / last employer", 150),
    "work_authorized": ("Authorized to work in the home country? (Yes / No)", 10),
    "needs_sponsorship": ("Will need visa sponsorship in the home country? (Yes / No)", 10),
    # work authorization per country (the extension answers with the job's country's row; empty = left for the person)
    "work_authorized_us": ("United States: authorized to work? (Yes / No)", 10),
    "needs_sponsorship_us": ("United States: will need sponsorship? (Yes / No)", 10),
    "work_authorized_ca": ("Canada: authorized to work? (Yes / No)", 10),
    "needs_sponsorship_ca": ("Canada: will need sponsorship? (Yes / No)", 10),
    "work_authorized_in": ("India: authorized to work? (Yes / No)", 10),
    "needs_sponsorship_in": ("India: will need sponsorship? (Yes / No)", 10),
    "willing_to_relocate": ("Willing to relocate? (Yes / No)", 10),
    "notice_period": ("Notice period / earliest start", 100),
    "current_ctc": ("Current CTC / salary", 100),
    "expected_salary": ("Expected CTC / salary / rate (if different from the target rate)", 100),
    "f2f_ready": ("Ready for a face-to-face (F2F) interview? (Yes / No)", 10),
    "highest_degree": ("Highest degree (e.g. Master's)", 100),
    "field_of_study": ("Field of study", 150),
    "university": ("University / college", 200),
    "graduation_year": ("Graduation year", 10),
    "how_heard": ("How did you hear about us? (e.g. LinkedIn)", 100),
    "gender": ("Gender (voluntary - blank = 'Decline to self-identify')", 60),
    "race": ("Race / ethnicity (voluntary)", 100),
    "veteran": ("Veteran status (voluntary)", 100),
    "disability": ("Disability status (voluntary)", 100),
    "notes_for_ai": ("Anything else the AI may use for questions (facts only)", 1500),
}
AUTH_COUNTRIES = {"United States": "us", "Canada": "ca", "India": "in"}
YES_NO_KEYS = ("work_authorized", "needs_sponsorship", "willing_to_relocate", "f2f_ready") + tuple(
    f"{k}_{c}" for c in AUTH_COUNTRIES.values() for k in ("work_authorized", "needs_sponsorship"))
# questions about work authorization / sponsorship: answered only from the profile's table, never by the AI or a
# saved answer (a wrong "Yes" there is a false statement on an application)
AUTH_QUESTION = re.compile(r"authori[sz]ed to work|legally (authori[sz]ed|eligible|permitted|able) to work|eligible to work|right to work|"
                           r"work authori[sz]ation|sponsor|work permit|visa status|immigration status", re.I)


def home_country(cand: Dict) -> str:
    c = (cand.get("country") or "").strip().lower()
    return "India" if c == "india" else "Canada" if c == "canada" else "United States"


def work_auth(cand: Dict, answers: Dict[str, str]) -> Dict[str, Dict[str, str]]:
    """{country: {"authorized", "sponsorship"}} - the country's own answer, else (home country only) the old single answer."""
    home = home_country(cand)
    out = {}
    for name, code in AUTH_COUNTRIES.items():
        own_a, own_s = answers.get(f"work_authorized_{code}", ""), answers.get(f"needs_sponsorship_{code}", "")
        out[name] = {"authorized": own_a or (answers.get("work_authorized", "") if name == home else ""),
                     "sponsorship": own_s or (answers.get("needs_sponsorship", "") if name == home else "")}
    return out


def mirror_home(answers: Dict[str, str], country: str) -> Dict[str, str]:
    """The home country's row also fills the old single answers (an older extension reads only those)."""
    code = AUTH_COUNTRIES[home_country({"country": country})]
    out = dict(answers)
    for k in ("work_authorized", "needs_sponsorship"):
        if out.get(f"{k}_{code}"):
            out[k] = out[f"{k}_{code}"]
    return out
DECLINE = "Decline to self-identify"


def clean_answers(raw) -> Dict[str, str]:
    """Only known keys, as clipped strings; Yes/No questions normalised to 'Yes' / 'No' / ''."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw or "{}")
        except ValueError:
            raw = {}
    if not isinstance(raw, dict):
        return {}
    out = {}
    for key, (_label, limit) in AUTOFILL_FIELDS.items():
        val = re.sub(r"[ \t]+", " ", str(raw.get(key) or "")).strip()[:limit]
        if key in YES_NO_KEYS and val:
            low = val.lower()
            val = "Yes" if low in ("y", "yes", "true", "1") else "No" if low in ("n", "no", "false", "0") else ""
        if val:
            out[key] = val
    return out


def load_answers(cand: Dict) -> Dict[str, str]:
    return clean_answers((cand or {}).get("autofill_answers") or "{}")


# ---- connection key

def _pw_fingerprint(password_hash: str) -> str:
    return hashlib.sha256((password_hash or "").encode()).hexdigest()[:12]


def make_key(secret: str, user_id: int, password_hash: str) -> str:
    return URLSafeTimedSerializer(secret, salt=KEY_SALT).dumps({"u": int(user_id), "p": _pw_fingerprint(password_hash)})


def read_key(secret: str, key: str) -> Optional[Dict]:
    """{'u': user_id, 'p': fingerprint} for a valid, unexpired key, else None."""
    try:
        data = URLSafeTimedSerializer(secret, salt=KEY_SALT).loads((key or "").strip(), max_age=KEY_MAX_AGE)
    except (BadSignature, SignatureExpired):
        return None
    return data if isinstance(data, dict) and isinstance(data.get("u"), int) else None


def key_matches_password(data: Dict, password_hash: str) -> bool:
    return bool(data) and data.get("p") == _pw_fingerprint(password_hash)


# ---- the consultant's details for the form

def split_name(name: str):
    parts = [p for p in re.split(r"\s+", (name or "").strip()) if p]
    if not parts:
        return "", ""
    if len(parts) == 1:
        return parts[0], ""
    return " ".join(parts[:-1]), parts[-1]


DIAL_CODES = {"united states": "+1", "usa": "+1", "us": "+1", "canada": "+1", "india": "+91"}
# Words people type as labels into Location ("City, Scarborough, Ontario. Province,") - never a city name.
_LABEL_WORDS = re.compile(r"^(city|town|state|province|location|address|country|zip|postal|pin)(?![a-z])", re.I)
# Missing ones are listed in the extension, so a form's question isn't silently left empty.
WANTED = ("linkedin_url", "work_authorized", "needs_sponsorship", "notice_period",
          "address_line", "city", "state", "postal_code", "current_company")


def city_from_location(loc: str) -> str:
    """'Dallas, TX' -> 'Dallas'. Empty when the first part is a label word or holds digits (a street / postcode):
    a wrong city on a form is worse than an empty one."""
    first = re.split(r"[,(]", loc or "")[0].strip()
    if not first or _LABEL_WORDS.match(first) or re.search(r"\d", first) or len(first) > 40:
        return ""
    return first


def missing(cand: Dict) -> List[str]:
    a = load_answers(cand)
    home = work_auth(cand, a)[home_country(cand)]
    have = dict(a, city=a.get("city") or city_from_location(cand.get("location") or ""),
                work_authorized=home["authorized"], needs_sponsorship=home["sponsorship"])
    return [AUTOFILL_FIELDS[k][0] for k in WANTED if not have.get(k)]


def profile(cand: Dict, resume_filename: str = "") -> Dict:
    """What the filler fills. Empty values are left out so the field stays empty (never invented)."""
    a = load_answers(cand)
    first, last = split_name(cand.get("name") or "")
    loc = (cand.get("location") or "").strip()
    city = a.get("city") or city_from_location(loc)
    country = (cand.get("country") or "").strip()
    p = {
        "full_name": (cand.get("name") or "").strip(),
        "first_name": first, "last_name": last,
        "email": (cand.get("email") or "").strip(),
        "phone": (cand.get("phone") or "").strip(),
        "title": (cand.get("title") or "").strip(),
        "location": loc,
        "city": city,
        "country": country,
        "phone_country": country,                                  # a phone-code list: "Canada (+1)" is picked by the country
        "phone_dial": DIAL_CODES.get(country.lower(), ""),       # a typed country code: +1 / +91
        "phone_type": "Mobile" if (cand.get("phone") or "").strip() else "",   # Workday's "Phone Device Type"
        "years_experience": str(cand.get("experience_years") or "").strip(),
        "visa_status": (cand.get("visa_status") or "").strip(),
        "expected_salary": a.get("expected_salary") or (cand.get("target_rate") or "").strip(),
        "skills": (cand.get("primary_skills") or "").strip(),
    }
    for k, v in a.items():
        if k not in ("city", "expected_salary", "notes_for_ai"):
            p[k] = v
    for k in ("gender", "race", "veteran", "disability"):
        p.setdefault(k, DECLINE)
    out = {k: v for k, v in p.items() if v}
    home = home_country(cand)
    table = work_auth(cand, a)
    out["home_country"] = home
    out["work_auth"] = table
    for k in [k for k in out if k.startswith(("work_authorized_", "needs_sponsorship_"))]:
        del out[k]
    # the home row stands in for the old single answers (shown in the panel; an older extension fills them)
    out.pop("work_authorized", None)
    out.pop("needs_sponsorship", None)
    if table[home]["authorized"]:
        out["work_authorized"] = table[home]["authorized"]
    if table[home]["sponsorship"]:
        out["needs_sponsorship"] = table[home]["sponsorship"]
    out["resume_filename"] = resume_filename or ""
    return out


# ---- the job read from the page

_BOARD_SUFFIX = re.compile(r"^(indeed|linkedin|glassdoor|naukri|foundit|monster|dice|ziprecruiter|simplyhired|shine|timesjobs)\b|[a-z0-9-]+\.(com|co\.in|in|co|org|io)$", re.I)


def clean_title(title: str) -> str:
    """"AI GENERALIST - Delhi - Indeed.com" is a job board's page title: the job is AI GENERALIST (it names the resume file)."""
    text = re.sub(r"\s*-\s*job post$", "", re.sub(r"\s+", " ", str(title or "")).strip(), flags=re.I)
    parts = re.split(r"\s+[|–—-]\s+", text)
    return parts[0] if len(parts) > 1 and _BOARD_SUFFIX.search(parts[-1]) else text


def clean_job(job: Dict) -> Dict:
    job = job if isinstance(job, dict) else {}
    url = str(job.get("url") or "").strip()[:1000]
    if url and not re.match(r"^https?://", url):
        url = ""
    return {
        "title": clean_title(job.get("title"))[:200],
        "company": re.sub(r"\s+", " ", str(job.get("company") or "")).strip()[:200],
        "location": re.sub(r"\s+", " ", str(job.get("location") or "")).strip()[:200],
        "url": url,
        "description": str(job.get("description") or "").strip()[:20000],
    }


PORTALS = (("greenhouse.io", "Greenhouse"), ("lever.co", "Lever"), ("ashbyhq.com", "Ashby"), ("myworkdayjobs.com", "Workday"),
           ("keka.com", "Keka"), ("darwinbox", "Darwinbox"), ("bamboohr.com", "BambooHR"), ("smartrecruiters.com", "SmartRecruiters"),
           ("workable.com", "Workable"), ("zohorecruit", "Zoho Recruit"), ("freshteam.com", "Freshteam"), ("icims.com", "iCIMS"),
           ("dice.com", "Dice"), ("linkedin.com", "LinkedIn"), ("indeed.com", "Indeed"), ("naukri.com", "Naukri"))


def source_for(url: str) -> str:
    host = (urlparse(url or "").hostname or "").lower()
    for needle, name in PORTALS:
        if needle in host:
            return name if name in ("Dice", "LinkedIn", "Indeed", "Naukri") else f"Company site ({name})"
    return "Company site"


# ---- AI answers for the non-standard questions

ANSWER_SYSTEM = """You fill job application questions for a staffing recruiter, on behalf of the consultant described below.
Answer ONLY from the consultant's resume, profile and notes. Never invent employers, dates, numbers, degrees, certifications, clearances or links.
If a question can't be answered from them (or asks for a personal opinion you can't know), return an empty string for it - the recruiter will answer it.
Keep answers short and professional: one line for short fields; 2-5 sentences for open questions like "why are you interested"; first person, as the consultant.
For questions with options, return exactly one of the given options (copy its text), or "" if none is supported.
Return JSON only: {"answers": {"<question id>": "<answer>"}}"""


def answer_prompt(cand: Dict, job: Dict, questions: List[Dict]) -> str:
    a = load_answers(cand)
    facts = [f"Name: {cand.get('name') or ''}", f"Title: {cand.get('title') or ''}", f"Experience: {cand.get('experience_years') or ''} years",
             f"Location: {cand.get('location') or ''}", f"Work authorization / visa: {cand.get('visa_status') or ''}",
             f"Target rate / salary: {a.get('expected_salary') or cand.get('target_rate') or ''}", f"Skills: {cand.get('primary_skills') or ''}"]
    for k, v in a.items():
        facts.append(f"{AUTOFILL_FIELDS[k][0]}: {v}")
    qs = []
    for q in questions:
        line = f'- id "{q["id"]}": {q["label"]}'
        if q.get("options"):
            line += " | options: " + " / ".join(q["options"])
        qs.append(line)
    return (f"CONSULTANT PROFILE:\n" + "\n".join(facts) +
            f"\n\nRESUME:\n{(cand.get('resume_text') or '')[:12000]}\n\n"
            f"JOB: {job.get('title')} at {job.get('company')} ({job.get('location')})\n{(job.get('description') or '')[:6000]}\n\n"
            f"QUESTIONS:\n" + "\n".join(qs))


def clean_questions(raw) -> List[Dict]:
    out = []
    for q in (raw if isinstance(raw, list) else [])[:40]:
        if not isinstance(q, dict):
            continue
        qid = re.sub(r"[^A-Za-z0-9_-]", "", str(q.get("id") or ""))[:40]
        label = re.sub(r"\s+", " ", str(q.get("label") or "")).strip()[:400]
        if not qid or not label:
            continue
        opts = [re.sub(r"\s+", " ", str(o)).strip()[:150] for o in (q.get("options") or [])[:30] if str(o).strip()]
        out.append({"id": qid, "label": label, "options": opts})
    return out


def parse_answers(raw_text: str, questions: List[Dict]) -> Dict[str, str]:
    """Answers keyed by question id; an option answer must be one of the options (else dropped)."""
    try:
        m = re.search(r"\{.*\}", raw_text or "", re.S)
        data = json.loads(m.group(0)) if m else {}
    except ValueError:
        data = {}
    answers = data.get("answers") if isinstance(data, dict) else None
    if not isinstance(answers, dict):
        return {}
    by_id = {q["id"]: q for q in questions}
    out = {}
    for qid, val in answers.items():
        q = by_id.get(str(qid))
        val = str(val or "").strip()[:3000]
        if not q or not val:
            continue
        if q["options"]:
            match = next((o for o in q["options"] if o.lower() == val.lower()), None)
            if not match:
                continue
            val = match
        out[q["id"]] = val
    return out


# ---- answers a consultant already gave (kept on a form they applied with): reused for the same question, no AI.
# Stored in app_meta as "ext_answers:<candidate id>" -> {normalised question: {"q", "a", "at"}} (no schema change).
SAVED_MAX = 200


def norm_question(q: str) -> str:
    q = re.sub(r"\(required\)|\*", " ", str(q or "").lower())
    return " ".join(re.sub(r"[^a-z0-9+#]+", " ", q).split())[:300]


def load_saved(conn, candidate_id: int) -> Dict[str, Dict]:
    cur = conn.cursor()
    cur.execute("SELECT meta_value FROM app_meta WHERE meta_key = ?", (f"ext_answers:{int(candidate_id)}",))
    row = cur.fetchone()
    try:
        data = json.loads(row[0]) if row and row[0] else {}
    except ValueError:
        data = {}
    return data if isinstance(data, dict) else {}


def save_answers(conn, candidate_id: int, items) -> int:
    """Keep the answers that went on a form (what the person left there, edits included). Newest wins."""
    from datetime import datetime, timezone
    data = load_saved(conn, candidate_id)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    n = 0
    for it in (items if isinstance(items, list) else [])[:60]:
        if not isinstance(it, dict):
            continue
        q = re.sub(r"\s+", " ", str(it.get("question") or "")).strip()[:400]
        a = str(it.get("answer") or "").strip()[:3000]
        key = norm_question(q)
        if len(key) < 4 or not a or AUTH_QUESTION.search(q):
            continue
        data[key] = {"q": q, "a": a, "at": now}
        n += 1
    if len(data) > SAVED_MAX:            # the oldest go first
        for k in sorted(data, key=lambda k: data[k].get("at") or "")[:len(data) - SAVED_MAX]:
            del data[k]
    key = f"ext_answers:{int(candidate_id)}"
    cur = conn.cursor()
    cur.execute("SELECT meta_value FROM app_meta WHERE meta_key = ?", (key,))
    if cur.fetchone():
        cur.execute("UPDATE app_meta SET meta_value = ? WHERE meta_key = ?", (json.dumps(data), key))
    else:
        cur.execute("INSERT INTO app_meta (meta_key, meta_value) VALUES (?, ?)", (key, json.dumps(data)))
    conn.commit()
    return n


def reuse_saved(saved: Dict[str, Dict], questions: List[Dict]):
    """(answers for questions answered before, the questions still to ask). A saved answer to a choice question is
    used only when it is still one of the options."""
    answers, rest = {}, []
    for q in questions:
        if AUTH_QUESTION.search(q["label"]):
            continue                      # work authorization: from the profile's table only
        hit = saved.get(norm_question(q["label"]))
        val = (hit or {}).get("a") or ""
        if val and q["options"]:
            val = next((o for o in q["options"] if o.lower() == val.lower()), "")
        if val:
            answers[q["id"]] = val
        else:
            rest.append(q)
    return answers, rest


# ---- quick match (free, no AI): how much of the job's wording the consultant's skills cover

def keyword_match(cand: Dict, job: Dict) -> Dict:
    skills = [s.strip() for s in re.split(r"[,;/\n|]", cand.get("primary_skills") or "") if s.strip()]
    text = " ".join([job.get("title") or "", job.get("description") or ""]).lower()
    if not skills or not text.strip():
        return {"score": None, "matched": [], "missing": [], "note": "Add the consultant's skills and open a job page to see a match."}
    matched = [s for s in skills if re.search(r"(?<![a-z0-9])" + re.escape(s.lower()) + r"(?![a-z0-9])", text)]
    score = round(100 * len(matched) / len(skills))
    return {"score": score, "matched": matched[:15], "missing": [s for s in skills if s not in matched][:8], "method": "keywords",
            "note": f"{len(matched)} of {len(skills)} of the consultant's skills appear in this job."}


def match_from_analysis(res: Dict) -> Optional[Dict]:
    """The panel's match card from resume_bot.analyze_for_review (the same analysis Tailor uses)."""
    try:
        score = max(0, min(100, int(round(float(res.get("initial_match_percentage"))))))
    except (TypeError, ValueError):
        return None
    matched, missing = res.get("mandatory_matched_skills") or [], res.get("mandatory_missing_skills") or []
    return {"score": score, "matched": matched[:8], "missing": missing[:8], "method": "ai", "review": res.get("review"),
            "note": f"{len(matched)} must-have skill{'' if len(matched) == 1 else 's'} shown, {len(missing)} missing."}
