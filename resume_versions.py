"""Saved, JD-tailored resume versions (table optimized_resumes) - one row per version the recruiter
chose to SAVE after reviewing / editing the optimizer's output. Nothing is saved automatically.

- File name: <ConsultantName>_<PrimarySkill>.docx (e.g. Koushik_Java_Full_Stack.docx); a name already
  used for that consultant gets _v2, _v3 ... - an existing version is never overwritten.
- Primary skill: the optimizer's strongest matched skill that the JD actually names; otherwise the
  first one it matched; otherwise the consultant's first listed primary skill; otherwise their title.
- The saved Word file keeps the original formatting whenever possible: the optimizer's in-place
  edited .docx when the recruiter didn't touch the text, the recruiter's line edits written into that
  same file paragraph by paragraph when the line count is unchanged, and only otherwise a clean Word
  file rebuilt from the text (the response says which).
"""
import base64
import io
import os
import re
from typing import Dict, List, Optional, Tuple

import docx_editor
import models

MAX_DOCX_BYTES = 5 * 1024 * 1024


def _clean(part: str) -> str:
    return re.sub(r"_+", "_", re.sub(r"[^A-Za-z0-9]+", "_", part or "")).strip("_")


_ROLE_WORD = r"(?:Engineer|Developer|Architect|Analyst|Administrator|Consultant|Scientist|Specialist|Manager|Lead|SRE|Tester|Designer)"
_ROLE_LINE_RE = re.compile(r"^(?:job\s*title|title|role|position|designation)?\s*[:\-]?\s*(.{3,70})$", re.I)
_LOOKING_RE = re.compile(r"(?:looking for|hiring(?:\s+for)?|seeking|need|requirement for|opening for)\s+(?:an?\s+|the\s+)?(?:(?:experienced|skilled|talented|strong|seasoned|motivated)\s+)*"
                         r"((?:[A-Z][\w/&+.#-]*\s+){0,4}" + _ROLE_WORD + r")\b")


# Vendor emails open with "We are hiring for ...", "Urgent requirement for ...", "Hiring: ..." - that lead-in
# is not the role and must never end up in the file name.
_LEAD_IN_RE = re.compile(
    r"^(?:(?:hi|hello|dear|greetings)\b[^,!:\n]*[,!:]\s*)?(?:(?:we|i)\s*(?:are|am|'re|'m)\s+)?(?:currently\s+|actively\s+)?"
    r"(?:(?:urgent(?:ly)?|immediate(?:ly)?|hot|new|direct\s+client)\s+)*"
    r"(?:(?:hiring|looking|seeking|searching|recruiting)(?:\s+(?:for|of))?\s*[:\-]?|"
    r"(?:requirements?|openings?|opportunity|vacancy|need|position|role)\s*(?:(?:for|of)\b|[:\-]))"
    r"\s*(?:an?\s+|the\s+)?(?:(?:experienced|skilled|talented|strong|seasoned|motivated)\s+)*", re.I)
_TAIL_RE = re.compile(r"\s*-\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s*,\s*[A-Z]{2}\b.*$|\s+(?:at|with|in|for|who|having|located|based)\s+.*$|\s*[,|(\[].*$"
                      r"|\s*-\s*(?:remote|hybrid|on-?site|onsite|contract|c2c|w2|full[- ]?time|part[- ]?time|\d.*)\b.*$", re.I)


_GENERIC_TITLES = {"requirement", "requirements", "job", "jobs", "role", "position", "opening", "openings", "this role", "untitled",
                   "hiring", "urgent", "urgent requirement", "job opening", "opportunity", "resume", "profile"}


def clean_role(text: str) -> str:
    """'We are hiring for AI Consultant at NTT DATA, Bangalore' -> 'AI Consultant'. '' when nothing role-like is left."""
    role = re.sub(r"^(?:(?:re|fw|fwd)\s*:\s*)+", "", " ".join(str(text or "").split()), flags=re.I)
    prev = None
    while prev != role:                           # "Hi Team, Urgent requirement for ..." - strip every lead-in
        prev = role
        role = _LEAD_IN_RE.sub("", role, count=1).strip()
    role = re.sub(r"^(?:job\s*title|title|role|position|designation)\s*[:\-]\s*", "", role, flags=re.I)
    role = _TAIL_RE.sub("", role).strip(" -|,.:")
    words = role.split()
    if not words or len(words) > 8 or not re.search(r"[A-Za-z]", role) or role.lower() in _GENERIC_TITLES:
        return ""
    return " ".join(words[:6])


def jd_role(jd_text: str) -> str:
    """The role the JD hires for ('DevOps Engineer'), from its title line or 'looking for an experienced X'."""
    lines = [l.strip() for l in (jd_text or "").splitlines() if l.strip()][:6]
    for line in lines:
        # job-board headers run on: "DevOps Engineer DEPARTMENTDevelopment EMPLOYMENT TYPEFull Time ..." (labels in capitals)
        line = re.split(r"\s+(?:DEPARTMENT|LOCATION|EMPLOYMENT|EXPERIENCE|SALARY|JOB TYPE)", line)[0].strip()
        m = _ROLE_LINE_RE.match(line)
        if m and re.search(r"\b" + _ROLE_WORD + r"\b", m.group(1)) and not line.endswith((".", ":")) and len(m.group(1).split()) <= 12:
            role = clean_role(m.group(1))
            if role and re.search(r"\b" + _ROLE_WORD + r"\b", role):
                return role
    m = _LOOKING_RE.search(jd_text or "")
    return clean_role(m.group(1)) if m else ""


def primary_skill(result: Dict, cand: Optional[Dict], jd_text: str, job_title: str = "") -> str:
    """The label in the saved file's name: the job's role (its title when known, else read from the JD) + the
    matched skill the JD mentions most ('DevOps Engineer Terraform'), else that skill alone, else the consultant's
    main skill."""
    matched = [s for s in (result or {}).get("mandatory_matched_skills") or [] if str(s).strip()]
    jd = (jd_text or "").lower()
    in_jd = [s for s in matched if str(s).strip().lower() in jd]
    # the skill the JD talks about most (not just the first one listed)
    in_jd.sort(key=lambda s: -jd.count(str(s).strip().lower()))
    title = clean_role(job_title)
    if title:
        return title                               # the job's own title is the clearest name ('AI Consultant Insurance')
    role = jd_role(jd_text)
    if role:
        top = next((str(s).strip() for s in in_jd if str(s).strip().lower() not in role.lower()), "")
        return f"{role} {top}".strip()
    if in_jd:
        return str(in_jd[0]).strip()
    if matched:
        return str(matched[0]).strip()
    skills = [s.strip() for s in str((cand or {}).get("primary_skills") or "").split(",") if s.strip()]
    if skills:
        return skills[0]
    return str((cand or {}).get("title") or "Resume").strip()


def make_filename(consultant_name: str, skill: str, taken: List[str], extension: str = ".docx") -> str:
    """<Name>_<Skill>.docx, with _v2/_v3... when that name is already used for this consultant."""
    name = _clean(consultant_name) or "Consultant"
    sk = _clean(skill)[:40].strip("_") or "Resume"
    base = f"{name}_{sk}"
    used = {t.lower() for t in taken or []}
    candidate, n = f"{base}{extension}", 1
    while candidate.lower() in used:
        n += 1
        candidate = f"{base}_v{n}{extension}"
    return candidate


def send_name(consultant_name: str, filename: str = "") -> str:
    """The name a resume file goes OUT with (email attachment, download, job-site upload): <First>_<Last>_Resume.docx.
    Inside Job Hunt a tailored version keeps its job in the name, so the recruiter can tell versions apart; a client
    or employer only ever sees the plain name - never the job title, "_v2" or "Optimized"."""
    ext = os.path.splitext(filename or "")[1].lower()
    ext = ext if ext in (".docx", ".pdf", ".doc") else ".docx"
    return f"{_clean(consultant_name) or 'Consultant'}_Resume{ext}"


def _norm_lines(text: str) -> List[str]:
    return [re.sub(r"\s+", " ", l).strip() for l in (text or "").replace("\r\n", "\n").split("\n") if l.strip()]


def build_final_docx(ai_docx: Optional[bytes], ai_text: str, edited_text: str, consultant_name: str) -> Tuple[bytes, bool, str]:
    """(docx bytes, formatting_kept, note) for what the recruiter approved."""
    edited = _norm_lines(edited_text)
    if ai_docx:
        if edited == _norm_lines(ai_text):
            return ai_docx, True, ""
        document, paragraphs = docx_editor.load_paragraphs(ai_docx)
        if all("\n" not in p["text"] for p in paragraphs) and len(paragraphs) == len(edited):
            changed = [(p, new) for p, new in zip(paragraphs, edited) if re.sub(r"\s+", " ", p["text"]).strip() != new]
            if not any(p["locked"] for p, _ in changed):
                for p, new in changed:
                    docx_editor._replace_text(p["paragraph"], new)
                out = io.BytesIO()
                document.save(out)
                return out.getvalue(), True, ""
        note = ("Your edits added or removed lines (or changed a linked line), so the saved Word file was rebuilt from the text - "
                "check its formatting before sending.")
    else:
        note = "This resume had no original Word file, so the saved file is a clean Word document built from the text."
    import resume_bot
    return resume_bot.create_docx_resume(edited_text, consultant_name).getvalue(), False, note


# ---------------------------------------------------------------- storage

def taken_names(candidate_id: int) -> List[str]:
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT filename FROM optimized_resumes WHERE candidate_id = ?", (candidate_id,))
        return [r[0] for r in cur.fetchall()]
    finally:
        conn.close()


def save(candidate_id: int, job_id: Optional[int], filename: str, data: bytes, skill: str, jd_cloud: str,
         jd_excerpt: str, user_id: int) -> int:
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute("""INSERT INTO optimized_resumes (candidate_id, job_id, filename, data, primary_skill, jd_cloud, jd_excerpt, created_by)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (candidate_id, job_id, filename, bytes(data), skill[:120], (jd_cloud or "")[:20], (jd_excerpt or "")[:300], user_id))
        new_id = cur.lastrowid
        conn.commit()
        if not new_id:
            cur.execute("SELECT MAX(id) FROM optimized_resumes WHERE candidate_id = ?", (candidate_id,))
            new_id = cur.fetchone()[0]
        return int(new_id)
    finally:
        conn.close()


def get(version_id: int) -> Optional[Dict]:
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT * FROM optimized_resumes WHERE id = ?", (version_id,))
        r = cur.fetchone()
        if not r:
            return None
        r = dict(r)
        r["data"] = bytes(r["data"]) if r.get("data") is not None else b""
        return r
    finally:
        conn.close()


def list_for(candidate_id: int) -> List[Dict]:
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute("""SELECT id, candidate_id, job_id, filename, primary_skill, jd_cloud, jd_excerpt, created_by, created_at
                       FROM optimized_resumes WHERE candidate_id = ? ORDER BY id DESC""", (candidate_id,))
        return [{**dict(r), "created_at": str(r["created_at"])[:19]} for r in cur.fetchall()]
    finally:
        conn.close()


# A version is "for this job" when it was saved against the job itself, the same posting link, or the same title +
# company - one job seen twice (the extension saved the LinkedIn / Indeed page, Job Hunt found it on another portal).
_SAME_JOB = """SELECT r.id FROM optimized_resumes r JOIN jobs j ON j.id = r.job_id, jobs t
               WHERE r.candidate_id = ? AND t.id = ?
                 AND (r.job_id = t.id OR (j.url <> '' AND j.url = t.url)
                      OR (LOWER(TRIM(j.title)) = LOWER(TRIM(t.title)) AND LOWER(TRIM(j.company)) = LOWER(TRIM(t.company))
                          AND TRIM(j.company) <> '' AND j.company <> '(company not shown)'))"""


_CO_SUFFIX = {"inc", "llc", "ltd", "limited", "corp", "corporation", "co", "company", "pvt", "private", "plc", "gmbh", "the",
              "technologies", "technology", "software", "solutions", "systems", "services", "group", "holdings", "global", "international"}


def _norm_company(c: str) -> str:
    words = [w for w in re.sub(r"[^a-z0-9 ]+", " ", (c or "").lower()).split() if w not in _CO_SUFFIX]
    return " ".join(words)


def _norm_title(t: str) -> str:
    t = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", (t or "").lower())                         # "(Contract)", "[Remote]"
    t = re.split(r"\s[-–—|]\s", t)[0]                                                     # "Analyst - Remote"
    return " ".join(re.sub(r"[^a-z0-9+#]+", " ", t).split())


def same_job(a: Dict, b: Dict) -> bool:
    """The same posting worded a little differently on two sites: "Check Point Software" ~ "Check Point Software
    Technologies Ltd.", "Security Analyst - Remote" ~ "Security Analyst (Contract)". Both need a company and a title."""
    ca, cb = _norm_company(a.get("company") or ""), _norm_company(b.get("company") or "")
    ta, tb = _norm_title(a.get("title") or ""), _norm_title(b.get("title") or "")
    return bool(ca and cb and ta and tb and ta == tb and (ca == cb or ca.startswith(cb + " ") or cb.startswith(ca + " ")))


def ids_for_job(candidate_id: int, job_id: int) -> List[int]:
    """This consultant's versions tailored for this job (or the same job on another portal), newest first."""
    conn = models.get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute(_SAME_JOB + " ORDER BY r.id DESC", (candidate_id, job_id))
        ids = [r[0] for r in cur.fetchall()]
        # the same job with its company / title worded differently (the company's site vs the portal)
        cur.execute("SELECT title, company FROM jobs WHERE id = ?", (job_id,))
        t = cur.fetchone()
        if t:
            target = {"title": t["title"], "company": t["company"]}
            cur.execute("""SELECT r.id AS id, j.title AS title, j.company AS company FROM optimized_resumes r JOIN jobs j ON j.id = r.job_id
                           WHERE r.candidate_id = ? ORDER BY r.id DESC""", (candidate_id,))
            for r in cur.fetchall():
                if r["id"] not in ids and same_job(target, {"title": r["title"], "company": r["company"]}):
                    ids.append(r["id"])
            ids.sort(reverse=True)
        return ids
    finally:
        conn.close()


def latest_for_job(candidate_id: int, job_id: int) -> Optional[Dict]:
    ids = ids_for_job(candidate_id, job_id)
    return get(ids[0]) if ids else None


def decode_docx(b64: str) -> Optional[bytes]:
    if not b64:
        return None
    try:
        data = base64.b64decode(b64, validate=True)
    except Exception:
        return None
    return data if 0 < len(data) <= MAX_DOCX_BYTES and data[:2] == b"PK" else None
