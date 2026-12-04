// Job Hunt Autofill - side panel. Talks to the Job Hunt server with the connection key and drives filler.js in the page.
const $ = (id) => document.getElementById(id);
const st = { server: '', key: '', user: null, consultants: [], cid: null, profile: null, job: null, lastFill: null,
  jobs: {}, tabJob: {}, jobKey: null, applyFrom: null, readSeq: 0, tailored: null, tailorReview: null, matchResult: null };

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const show = (view) => ['connect', 'main', 'settings'].forEach((v) => { $('view-' + v).hidden = v !== view; });

async function store(obj) { await chrome.storage.local.set(obj); }

async function api(path, opts = {}) {
  if (opts.body && opts.body.job && !opts.body.job_id) {
    const rec = st.jobs[st.jobKey];
    if (rec && rec.jhJobId && rec.cid === opts.body.candidate_id) opts.body.job_id = rec.jhJobId;   // opened by Apply on site
  }
  const res = await fetch(st.server + path, {
    method: opts.method || 'GET',
    headers: { Authorization: 'Bearer ' + st.key, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { const e = new Error(data.error || 'Not connected'); e.auth = true; throw e; }
  if (!res.ok) {
    const error = new Error(data.error || `Job Hunt error ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return data;
}

// ------------------------------------------------------------- connect
async function connect(server, key) {
  st.server = (server || '').trim().replace(/\/+$/, '');
  st.key = (key || '').trim();
  const me = await api('/api/ext/me');
  st.user = me.user;
  st.consultants = me.consultants || [];
  await store({ server: st.server, key: st.key });
  showUpdate(me.extension_version);
  return me;
}

async function start() {
  st.ready = false;
  if (!$('in-server').value && typeof JH_DEFAULT_SERVER !== 'undefined') $('in-server').value = JH_DEFAULT_SERVER;
  const saved = await chrome.storage.local.get(['server', 'key', 'cid']);
  const known = await chrome.storage.session.get(['jhJobs', 'jhTabJob']);
  st.jobs = known.jhJobs || {};
  st.tabJob = known.jhTabJob || {};
  st.jobKey = null;
  $('in-server').value = saved.server || (typeof JH_DEFAULT_SERVER !== 'undefined' ? JH_DEFAULT_SERVER : '');
  if (!saved.key) { show('connect'); return; }
  try {
    await connect(saved.server, saved.key);
  } catch (e) {
    show('connect');
    $('connect-msg').textContent = e.auth ? 'Your connection key has expired. Copy a new one from Job Hunt.' : `Couldn't reach Job Hunt: ${e.message}`;
    return;
  }
  st.cid = st.consultants.some((c) => c.id === saved.cid) ? saved.cid : (st.consultants[0] || {}).id || null;
  renderMain();
  readPage();
  applyPending();
}

$('btn-connect').addEventListener('click', async () => {
  const btn = $('btn-connect');
  btn.disabled = true;
  $('connect-msg').textContent = '';
  try {
    await connect($('in-server').value, $('in-key').value);
    st.cid = (st.consultants[0] || {}).id || null;
    renderMain();
    readPage();
  } catch (e) {
    $('connect-msg').textContent = e.auth ? 'That key is not valid. Copy it again from Job Hunt.' : `Couldn't reach Job Hunt: ${e.message}`;
  } finally {
    btn.disabled = false;
  }
});

// A newer extension on the Job Hunt server: say so (each fix needs the new download)
function newer(a, b) {
  const x = String(a || '').split('.').map((n) => parseInt(n, 10) || 0), y = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}
function showUpdate(latest) {
  const box = $('update-note');
  const mine = chrome.runtime.getManifest().version;
  box.hidden = !newer(latest, mine);
  if (box.hidden) return;
  box.innerHTML = `Update available: <b>v${esc(latest)}</b> (you have v${esc(mine)}). <a href="#" id="upd-dl">Download it</a>, unzip it over the old folder, then click ↻ Reload on this extension in chrome://extensions.`;
  $('upd-dl').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: st.server + '/extension/jobhunt-autofill.zip' }); });
}

// ------------------------------------------------------------- main view
function renderMain() {
  st.ready = true;
  show('main');
  const sel = $('sel-consultant');
  if (!st.consultants.length) {
    sel.innerHTML = '<option value="">No consultants yet - add one in Job Hunt</option>';
    $('btn-autofill').disabled = true;
  } else {
    sel.innerHTML = st.consultants.map((c) => `<option value="${c.id}" ${c.id === st.cid ? 'selected' : ''}>${esc(c.name)}${c.title ? ' - ' + esc(c.title) : ''}</option>`).join('');
  }
  loadProfile();
}

$('sel-consultant').addEventListener('change', async (e) => {
  st.cid = parseInt(e.target.value, 10) || null;
  st.original = null;
  await store({ cid: st.cid });
  resetTailor();
  st.matchResult = null;
  remember({ match: null });
  $('match-box').hidden = true;
  $('result-box').hidden = true;
  $('applied-card').hidden = true;
  loadProfile();
  refreshStatus();
});

async function loadProfile() {
  st.profile = null;
  $('info-box').innerHTML = '';
  if (!st.cid) return;
  try {
    const d = await api(`/api/ext/consultants/${st.cid}`);
    st.profile = d;
    const p = d.profile;
    showResumeName();
    const rows = [['Name', p.full_name], ['Email', p.email], ['Phone', p.phone], ['LinkedIn', p.linkedin_url], ['Location', p.location],
      ['Work authorization', p.visa_status],
      ...Object.entries(p.work_auth || {}).map(([c, r]) => [`Authorized / sponsorship (${c}${c === p.home_country ? ', home' : ''})`,
        r.authorized || r.sponsorship ? `${r.authorized || 'not set'} / ${r.sponsorship || 'not set'}` : 'Not set - left for you']),
      ['Experience', p.years_experience ? p.years_experience + ' years' : ''], ['Rate / salary', p.expected_salary], ['Notice period', p.notice_period], ['Current CTC', p.current_ctc], ['F2F interview', p.f2f_ready],
      ['Relocate', p.willing_to_relocate], ['Degree', [p.highest_degree, p.field_of_study].filter(Boolean).join(', ')], ['University', p.university]];
    $('info-box').innerHTML = rows.map(([k, v]) => `<div class="kv"><span>${k}</span><b>${esc(v || '—')}</b></div>`).join('') +
      (d.missing && d.missing.length ? `<p class="warn">Not filled in Job Hunt yet: ${esc(d.missing.join(', '))}. Those questions will be left for you.</p>` : '') +
      `<button class="btn wide" id="btn-edit-info">Edit in Job Hunt ↗</button>`;
    $('btn-edit-info').addEventListener('click', () => chrome.tabs.create({ url: d.edit_url }));
  } catch (e) {
    if (e.auth) return start();
    $('info-box').innerHTML = `<p class="warn">${esc(e.message)}</p>`;
  }
}

for (const [row, box] of [['row-info', 'info-box'], ['row-resume', 'resume-box']]) {
  $(row).addEventListener('click', () => { $(box).hidden = !$(box).hidden; $(row).classList.toggle('open', !$(box).hidden); });
}

// ------------------------------------------------------------- the page
async function targetTab() {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active && /^https?:/.test(active.url || '')) return active;
  // the panel opened as a normal tab (or a non-web page is active): use the most recent web page tab
  const tabs = (await chrome.tabs.query({ lastFocusedWindow: true })).filter((t) => /^https?:/.test(t.url || ''));
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return tabs[0] || null;
}

async function inject(tabId, allFrames) {
  await chrome.scripting.executeScript({ target: { tabId, allFrames }, files: ['filler.js'] });
}

// What the panel knows is kept per job, not per tab: going to another tab, an Apply that opens another tab or site, or
// reopening the panel keeps the job, its match and its tailored resume, so the AI isn't paid for twice.
// (chrome.storage.session: gone when the browser closes.)
const MAX_JOBS = 8;
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const normTitle = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const GENERIC_TITLE = /\b(apply|application|careers?|jobs?|sign in|log ?in|create account|welcome|home|workday|icims|greenhouse|lever|taleo|smartrecruiters)\b/i;
const isThin = (read) => !!read.isApplyStep || (read.description || '').length < 300;
const APPLY_SITE = /^smartapply\./;       // a job board's own application steps (Indeed): always the job that opened them

function remember(fields) {
  const rec = st.jobs[st.jobKey];
  if (!rec) return;
  Object.assign(rec, fields, { cid: st.cid, used: Date.now() });
  saveJobs();
}

async function saveJobs() {
  Object.keys(st.jobs).sort((a, b) => st.jobs[b].used - st.jobs[a].used).slice(MAX_JOBS).forEach((k) => { delete st.jobs[k]; });
  Object.keys(st.tabJob).forEach((t) => { if (!st.jobs[st.tabJob[t]]) delete st.tabJob[t]; });
  // too big to store: everything still works until the panel closes
  try { await chrome.storage.session.set({ jhJobs: st.jobs, jhTabJob: st.tabJob }); } catch (e) { /* ignore */ }
}

// Is the page still the job we knew, further along (the form), or a new one?
// A LinkedIn posting's own id: /jobs/view/<id>, ?currentJobId=<id> (the search view), or a post's link. Two different
// ones are two jobs, even in the same tab (LinkedIn is browsed job after job in one tab).
function linkedinPostingId(url) {
  const u = String(url || '');
  if (!/^https:\/\/([a-z]+\.)?linkedin\.com\//.test(u)) return '';
  const m = u.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})/) || u.match(/[?&]currentJobId=(\d+)/) || u.match(/\/(posts\/[^/?#]+|feed\/update\/[^/?#]+)/);
  return m ? m[1] : '';
}

// The site's page after Submit ("Application submitted", "Thank you for applying"): still the job just applied to -
// never a job of its own (it was saved as a job called "Application already received").
const CONFIRM_PAGE = /application (was |has been )?(submitted|received|already received|complete|completed|sent)|already applied|thank(s| you)[^.!]{0,40}(appl|interest|submit)|we('ve| have) received your application/i;
const isConfirmPage = (read) => CONFIRM_PAGE.test(`${read.title || ''} ${String(read.description || '').slice(0, 400)}`);

function continuesJob(known, read, openedByIt) {
  const ka = linkedinPostingId(known.url), kb = linkedinPostingId(read.url);
  if (ka && kb && ka !== kb) return false;
  if (isConfirmPage(read)) return true;
  // a page publishing its own job posting under another title is another job (two postings on one careers site)
  if (read.posting && normTitle(read.title) && normTitle(known.title) && normTitle(read.title) !== normTitle(known.title)) return false;
  const a = normTitle(known.title), b = normTitle(read.title);
  const sameHost = [hostOf(known.url), hostOf(known.formUrl)].includes(hostOf(read.url));
  if (a && a === b && (!sameHost || !known.company || !read.company || known.company === read.company)) return true;
  if (sameHost || openedByIt) return isThin(read);
  if (APPLY_SITE.test(hostOf(read.url))) return true;
  // the same tab, on another site: only an application form that doesn't name another job
  return (!!read.isApplyStep || (isThin(read) && read.fields >= 2)) && (!b || GENERIC_TITLE.test(read.title) || a.includes(b) || b.includes(a));
}

// ------------------------------------------------------------- Apply on site (Job Hunt -> the company's site)
// The click opened this panel and said which consultant and Job Hunt job: the consultant is picked, and the first job
// page read after it (the link it opened, or where that link went - within 3 minutes) is linked to that job, so a
// resume tailored here, Applied and messages land on the job the portal shows.
const PENDING_MS = 15 * 60 * 1000;      // a sign-in page first (Workday) can take a while
const sameLink = (a, b) => String(a || '').split(/[?#]/)[0].replace(/\/$/, '') === String(b || '').split(/[?#]/)[0].replace(/\/$/, '');

async function applyPending() {
  if (!st.ready) return;
  const { jhPending: p } = await chrome.storage.session.get('jhPending');
  if (!p || Date.now() - p.at > PENDING_MS) return;
  st.pending = p;
  if (p.cid && p.cid !== st.cid && st.consultants.some((c) => c.id === p.cid)) {
    $('sel-consultant').value = String(p.cid);
    $('sel-consultant').dispatchEvent(new Event('change'));
  } else {
    readPage();
  }
}

function linkPending(tab) {
  const p = st.pending;
  const rec = st.jobs[st.jobKey];
  if (!p || !p.job_id || !rec || rec.jhJobId || Date.now() - p.at > PENDING_MS) return;
  if (hostOf(tab.url) === hostOf(st.server)) return;                     // the Job Hunt page itself
  const sameSite = hostOf(tab.url) === hostOf(p.url) || hostOf(rec.job.url) === hostOf(p.url);
  if (!sameLink(tab.url, p.url) && !sameLink(rec.job.url, p.url) && !sameSite && Date.now() - p.at > 60 * 1000) return;
  rec.jhJobId = p.job_id;
  rec.cid = p.cid || rec.cid;
  st.pending = null;
  chrome.storage.session.remove('jhPending');
  saveJobs();
  refreshStatus();
}
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'session' && changes.jhPending && changes.jhPending.newValue) applyPending(); });

function placeJob(tab, read) {
  const own = st.tabJob[tab.id];
  const opener = !own && tab.openerTabId ? st.tabJob[tab.openerTabId] : null;
  const forced = st.applyFrom && st.jobs[st.applyFrom] && isThin(read) ? st.applyFrom : null;   // Autofill just clicked this job's Apply
  const base = forced || (st.jobs[own] ? own : opener);
  const known = st.jobs[base];
  if (known && hostOf(known.job.url) !== hostOf(st.server) && (forced || continuesJob(known.job, read, !!opener))) {
    // the job keeps its posting's link: an apply step's link changes, and Applied / "already on this job" go by the posting
    known.job = isThin(read) || isConfirmPage(read) ? { ...known.job, formUrl: read.url, fields: read.fields, isApplyStep: read.isApplyStep }
      : { ...read, company: read.company || known.job.company,
          description: (read.description || '').length >= (known.job.description || '').length ? read.description : known.job.description };
    known.used = Date.now();
    st.tabJob[tab.id] = base;
    return base;
  }
  const seen = Object.keys(st.jobs).find((k) => {
    const j = st.jobs[k].job;
    if (j.url === read.url || j.formUrl === read.url) return true;
    if (!read.title || j.title !== read.title) return false;
    // the same job opened again by another link; without a company to compare, the same title on the same site
    return read.company && j.company ? j.company === read.company : hostOf(j.url) === hostOf(read.url);
  });
  if (seen) {
    st.jobs[seen].used = Date.now();
    st.tabJob[tab.id] = seen;
    return seen;
  }
  if (!read.title || (GENERIC_TITLE.test(read.title) && isThin(read)) || isConfirmPage(read)) return null;   // a sign-in / thank-you page
  const key = 'j' + Date.now() + Math.random().toString(36).slice(2, 6);
  st.jobs[key] = { job: read, cid: st.cid, used: Date.now() };
  st.tabJob[tab.id] = key;
  return key;
}

function showResumeName() {
  const original = st.profile && st.profile.profile.resume_filename;
  if (st.tailored) $('resume-name').textContent = `${st.tailored.filename} (tailored for this job)`;
  else if (st.profile) $('resume-name').textContent = original || 'No resume on file - upload one in Job Hunt';
  // said beside Autofill, so nobody sends the original believing the tailored resume is attached
  const note = $('attach-note');
  note.className = 'attach-note' + (st.tailored && $('chk-resume').checked ? ' ok' : '');
  note.textContent = !$('chk-resume').checked ? 'No resume will be attached.'
    : st.tailored ? `Will attach the tailored resume: ${st.tailored.filename}`
    : original ? `Will attach the original resume: ${original}` : 'No resume on file to attach.';
}
$('chk-resume').addEventListener('change', showResumeName);

// this job's match, suggested changes and tailored resume, back on screen
function showJobState() {
  const rec = st.jobs[st.jobKey];
  const mine = rec && rec.cid === st.cid;
  st.matchResult = mine ? rec.match || null : null;
  st.tailorReview = mine ? rec.review || null : null;
  st.tailored = mine ? rec.tailored || null : null;
  if (st.matchResult) renderMatch(st.matchResult); else $('match-box').hidden = true;
  if (st.tailored) renderTailorDone();
  else if (st.tailorReview) renderTailorReview();
  else { $('tailor-box').hidden = true; $('tailor-box').innerHTML = ''; }
  showResumeName();
}

async function readPage() {
  if (!st.ready) return;                             // page events while connecting: the consultant isn't known yet
  const seq = ++st.readSeq;
  const tab = await targetTab();
  if (!tab) { renderJob(null, 'Open a job page'); return; }
  const before = st.jobKey;
  if (LI_PROFILE_PAGE.test(tab.url || '')) {
    st.job = null;
    st.jobKey = null;
    if (before) showJobState();
    renderJob(null, 'LinkedIn profile - outreach below');
    refreshStatus();
    readPoster(tab, null, seq);
    return;
  }
  try {
    await inject(tab.id, false);
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.JH.readJob() });
    if (seq !== st.readSeq) return;                  // a newer read is on its way
    const read = r && r.result;
    st.jobKey = read ? placeJob(tab, read) : null;
    st.job = st.jobKey ? st.jobs[st.jobKey].job : read;
    linkPending(tab);
    saveJobs();
    if (st.jobKey !== before) showJobState();
    renderJob(st.job);
    refreshStatus();
    readPoster(tab, read, seq);                       // this page as read - not the job an apply flow carries over
  } catch (e) {
    if (seq !== st.readSeq) return;
    st.job = null;
    st.jobKey = null;
    if (before) showJobState();
    renderJob(null, 'Job Hunt can\'t read this page');
    refreshStatus();
    $('poster-card').hidden = true;
  }
}

// Already on this job? A warning before Autofill, not a block: re-applying can be right.
async function refreshStatus() {
  const box = $('job-status');
  const job = st.job, cid = st.cid;
  if (!job || !job.title || !cid) { box.hidden = true; return; }
  try {
    const d = await api('/api/ext/job-status', { method: 'POST', body: { candidate_id: cid, job: { title: job.title, company: job.company, url: job.url } } });
    if (st.cid !== cid || !st.job || st.job.title !== job.title) return;
    $('btn-save').classList.toggle('on', !!d.found);
    useSiteTailored(d.tailored, cid);
    showMessaged(d.messaged);
    if (d.found && d.stage === 'Applied') { $('btn-mark-applied').textContent = '✓ Applied'; $('btn-mark-applied').classList.add('done'); }
    box.hidden = !d.found || d.stage === 'Saved';
    if (box.hidden) return;
    const who = (st.consultants.find((c) => c.id === cid) || {}).name || 'This consultant';
    box.textContent = `⚠ ${who} is already on this job: ${d.label}${d.date ? ' on ' + d.date : ''}${d.resume ? ' with ' + d.resume : ''}.`;
  } catch (e) {
    box.hidden = true;
  }
}

// A resume already tailored for this job in Job Hunt (Resume Optimizer / job page): attached instead of the original,
// so it isn't tailored - and paid for - again. "Attach the original resume instead" still switches back.
async function useSiteTailored(t, cid) {
  if (!t || st.tailored || st.cid !== cid) return;
  const rec = st.jobs[st.jobKey];
  if (rec && rec.cid === cid && rec.originalChosen) return;
  try {
    const f = await api(`/api/ext/versions/${t.version_id}`);
    if (st.cid !== cid || st.tailored) return;
    st.tailored = { version_id: f.version_id, key: `v${f.version_id}`, filename: f.filename, mime: f.mime, base64: f.base64,
                    original: '', changes: [], fromSite: true };
    remember({ tailored: st.tailored });
    renderTailorDone();
    showResumeName();
  } catch (e) { /* the original stays */ }
}

// ------------------------------------------------------------- LinkedIn outreach (jobs, recruiter posts, profiles)
// Short fixed messages from the consultant's own LinkedIn: to the job's poster, a recruiter at the company, or an
// employee / alumnus for a referral. The extension opens Message (or Connect -> Add a note) and types; the person
// clicks Send; Job Hunt logs it on the consultant's application. No AI, no credits.
const LI_JOB_PAGE = /^https:\/\/([a-z]+\.)?linkedin\.com\/(jobs\/|feed\/update\/|posts\/)/;
const LI_PROFILE_PAGE = /^https:\/\/([a-z]+\.)?linkedin\.com\/in\/[^/?#]+\/?(\?|#|$)/;
const NOTE_LIMIT = 300;      // a connection note with Premium (200 on a free account)
const RECRUITER_TITLE = /recruit|talent|sourc(er|ing)|hiring|staffing|acquisition|\bhr\b|human resources|people partner/i;
const LI_TEMPLATES = {
  poster: (f, role) => `Hi ${f}, I saw your posting for ${role}. I'm interested in this position and would love to connect. Thank you!`,
  recruiter: (f, role) => `Hi ${f}, I saw the opening for ${role}. I'm interested in this position and would love to connect. Thank you!`,
  referral: (f, role) => `Hi ${f}, I'm applying for ${role}. Would you be open to referring me? Thank you!`,
};

function liRole() {
  const j = st.liJob || {};
  const title = /^(post|linkedin|feed)$/i.test(j.title || '') ? '' : j.title;
  return title ? `the ${title} role${j.company ? ' at ' + j.company : ''}` : 'this role';
}

function liMessage() {
  const who = st.liPick;
  const first = ((who && who.name) || '').split(/\s+/)[0] || 'there';
  return LI_TEMPLATES[$('li-kind').value](first, liRole());
}

function posterCount() {
  const n = $('poster-msg').value.trim().length;
  $('poster-count').textContent = `${n} / ${NOTE_LIMIT} characters` + (n > NOTE_LIMIT ? ' - too long for a connection note (fine for a message / InMail)' : '');
  $('poster-count').className = n > NOTE_LIMIT ? 'warn' : 'hint';
}

// everyone the card can offer, best first: the poster, the profile being viewed, then referral contacts
function liPeople() {
  const p = st.liPeople || {};
  const out = [];
  if (p.poster) out.push({ ...p.poster, kind: 'poster', tag: 'Job poster' });
  if (p.profile) out.push({ ...p.profile, kind: RECRUITER_TITLE.test(p.profile.title || '') ? 'recruiter' : 'referral', tag: 'This profile' });
  (p.reach || []).forEach((r) => out.push({ ...r, kind: 'referral', tag: 'Ask for a referral' }));
  return out;
}

function renderOutreach() {
  const people = liPeople();
  const j = st.liJob;
  $('li-job').innerHTML = j && j.title ? `About <b>${esc(j.title)}</b>${j.company ? ' at ' + esc(j.company) : ''}`
    : j ? 'About the LinkedIn post you opened last (no role read from it - add the role to the message).' : 'Open the LinkedIn job first, then the person.';
  if (!people.some((x) => st.liPick && x.url === st.liPick.url)) st.liPick = people[0] || null;
  $('li-people').innerHTML = people.map((x, i) => `<label class="li-person"><input type="radio" name="li-person" value="${i}" ${st.liPick && x.url === st.liPick.url ? 'checked' : ''}>
      <span><b>${esc(x.name)}</b> <small class="li-tag">${esc(x.tag)}</small><br><small>${esc(x.title || '')}</small></span></label>`).join('');
  document.querySelectorAll('input[name="li-person"]').forEach((r) => r.addEventListener('change', () => {
    st.liPick = people[parseInt(r.value, 10)];
    $('li-kind').value = st.liPick.kind;
    st.liKey = null;
    renderOutreach();
  }));
  $('poster-missing').hidden = people.length > 0;
  $('poster-link').hidden = people.length > 0;
  const company = (j && j.company) || '';
  $('btn-li-recruiters').hidden = !company;
  $('btn-li-recruiters').textContent = `🔎 Find recruiters at ${company}`;
  const key = `${st.cid}|${(j && j.url) || ''}|${(st.liPick && st.liPick.url) || ''}|${(st.liPick && st.liPick.name) || ''}`;
  if (st.liKey !== key) {              // a new job / person: the template again (an edit stays while it's the same one)
    st.liKey = key;
    if (st.liPick) $('li-kind').value = st.liPick.kind;
    $('poster-msg').value = liMessage();
  }
  posterCount();
}

async function rememberLiJob(job) {
  st.liJob = { title: job.title || '', company: job.company || '', url: job.url || '' };
  await chrome.storage.session.set({ jhLiJob: st.liJob });
}

// job: what this tab's read found; seq: that read's number - an older, slower read never overwrites a newer page's job
async function readPoster(tab, job, seq) {
  const card = $('poster-card');
  const onJob = tab && LI_JOB_PAGE.test(tab.url || '');
  const onProfile = tab && LI_PROFILE_PAGE.test(tab.url || '');
  if (!st.liJob) st.liJob = (await chrome.storage.session.get('jhLiJob')).jhLiJob || null;
  if (seq != null && seq !== st.readSeq) return;
  if (!st.cid || !(onJob || (onProfile && st.liJob))) { card.hidden = true; st.liPeople = null; return; }
  if (onJob && job) await rememberLiJob(job);                 // a post without a readable role still replaces the last job
  let people = null;
  try {
    await inject(tab.id, false);
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => (window.JH && window.JH.readLinkedInPeople ? window.JH.readLinkedInPeople() : null) });
    people = r && r.result;
  } catch (e) { people = null; }
  if (seq != null && seq !== st.readSeq) return;
  st.liPeople = people || {};
  st.liTab = tab;
  card.hidden = false;
  renderOutreach();
}

function showMessaged(m) {
  const box = $('poster-status');
  box.hidden = !m;
  if (m) box.textContent = `⚠ Already contacted on LinkedIn for this job${m.date ? ' on ' + m.date : ''}${m.detail ? ' - ' + m.detail : ''}.`;
}

$('poster-msg').addEventListener('input', posterCount);
$('li-kind').addEventListener('change', () => { $('poster-msg').value = liMessage(); posterCount(); });
$('btn-poster-find').addEventListener('click', async () => { st.liKey = null; readPoster(await targetTab()); });
$('btn-li-recruiters').addEventListener('click', () => {
  const company = (st.liJob && st.liJob.company) || '';
  if (!company) return;
  chrome.tabs.create({ url: 'https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent(`${company} recruiter talent acquisition`) });
  flash('Open a recruiter\'s profile - this card then offers to message them about the job.');
});
$('btn-poster-type').addEventListener('click', async () => {
  const typed = $('poster-link').value.trim();
  const m = typed.match(/^https?:\/\/([a-z]+\.)?linkedin\.com\/in\/[^/?#\s]+/i);
  const pick = st.liPick || (m ? { name: '', url: m[0].replace(/^http:/, 'https:') + '/', kind: $('li-kind').value } : null);
  const text = $('poster-msg').value.trim();
  if (!pick || !pick.url) { flash('Pick a person, or paste their LinkedIn profile link (linkedin.com/in/...).', true); return; }
  if (!text) { flash('Write the message first.', true); return; }
  const job = st.liJob || {};
  const how = $('li-how').value === 'message' ? 'message' : 'note';
  if (how === 'note' && text.length > NOTE_LIMIT) { flash(`A connection note allows ${NOTE_LIMIT} characters - shorten the message, or send it as a Message.`, true); return; }
  const draft = { c: st.cid, k: how, w: $('li-kind').value, m: text, n: pick.name || '',
                  j: { title: job.title || 'Recruiter post', company: job.company || '', url: job.url || '' } };
  const here = await targetTab();
  if (here && LI_PROFILE_PAGE.test(here.url || '') && here.url.split(/[?#]/)[0].replace(/\/?$/, '/') === pick.url) {
    // the person's profile is the page open now: type here
    await chrome.storage.session.set({ ['jhLi' + here.id]: { p: null, c: draft.c, j: draft.j, k: draft.k, w: draft.w, m: draft.m, n: draft.n } });
    await chrome.scripting.executeScript({ target: { tabId: here.id }, files: ['linkedin.js'] });
    return;
  }
  chrome.tabs.create({ url: pick.url.split('#')[0] + '#jh-li=' + encodeURIComponent(JSON.stringify(draft)) });
});

function renderJob(job, emptyText) {
  $('btn-save').classList.remove('on');
  $('btn-mark-applied').textContent = '✓ Mark as applied';
  $('btn-mark-applied').classList.remove('done');
  if (!job || !job.title) {
    $('job-logo').textContent = '?';
    $('job-company').textContent = emptyText || 'Open a job page';
    $('job-title').textContent = '';
    $('job-chips').innerHTML = '';
    return;
  }
  const initials = (job.company || job.title).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  $('job-logo').textContent = initials || '?';
  $('job-company').textContent = job.company || '';
  $('job-title').textContent = job.title;
  let host = '';
  try { host = new URL(job.url).hostname.replace(/^www\./, ''); } catch (e) { /* ignore */ }
  $('job-chips').innerHTML = [job.location, host].filter(Boolean).map((c) => `<span class="chip">${esc(c)}</span>`).join('');
}

chrome.tabs.onActivated.addListener(() => { $('result-box').hidden = true; $('applied-card').hidden = true; readPage(); });
// A full load, or an in-page move (LinkedIn goes feed -> post -> profile without reloading: only the address
// changes) - read the page again once the new one has drawn.
let pageMoveTimer = null;
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'complete') { readPage(); return; }
  if (info.url) {
    clearTimeout(pageMoveTimer);
    pageMoveTimer = setTimeout(readPage, 1200);
  }
});

// ------------------------------------------------------------- match / save
$('btn-match').addEventListener('click', async () => {
  const box = $('match-box');
  box.hidden = false;
  if (!st.job || !st.cid) { box.innerHTML = '<p class="warn">Open a job page and pick a consultant.</p>'; return; }
  box.innerHTML = '<p class="hint">Checking the match…</p>';
  try {
    const m = await api('/api/ext/match', { method: 'POST', body: { candidate_id: st.cid, job: st.job } });
    st.matchResult = m;
    remember({ match: m });
    renderMatch(m);
  } catch (e) {
    box.innerHTML = `<p class="warn">${esc(e.message)}</p>`;
  }
});

function renderMatch(m) {
  const box = $('match-box');
  box.hidden = false;
  if (m.score == null) { box.innerHTML = `<p class="warn">${esc(m.note)}</p>`; return; }
  const col = m.score >= 75 ? 'var(--green)' : m.score >= 50 ? 'var(--blue)' : 'var(--amber)';
  const word = m.score >= 75 ? 'STRONG MATCH' : m.score >= 50 ? 'GOOD MATCH' : 'STRETCH';
  box.innerHTML = `<div class="match"><div class="ring" style="background:conic-gradient(${col} ${m.score}%, #e5e7eb 0)"><span>${m.score}%</span></div>
    <div><b style="color:${col};font-size:12px">${word}</b><div class="hint" style="text-align:left;margin:2px 0">${esc(m.note || '')}</div></div></div>
    ${m.matched && m.matched.length ? `<div class="tags">${m.matched.map((t) => `<span class="tag ok">✓ ${esc(t)}</span>`).join('')}</div>` : ''}
    ${m.missing && m.missing.length ? `<div class="tags">${m.missing.map((t) => `<span class="tag no">✗ ${esc(t)}</span>`).join('')}</div>` : ''}
    <button class="btn wide" id="btn-tailor">✨ Tailor resume for this job</button>`;
  $('btn-tailor').addEventListener('click', tailorAnalyze);
}

// ------------------------------------------------------------- tailor the resume for this job
// Same steps as Job Hunt: the match + suggested changes (ticked when the resume shows them) -> only the ticked
// changes are made -> a preview of what changed -> Autofill attaches that tailored resume (or the original).
function resetTailor() {
  st.tailored = null;
  st.tailorReview = null;
  remember({ tailored: null, review: null });
  $('tailor-box').hidden = true;
  $('tailor-box').innerHTML = '';
  showResumeName();
}

function tailorChecked() { return [...document.querySelectorAll('#tailor-box input[data-ch]:checked')].map((i) => i.dataset.ch); }

function tailorProjected() {
  const r = st.tailorReview || { items: [], initial: 0, target: 0 };
  const on = new Set(tailorChecked());
  const counted = r.items.filter((i) => i.kind !== 'missing');
  const share = counted.length ? counted.filter((i) => on.has(i.id)).length / counted.length : 0;
  const extra = r.items.filter((i) => i.kind === 'missing' && on.has(i.id)).length * 3;
  return Math.min(98, Math.round(r.initial + (r.target - r.initial) * share + extra));
}

function tailorChanged() {
  const n = tailorChecked().length;
  $('tl-proj').textContent = n ? `about ${tailorProjected()}%` : 'no change';
  $('btn-tl-apply').textContent = n ? `Apply ${n} change${n === 1 ? '' : 's'}` : 'Tick a change first';
  $('btn-tl-apply').disabled = !n;
}

async function tailorAnalyze() {
  const box = $('tailor-box');
  box.hidden = false;
  if (!st.job || !st.cid) { box.innerHTML = '<p class="warn">Open a job page and pick a consultant.</p>'; return; }
  box.innerHTML = '<p class="hint">Checking what to change…</p>';
  try {
    // the Match already brought the suggestions; ask only when it came from the free keyword check
    const known = st.matchResult && st.matchResult.review;
    const review = known || (await api('/api/ext/tailor', { method: 'POST', body: { candidate_id: st.cid, job: st.job, mode: 'analyze' } })).review;
    st.tailorReview = review;
    remember({ review });
    renderTailorReview();
  } catch (e) {
    box.innerHTML = `<p class="warn">${esc(e.message)}</p>`;
  }
}

function renderTailorReview() {
  const box = $('tailor-box');
  box.hidden = false;
  const why = (i) => i.kind === 'align' ? 'Rewords the summary and latest project - no new facts.'
    : i.kind === 'safe' ? `In the resume: "${esc(i.evidence)}"`
    : i.kind === 'unproven' ? "The resume doesn't say it - tick only if it's true."
    : "Not in the resume - only if the consultant really has it (Skills only).";
  const item = (i) => `<label class="tl-item"><input type="checkbox" data-ch="${esc(i.id)}"${i.checked ? ' checked' : ''}><span>${esc(i.label)}<small>${why(i)}</small></span></label>`;
  const group = (title, color, list) => list.length ? `<div class="tl-group" style="color:${color}">${title}</div>${list.map(item).join('')}` : '';
  const items = st.tailorReview.items;
  box.innerHTML = `<b>Tailor the resume</b> <span class="hint">- only the ticked changes are made</span>
    ${group('Backed by the resume', 'var(--green)', items.filter((i) => i.kind === 'align' || i.kind === 'safe'))}
    ${group('Not stated in the resume', 'var(--amber)', items.filter((i) => i.kind === 'unproven'))}
    ${group('Not in the resume', 'var(--red)', items.filter((i) => i.kind === 'missing'))}
    <div class="tl-proj">Match ${esc(st.tailorReview.initial)}% → <b id="tl-proj"></b></div>
    <p class="warn" id="tl-layout-warning" role="status" hidden></p>
    <label id="tl-layout-choice"${/\.pdf$/i.test(st.profile?.profile?.resume_filename || '') ? '' : ' hidden'}><input type="checkbox" id="tl-reflow"> Allow a standard PDF layout if the edits do not fit</label>
    <div class="row"><button class="btn primary" id="btn-tl-apply">Apply</button><button class="btn" id="btn-tl-cancel">Keep the original</button></div>`;
  let pendingReview = null;
  box.querySelectorAll('input[data-ch]').forEach((i) => i.addEventListener('change', () => {
    $('tl-layout-warning').hidden = true;
    tailorChanged();
  }));
  $('btn-tl-apply').addEventListener('click', async () => { pendingReview = await tailorApply(pendingReview); });
  $('btn-tl-cancel').addEventListener('click', resetTailor);
  tailorChanged();
}

async function tailorApply(pendingReview) {
  const ids = tailorChecked();
  if (!ids.length) return;
  const btn = $('btn-tl-apply');
  const inputs = $('tailor-box').querySelectorAll('input');
  inputs.forEach((input) => { input.disabled = true; });
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span>Making the changes…';
  try {
    const allowReflow = $('tl-reflow').checked;
    const selection = JSON.stringify(ids);
    const sameEdits = pendingReview && pendingReview.selection === selection;
    // Keep the edits in this review until the user chooses a layout or changes the selection.
    if (sameEdits && !allowReflow) {
      $('tl-layout-warning').hidden = false;
      return pendingReview;
    }
    const d = await api('/api/ext/tailor', { method: 'POST', body: { candidate_id: st.cid, job: st.job, mode: 'apply', approved: ids, allow_pdf_reflow: allowReflow, pdf_review: sameEdits ? pendingReview.ticket : undefined } });
    if (!btn.isConnected) return;
    const box = $('tailor-box');
    if (d.can_reflow) {
      const warning = $('tl-layout-warning');
      warning.textContent = d.reason;
      warning.hidden = false;
      $('tl-layout-choice').hidden = false;
      return { ticket: d.pdf_review, selection };
    }
    if (!d.changed) { box.innerHTML = `<p class="warn">${esc(d.reason)}</p><p class="hint">Autofill attaches the original resume.</p>`; return; }
    st.tailored = { version_id: d.version_id, key: `v${d.version_id}`, filename: d.filename, mime: d.mime, base64: d.base64, original: d.original_text || '', changes: d.changes };
    remember({ tailored: st.tailored });
    showResumeName();
    renderTailorDone();
  } catch (e) {
    if (!btn.isConnected) return;
    flash(e.message, true);
    return e.status === 409 ? null : pendingReview;
  } finally {
    if (btn.isConnected) {
      inputs.forEach((input) => { input.disabled = false; });
      tailorChanged();
      if (!$('tl-layout-warning').hidden) $('tl-reflow').focus();
    }
  }
}

function renderTailorDone() {
  const box = $('tailor-box');
  const t = st.tailored;
  box.hidden = false;
  const list = t.changes.map((c) => `<li>${c.before ? `<s>${esc(c.before)}</s><br>` : ''}<span>${esc(c.after)}</span></li>`).join('');
  box.innerHTML = `<b style="color:var(--green)">${t.fromSite ? '✓ Tailored for this job in Job Hunt' : `✓ ${t.changes.length} change${t.changes.length === 1 ? '' : 's'} made`}</b>
    <p class="hint">Autofill attaches <b>${esc(t.filename)}</b> (saved in Job Hunt).</p>
    <div class="row"><button class="btn" id="btn-tl-preview">👁 Preview resume</button><button class="btn" id="btn-tl-download">⬇ Download</button></div>
    <ul class="tl-changes">${list}</ul>
    <button class="link-btn" id="btn-tl-orig">Attach the original resume instead</button>`;
  $('btn-tl-orig').addEventListener('click', () => { resetTailor(); remember({ originalChosen: true }); });
  $('btn-tl-preview').addEventListener('click', () => previewResume(st.tailored));
  $('btn-tl-download').addEventListener('click', () => downloadResume(st.tailored));
}

// ------------------------------------------------------------- the resume Autofill attaches: preview / download
async function currentResume() {
  if (st.tailored) return st.tailored;
  if (!st.cid || !st.profile || !st.profile.profile.resume_filename) return null;
  if (st.original && st.original.cid === st.cid) return st.original.file;
  const file = await api(`/api/ext/consultants/${st.cid}/resume`);
  file.key = `original-${st.cid}`;
  st.original = { cid: st.cid, file };
  return file;
}

function resumeBlob(r) {
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: r.mime || 'application/octet-stream' });
}

function downloadResume(r) {
  if (!r) { flash('No resume on file - upload one in Job Hunt.', true); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(resumeBlob(r));
  a.download = r.filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function previewResume(r) {
  if (!r) { flash('No resume on file - upload one in Job Hunt.', true); return; }
  await chrome.storage.session.set({ jhPreview: { filename: r.filename, mime: r.mime, base64: r.base64, original: r.original || '', changes: r.changes || [] } });
  chrome.tabs.create({ url: chrome.runtime.getURL('preview.html') });
}

async function withResume(fn) {
  try { fn(await currentResume()); } catch (e) { flash(e.message, true); }
}
$('btn-res-preview').addEventListener('click', () => withResume(previewResume));
$('btn-res-download').addEventListener('click', () => withResume(downloadResume));

$('btn-save').addEventListener('click', async () => {
  if (!st.job || !st.cid) return;
  try {
    await api('/api/ext/save-job', { method: 'POST', body: { candidate_id: st.cid, job: st.job } });
    $('btn-save').classList.add('on');
    $('btn-save').title = 'Saved to Job Hunt';
    flash('Saved to the consultant\'s Applications.');
  } catch (e) { flash(e.message, true); }
});

function flash(text, bad) {
  const h = $('autofill-hint');
  h.textContent = text;
  h.style.color = bad ? 'var(--red)' : 'var(--green)';
  setTimeout(() => { h.textContent = 'Reads this page and fills the application form. You check it and click Submit.'; h.style.color = ''; }, 4000);
}

// ------------------------------------------------------------- the job's country (work authorization by country)
const CA_PLACE = /\b(canada|ontario|quebec|qu[eé]bec|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland|toronto|vancouver|montr[eé]al|calgary|ottawa|edmonton|mississauga|winnipeg|brampton|markham|waterloo)\b|,\s*(on|bc|qc|ab|mb|sk|ns|nb|nl|pe)\b/i;
const IN_PLACE = /\b(india|bengaluru|bangalore|hyderabad|chennai|pune|mumbai|delhi|new delhi|noida|gurgaon|gurugram|kolkata|ahmedabad|kochi|coimbatore|jaipur|chandigarh|trivandrum|thiruvananthapuram|indore|visakhapatnam)\b/i;
const US_PLACE = /\b(united states|usa|u\.s\.)\b|,\s*(al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc)\b/i;
function jobCountry(job) {
  const host = hostOf((job && job.url) || '');
  if (/^ca\.(indeed|linkedin)\.com$|\.ca$/.test(host)) return 'Canada';
  if (/^in\.(indeed|linkedin)\.com$|naukri\.com$|foundit\.in$|\.in$/.test(host)) return 'India';
  const loc = String((job && job.location) || '');
  if (CA_PLACE.test(loc)) return 'Canada';
  if (IN_PLACE.test(loc)) return 'India';
  if (US_PLACE.test(loc)) return 'United States';
  return '';
}
function fillProfile() {
  return { ...st.profile.profile, job_country: jobCountry(st.job) };
}

// ------------------------------------------------------------- autofill
$('btn-autofill').addEventListener('click', () => autofill());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fields in any frame of the tab (0 while a new step is still loading)
async function fieldCount(tabId) {
  try {
    await inject(tabId, true);
    const out = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => (window.JH ? window.JH.formFieldCount() : 0) });
    return out.reduce((n, f) => n + (f.result || 0), 0);
  } catch (e) { return 0; }
}

async function waitForForm(tabId, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await sleep(700);
    if (await fieldCount(tabId)) return true;
  }
  return false;
}

async function nextStepText(tabId) {
  const out = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => (window.JH ? window.JH.hasNext() : '') });
  return (out.find((f) => f.result) || {}).result || '';
}

async function goNext() {
  const tab = await targetTab();
  if (!tab) return;
  await inject(tab.id, true);
  const out = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => (window.JH ? window.JH.clickNext() : { clicked: false }) });
  if (!out.some((f) => f.result && f.result.clicked)) { flash('No Next button on this page.', true); return; }
  await sleep(1200);
  await waitForForm(tab.id, 10000);
  await readPage();
  autofill();
}

async function autofill(opened) {
  const btn = $('btn-autofill');
  const box = $('result-box');
  if (!st.cid) return;
  const tab = await targetTab();
  if (!tab) { flash('Open the application form first.', true); return; }
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span>Filling…';
  box.hidden = true;
  try {
    if (!st.profile) await loadProfile();
    await readPage();                                // a page built after it loaded (or the form that just opened)
    let resume = null;
    if ($('chk-resume').checked && st.tailored) {
      resume = st.tailored;                           // the resume tailored for this job (Tailor resume)
    } else if ($('chk-resume').checked && st.profile && st.profile.profile.resume_filename) {
      try { resume = await currentResume(); } catch (e) { resume = null; }
    }
    await inject(tab.id, true);
    const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: (p, r) => window.JH && window.JH.fill(p, r), args: [fillProfile(), resume] });
    const res = { filled: [], questions: [], needsYou: [], resumeAttached: false, fieldsSeen: 0 };
    for (const f of frames) {
      const r = f.result;
      if (!r) continue;
      res.filled.push(...r.filled); res.questions.push(...r.questions); res.needsYou.push(...r.needsYou);
      res.resumeAttached = res.resumeAttached || r.resumeAttached; res.fieldsSeen += r.fieldsSeen;
    }
    // the site really took the resume? (a custom uploader can ignore it - then it is said, not "Resume attached")
    if (res.resumeAttached) {
      const checks = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => (window.JH && window.JH.verifyResume ? window.JH.verifyResume() : null) });
      const done = checks.map((c) => c.result).filter((r) => r && r.checked);
      res.resumeConfirmed = !done.length || done.some((r) => r.confirmed);
    }
    // Workday's own lists (Country, Country Phone Code, State ...): opened and picked, after the plain fields
    const lists = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: (p) => (window.JH && window.JH.fillLists ? window.JH.fillLists(p) : null), args: [fillProfile()] });
    for (const f of lists) {
      const r = f.result;
      if (!r) continue;
      res.filled.push(...r.filled); res.needsYou.push(...r.needsYou);
      res.fieldsSeen += r.filled.length + r.needsYou.length;
    }
    // search-style dropdowns (Greenhouse / Lever / Ashby): picked from the profile; the rest go to the AI with their options
    const combos = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: (p) => (window.JH && window.JH.fillCombos ? window.JH.fillCombos(p) : null), args: [fillProfile()] });
    for (const f of combos) {
      const r = f.result;
      if (!r) continue;
      res.filled.push(...r.filled); res.needsYou.push(...r.needsYou); res.questions.push(...r.questions);
    }
    // search-as-you-type place boxes (Lever's "Current location"): the site's suggestion is picked
    const places = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: (p) => (window.JH && window.JH.fillPlaces ? window.JH.fillPlaces(p) : null), args: [fillProfile()] });
    for (const f of places) {
      const r = f.result;
      if (!r) continue;
      res.needsYou.push(...r.needsYou);
    }
    if (!res.fieldsSeen && !res.resumeAttached) {
      // a job page with no form yet: click the site's Apply button once, wait for the form, fill it
      if (!opened) {
        const clicked = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.JH.clickApply() });
        const c = clicked[0] && clicked[0].result;
        if (c && c.clicked) {
          btn.innerHTML = `<span class="spin"></span>Opening "${esc(c.text)}"…`;
          st.applyFrom = st.jobKey;
          await sleep(1500);
          const target = await targetTab();
          if (target && await waitForForm(target.id, 12000)) {
            btn.disabled = false;
            btn.textContent = 'Autofill';
            await readPage();
            st.applyFrom = null;
            return autofill(true);
          }
          st.applyFrom = null;
        }
      }
      const next = await nextStepText(tab.id).catch(() => '');
      box.hidden = false;
      box.innerHTML = next
        ? `<p class="warn">Nothing to fill on this step.</p><button class="btn primary wide" id="btn-next-step">Next page › (${esc(next)})</button>`
        : '<p class="warn">No application form on this page yet. Click the site\'s <b>Apply</b> button (or sign in), then Autofill again.</p>';
      if (next) $('btn-next-step').addEventListener('click', goNext);
      return;
    }
    let ai = { filled: [], left: res.questions.map((q) => q.id) };
    if (res.questions.length) {
      btn.innerHTML = '<span class="spin"></span>Answering questions…';
      try {
        const d = await api('/api/ext/answers', { method: 'POST', body: { candidate_id: st.cid, job: st.job || {}, questions: res.questions } });
        const out = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: (a) => window.JH && window.JH.fillAnswers(a), args: [d.answers || {}] });
        const done = new Set(out.flatMap((o) => (o.result ? o.result.filled : [])));
        const reused = new Set(d.reused || []);
        ai = { filled: [...done].filter((id) => !reused.has(id)), reused: [...done].filter((id) => reused.has(id)),
               left: res.questions.filter((q) => !done.has(q.id)).map((q) => q.id) };
      } catch (e) {
        res.aiError = e.message;
      }
    }
    const requiredLeft = res.questions.filter((q) => q.required && ai.left.includes(q.id));
    // the questions answered here (AI / reused): what ends up on the form is kept when the person marks Applied
    st.lastAnswers = { jobKey: st.jobKey, tabId: tab.id, questions: res.questions.filter((q) => !ai.left.includes(q.id)).map((q) => ({ id: q.id, label: q.label })) };
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: (ids) => window.JH && window.JH.markUnanswered(ids), args: [requiredLeft.map((q) => q.id)] });
    st.lastFill = res;
    const lines = [
      [`var(--green)`, `${res.filled.length} field${res.filled.length === 1 ? '' : 's'} filled from ${esc(st.profile.profile.full_name)}'s profile`],
      resume ? (res.resumeAttached && res.resumeConfirmed ? ['var(--green)', `Resume attached (${esc(resume.filename)})`]
        : res.resumeAttached ? ['var(--amber)', `The site didn't show the resume after Job Hunt attached it (its uploader may ignore it). <button class="link-btn" id="btn-res-dl2">⬇ Download ${esc(resume.filename)}</button> and upload it on the page yourself.`]
        : ['var(--red)', `Resume not attached - this page has no upload box Job Hunt can fill. <button class="link-btn" id="btn-res-dl2">⬇ Download ${esc(resume.filename)}</button> and upload it on the page.`]) : null,
      ai.filled.length ? ['var(--amber)', `${ai.filled.length} answer${ai.filled.length === 1 ? '' : 's'} written by AI - please check them`] : null,
      ai.reused && ai.reused.length ? ['var(--amber)', `${ai.reused.length} answer${ai.reused.length === 1 ? '' : 's'} reused from earlier applications (no AI) - please check them`] : null,
      res.aiError ? ['var(--red)', `AI answers unavailable: ${esc(res.aiError)}`] : null,
      requiredLeft.length || res.needsYou.length ? ['var(--red)', `Needs you: ${esc([...requiredLeft.map((q) => q.label), ...res.needsYou].slice(0, 6).join(' · '))}`] : null,
    ].filter(Boolean);
    const next = await nextStepText(tab.id).catch(() => '');
    box.hidden = false;
    box.innerHTML = lines.map(([c, t]) => `<div class="res-line"><span class="dot" style="background:${c}"></span><span>${t}</span></div>`).join('') +
      (next
        ? `<p class="hint" style="text-align:left;margin:8px 0">Check this page, then go to the next one - it is filled automatically.</p><button class="btn primary wide" id="btn-next-step">Next page › (${esc(next)})</button>`
        : '<p class="hint" style="text-align:left;margin:8px 0 0">Check the form, then click the site\'s Submit button yourself.</p>');
    if (next) $('btn-next-step').addEventListener('click', goNext);
    if ($('btn-res-dl2')) $('btn-res-dl2').addEventListener('click', () => downloadResume(resume));
    $('applied-ask').hidden = false;
    $('applied-done').hidden = true;
    $('applied-card').hidden = !!next;
  } catch (e) {
    box.hidden = false;
    box.innerHTML = `<p class="warn">${esc(e.auth ? 'Not connected - open Settings and connect again.' : e.message)}</p>`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Autofill';
  }
}

// ------------------------------------------------------------- did you apply?
async function markApplied() {
  const btn = $('btn-mark-applied');
  if (!st.job || !st.job.title || !st.cid) { showAppliedProblem('Open the job page first - Job Hunt cannot tell which job this is.'); return; }
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const tailored = st.tailored && $('chk-resume').checked ? st.tailored.version_id : null;
    await api('/api/ext/applied', { method: 'POST', body: { candidate_id: st.cid, job: st.job, version_id: tailored } });
    $('applied-ask').hidden = true;
    $('applied-done').hidden = false;
    btn.textContent = '✓ Applied';
    btn.classList.add('done');
    flash('Marked as Applied in Job Hunt.');
    refreshStatus();
    keepAnswers();
  } catch (e) {
    btn.textContent = '✓ Mark as applied';
    showAppliedProblem(e.message);
  } finally {
    btn.disabled = false;
  }
}
function showAppliedProblem(text) {
  const box = $('job-status');
  box.hidden = false;
  box.textContent = `⚠ Not marked as applied: ${text}`;
}
$('btn-applied').addEventListener('click', markApplied);
$('btn-mark-applied').addEventListener('click', markApplied);

// What went on the form for the questions answered here (AI / reused, with the person's edits): kept for this
// consultant, so the next form with the same question needs no AI.
async function keepAnswers() {
  const a = st.lastAnswers;
  if (!a || !a.questions.length || a.jobKey !== st.jobKey) return;
  try {
    const out = await chrome.scripting.executeScript({ target: { tabId: a.tabId, allFrames: true }, func: (ids) => (window.JH && window.JH.readAnswers ? window.JH.readAnswers(ids) : {}), args: [a.questions.map((q) => q.id)] });
    const values = Object.assign({}, ...out.map((o) => o.result || {}));
    const answers = a.questions.filter((q) => values[q.id]).map((q) => ({ question: q.label, answer: values[q.id] }));
    if (answers.length) await api('/api/ext/answers/save', { method: 'POST', body: { candidate_id: st.cid, answers } });
  } catch (e) { /* the page moved on - nothing kept, nothing lost */ }
  st.lastAnswers = null;
}
$('btn-not-yet').addEventListener('click', () => { $('applied-card').hidden = true; });

// ------------------------------------------------------------- settings
$('btn-settings').addEventListener('click', () => {
  if (!st.key) return;
  $('set-server').textContent = st.server;
  $('set-user').textContent = (st.user && st.user.name) || '';
  show('settings');
});
$('btn-back').addEventListener('click', () => show('main'));
$('btn-open-jh').addEventListener('click', () => chrome.tabs.create({ url: st.server + '/dashboard' }));
$('btn-disconnect').addEventListener('click', async () => {
  await chrome.storage.local.remove(['key', 'cid']);
  st.key = '';
  st.ready = false;
  $('in-key').value = '';
  show('connect');
});

start();
