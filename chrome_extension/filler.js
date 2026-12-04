// Job Hunt Autofill - runs inside the careers page (every frame). The side panel calls:
//   JH.readJob()            -> {url, title, company, location, description}
//   JH.fill(profile, resume) -> fills standard fields + attaches the resume; returns the questions it couldn't answer
//   JH.fillAnswers(answers)  -> fills the AI's answers ({question id: answer})
//   JH.clearMarks()
// It never submits the form. Filled fields get a green outline, AI answers amber, required fields left empty red.
(() => {
  if (window.JH && window.JH.version === 17) return;

  const GREEN = '#16a34a', AMBER = '#f59e0b', RED = '#dc2626';
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const textOf = (n) => (n ? norm(n.innerText || n.textContent) : '');
  // Some sites (LinkedIn's newer windows, web-component careers pages) put the form in an open shadow root:
  // field lookups search there too. rootOf(el) is the document or shadow root the element lives in.
  function deepAll(sel, root = document, out = []) {
    root.querySelectorAll(sel).forEach((e) => out.push(e));
    root.querySelectorAll('*').forEach((n) => { if (n.shadowRoot && n.id !== 'jobhunt-li-helper') deepAll(sel, n.shadowRoot, out); });
    return out;
  }
  const deepOne = (sel) => deepAll(sel)[0] || null;
  const rootOf = (el) => (el && el.getRootNode ? el.getRootNode() : document);
  const byId = (el, id) => { const r = rootOf(el); return (r.getElementById ? r.getElementById(id) : null) || document.getElementById(id); };
  const SKIP_TYPES = /^(hidden|submit|button|reset|image|password|search)$/i;

  // ---------------- reading the job
  const ATS = [
    [/(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/, (u) => u.pathname.split('/')[1]],
    [/jobs(?:\.eu)?\.lever\.co$/, (u) => u.pathname.split('/')[1]],
    [/jobs\.ashbyhq\.com$/, (u) => u.pathname.split('/')[1]],
    [/^([a-z0-9-]+)\.(keka\.com|bamboohr\.com|darwinbox\.in|darwinbox\.com|freshteam\.com|zohorecruit\.com|zohorecruit\.in|workable\.com|recruitee\.com)$/, (u, m) => m[1]],
    [/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/, (u, m) => m[1]],
    [/^apply\.workable\.com$/, (u) => u.pathname.split('/')[1]],
    [/^jobs\.smartrecruiters\.com$/, (u) => u.pathname.split('/')[1]],
  ];
  const titleCase = (s) => norm(String(s || '').replace(/[-_]+/g, ' ')).replace(/\b\w/g, (c) => c.toUpperCase());

  function companyFromUrl() {
    try {
      const u = new URL(location.href);
      for (const [re, get] of ATS) {
        const m = u.hostname.match(re);
        if (m) { const slug = get(u, m); if (slug) return titleCase(slug); }
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  const SECTION_HEADING = /^(work summary|summary|import (your )?profile|apply|application|my information|personal (info|information|details)|contact (info|information)|my experience|experience|education|review|voluntary disclosures?|self[- ]identify|questions|application questions|additional information|documents|attachments|sign in|create account)$/i;
  const APPLY_STEP_URL = /\/apply(\/|$|\?)|\/application(\/|$)|apply\/section|\/candidate\/|\/indeedapply\//i;

  // "AI GENERALIST - Delhi - Indeed.com" is the job board's page title: the job is AI GENERALIST.
  const JOB_BOARD = /^(indeed|linkedin|glassdoor|naukri|foundit|monster|dice|ziprecruiter|simplyhired|shine|timesjobs)\b|[a-z0-9-]+\.(com|co\.in|in|co|org|io)$/i;
  function cleanTitle(t) {
    const title = norm(t).replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*job post$/i, '');
    const parts = title.split(/\s+[|–—-]\s+/);
    return parts.length > 1 && JOB_BOARD.test(parts[parts.length - 1]) ? parts[0] : title;
  }
  const TITLE_ON_PAGE = '[data-testid="jobsearch-JobInfoHeader-title"], [data-testid="simpler-jobTitle"], .jobsearch-JobInfoHeader-title';
  const COMPANY_ON_PAGE = '[data-testid="inlineHeader-companyName"], [data-company-name="true"], [data-testid*="companyName" i], [class*="company-name" i], [class*="companyName" i]';
  const LOCATION_ON_PAGE = '[data-testid="inlineHeader-companyLocation"], [data-testid="job-location"]';

  function companyOnPage() {
    const el = document.querySelector(COMPANY_ON_PAGE);
    return el ? textOf(el.querySelector('a') || el).slice(0, 120) : '';
  }

  // LinkedIn job page: the top card's company, else the tab title ("Job | Company | LinkedIn"), else the first company link
  function linkedinCompany() {
    const el = document.querySelector('.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, .topcard__org-name-link');
    if (el && textOf(el)) return textOf(el).slice(0, 120);
    const parts = norm(document.title).split(' | ');
    if (parts.length >= 3 && /linkedin/i.test(parts[parts.length - 1])) return parts[parts.length - 2].slice(0, 120);
    const a = Array.from(document.querySelectorAll('main a[href*="/company/"]')).map(textOf).find((t) => t && t.length < 80);
    return a || '';
  }

  function postRole() {
    const box = document.querySelector('.feed-shared-update-v2__description, .update-components-text, [data-test-id="main-feed-activity-card__commentary"], article, main') || document.body;
    const text = (box.innerText || '').replace(/\r/g, '');
    const lines = text.split('\n').map((l) => norm(l.replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, ''))).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(position|role|job title|title|opening)\s*:\s*(.*)$/i);
      if (m) {
        const v = m[2] || lines[i + 1] || '';
        if (v && v.length < 90) return v;
      }
    }
    const head = lines.find((l) => /hiring|opening|looking for/i.test(l) && /\|/.test(l));
    if (head) {
      const part = head.split('|').map(norm).find((x) => x && !/hiring|opening|looking for|urgent|immediate|remote|hybrid|onsite|^(usa?|canada|india|ca|us)$/i.test(x));
      if (part && part.length < 90) return part;
    }
    const m2 = text.match(/hiring (?:an? |for (?:an? )?)?([A-Z][A-Za-z/&+ .-]{3,60}?)(?: in | for |\.|,|\n| -)/);
    return m2 ? norm(m2[1]) : '';
  }

  function readJob() {
    const job = { url: location.href, title: '', company: '', location: '', description: '' };
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const d = JSON.parse(s.textContent);
        const arr = Array.isArray(d) ? d : (d['@graph'] || [d]);
        const jp = arr.find((x) => x && (x['@type'] === 'JobPosting' || (Array.isArray(x['@type']) && x['@type'].includes('JobPosting'))));
        if (!jp) continue;
        job.posting = true;                              // the page publishes its own job posting
        job.title = norm(jp.title);
        const org = jp.hiringOrganization;
        job.company = norm(org && (org.name || (typeof org === 'string' ? org : '')));
        const loc = [].concat(jp.jobLocation || [])[0];
        const a = loc && loc.address;
        if (a) job.location = [a.addressLocality, a.addressRegion, a.addressCountry && (a.addressCountry.name || a.addressCountry)].filter((x) => typeof x === 'string' && x).join(', ');
        if (jp.description) { const t = document.createElement('div'); t.innerHTML = jp.description; job.description = (t.textContent || '').replace(/\n{3,}/g, '\n\n').trim(); }
        break;
      } catch (e) { /* not JSON */ }
    }
    const atsCompany = companyFromUrl();
    if (!job.company && /(^|\.)linkedin\.com$/.test(location.hostname)) job.company = linkedinCompany();
    if (!job.company) {
      const site = norm((document.querySelector('meta[property="og:site_name"]') || {}).content);
      job.company = atsCompany || companyOnPage() || (JOB_BOARD.test(site) ? '' : site);     // "Indeed" is the board, not the employer
    }
    if (!job.title) {
      // a heading like "Work Summary" / "Import your profile" on an application step is not the job title
      const cands = [textOf(document.querySelector(TITLE_ON_PAGE)), textOf(document.querySelector('h1')),
        norm((document.querySelector('meta[property="og:title"]') || {}).content), norm(document.title).split(/\s[|–-]\s/)[0]].map(cleanTitle);
      job.title = cands.find((t) => t && t.length > 2 && !SECTION_HEADING.test(t)) || '';
    }
    if (!job.location) job.location = textOf(document.querySelector(LOCATION_ON_PAGE)).slice(0, 120);
    if (!job.location) {
      const l = document.querySelector('[class*="location" i], [data-qa*="location" i], [data-automation-id*="location" i]');
      if (l) job.location = textOf(l).replace(/^(job )?location\s*:?\s*/i, '').slice(0, 120);
    }
    job.isApplyStep = APPLY_STEP_URL.test(location.pathname + location.hash);
    job.fields = formFieldCount();
    if (!job.description || job.description.length < 60) {
      const main = document.querySelector('main, [role="main"], #content, .content, article, #app_body') || document.body;
      job.description = (main.innerText || '').trim();
    }
    if (/(^|\.)linkedin\.com$/.test(location.hostname) && /^\/(feed\/update|posts)\//.test(location.pathname)) {
      job.title = postRole() || '';
      job.company = '';                                // a recruiter's post: the employer is usually not named
    }
    job.title = cleanTitle(job.title).slice(0, 200);
    job.description = job.description.slice(0, 20000);
    return job;
  }

  // ---------------- finding the form fields
  function isShown(el) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  }

  // Site furniture, not the application: search bars, newsletter / job-alert sign-ups, cookie banners, chat widgets.
  // Never filled, and they don't count as "a form is here" (that would stop the Apply click on a job page).
  const FURNITURE_ZONE = 'footer, nav, [role="search"], [role="navigation"], [role="contentinfo"], ' +
    'form[action*="search" i], form[id*="search" i], form[class*="search" i], [id*="newsletter" i], [class*="newsletter" i], ' +
    '[id*="job-alert" i], [class*="job-alert" i], [id*="jobalert" i], [class*="jobalert" i], [id*="cookie" i], [class*="cookie" i], ' +
    '[id*="onetrust" i], [id*="chatbot" i], [class*="chatbot" i]';
  const FURNITURE_ATTR = /\bsearch\b|\bkeywords?\b|newsletter|subscribe|job ?alert/i;

  function isFurniture(el) {
    const zone = el.closest(FURNITURE_ZONE);
    // a page-wide class (<body class="cookie-ok">) says nothing, and a section with a resume upload is the application
    if (zone && zone !== document.body && zone !== document.documentElement && !zone.querySelector('input[type="file"]')) return true;
    // the field's own attributes, not its question: "Experience with search engines?" is a real question
    const attrs = [el.id, el.name, el.placeholder, el.getAttribute('aria-label')].filter(Boolean).join(' ');
    return attrs.length <= 60 && FURNITURE_ATTR.test(attrs.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '));
  }

  function containerQuestion(el) {
    let c = el.parentElement;
    for (let i = 0; i < 6 && c && c !== document.body; i++, c = c.parentElement) {
      const lg = c.querySelector(':scope > legend');
      if (lg) return textOf(lg);
      const l = c.querySelector('label, legend, [class*="label" i], [class*="question" i], h3, h4');
      if (l && !l.contains(el) && textOf(l) && !l.querySelector('input,select,textarea')) return textOf(l);
    }
    return '';
  }

  function labelOf(el) {
    const parts = [];
    const al = el.getAttribute('aria-label');
    if (al) parts.push(al);
    const lb = el.getAttribute('aria-labelledby');
    if (lb) lb.split(/\s+/).forEach((id) => { const n = byId(el, id); if (n) parts.push(textOf(n)); });
    if (el.id) {
      try { const l = rootOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) parts.push(textOf(l)); } catch (e) { /* ignore */ }
    }
    const wrap = el.closest('label');
    if (wrap) parts.push(textOf(wrap));
    if (norm(parts.join('')).length < 2) parts.push(containerQuestion(el));
    if (el.placeholder) parts.push(el.placeholder);
    if (el.name && norm(parts.join('')).length < 2) parts.push(el.name.replace(/[_\-[\]]+/g, ' '));
    return norm(parts.filter(Boolean).join(' | ')).slice(0, 300);
  }

  function groupQuestion(input) {
    const fs = input.closest('fieldset');
    if (fs) { const lg = fs.querySelector('legend'); if (lg && textOf(lg)) return textOf(lg); }
    const lb = input.closest('[role="radiogroup"],[role="group"]');
    if (lb) {
      const t = lb.getAttribute('aria-label') || (lb.getAttribute('aria-labelledby') && textOf(byId(lb, lb.getAttribute('aria-labelledby'))));
      if (t) return norm(t);
    }
    // the nearest question text above the whole group
    const name = input.name;
    let c = input.parentElement;
    for (let i = 0; i < 7 && c && c !== document.body; i++, c = c.parentElement) {
      const all = name ? c.querySelectorAll(`input[name="${CSS.escape(name)}"]`) : [input];
      if (all.length < (name ? rootOf(input).querySelectorAll(`input[name="${CSS.escape(name)}"]`).length : 1)) continue;
      const l = Array.from(c.querySelectorAll('label, legend, [class*="label" i], [class*="question" i], p, h3, h4, span'))
        .find((n) => !n.querySelector('input') && !n.contains(input) && textOf(n).length > 2 && !all[0].closest('label')?.contains(n) &&
              !Array.from(all).some((r) => optionLabel(r) === textOf(n)));
      if (l) return textOf(l);
    }
    return '';
  }

  function optionLabel(input) {
    if (input.id) {
      try { const l = rootOf(input).querySelector(`label[for="${CSS.escape(input.id)}"]`); if (l) return textOf(l); } catch (e) { /* ignore */ }
    }
    const wrap = input.closest('label');
    if (wrap) return textOf(wrap);
    const sib = input.nextElementSibling;
    if (sib && textOf(sib)) return textOf(sib);
    return norm(input.value);
  }

  // ---------------- which detail a field asks for
  const RULES = [
    [/\bfirst[\s_-]*name|given name|\bfname\b/, 'first_name'],
    [/\blast[\s_-]*name|surname|family name|\blname\b/, 'last_name'],
    [/preferred (first )?name/, 'first_name'],
    [/e-?mail/, 'email'],
    [/^(full |legal |your |candidate )?name\b|full name|legal name/, 'full_name'],
    [/(country|phone|dial(l)?ing|calling)[\s_-]*(phone[\s_-]*)?code|dial code/, 'phone_country'],
    [/phone (device )?type|type of phone|phone device/, 'phone_type'],
    [/phone|mobile|contact number|\bcell\b/, 'phone'],
    [/linked\s*in/, 'linkedin_url'],
    [/github|portfolio|website|personal (site|url)|other (url|link)/, 'portfolio_url'],
    [/street|address line|^address|mailing address|home address|current address/, 'address_line'],
    [/zip|postal|pin ?code/, 'postal_code'],
    [/\bcity\b|\btown\b/, 'city'],
    [/\bstate\b|province/, 'state'],
    [/\bcountry\b(?!.*(authori|sponsor|eligible))/, 'country'],
    [/(require|need).{0,60}sponsor|sponsor.{0,60}(require|need)/, 'needs_sponsorship'],
    [/authori[sz]ed to work|legally (authori[sz]ed|eligible|permitted|able)|eligible to work|right to work|work authori[sz]ation/, 'work_authorized'],
    [/sponsor/, 'needs_sponsorship'],
    [/visa (status|type)|work permit|immigration status|citizenship status/, 'visa_status'],
    [/current (company|employer)|present employer|most recent (company|employer)|employer name|^company$/, 'current_company'],
    [/current (job )?title|current (role|position)|^job title|^title$|designation/, 'title'],
    [/years? of (relevant |total |professional |work )?experience|total experience|how many years/, 'years_experience'],
    [/current (ctc|salary|compensation|pay|package)|present (ctc|salary|package)|\bcctc\b/, 'current_ctc'],
    [/face[- ]to[- ]face|\bf2f\b|in[- ]person interview|onsite interview/, 'f2f_ready'],
    [/salary|compensation|\bctc\b|expected (pay|rate)|desired (pay|rate)|hourly rate|pay expectation|rate expectation/, 'expected_salary'],
    [/notice period|earliest start|start date|when can you (start|join)|available to (start|join)|joining date/, 'notice_period'],
    [/relocat/, 'willing_to_relocate'],
    [/highest (level of )?(degree|education)|education level|level of education|^degree/, 'highest_degree'],
    [/field of study|\bmajor\b|discipline/, 'field_of_study'],
    [/school|university|college|institution/, 'university'],
    [/graduat/, 'graduation_year'],
    [/hispanic|latino/, 'race'],
    [/gender|\bsex\b/, 'gender'],
    [/\brace\b|ethnic/, 'race'],
    [/veteran/, 'veteran'],
    [/disabilit/, 'disability'],
    [/how did you (hear|find|learn)|where did you (hear|find|see)|source of (application|referral)|referral source|^source$/, 'how_heard'],
    [/(current |preferred )?location|where are you (based|located)|based in/, 'location'],
  ];
  const NEVER = /captcha|password|cover letter.*(upload|attach)|signature|i agree|i certify|i acknowledge|consent|terms|privacy|subscribe|newsletter/i;

  function keyFor(label) {
    const l = label.toLowerCase();
    if (NEVER.test(l)) return null;
    // the label's first part is the real question; placeholders / names come after " | "
    for (const piece of [l.split(' | ')[0], l]) {
      for (const [re, key] of RULES) if (re.test(piece)) return key;
    }
    return null;
  }

  // ---------------- setting values the way a person would (React / Vue forms listen to these events)
  function setValue(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function check(input) {
    if (input.checked) return;
    input.click();
    if (!input.checked) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked').set;
      setter.call(input, true);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  const YES = /^(yes|y|true|i am|i do|i will)\b/i, NO = /^(no|n|false|i am not|i do not|i don't|i will not)\b/i;
  const DECLINE_RE = /decline|prefer not|not wish|don.?t wish|do not wish|choose not|rather not|not to (say|disclose|answer)/i;
  const PLACEHOLDER = /^(select|choose|please select|--|—|-)\b|^$/i;

  function pickOption(options, value) {
    const v = norm(value).toLowerCase();
    if (!v) return null;
    const opts = options.filter((o) => o.text && !PLACEHOLDER.test(o.text));
    let m = opts.find((o) => o.text.toLowerCase() === v);
    if (!m && (v === 'yes' || v === 'no')) m = opts.find((o) => (v === 'yes' ? YES : NO).test(o.text));
    if (!m && DECLINE_RE.test(v)) m = opts.find((o) => DECLINE_RE.test(o.text));
    if (!m) m = opts.find((o) => o.text.toLowerCase().startsWith(v)) || opts.find((o) => v.length > 2 && o.text.toLowerCase().includes(v));
    if (!m) m = opts.find((o) => o.text.length > 3 && v.includes(o.text.toLowerCase()));
    return m || null;
  }

  function mark(el, color, note) {
    if (!el) return;
    el.style.setProperty('outline', `2px solid ${color}`, 'important');
    el.style.setProperty('outline-offset', '2px', 'important');
    el.setAttribute('data-jh-mark', '1');
    if (note) el.setAttribute('title', note);
  }

  function clearMarks() {
    deepAll('[data-jh-mark]').forEach((el) => {
      el.style.removeProperty('outline');
      el.style.removeProperty('outline-offset');
      el.removeAttribute('data-jh-mark');
    });
  }

  let seq = 0;
  const idFor = (el) => {
    if (!el.getAttribute('data-jh-id')) el.setAttribute('data-jh-id', `q${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`);
    return el.getAttribute('data-jh-id');
  };
  const isRequired = (el, label) => el.required || el.getAttribute('aria-required') === 'true' || /\*\s*$|\*\s*\|/.test(label) || /\(required\)/i.test(label);

  function attachResume(input, resume) {
    try {
      const bin = atob(resume.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], resume.filename, { type: resume.mime || 'application/octet-stream' });
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      window.__jhResumeFile = file;
      window.__jhResumeInput = input;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return input.files && input.files.length === 1;
    } catch (e) {
      return false;
    }
  }

  // ---------------- which upload box is the resume's
  // Career sites rarely label the <input type=file> itself: the "Resume/CV:" text is a heading above it, and the
  // same page often has a second upload for the cover letter. So the box's own label counts first, then the text
  // of the section it sits in - but never a section that also holds the other upload.
  const RESUME_RE = /resume|r[ée]sum[ée]|\bcv\b|curriculum/i;
  const COVER_RE = /cover\s*letter|\bcover\b|motivation/i;

  // file inputs, also inside open shadow roots (some career sites build the form from web components)
  function fileInputs(root, out = []) {
    root.querySelectorAll('input[type="file"]').forEach((e) => out.push(e));
    root.querySelectorAll('*').forEach((n) => { if (n.shadowRoot) fileInputs(n.shadowRoot, out); });
    return out;
  }

  function fileContext(input) {
    const parts = [];
    let c = input;
    for (let i = 0; i < 6 && c && c.parentElement && c.parentElement !== document.body; i++) {
      const p = c.parentElement;
      if (p.querySelectorAll('input[type="file"]').length > 1) {
        // this section also holds the other upload: only the heading right above this box counts
        let s = c.previousElementSibling;
        for (let k = 0; k < 4 && s; k++, s = s.previousElementSibling) {
          if (s.querySelector && s.querySelector('input[type="file"]')) break;
          const t = textOf(s);
          if (t) { parts.push(t.slice(0, 200)); break; }
        }
        break;
      }
      parts.push(textOf(p).slice(0, 300));
      c = p;
    }
    return norm(parts.join(' | '));
  }

  function resumeInput(files) {
    const scored = files.map((f, i) => {
      const own = labelOf(f) + ' ' + (f.name || '') + ' ' + (f.id || '');
      const around = fileContext(f);
      let score = 0;
      if (RESUME_RE.test(own) && !COVER_RE.test(own)) score = 3;
      else if (COVER_RE.test(own)) score = -1;
      else if (RESUME_RE.test(around) && !COVER_RE.test(around)) score = 2;
      else if (COVER_RE.test(around) && !RESUME_RE.test(around)) score = -1;
      else if (RESUME_RE.test(around) && around.search(RESUME_RE) < around.search(COVER_RE)) score = 1;
      return { f, i, score };
    });
    const best = scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.i - b.i)[0];
    if (best) return best.f;
    const unknown = scored.filter((x) => x.score === 0);
    return unknown.length ? unknown[0].f : null;     // nothing says which: the first upload that isn't the cover letter
  }

  // ---------------- countries: the consultant's country beats a site's guess
  const COUNTRY_KEYS = new Set(['country', 'phone_country']);
  const COUNTRY_NAMES = { 'united states': ['United States of America', 'United States', 'USA'], 'usa': ['United States of America', 'United States', 'USA'] };
  function sameCountry(text, country) {
    const t = norm(text).toLowerCase();
    const names = (COUNTRY_NAMES[norm(country).toLowerCase()] || [country]).map((n) => norm(n).toLowerCase());
    return names.some((c) => c && (t === c || t.startsWith(c + ' (') || t.startsWith(c + '(')));
  }
  // "United States" must not pick "United States Minor Outlying Islands"; "Canada" picks "Canada (+1)"
  function pickCountry(options, country) {
    const opts = options.filter((o) => o.text && !PLACEHOLDER.test(o.text));
    return opts.find((o) => sameCountry(o.text, country)) || pickOption(opts, country);
  }

  // ---------------- Workday's own lists (Country, Country Phone Code, State, Degree, How did you hear ...)
  // They are a button that opens a list, or a search box with chosen "pills" - not <select>s - so they are opened
  // and an option clicked, like a person would. Async: the side panel awaits it after fill().
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  function press(el) {
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
    }
    el.click();
  }
  function typeInto(el, v) {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function escapeKey() {
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
  }
  async function shownOptions(timeout = 2500) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const opts = deepAll('[role="option"], [data-automation-id="promptOption"], [id*="-option-"]').filter(isShown);
      if (opts.length) return opts.map((o) => ({ text: textOf(o), el: o }));
      await pause(120);
    }
    return [];
  }

  async function fillLists(profile) {
    const p = profile || {};
    const out = { filled: [], needsYou: [] };
    const boxes = Array.from(document.querySelectorAll('[data-automation-id^="formField-"]')).filter(isShown);
    for (const box of boxes) {
      const label = norm(textOf(box.querySelector('label, legend'))).replace(/\*/g, '').trim();
      const key = label ? keyFor(label) : null;
      if (!key) continue;
      const value = key === 'phone_country' ? (p.phone_country || p.country) : profileValue(p, key, label);
      if (!value) continue;
      const isCountry = COUNTRY_KEYS.has(key);
      const pick = (opts) => (isCountry ? pickCountry(opts, value) : pickOption(opts, value));
      const btn = box.querySelector('button[aria-haspopup="listbox"]');
      const search = box.querySelector('input[data-automation-id="searchBox"]');
      try {
        if (btn) {
          const cur = textOf(btn);
          const empty = !cur || PLACEHOLDER.test(cur) || /select one/i.test(cur);
          if (!empty && (!isCountry || sameCountry(cur, value))) continue;          // set already (and right)
          press(btn);
          const m = pick(await shownOptions());
          if (!m) { escapeKey(); mark(btn, RED, 'Pick this one yourself'); out.needsYou.push(label.slice(0, 80)); continue; }
          press(m.el);
          await pause(300);
          mark(btn, GREEN, `Filled by Job Hunt (${key})`);
          out.filled.push(label.slice(0, 60));
        } else if (search) {
          const chips = () => Array.from(box.querySelectorAll('[data-automation-id="selectedItem"]'));
          if (chips().length) {
            if (!isCountry || chips().some((c) => sameCountry(textOf(c), value))) continue;
            for (const c of chips()) {
              const del = c.querySelector('[data-automation-id="DELETE_charm"]') || box.querySelector('[data-automation-id="DELETE_charm"]');
              if (del) press(del);
            }
            await pause(300);
            if (chips().length) { mark(box, RED, "Change this to the consultant's country"); out.needsYou.push(label.slice(0, 80)); continue; }
          }
          typeInto(search, String(value));
          search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
          const m = pick(await shownOptions());
          if (!m) { escapeKey(); mark(box, RED, 'Pick this one yourself'); out.needsYou.push(label.slice(0, 80)); continue; }
          press(m.el);
          await pause(300);
          mark(box, GREEN, `Filled by Job Hunt (${key})`);
          out.filled.push(label.slice(0, 60));
        }
      } catch (e) {
        out.needsYou.push(label.slice(0, 80));
      }
    }
    return out;
  }

  // ---------------- LinkedIn: the person who posted the job (job page: "Meet the hiring team"; a post: its author).
  // Never "People you can reach out to" - those are alumni / connections at the company, not the poster.
  const POSTER_HEAD = /^(meet the hiring team|job poster|hiring team)$/i;
  const LINE_SKIP = /^(\d(st|nd|rd|th)\+?|•|·|job poster|message|connect|follow|meet the hiring team|hiring team|view profile|premium|verified|he\/him|she\/her|they\/them)$/i;

  function profileUrl(href) {
    try {
      const u = new URL(href, location.href);
      const m = u.pathname.match(/^\/in\/[^/]+/);
      return m ? `https://www.linkedin.com${m[0]}/` : '';
    } catch (e) { return ''; }
  }

  function personFrom(box, link) {
    const lines = (box.innerText || '').split('\n').map((l) => norm(l.replace(/[•·]\s*\d(st|nd|rd|th)\+?/gi, ''))).filter((l) => l && !LINE_SKIP.test(l));
    const own = norm((link.querySelector('strong, span[aria-hidden="true"]') || link).innerText || '').split('\n')[0];
    const name = norm(own.replace(/[•·].*$/, '')) || lines[0] || '';
    const at = lines.findIndex((l) => l === name || l.startsWith(name));
    const title = lines.slice(at + 1).find((l) => l !== name && !POSTER_HEAD.test(l) && l.length < 140) || '';
    return name ? { name: name.slice(0, 100), title: title.slice(0, 140), url: profileUrl(link.href) } : null;
  }

  // A post's author. /posts/<author's profile id>_<post words>-share-<id>/ names the author's profile itself - reliable
  // whatever LinkedIn's layout, and never the viewer's own profile card beside the post. Else the post's actor block.
  function postAuthor() {
    const m = location.pathname.match(/^\/posts\/([a-z0-9-]+?)_[^/]+/i);
    if (m) {
      const url = `https://www.linkedin.com/in/${m[1]}/`;
      const link = Array.from(document.querySelectorAll('a[href*="/in/"]')).find((a) => profileUrl(a.href).toLowerCase() === url.toLowerCase());
      let name = '';
      let title = '';
      if (link) {
        const person = personFrom(link.closest('div, article') || link, link);
        if (person) { name = person.name; title = person.title; }
        if (!name) name = norm((link.innerText || '').split('\n')[0]);
      }
      // nothing on the page names them: the profile id itself ("shrushtiba-gohil-62a6aa287" -> "Shrushtiba Gohil")
      if (!name) {
        const words = m[1].split('-').filter((w) => w && !/\d/.test(w));
        if (words.length >= 2) name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');   // "shrushtiba-gohil-62a6" -> a name
      }
      return { name: name.slice(0, 100), title: title.slice(0, 140), url };
    }
    const actor = document.querySelector('.update-components-actor, .feed-shared-actor, [data-view-name="feed-actor"]');
    const link = actor && actor.querySelector('a[href*="/in/"]');
    return link ? personFrom(actor, link) : null;
  }

  function readPoster() {
    if (!/(^|\.)linkedin\.com$/.test(location.hostname)) return null;
    // a single post (LinkedIn recruiter posts): the author
    if (/^\/(feed\/update|posts)\//.test(location.pathname)) return postAuthor();
    // a job page: the "Meet the hiring team" box
    const heads = Array.from(document.querySelectorAll('h1, h2, h3, h4, span, div, p')).filter((h) => h.children.length <= 1 && POSTER_HEAD.test(norm(h.textContent)));
    for (const h of heads) {
      let box = h.parentElement;
      for (let i = 0; i < 6 && box && !box.querySelector('a[href*="/in/"]'); i++) box = box.parentElement;
      const link = box && box.querySelector('a[href*="/in/"]');
      if (link && !/people you can reach out to/i.test(textOf(box).slice(0, 200))) return personFrom(link.closest('div, li, section') || box, link);
    }
    return null;
  }

  // The people on a LinkedIn page: the job's poster, "People you can reach out to" (referrals - not the poster), or the
  // profile being viewed (a recruiter found by search, anyone the person opened).
  function readLinkedInPeople() {
    if (!/(^|\.)linkedin\.com$/.test(location.hostname)) return null;
    const out = { poster: readPoster(), reach: [], profile: null };
    const heads = Array.from(document.querySelectorAll('h1, h2, h3, h4, span, div, p'))
      .filter((h) => h.children.length <= 1 && /^people you can reach out to$/i.test(norm(h.textContent)));
    for (const h of heads) {
      let box = h.parentElement;
      for (let i = 0; i < 6 && box && !box.querySelector('a[href*="/in/"]'); i++) box = box.parentElement;
      if (!box) continue;
      const seen = new Set();
      for (const link of box.querySelectorAll('a[href*="/in/"]')) {
        const url = profileUrl(link.href);
        if (!url || seen.has(url) || (out.poster && out.poster.url === url)) continue;
        seen.add(url);
        const person = personFrom(link.closest('li, div') || box, link);
        if (person) out.reach.push(person);
        if (out.reach.length >= 3) break;
      }
      break;
    }
    if (/^\/in\/[^/]+\/?$/.test(location.pathname)) {
      // LinkedIn's newer profile page may not put the name in <main><h1>: the tab title names the person too
      // ("(6) Aphra Corcoran, BA, LLM | LinkedIn")
      const h1 = document.querySelector('main h1') || document.querySelector('h1');
      const name = norm(textOf(h1)) || norm(document.title.replace(/^\(\d+\)\s*/, '').split(' | ')[0]);
      const headline = norm(textOf(document.querySelector('main .text-body-medium, .text-body-medium, main [data-generated-suggestion-target], main h1 ~ div')));
      if (name) out.profile = { name: name.slice(0, 100), title: headline.slice(0, 160), url: profileUrl(location.href) };
    }
    return out;
  }

  // ---------------- search-style dropdowns (React-Select and the like)
  function comboValue(el) {
    if (norm(el.value)) return norm(el.value);
    const box = el.closest('[class*="container" i], [class*="select" i], [class*="combobox" i]') || el.parentElement;
    const v = box && box.querySelector('[class*="singleValue" i], [class*="single-value" i], [class*="multiValue" i], [class*="multi-value" i]');
    return v ? textOf(v) : '';
  }

  function openCombo(el) {
    el.focus();
    press(el.closest('[class*="control" i]') || el);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true }));
  }

  async function pickCombo(el, value, isCountry) {
    const pick = (opts) => (isCountry ? pickCountry(opts, value) : pickOption(opts, value));
    openCombo(el);
    let m = pick(await shownOptions(1200));
    if (!m) {                                         // a long list: type to narrow it
      typeInto(el, String(value).slice(0, 40));
      m = pick(await shownOptions(1500));
    }
    if (!m) { typeInto(el, ''); escapeKey(); return false; }
    press(m.el);
    await pause(250);
    return true;
  }

  async function comboOptions(el) {
    openCombo(el);
    const opts = (await shownOptions(1200)).map((o) => o.text).filter((t) => t && !PLACEHOLDER.test(t)).slice(0, 30);
    escapeKey();
    await pause(150);
    return opts;
  }

  async function fillCombos(profile) {
    const p = profile || {};
    const out = { filled: [], needsYou: [], questions: [], seen: 0 };
    for (const el of deepAll('[data-jh-combo="1"]').filter(isShown)) {
      out.seen++;
      const label = el.getAttribute('data-jh-label') || '';
      if (comboValue(el)) continue;                   // chosen already
      const key = el.getAttribute('data-jh-key') || '';
      const value = key === 'phone_country' ? (p.phone_country || p.country) : (key ? profileValue(p, key, label) : '');
      if (AUTH_KEYS.has(key) && !value) {
        mark(el, RED, 'Work authorization for this country is not set in Job Hunt');
        out.needsYou.push(label.slice(0, 80));
        continue;
      }
      try {
        if (value && await pickCombo(el, value, COUNTRY_KEYS.has(key))) {
          mark(el, GREEN, `Filled by Job Hunt (${key})`);
          out.filled.push(label.slice(0, 60));
          continue;
        }
        const options = await comboOptions(el);
        if (options.length) out.questions.push({ id: idFor(el), label, options, kind: 'select', required: el.getAttribute('data-jh-req') === '1' });
        else { mark(el, RED, 'Pick this one yourself'); out.needsYou.push(label.slice(0, 80)); }
      } catch (e) {
        mark(el, RED, 'Pick this one yourself');
        out.needsYou.push(label.slice(0, 80));
      }
    }
    return out;
  }

  // what is on the form now for these questions (the AI's answers, with the person's edits) - kept for next time
  function readAnswers(ids) {
    const out = {};
    for (const id of ids || []) {
      const el = deepOne(`[data-jh-id="${CSS.escape(id)}"]`);
      if (!el) continue;
      let v = '';
      if (el.type === 'radio') {
        const group = el.name ? Array.from(rootOf(el).querySelectorAll(`input[name="${CSS.escape(el.name)}"]`)) : [el];
        const on = group.find((r) => r.checked);
        v = on ? optionLabel(on) : '';
      } else if (el.tagName === 'SELECT') {
        v = el.value && !PLACEHOLDER.test(textOf(el.selectedOptions[0])) ? textOf(el.selectedOptions[0]) : '';
      } else if (el.getAttribute('data-jh-combo') === '1') {
        v = comboValue(el);
      } else {
        v = String(el.value || '').trim();
      }
      if (v) out[id] = v.slice(0, 3000);
    }
    return out;
  }

  // ---------------- work authorization by country: the row of the country the question names, else the job's country,
  // else the home country. "" = Not set: the question is left for the person (never the AI, never a saved answer).
  const AUTH_KEYS = new Set(['work_authorized', 'needs_sponsorship']);
  function countryNamed(label) {
    const l = String(label || '').toLowerCase();
    if (/united states|\bu\.\s?s\.|\busa\b|america/.test(l)) return 'United States';     // "U.S." - but not "us" ("work for us")
    if (/canada|canadian/.test(l)) return 'Canada';
    if (/\bindia\b|indian/.test(l)) return 'India';
    return '';
  }
  function authValue(p, key, label) {
    if (!p.work_auth) return p[key] || '';                       // an older Job Hunt: the single answer
    const row = p.work_auth[countryNamed(label) || p.job_country || p.home_country] || {};
    return (key === 'work_authorized' ? row.authorized : row.sponsorship) || '';
  }
  const profileValue = (p, key, label) => (AUTH_KEYS.has(key) ? authValue(p, key, label) : p[key]);

  // ---------------- did the site take the resume? Custom uploaders (Avature, some Workday / iCIMS pages) ignore a file
  // set on their hidden input: the file name never appears. Then a drop on the upload area is tried; if the page
  // still doesn't show it, the panel says so instead of "Resume attached".
  function pageShowsResume() {
    const file = window.__jhResumeFile, inp = window.__jhResumeInput;
    if (!file) return false;
    const name = file.name.toLowerCase(), base = name.replace(/\.[a-z0-9]+$/, '');
    const txt = (document.body.innerText || '').toLowerCase();
    if (txt.includes(name) || txt.includes(base)) return true;
    if (inp && inp.isConnected && isShown(inp) && inp.files && inp.files.length) return true;   // a visible file box shows the name itself
    const near = inp && inp.isConnected ? (inp.closest('[class*="upload" i], [class*="file" i], [class*="attach" i], [class*="drop" i]') || inp.parentElement) : null;
    return !!(near && /success|uploaded|attached|\.docx|\.pdf/i.test(textOf(near)));
  }

  async function verifyResume() {
    const file = window.__jhResumeFile, inp = window.__jhResumeInput;
    if (!file) return { checked: false };
    for (let i = 0; i < 8; i++) { if (pageShowsResume()) return { checked: true, confirmed: true }; await pause(300); }
    const zone = (inp && inp.isConnected && inp.closest('[class*="drop" i], [class*="upload" i], [class*="attach" i], label'))
      || Array.from(document.querySelectorAll('[class*="drop" i], [class*="upload" i], button, [role="button"], label'))
        .filter(isShown).find((el) => /upload|resume|\bcv\b|drop|attach/i.test(textOf(el)) && !/cover/i.test(textOf(el)));
    if (zone) {
      const dt = new DataTransfer();
      dt.items.add(file);
      for (const t of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
      for (let i = 0; i < 10; i++) { if (pageShowsResume()) return { checked: true, confirmed: true, dropped: true }; await pause(300); }
    }
    return { checked: true, confirmed: false };
  }

  // ---------------- a date box asking when the person can start: the notice period as a date
  function noticeDate(notice) {
    const t = String(notice || '').toLowerCase();
    let days = null;
    if (/immediate|asap|right away|now\b/.test(t)) days = 0;
    const m = t.match(/(\d+)\s*(day|week|month)/);
    if (m) days = parseInt(m[1], 10) * (m[2] === 'week' ? 7 : m[2] === 'month' ? 30 : 1);
    if (days == null) return '';
    const d = new Date(Date.now() + days * 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // ---------------- search-as-you-type place boxes (Lever's "Current location"): the city is typed, the site's
  // suggestion for it is clicked - else the site clears the box. Async: the panel awaits it after fill().
  const PLACE_OPTIONS = '[role="option"], .dropdown-location, .dropdown-results > *, [class*="suggestion" i] li, [class*="suggestion" i] > div, ' +
    '[class*="autocomplete" i] li, [class*="autocomplete" i] [class*="item" i], .pac-item';
  async function fillPlaces(profile) {
    const p = profile || {};
    const out = { filled: [], needsYou: [] };
    for (const el of deepAll('[data-jh-place="1"]').filter(isShown)) {
      const label = el.getAttribute('data-jh-label') || 'Location';
      const city = norm(p.city || String(p.location || '').split(',')[0]);
      if (!city) continue;
      const before = el.value;
      typeInto(el, city);
      for (const t of ['keydown', 'keyup']) el.dispatchEvent(new KeyboardEvent(t, { key: 'a', bubbles: true }));
      let pick = null;
      const want = [city, p.state, p.country].filter(Boolean).map((x) => String(x).toLowerCase());
      for (let i = 0; i < 12 && !pick; i++) {
        await pause(250);
        const opts = deepAll(PLACE_OPTIONS).filter(isShown).map((o) => ({ el: o, text: textOf(o).toLowerCase() })).filter((o) => o.text.includes(want[0]));
        opts.sort((a, b) => want.filter((w) => b.text.includes(w)).length - want.filter((w) => a.text.includes(w)).length);
        pick = opts[0] || null;
      }
      if (pick) { press(pick.el); await pause(300); mark(el, GREEN, 'Filled by Job Hunt (location)'); out.filled.push(label.slice(0, 60)); }
      else {
        typeInto(el, before);                       // no list came: the full location stays as typed
        await pause(300);
        if (!norm(el.value)) { mark(el, RED, 'Type the city and pick it from the list'); out.needsYou.push(label.slice(0, 80)); }
      }
    }
    return out;
  }

  // ---------------- the main fill
  function fill(profile, resume) {
    clearMarks();
    const result = { filled: [], questions: [], needsYou: [], resumeAttached: false, fieldsSeen: 0, frame: location.href };
    const p = profile || {};
    const doneGroups = new Set();
    const els = deepAll('input, select, textarea');

    // resume upload
    const files = fileInputs(document).filter((e) => !e.disabled);
    if (resume && resume.base64 && files.length) {
      const target = resumeInput(files);
      const has = target && target.files && target.files.length;
      // original and tailored resumes now share one file name (<Name>_Resume.docx): told apart by their key
      const key = resume.key || resume.filename;
      if (target && has && target.getAttribute('data-jh-file') === key) {
        result.resumeAttached = true;                               // already this resume (Autofill ran twice)
      } else if (target && has && !target.getAttribute('data-jh-file')) {
        result.needsYou.push('a resume is already attached on the page - Job Hunt left it as it is');
      } else if (target) {
        // empty, or holding the other resume Job Hunt attached before (e.g. the original, before "Tailor resume")
        result.resumeAttached = attachResume(target, resume);
        if (result.resumeAttached) target.setAttribute('data-jh-file', key);
        const box = target.closest('.field, .form-group, [class*="upload" i], [class*="file" i]') || target.parentElement;
        mark(isShown(target) ? target : box, result.resumeAttached ? GREEN : RED, result.resumeAttached ? 'Resume attached by Job Hunt' : 'Attach the resume here');
      }
    }

    for (const el of els) {
      if (el.disabled || el.readOnly || SKIP_TYPES.test(el.type || '') || el.type === 'file') continue;
      if (el.getAttribute('data-automation-id') === 'searchBox') continue;      // Workday's list search: fillLists() does it
      if (el.closest('[data-jh-skip]') || isFurniture(el)) continue;

      // radio groups (Yes / No questions, voluntary disclosures)
      if (el.type === 'radio' || el.type === 'checkbox') {
        const name = el.name || el.id;
        if (!name || doneGroups.has(name)) continue;
        doneGroups.add(name);
        const group = el.name ? Array.from(rootOf(el).querySelectorAll(`input[name="${CSS.escape(el.name)}"]`)) : [el];
        const anyShown = group.some((r) => isShown(r) || (r.closest('label') && isShown(r.closest('label'))));
        if (!anyShown) continue;
        if (el.type === 'checkbox' && group.length === 1) continue;          // consents / single ticks: left for you
        result.fieldsSeen++;
        const q = groupQuestion(el);
        const opts = group.map((r) => ({ text: optionLabel(r), el: r }));
        const box = el.closest('fieldset') || el.closest('[role="radiogroup"]') || el.parentElement?.parentElement || el.parentElement;
        if (group.some((r) => r.checked)) continue;
        const key = keyFor(q);
        const val = key ? profileValue(p, key, q) : '';
        const m = val ? pickOption(opts, val) : null;
        if (!m && AUTH_KEYS.has(key)) {
          mark(box, RED, 'Work authorization for this country is not set in Job Hunt');
          result.needsYou.push(q.slice(0, 80));
          continue;
        }
        if (m && el.type === 'radio') {
          check(m.el);
          mark(box, GREEN, `Filled by Job Hunt (${key})`);
          result.filled.push(q.slice(0, 60));
        } else if (el.type === 'radio') {
          result.questions.push({ id: idFor(el), label: q || '(question)', options: opts.map((o) => o.text).filter(Boolean), kind: 'radio', required: group.some((r) => r.required) });
        } else {
          mark(box, RED, 'Job Hunt left this for you');
          result.needsYou.push(q.slice(0, 80));
        }
        continue;
      }

      if (!isShown(el)) continue;
      const label = labelOf(el);
      if (!label || NEVER.test(label)) continue;
      result.fieldsSeen++;
      const hasValue = el.tagName === 'SELECT' ? !!(el.value && !PLACEHOLDER.test(textOf(el.selectedOptions[0]))) : !!norm(el.value);
      const key = keyFor(label);
      // never overwrite what's already there - except a country list preset to another country (the site guessed it
      // from where the browser is, e.g. India for a Canadian consultant)
      const wrongCountry = hasValue && el.tagName === 'SELECT' && COUNTRY_KEYS.has(key) && !!p.country
        && !sameCountry(textOf(el.selectedOptions[0]), p.country);
      if (hasValue && !wrongCountry) continue;
      let val = key ? profileValue(p, key, label) : '';
      if (key === 'phone_country') val = el.tagName === 'SELECT' ? p.phone_country : p.phone_dial;
      if (AUTH_KEYS.has(key) && !val && !(el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list')) {
        mark(el, RED, 'Work authorization for this country is not set in Job Hunt');
        result.needsYou.push(label.split(' | ')[0].slice(0, 80));
        continue;
      }
      if (key === 'full_name' && !val) val = [p.first_name, p.last_name].filter(Boolean).join(' ');

      if (el.tagName === 'SELECT') {
        const opts = Array.from(el.options).map((o) => ({ text: norm(o.text), value: o.value, el: o }));
        let m = val ? (COUNTRY_KEYS.has(key) ? pickCountry(opts, val) : pickOption(opts, val)) : null;
        if (!m && key === 'phone_country' && p.phone_dial) m = pickOption(opts, p.phone_dial);
        if (m) {
          setValue(el, m.value);
          mark(el, GREEN, `Filled by Job Hunt (${key})`);
          result.filled.push(label.split(' | ')[0].slice(0, 60));
        } else {
          result.questions.push({ id: idFor(el), label: label.split(' | ')[0], options: opts.filter((o) => !PLACEHOLDER.test(o.text)).map((o) => o.text), kind: 'select', required: isRequired(el, label) });
        }
        continue;
      }

      if (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list') {
        // search-style dropdowns (React-Select on Greenhouse / Lever / Ashby ...): fillCombos() opens them and picks -
        // from the profile, else the AI chooses one of their options
        if (el.getAttribute('data-automation-id') === 'searchBox') continue;
        el.setAttribute('data-jh-combo', '1');
        el.setAttribute('data-jh-key', key || '');
        el.setAttribute('data-jh-label', label.split(' | ')[0].slice(0, 200));
        el.setAttribute('data-jh-req', isRequired(el, label) ? '1' : '');
        idFor(el);
        continue;
      }

      // a date box: only a start date, worked out from the notice period; never text in a date box
      if (el.type === 'date') {
        val = key === 'notice_period' ? noticeDate(p.notice_period) : '';
        if (!val) { mark(el, RED, 'Pick this date yourself'); result.needsYou.push(label.split(' | ')[0].slice(0, 80)); continue; }
      }
      if (val) {
        if (el.type === 'number') val = String(val).replace(/[^0-9.]/g, '');
        setValue(el, String(val));
        mark(el, GREEN, `Filled by Job Hunt (${key})`);
        result.filled.push(label.split(' | ')[0].slice(0, 60));
        // a search-as-you-type place box (Lever's location): fillPlaces() picks the site's suggestion
        if ((key === 'location' || key === 'city') && (el.getAttribute('autocomplete') === 'off' || /location|city|place/i.test(`${el.className} ${el.getAttribute('data-qa') || ''}`)
            || /(^|\.)lever\.co$/.test(location.hostname))) {
          el.setAttribute('data-jh-place', '1');
          el.setAttribute('data-jh-label', label.split(' | ')[0].slice(0, 200));
        }
      } else {
        result.questions.push({ id: idFor(el), label: label.split(' | ')[0], options: [], kind: el.tagName === 'TEXTAREA' ? 'long' : 'text', required: isRequired(el, label) });
      }
    }
    return result;
  }

  async function fillAnswers(answers) {
    const out = { filled: [], left: [] };
    for (const [id, value] of Object.entries(answers || {})) {
      const el = deepOne(`[data-jh-id="${CSS.escape(id)}"]`);
      if (!el) continue;
      if (el.getAttribute('data-jh-combo') === '1') {
        if (!comboValue(el) && await pickCombo(el, value, false)) { mark(el, AMBER, 'AI answer - please check'); out.filled.push(id); } else out.left.push(id);
        continue;
      }
      if (el.type === 'radio') {
        const group = el.name ? Array.from(rootOf(el).querySelectorAll(`input[name="${CSS.escape(el.name)}"]`)) : [el];
        const m = pickOption(group.map((r) => ({ text: optionLabel(r), el: r })), value);
        const box = el.closest('fieldset') || el.closest('[role="radiogroup"]') || el.parentElement?.parentElement || el.parentElement;
        if (m) { check(m.el); mark(box, AMBER, 'AI answer - please check'); out.filled.push(id); } else out.left.push(id);
      } else if (el.tagName === 'SELECT') {
        const m = pickOption(Array.from(el.options).map((o) => ({ text: norm(o.text), value: o.value, el: o })), value);
        if (m) { setValue(el, m.value); mark(el, AMBER, 'AI answer - please check'); out.filled.push(id); } else out.left.push(id);
      } else if (!norm(el.value)) {
        setValue(el, value);
        mark(el, AMBER, 'AI answer - please check');
        out.filled.push(id);
      }
    }
    return out;
  }

  // required questions nobody answered: red, so you see them before submitting
  function markUnanswered(ids) {
    let n = 0;
    for (const id of ids || []) {
      const el = deepOne(`[data-jh-id="${CSS.escape(id)}"]`);
      if (!el) continue;
      const box = el.type === 'radio' ? (el.closest('fieldset') || el.parentElement?.parentElement || el) : el;
      mark(box, RED, 'Job Hunt left this for you');
      n++;
    }
    return n;
  }

  // ---------------- buttons: open the form / go to the next step. Never Submit.
  const FINAL = /submit|send|finish|complete|confirm|review and submit|sign|agree/i;
  const APPLY_BTN = /^(apply|apply now|apply for this job|apply for this position|apply online|start (your )?application|i'?m interested|easy apply|apply on company site)\b/i;
  const NEXT_BTN = /^(next|continue|save (and|&) continue|next step|proceed|save and next|next page)\b/i;

  function buttons() {
    return deepAll('button, a[href], [role="button"], input[type="button"], input[type="submit"]')
      .filter((b) => isShown(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true')
      .map((b) => ({ el: b, text: norm(b.innerText || b.value || b.getAttribute('aria-label') || '') }))
      .filter((b) => b.text && b.text.length < 60);
  }

  function formFieldCount() {
    return deepAll('input, select, textarea')
      .filter((e) => !SKIP_TYPES.test(e.type || '') && (e.type === 'file' || isShown(e)) && !isFurniture(e)).length;
  }

  // On a job page with no form yet: click the site's Apply button (it can't submit anything - there is no form).
  function clickApply() {
    if (formFieldCount() > 0) return { clicked: false, reason: 'form' };
    const b = buttons().find((x) => APPLY_BTN.test(x.text) && !FINAL.test(x.text));
    if (!b) return { clicked: false, reason: 'none' };
    b.el.click();
    return { clicked: true, text: b.text };
  }

  function nextButton() {
    return buttons().find((x) => NEXT_BTN.test(x.text) && !FINAL.test(x.text)) || null;
  }

  function hasNext() {
    const b = nextButton();
    return b ? b.text : '';
  }

  function clickNext() {
    const b = nextButton();
    if (!b) return { clicked: false };
    b.el.click();
    return { clicked: true, text: b.text };
  }

  window.JH = { version: 17, fillPlaces, verifyResume, authValue, fillCombos, readAnswers, fillLists, readPoster, readLinkedInPeople, readJob, fill, fillAnswers, markUnanswered, clearMarks, clickApply, clickNext, hasNext, formFieldCount,
    _keyFor: keyFor, _labelOf: labelOf, _resumeInput: resumeInput };
})();
