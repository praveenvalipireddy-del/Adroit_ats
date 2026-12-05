"""Welcome steps: read a new person's resume into the few profile fields the job search and Autofill need.

The AI (the same chain the Resume Optimizer uses) returns the fields as JSON; only values that are really in the
resume are kept (a job title or city the AI made up is dropped), and the person checks everything on the next screen.
With no AI available the fields we can find without one (phone, skills) are returned and the rest stay empty -
never a guessed value.
"""
import logging
import re

import resume_bot

logger = logging.getLogger(__name__)
MAX_RESUME_CHARS = 14000
FIELDS = ("title", "location", "experience_years", "phone", "primary_skills", "resume_summary")

_SYSTEM = (
    "You read one resume and return ONLY a JSON object with these keys: "
    '"title" (the person\'s current or most recent job title, as written in the resume), '
    '"location" (the city and state/country where they live, as written; "" if the resume does not say), '
    '"experience_years" (whole years of professional work, counted from the dated jobs; null if it cannot be worked out), '
    '"phone" (as written; "" if none), '
    '"skills" (up to 20 skills, tools or technologies named in the resume, most important first), '
    '"summary" (2 sentences, under 60 words, describing the person using only facts in the resume). '
    "Never invent anything: every value must come from the resume text. Use \"\" or null when the resume does not say."
)

_PHONE_RE = re.compile(r"(?<!\d)(\+?\d[\d\s().-]{8,16}\d)(?!\d)")


def _norm(text) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).strip()


def _in_resume(value, resume_norm) -> bool:
    v = _norm(value)
    return bool(v) and v in resume_norm


def _phone(text) -> str:
    for m in _PHONE_RE.finditer(text or ""):
        digits = re.sub(r"\D", "", m.group(1))
        if 10 <= len(digits) <= 13:
            return m.group(1).strip()
    return ""


def fallback(resume_text: str) -> dict:
    """What can be read without the AI."""
    skills = resume_bot.extract_skills_from_text(resume_text or "")[:20]
    return {"title": "", "location": "", "experience_years": None, "phone": _phone(resume_text),
            "primary_skills": ", ".join(skills), "resume_summary": ""}


def read(resume_text: str) -> dict:
    """{"fields": {...FIELDS}, "by_ai": bool}. Never raises."""
    text = (resume_text or "").strip()
    out = fallback(text)
    if not text or not resume_bot.ai_configured():
        return {"fields": out, "by_ai": False}
    try:
        raw, _model = resume_bot.generate_chat(_SYSTEM, "RESUME:\n" + text[:MAX_RESUME_CHARS], max_tokens=900)
        data = resume_bot._parse_json_object(raw) or {}
    except Exception as ex:                                   # AI down / quota: the person types the fields instead
        logger.warning("Welcome: resume could not be read by the AI (%s)", type(ex).__name__)
        return {"fields": out, "by_ai": False}
    if not isinstance(data, dict):
        return {"fields": out, "by_ai": False}
    resume_norm = _norm(text)
    title = str(data.get("title") or "").strip()[:150]
    if _in_resume(title, resume_norm):
        out["title"] = title
    location = str(data.get("location") or "").strip()[:120]
    if location and all(_in_resume(part, resume_norm) for part in re.split(r"[,/]", location) if part.strip()):
        out["location"] = location
    years = data.get("experience_years")
    if isinstance(years, (int, float)) and not isinstance(years, bool) and 0 <= years <= 60:
        out["experience_years"] = int(years)
    phone = str(data.get("phone") or "").strip()[:40]
    if phone and re.sub(r"\D", "", phone) and re.sub(r"\D", "", phone) in re.sub(r"\D", "", text):
        out["phone"] = phone
    skills = [str(s).strip() for s in (data.get("skills") or []) if isinstance(s, str) and _in_resume(s, resume_norm)][:20]
    if skills:
        out["primary_skills"] = ", ".join(dict.fromkeys(skills))
    summary = " ".join(str(data.get("summary") or "").split())[:600]
    if summary:
        out["resume_summary"] = summary
    return {"fields": out, "by_ai": True}
