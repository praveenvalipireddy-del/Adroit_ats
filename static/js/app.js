/**
 * ADROIT ATS - Multi-Consultant US IT Staffing & 1-Click Outreach Platform
 * Complete Dashboard Controller & Interactive Engine
 */

let state = {
    consultants: [],
    activeConsultantId: 1,
    jobs: [],
    students: [],
    studentsLoaded: false,
    pipeline: {},
    activeTab: 'jobs',
    lastOptimizedResumeText: '',
    lastOptimizedDocxBase64: '',
    lastOptimizedCandidateName: 'Consultant'
};

// --- Initialization ---
document.addEventListener('DOMContentLoaded', () => {
    initNavigation();
    initConsultants();
    initJobsTable();
    initModals();
    initResumeBot();
    initStudentsTab();
    initEducationFilters();
    initSourcingTracker();
    checkUrlAuthParams();
});

function checkUrlAuthParams() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('auth_success')) {
        showToast('Gmail successfully connected for consultant!', 'success');
        window.history.replaceState({}, document.title, window.location.pathname);
    }
}

// =========================================================================
// 1. Navigation & Tab Switching
// =========================================================================
function initNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const tabId = item.getAttribute('data-tab');
            if (!tabId) return;          // e.g. "Autofill extension" opens a modal, not a tab
            switchTab(tabId);
        });
    });

    // Hash support (the Consultants cards are the first screen; an old #dashboard link opens them too)
    if (window.location.hash) {
        const hashTab = window.location.hash.replace('#', '');
        switchTab(hashTab);
    } else {
        switchTab(window.IS_INDIVIDUAL ? 'jobs' : 'candidates');
    }
}

const tabAliasMap = {
    'dashboard': 'consultants',
    'candidates': 'consultants',
    'consultants': 'consultants',
    'jobs': 'jobs',
    'sourcing': 'students',
    'students': 'students',
    'reporting': 'drafts',
    'drafts': 'drafts',
    'resumebot': 'resumebot',
    'vendors': 'vendors',
    'settings': 'team',
    'team': 'team',
    'contacts': 'contacts',
    'jobpage': 'jobpage',
    'resumebot': 'resumebot'
};

const INDIVIDUAL_TABS = ['jobs', 'myprofile', 'jobpage', 'resumebot'];

function switchTab(rawTabId) {
    if (window.IS_INDIVIDUAL && !INDIVIDUAL_TABS.includes(rawTabId)) rawTabId = 'jobs';
    const paneKey = tabAliasMap[rawTabId] || rawTabId;
    state.activeTab = rawTabId;

    document.querySelectorAll('.nav-item').forEach(el => {
        const dt = el.getAttribute('data-tab');
        if (dt === rawTabId || tabAliasMap[dt] === paneKey) {
            el.classList.add('active');
        } else {
            el.classList.remove('active');
        }
    });

    document.querySelectorAll('.tab-pane').forEach(el => el.classList.remove('active'));
    const activePane = document.getElementById(`tab-${paneKey}`) || document.getElementById(`tab-${rawTabId}`);
    if (activePane) activePane.classList.add('active');

    if (paneKey === 'consultants') {
        if (typeof renderConsultantsTable === 'function') renderConsultantsTable();
    } else if (paneKey === 'drafts') {
        loadPipeline();
    } else if (paneKey === 'resumebot') {
        if (typeof window.refreshResumeBotSource === 'function') window.refreshResumeBotSource(true);
    } else if (paneKey === 'team') {
        loadRecruiters();
        loadUnmappedInstitutions();
    } else if (paneKey === 'students') {
        eduOnTabOpen();
    } else if (paneKey === 'vendors') {
        loadVendors();
    } else if (paneKey === 'contacts') {
        loadContacts();
    } else if (paneKey === 'jobs') {
        jobsOnTabOpen();
    } else if (paneKey === 'myprofile') {
        indivLoadProfile();
    }
}

// =========================================================================
// 2. US Bench Consultants Hub
// =========================================================================
async function initConsultants() {
    await fetchConsultants();

    const globalSelect = document.getElementById('global-active-consultant');
    if (globalSelect) {
        globalSelect.addEventListener('change', (e) => {
            state.activeConsultantId = parseInt(e.target.value);
            updateActiveConsultantUI();
            updateTableConsultantSelects();
        });
    }

    const btnAddTab = document.getElementById('btn-add-consultant-tab');
    if (btnAddTab) {
        btnAddTab.addEventListener('click', () => openConsultantModal());
    }

    const filterInput = document.getElementById('filter-consultants-search');
    if (filterInput) {
        filterInput.addEventListener('input', (e) => {
            const q = e.target.value.toLowerCase().trim();
            const rows = document.querySelectorAll('#consultants-table-body tr');
            rows.forEach(row => {
                const text = row.innerText.toLowerCase();
                row.style.display = (!q || text.includes(q)) ? '' : 'none';
            });
            const cards = document.querySelectorAll('#consultants-cards-container .consultant-card');
            cards.forEach(card => {
                const text = card.innerText.toLowerCase();
                card.style.display = (!q || text.includes(q)) ? '' : 'none';
            });
        });
    }

    const btnHeaderAdd = document.getElementById('btn-open-add-consultant');
    if (btnHeaderAdd) {
        btnHeaderAdd.addEventListener('click', () => openConsultantModal());
    }

    const btnHeaderScrape = document.getElementById('btn-header-scrape-us');
    if (btnHeaderScrape) {
        // follows the team being viewed: India / Canada teams scrape their own market
        btnHeaderScrape.addEventListener('click', () => (['India', 'Canada'].includes(window.VIEW_REGION) ? triggerIndiaScrape(window.VIEW_REGION) : triggerUsScrape()));
    }

    const btnHeaderPasteDraft = document.getElementById('btn-open-paste-draft-modal');
    if (btnHeaderPasteDraft) {
        btnHeaderPasteDraft.addEventListener('click', () => openPasteDraftModal(state.activeConsultantId));
    }
}

async function fetchConsultants(recruiterId = null) {
    try {
        const filterEl = document.getElementById('select-consultant-recruiter-filter');
        const rId = recruiterId !== null ? recruiterId : (filterEl ? filterEl.value : '');
        const url = rId ? `/api/consultants?recruiter_id=${encodeURIComponent(rId)}` : '/api/consultants';
        const res = await fetch(url);
        const data = await res.json();
        state.consultants = Array.isArray(data) ? data : [];
        populateConsultantDropdowns();
        updateActiveConsultantUI();
        refreshJobConsultantSelects();
        jobsConsultantsLoaded();
        if (typeof renderConsultantsTable === 'function') renderConsultantsTable();
        renderConsultantsGrid();
        renderConsultantCards();
        if (consUi.openId) {
            if (state.consultants.some(c => c.id === consUi.openId)) { renderConsWorkspaceHeader(); if (consUi.pane === 'profile') showConsPane('profile'); }
            else closeConsultantWorkspace();
        }
        loadConsOverview();
    } catch (err) {
        console.error('Error fetching consultants:', err);
    }
}

function populateConsultantDropdowns() {
    const globalSelect = document.getElementById('global-active-consultant');
    const resumeSelect = document.getElementById('resumebot-consultant-select');
    const pdSelect = document.getElementById('pd-consultant-select');

    if (globalSelect) {
        globalSelect.innerHTML = state.consultants.map(c => 
            `<option value="${c.id}" ${c.id === state.activeConsultantId ? 'selected' : ''}>
                ${escapeHtml(c.name)} (${escapeHtml(c.title || 'Consultant')})
            </option>`
        ).join('');
    }

    if (pdSelect) {
        pdSelect.innerHTML = state.consultants.map(c => 
            `<option value="${c.id}" ${c.id === state.activeConsultantId ? 'selected' : ''}>
                ${escapeHtml(c.name)} (${escapeHtml(c.title || 'Consultant')})${c.target_rate ? ' - ' + escapeHtml(c.target_rate) : ''}
            </option>`
        ).join('');
    }

    if (resumeSelect) {
        resumeSelect.innerHTML = state.consultants.map(c => 
            `<option value="${c.id}" ${c.id === state.activeConsultantId ? 'selected' : ''}>
                ${escapeHtml(c.name)} - ${escapeHtml(c.title || 'Consultant')}
            </option>`
        ).join('');
    }
}

function updateActiveConsultantUI() {
    const active = state.consultants.find(c => c.id === state.activeConsultantId) || state.consultants[0];
    if (!active) return;

    state.activeConsultantId = active.id;

    const gmailBadge = document.getElementById('active-gmail-badge');
    if (gmailBadge) {
        if (active.gmail_connected) {
            gmailBadge.innerHTML = `🟢 ${escapeHtml(active.gmail_account || 'Gmail Connected')}`;
            gmailBadge.style.color = '#34d399';
            gmailBadge.style.background = 'rgba(52, 211, 153, 0.15)';
            gmailBadge.style.border = '1px solid rgba(52, 211, 153, 0.35)';
        } else {
            gmailBadge.innerHTML = `⚠️ Connect Gmail`;
            gmailBadge.style.color = '#fbbf24';
            gmailBadge.style.background = 'rgba(251, 191, 36, 0.15)';
            gmailBadge.style.border = '1px solid rgba(251, 191, 36, 0.35)';
        }
    }

    const rateBadge = document.getElementById('active-rate-badge');
    if (rateBadge) {
        rateBadge.innerText = active.target_rate || '';
    }
}

// Job rows are often rendered before the consultant list has loaded (both load at startup, the
// jobs answer can come first): their Target Candidate dropdowns were then left EMPTY for good, so
// 1-Click Draft / Optimize Resume had no consultant. Refill them whenever consultants load.
function refreshJobConsultantSelects() {
    const options = (state.consultants || []).map(c =>
        `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.title || 'Consultant')})</option>`).join('');
    document.querySelectorAll('.job-consultant-select').forEach(sel => {
        const keep = sel.value;
        sel.innerHTML = options;
        const want = keep && (state.consultants || []).some(c => String(c.id) === keep) ? keep : String(state.activeConsultantId);
        sel.value = want;
    });
}

function updateTableConsultantSelects() {
    document.querySelectorAll('.job-consultant-select').forEach(sel => {
        sel.value = state.activeConsultantId;
    });
}

function renderConsultantsGrid() {
    const container = document.getElementById('consultants-cards-container');
    if (!container) return;

    if (!state.consultants || state.consultants.length === 0) {
        container.innerHTML = `
            <div style="grid-column: 1 / -1; text-align:center; padding: 40px; color: var(--text-muted); background: var(--card-bg); border-radius: 12px;">
                <p>No consultants found. Click <strong>"Add New Consultant Profile"</strong> to add your first bench candidate.</p>
            </div>`;
        return;
    }

    container.innerHTML = state.consultants.map(c => {
        const initials = c.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
        const hasResume = Boolean(c.resume_filename || c.resume_path);
        const gmailConnected = Boolean(c.gmail_connected);
        const cleanName = (c.name || "Consultant").replace(/[,\/]/g, '').trim();
        const liUrl = (c.linkedin_url && c.linkedin_url.startsWith('http') && !c.linkedin_url.endsWith('-devops/') && !c.linkedin_url.endsWith('-data-analyst/'))
            ? c.linkedin_url
            : `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(cleanName)}&origin=GLOBAL_SEARCH_HEADER`;

        return `
        <div class="consultant-card" data-id="${c.id}">
            <div class="cand-header">
                <a href="${liUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;" onclick="event.stopPropagation(); window.open('${liUrl}', '_blank'); return true;">
                    <div class="cand-avatar" style="cursor:pointer;" title="Click to view LinkedIn">${initials}</div>
                </a>
                <div class="cand-details">
                    <h3>
                        <a href="${liUrl}" target="_blank" rel="noopener noreferrer" style="color:inherit; text-decoration:none; display:inline-flex; align-items:center; gap:6px;" onmouseover="this.style.color='#38bdf8'" onmouseout="this.style.color='inherit'" onclick="event.stopPropagation(); window.open('${liUrl}', '_blank'); return true;">
                            ${escapeHtml(c.name)}
                            <span title="View LinkedIn Profile" style="color:#38bdf8; font-size:12px;">↗</span>
                        </a>
                    </h3>
                    <div class="cand-title">${escapeHtml(c.title || 'Technical Consultant')}</div>
                </div>
            </div>

            <div class="cand-meta-row">
                <span class="meta-chip green">${escapeHtml(c.target_rate || '—')}</span>
                <span class="meta-chip">${escapeHtml(c.visa_status || (c.country === 'India' ? 'India-based' : 'Visa not set'))}</span>
                <span class="meta-chip">${c.experience_years ? c.experience_years + '+ Yrs Exp' : 'Exp not set'}</span>
                <span class="meta-chip">${escapeHtml(c.location || c.country || '—')}</span>
            </div>

            ${c.recruiter_name ? `
            <div style="font-size: 0.75rem; color: #94a3b8; margin: 6px 0 10px; display: flex; align-items: center; justify-content: space-between; background: rgba(30, 41, 59, 0.6); padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.06);">
                <span>👤 Recruiter: <strong style="color: #38bdf8;">${escapeHtml(c.recruiter_name)}</strong></span>
                <button class="btn-trigger-reassign" data-id="${c.id}" data-name="${escapeHtml(c.name)}" style="background: rgba(168, 85, 247, 0.15); border: 1px solid rgba(168, 85, 247, 0.3); color: #c084fc; border-radius: 4px; padding: 2px 7px; cursor: pointer; font-size: 0.72rem; font-weight: 600;">Transfer</button>
            </div>` : ''}

            <div class="cand-skills-box">
                <strong>Primary Skills:</strong> ${escapeHtml(c.primary_skills || 'Full Stack Engineering, Cloud Services')}
            </div>

            <div class="cand-integrations">
                <div class="integration-item">
                    <span><strong>Gmail Mailbox:</strong></span>
                    ${gmailConnected ? 
                        `<span style="color: #34d399; font-weight: 600;">✓ Connected (${escapeHtml(c.gmail_account || 'Active')})</span> ${gmailManageButtons(c)}` : 
                        `<div>
                            <button class="btn btn-success btn-xs btn-open-app-pass" data-id="${c.id}" data-name="${escapeHtml(c.name)}" data-email="${escapeHtml(c.email || '')}">🔑 App Password</button>
                            ${window.HAS_GOOGLE_OAUTH ? `<a href="/api/consultants/${c.id}/connect-gmail" class="btn btn-outline-primary btn-xs" style="margin-left:4px;">OAuth</a>` : ''}
                         </div>`
                    }
                </div>
                <div class="integration-item">
                    <span><strong>Master Resume:</strong></span>
                    ${hasResume ? 
                        `<span style="color: #a5b4fc;">📄 ${escapeHtml(c.resume_filename || 'Resume Attached')}</span>` : 
                        `<button class="btn btn-secondary btn-xs btn-upload-cand-resume" data-id="${c.id}" data-name="${escapeHtml(c.name)}">Upload .docx</button>`
                    }
                </div>
            </div>

            <div class="cand-card-actions">
                <a href="${liUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="display:inline-flex; align-items:center; gap:4px; text-decoration:none; background:rgba(14, 118, 168, 0.2); color:#38bdf8; border:1px solid rgba(56, 189, 248, 0.35);" onclick="event.stopPropagation(); window.open('${liUrl}', '_blank'); return true;">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 10.9v8.37H9.2V10.9H6.46M7.83 6.27a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z"/></svg>
                    LinkedIn ↗
                </a>
                <button class="btn btn-success btn-sm btn-paste-draft-cand" data-id="${c.id}" data-name="${escapeHtml(c.name)}">
                    ✉️ Paste JD & Draft
                </button>
                <button class="btn btn-primary btn-sm btn-find-jobs-cand" data-id="${c.id}" data-skills="${escapeHtml(c.primary_skills || '')}">
                    🎯 Find 24h Jobs
                </button>
                <button class="btn btn-secondary btn-sm btn-edit-cand" data-id="${c.id}">
                    Edit Profile
                </button>
            </div>
        </div>
        `;
    }).join('');

    // Attach card event listeners
    container.querySelectorAll('.btn-paste-draft-cand').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            openPasteDraftModal(candId);
        });
    });

    container.querySelectorAll('.btn-find-jobs-cand').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            const skills = btn.getAttribute('data-skills') || '';
            setActiveConsultant(candId);
            updateActiveConsultantUI();
            jobsApplyConsultant(jobsActiveConsultant());
            
            const firstSkill = skills.split(',')[0].trim() || 'Software Engineer';
            const searchInput = document.getElementById('filter-query');
            if (searchInput) searchInput.value = firstSkill;
            
            // Switch to jobs tab and trigger search
            switchTab('jobs');
            setTimeout(() => {
                searchJobs(false);
            }, 100);
        });
    });

    container.querySelectorAll('.btn-edit-cand').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            const c = state.consultants.find(cand => cand.id === candId);
            if (c) openConsultantModal(c);
        });
    });

    container.querySelectorAll('.btn-upload-cand-resume').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            const name = btn.getAttribute('data-name');
            openUploadResumeModal(candId, name);
        });
    });

    container.querySelectorAll('.btn-open-app-pass').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            const name = btn.getAttribute('data-name');
            const email = btn.getAttribute('data-email');
            openAppPasswordModal(candId, name, email);
        });
    });
}

// US-based consultants: one option per real US status (H1B and H1B Transfer, OPT, STEM OPT and CPT
// are different statuses). India-based consultants have no visa question at all - the field is
// hidden and nothing is saved for it. Older saved values (e.g. "OPT/CPT") stay selectable as
// "(previously saved)" instead of being dropped.
const US_VISA_OPTIONS = ["US Citizen", "Green Card", "H1B", "H1B Transfer", "H4 EAD", "L1", "L2", "OPT", "STEM OPT", "CPT", "TN", "B1/B2"];
// Canada-based consultants: Canadian statuses (no US visa types).
const CA_WORK_OPTIONS = ["Open work permit", "Permanent resident", "Canadian citizen", "Closed work permit"];

function syncVisaOptionsForCountry(currentValue = '') {
    const countrySelect = document.getElementById('c-country');
    const visaSelect = document.getElementById('c-visa');
    const visaLabel = document.getElementById('c-visa-label');
    if (!visaSelect) return;
    const country = countrySelect ? countrySelect.value : '';

    const visaGroup = document.getElementById('c-visa-group');
    const rateLabel = document.getElementById('c-rate-label');
    const rateInput = document.getElementById('c-rate');
    const india = country === 'India';
    const canada = country === 'Canada';
    // India: salaries, not $/hr C2C rates; and no visa / relocation question. Canada: CA$ rates, Canadian work permits.
    if (rateLabel) rateLabel.innerText = india ? 'Expected Salary (CTC)' : canada ? 'Target Rate (CA$/hr) *' : 'Target Rate ($/hr) *';
    if (rateInput) rateInput.placeholder = india ? 'e.g. ₹12 LPA' : canada ? 'e.g. CA$75/hr (Incorporated)' : 'e.g. $65/hr (C2C)';
    if (visaGroup) visaGroup.style.display = india ? 'none' : '';
    visaSelect.required = !india;
    if (india) {
        visaSelect.innerHTML = '<option value="" selected></option>';
        return;
    }

    if (!country) {
        visaSelect.innerHTML = `<option value="" disabled selected>-- Select country first --</option>`;
        if (visaLabel) visaLabel.innerText = 'Visa / Work Authorization *';
        return;
    }

    const options = canada ? CA_WORK_OPTIONS : US_VISA_OPTIONS;
    if (visaLabel) visaLabel.innerText = canada ? 'Work Authorization *' : 'Visa / Work Authorization *';

    let html = `<option value="" disabled ${!currentValue ? 'selected' : ''}>-- Select visa / work authorization --</option>`;
    html += options.map(o => `<option value="${escapeHtml(o)}" ${o === currentValue ? 'selected' : ''}>${escapeHtml(o)}</option>`).join('');
    // A saved value from before this consultant's Country was last changed (or from the old
    // removed "Outside USA" option) won't match either list - keep it as its own option
    // instead of silently discarding real, already-entered data.
    if (currentValue && !options.includes(currentValue)) {
        html += `<option value="${escapeHtml(currentValue)}" selected>${escapeHtml(currentValue)} (previously saved)</option>`;
    }
    visaSelect.innerHTML = html;
}

// Autofill answers for the Chrome extension (same keys as autofill.AUTOFILL_FIELDS on the server)
const AF_FIELDS = [
    ['linkedin_url', 'LinkedIn profile URL', 'text', 'https://www.linkedin.com/in/...'],
    ['portfolio_url', 'GitHub / portfolio / website', 'text', ''],
    ['address_line', 'Street address', 'text', ''],
    ['city', 'City', 'text', ''],
    ['state', 'State / province', 'text', 'e.g. TX'],
    ['postal_code', 'ZIP / postal code', 'text', ''],
    ['current_company', 'Current / last employer', 'text', ''],
    ['willing_to_relocate', 'Willing to relocate?', 'yesno', ''],
    ['notice_period', 'Notice period / earliest start', 'text', 'e.g. 30 days / Immediate'],
    ['current_ctc', 'Current CTC / salary', 'text', 'e.g. 18 LPA'],
    ['expected_salary', 'Expected CTC / salary / rate (if not the target rate)', 'text', 'e.g. 25 LPA'],
    ['f2f_ready', 'Ready for a face-to-face (F2F) interview?', 'yesno', ''],
    ['highest_degree', 'Highest degree', 'text', "e.g. Master's"],
    ['field_of_study', 'Field of study', 'text', 'e.g. Computer Science'],
    ['university', 'University / college', 'text', ''],
    ['graduation_year', 'Graduation year', 'text', 'e.g. 2018'],
    ['how_heard', 'How did you hear about us?', 'text', 'e.g. LinkedIn'],
    ['gender', 'Gender (voluntary)', 'text', 'blank = Decline to self-identify'],
    ['race', 'Race / ethnicity (voluntary)', 'text', 'blank = Decline to self-identify'],
    ['veteran', 'Veteran status (voluntary)', 'text', 'blank = Decline to self-identify'],
    ['disability', 'Disability status (voluntary)', 'text', 'blank = Decline to self-identify'],
    ['notes_for_ai', 'Anything else the AI may use for questions (facts only)', 'area', 'e.g. Open to contract and C2C; prefers remote; AWS certified (2023)'],
];

// Work authorization by country: the extension answers with the job's country's row ("" = Not set = left for the person).
// The old single answers stand for the home country until its row is set.
const WA_COUNTRIES = [['United States', 'us'], ['Canada', 'ca'], ['India', 'in']];
function waHomeCode(country) { return { India: 'in', Canada: 'ca' }[country] || 'us'; }
function workAuthTable(a, homeCountry, attr, extraClass = '') {
    const home = waHomeCode(homeCountry);
    const sel = (key, legacy, code, label) => {
        const v = a[`${key}_${code}`] || (code === home ? a[key] || '' : '');
        return `<label class="wa-cell"><span class="sr-only">${label}</span><select class="form-control${extraClass ? ' ' + extraClass : ''}${v ? '' : ' wa-unset'}" ${attr(`${key}_${code}`)}>` +
            ['', 'Yes', 'No'].map(o => `<option value="${o}" ${v === o ? 'selected' : ''}>${o || 'Not set'}</option>`).join('') + '</select></label>';
    };
    return `<div class="wa-box"><div class="wa-title">Work authorization by country</div>
        <div class="wa-hint">The extension answers "authorized to work" and "sponsorship" questions with the row for the job's country. <b>Not set</b> = left for you on that country's forms.</div>
        <table class="wa-table"><thead><tr><th scope="col">Country</th><th scope="col">Authorized to work?</th><th scope="col">Will need sponsorship?</th></tr></thead><tbody>` +
        WA_COUNTRIES.map(([name, code]) => `<tr><td><b>${name}</b>${code === home ? ' <span class="wa-home">Home</span>' : ''}</td>
            <td>${sel('work_authorized', true, code, `${name}: authorized to work`)}</td><td>${sel('needs_sponsorship', true, code, `${name}: will need sponsorship`)}</td></tr>`).join('') +
        '</tbody></table></div>';
}

function renderAutofillFields(answers) {
    const box = document.getElementById('af-fields');
    if (!box) return;
    let a = answers || {};
    if (typeof a === 'string') { try { a = JSON.parse(a || '{}'); } catch (e) { a = {}; } }
    box.dataset.answers = JSON.stringify(a);
    const country = document.getElementById('c-country')?.value || 'United States';
    box.innerHTML = workAuthTable(a, country, (k) => `data-af="${k}"`) + AF_FIELDS.map(([key, label, kind, ph]) => {
        const v = escapeHtml(a[key] || '');
        let input;
        if (kind === 'yesno') {
            input = `<select class="form-control" data-af="${key}"><option value="">-- not set --</option>` +
                ['Yes', 'No'].map(o => `<option ${a[key] === o ? 'selected' : ''}>${o}</option>`).join('') + '</select>';
        } else if (kind === 'area') {
            input = `<textarea class="form-control" rows="2" data-af="${key}" placeholder="${escapeHtml(ph)}">${v}</textarea>`;
        } else {
            input = `<input type="text" class="form-control" data-af="${key}" value="${v}" placeholder="${escapeHtml(ph)}">`;
        }
        return `<div class="${kind === 'area' ? 'af-wide' : ''}"><label>${escapeHtml(label)}</label>${input}</div>`;
    }).join('');
}

function readAutofillFields() {
    const out = {};
    document.querySelectorAll('#af-fields [data-af]').forEach(el => {
        const v = (el.value || '').trim();
        if (v) out[el.getAttribute('data-af')] = v;
    });
    return out;
}

function openConsultantModal(cand = null) {
    const modal = document.getElementById('modal-consultant');
    const form = document.getElementById('form-consultant');
    const title = document.getElementById('modal-consultant-title');
    const editIdInput = document.getElementById('consultant-edit-id');

    if (form) form.reset();

    if (cand) {
        if (title) title.innerText = `Edit Profile: ${cand.name}`;
        if (editIdInput) editIdInput.value = cand.id;
        document.getElementById('c-name').value = cand.name || '';
        document.getElementById('c-email').value = cand.email || '';
        document.getElementById('c-phone').value = cand.phone || '';
        document.getElementById('c-title').value = cand.title || '';
        document.getElementById('c-skills').value = cand.primary_skills || '';
        document.getElementById('c-exp').value = cand.experience_years || '';
        document.getElementById('c-rate').value = cand.target_rate || '';
        document.getElementById('c-location').value = cand.location || 'United States';
        document.getElementById('c-country').value = cand.country || 'United States';
        syncVisaOptionsForCountry(cand.visa_status || '');
        document.getElementById('c-summary').value = cand.resume_summary || cand.summary || '';
        renderAutofillFields(cand.autofill_answers);
    } else {
        if (title) title.innerText = 'Add New US Bench Consultant';
        if (editIdInput) editIdInput.value = '';
        syncVisaOptionsForCountry('');
        renderAutofillFields({});
    }

    if (modal) modal.style.display = 'flex';
}

function closeConsultantModal() {
    const modal = document.getElementById('modal-consultant');
    if (modal) modal.style.display = 'none';
}

async function deleteConsultant(candId, candName) {
    if (!confirm(`Are you sure you want to delete "${candName}"?\n\nThis removes their profile, resume, and pipeline history. This cannot be undone.`)) {
        return;
    }
    try {
        const res = await fetch(`/api/consultants/${candId}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(`${candName} deleted.`, 'success');
            await fetchConsultants();
        } else {
            showToast(data.error || 'Failed to delete consultant.', 'error');
        }
    } catch (err) {
        showToast('Error deleting consultant: ' + err.message, 'error');
    }
}

function openUploadResumeModal(candId, candName) {
    document.getElementById('upload-candidate-id').value = candId;
    document.getElementById('upload-candidate-name-label').innerText = `Uploading resume for ${candName}`;
    const modal = document.getElementById('modal-upload-resume');
    if (modal) modal.style.display = 'flex';
}

function closeUploadResumeModal() {
    const modal = document.getElementById('modal-upload-resume');
    if (modal) modal.style.display = 'none';
}

// A connected Gmail can be changed (connect another one - it replaces the old one once Google
// accepts the new App Password) or disconnected (forgets the address, App Password and OAuth token).
function gmailManageButtons(c) {
    return `<button type="button" class="btn-change-gmail" title="Connect a different Gmail for this consultant" onclick="changeConsultantGmail(${c.id})" style="display:inline-flex; align-items:center; padding:2px 8px; border-radius:6px; font-size:0.72rem; font-weight:600; cursor:pointer; background:#fff; white-space:nowrap; color:#2563eb; border:1px solid #bfdbfe;">Change Gmail</button>` +
        `<button type="button" class="btn-disconnect-gmail" title="Remove the connected Gmail" onclick="disconnectConsultantGmail(${c.id})" style="display:inline-flex; align-items:center; padding:2px 8px; border-radius:6px; font-size:0.72rem; font-weight:600; cursor:pointer; background:#fff; white-space:nowrap; color:#b91c1c; border:1px solid #fecaca;">Disconnect</button>`;
}

function changeConsultantGmail(candId) {
    const c = (state.consultants || []).find(x => x.id === candId);
    openAppPasswordModal(candId, c ? c.name : 'this consultant', '');   // empty: type the NEW Gmail
}

async function disconnectConsultantGmail(candId) {
    const c = (state.consultants || []).find(x => x.id === candId);
    const who = c ? c.name : 'this consultant';
    const mail = c && c.gmail_account ? ` (${c.gmail_account})` : '';
    if (!confirm(`Disconnect the Gmail${mail} from ${who}?\n\nDrafts already in that Gmail stay there. You can then connect a different Gmail.`)) return;
    const res = await fetch(`/api/consultants/${candId}/disconnect-gmail`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || 'Could not disconnect the Gmail.', 'error'); return; }
    showToast(`Gmail disconnected from ${who}. Click "App Password" to connect the new Gmail.`, 'success', 6000);
    await fetchConsultants();
}

function openAppPasswordModal(candId, candName, candEmail) {
    document.getElementById('app-pass-cand-id').value = candId;
    document.getElementById('app-pass-cand-name').innerText = candName;
    document.getElementById('app-pass-email').value = candEmail || '';
    document.getElementById('app-pass-key').value = '';
    const modal = document.getElementById('modal-app-password');
    if (modal) modal.style.display = 'flex';
}

function closeAppPasswordModal() {
    const modal = document.getElementById('modal-app-password');
    if (modal) modal.style.display = 'none';
}

function openPasteDraftModal(candId = null) {
    const modal = document.getElementById('modal-paste-draft');
    const form = document.getElementById('form-paste-draft');
    if (form) form.reset();
    pdVendorReset();
    const cloudNote = document.getElementById('pd-cloud-note');
    if (cloudNote) { cloudNote.style.display = 'none'; cloudNote.innerHTML = ''; }
    pdResumeReset();
    pdResetAi();

    const select = document.getElementById('pd-consultant-select');
    if (select && candId) {
        select.value = candId;
    } else if (select && state.activeConsultantId) {
        select.value = state.activeConsultantId;
    }

    if (modal) modal.style.display = 'flex';
}

function closePasteDraftModal() {
    const modal = document.getElementById('modal-paste-draft');
    if (modal) modal.style.display = 'none';
}

// =========================================================================
// 3. Live 24-Hour USA IT Jobs & 1-Click Outreach Table
// =========================================================================
// Market = which country's job boards this tab is pointed at. Each consultant is matched
// only to their own market's jobs (set via browseJobsForCandidate); manual browsing can
// switch it with the Job Market dropdown.
function syncJobsMarketUi() {
    const country = document.getElementById('filter-country')?.value || 'United States';
    const isIndia = country === 'India';
    const isCanada = country === 'Canada';
    const locLabel = document.getElementById('filter-location-label');
    const locInput = document.getElementById('filter-location');
    const sourceSelect = document.getElementById('filter-source');

    if (locInput) {
        locInput.placeholder = isIndia ? 'Hyderabad, Remote…' : isCanada ? 'Toronto, Remote…' : 'Dallas, Remote…';
        if (['United States', 'India', 'Canada'].includes(locInput.value)) locInput.value = '';     // empty = the whole market
    }
    if (sourceSelect) {
        sourceSelect.innerHTML = isIndia
            ? `<option value="All">All portals</option>
               <option value="Naukri">Naukri.com</option>
               <option value="Foundit">Foundit / Monster India</option>
               <option value="Indeed">Indeed India</option>
               <option value="LinkedIn">LinkedIn (Live)</option>
               <option value="Recruiter Post">📣 LinkedIn recruiter posts (AI-read)</option>
               <option value="Company site">🏢 Company career sites</option>`
            : isCanada
            ? `<option value="All">All Canada portals</option>
               <option value="LinkedIn">LinkedIn (free)</option>
               <option value="Indeed">Indeed Canada</option>
               <option value="ZipRecruiter">ZipRecruiter Canada</option>
               <option value="Recruiter Post">📣 LinkedIn recruiter posts (AI-read)</option>
               <option value="Company site">🏢 Company career sites</option>`
            : `<option value="All">All portals</option>
               <option value="LinkedIn">LinkedIn (Live 24h)</option>
               <option value="Dice">Dice.com</option>
               <option value="Indeed">Indeed</option>
               <option value="ZipRecruiter">ZipRecruiter</option>
               <option value="Monster">Monster</option>
               <option value="Recruiter Post">📣 LinkedIn recruiter posts (AI-read)</option>
               <option value="Company site">🏢 Company career sites</option>`;
        if (window.IS_INDIVIDUAL) indivTrimSources(sourceSelect, country);
        jobsPortalCostHint();
    }
}

// Paid portals say what a search costs before it runs (Apify prices, Oct 2026).
const PORTAL_COST = {
    'Indeed': 'Indeed: about $0.004 per search (25 jobs) - paid from the Apify credit.',
    'Recruiter Post': 'Recruiter posts: reads up to 50 LinkedIn posts from the last 24 hours, the AI keeps the real requirements - about $0.10 per search (Apify credit). Takes 1-2 minutes.',
    'ZipRecruiter': 'ZipRecruiter: about $0.08 per search (up to 20 jobs with full postings) - paid from the Apify credit.',
    'Monster': 'Monster: about $0.03 per search (up to 25 jobs) - paid from the Apify credit.',
    'Naukri': 'Naukri: about $0.001 per job found (Apify credit).',
    'Foundit': 'Foundit: about $0.001 per job found (Apify credit).',
};
function jobsPortalCostHint() {
    const src = document.getElementById('filter-source')?.value || 'All';
    const market = document.getElementById('filter-country')?.value || '';
    const india = market === 'India';
    let el = document.getElementById('jobs-portal-cost');
    const sel = document.getElementById('filter-source');
    if (!sel) return;
    if (!el) {
        el = document.createElement('div');
        el.id = 'jobs-portal-cost';
        el.style.cssText = 'font-size:0.74rem; color:#92400e; margin-top:3px; max-width:280px; line-height:1.3;';
        sel.insertAdjacentElement('afterend', el);
    }
    el.textContent = PORTAL_COST[src] || (india && src === 'All' ? 'Naukri, Foundit and Indeed are paid per job found (Apify credit).'
        : market === 'Canada' && src === 'All' ? 'LinkedIn is free; Indeed Canada is about $0.004 per search (Apify credit).' : '');
}

function initJobsTable() {
    const btnSearch = document.getElementById('btn-search-jobs');
    const btnLiveScrape = document.getElementById('btn-live-scrape-trigger');
    const queryInput = document.getElementById('filter-query');
    const locInput = document.getElementById('filter-location');
    const sourceSelect = document.getElementById('filter-source');
    const countrySelect = document.getElementById('filter-country');

    if (countrySelect) {
        countrySelect.addEventListener('change', () => { syncJobsMarketUi(); searchJobs(false); });
    }
    if (sourceSelect) sourceSelect.addEventListener('change', jobsPortalCostHint);

    if (btnSearch) {
        btnSearch.addEventListener('click', () => searchJobs(false, { allowScrape: true }));
    }

    if (btnLiveScrape) {
        btnLiveScrape.addEventListener('click', () => triggerJobScrape());
    }

    if (queryInput) {
        queryInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                searchJobs(false);
            }
        });
    }

    document.getElementById('filter-job-type')?.addEventListener('change', () => searchJobs(false));
    if (sourceSelect) {
        sourceSelect.addEventListener('change', () => searchJobs(false));
    }

    // Universal quick filter & navigation in top header
    const quickFilterInput = document.getElementById('quick-job-filter-input');
    if (quickFilterInput) {
        quickFilterInput.addEventListener('input', (e) => {
            const term = e.target.value.toLowerCase().trim();
            // Filter jobs table if on jobs pane
            document.querySelectorAll('#jobs-table-body tr.job-row').forEach(row => {
                const text = row.innerText.toLowerCase();
                row.style.display = (!term || text.includes(term)) ? '' : 'none';
            });
            // Filter candidates table if on candidates pane
            document.querySelectorAll('#tab-consultants tbody tr, #tab-candidates tbody tr').forEach(row => {
                const text = row.innerText.toLowerCase();
                row.style.display = (!term || text.includes(term)) ? '' : 'none';
            });
        });

        quickFilterInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const term = quickFilterInput.value.trim();
                if (term) {
                    switchTab('jobs');
                    const jobQuery = document.getElementById('filter-query');
                    if (jobQuery) jobQuery.value = term;
                    searchJobs(false);
                }
            }
        });
    }

    // No search on page open: the Jobs tab searches when it is first opened (switchTab), so opening
    // Job Hunt on the Consultants cards doesn't wait for a jobs search it never shows.
}

async function searchJobs(liveScrape = false, opts = {}) {
    const tbody = document.getElementById('jobs-table-body');
    const countLabel = document.getElementById('jobs-table-count');
    const query = document.getElementById('filter-query')?.value?.trim() || '';
    const country = document.getElementById('filter-country')?.value || 'United States';
    const location = document.getElementById('filter-location')?.value?.trim() || country;
    const source = document.getElementById('filter-source')?.value || 'All';

    if (tbody) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9" class="loading-cell" style="text-align:center; padding: 30px; color: var(--text-muted);">
                    <div class="spinner" style="display:inline-block; margin-right:8px;"></div>
                    ${liveScrape ? `Scraping fresh 24h ${country} contract jobs across portals...` : `Searching ${country} job requisitions...`}
                </td>
            </tr>`;
    }

    state.jobsSearched = true;
    const cardsBox = document.getElementById('jobs-cards');
    if (cardsBox) cardsBox.innerHTML = `<div class="cons-loading"><div class="spinner" style="display:inline-block; margin-right:8px;"></div>${liveScrape ? 'Scraping fresh jobs across portals…' : 'Searching jobs…'}</div>`;

    try {
        const res = await fetch('/api/jobs/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: query,
                location: location,
                source: source,
                country: country,
                contract_only: true,
                is_24h_only: true,
                live_scrape: liveScrape,
                type_filter: document.getElementById('filter-job-type')?.value || '',
                no_scrape: !opts.allowScrape,       // India: only a click on Search Jobs may start a paid scrape
                candidate_id: jobsActiveConsultant()?.id || null,
                posted_within_hours: (parseInt(document.getElementById('filter-posted')?.value) || 24) > 24 ? parseInt(document.getElementById('filter-posted').value) : null,
                roles: jobsUi.roles,
                my_experience: jobsMyExperience(),
                include_unstated: document.getElementById('filter-exp-unstated')?.checked !== false
            })
        });

        const data = await res.json();
        if (window.IS_INDIVIDUAL) indivAfterSearch(data);
        state.jobs = filterWorkModel(Array.isArray(data) ? data : (data.jobs || data.results || []), document.getElementById('filter-work-model')?.value || '');

        if (countLabel) {
            countLabel.innerText = `Showing ${state.jobs.length} Fresh ${country} Requisitions`;
            // what each portal returned on this live search, and why one found nothing
            const st = data.scrape_sources || opts.sources || {};
            const parts = Object.entries(st).map(([name, v]) => v.error ? `${name}: 0 jobs - ${v.error}` : `${name}: ${v.count} found${v.note ? ' (' + v.note + ')' : ''}`);
            let note = document.getElementById('jobs-source-status');
            if (!note) {
                note = document.createElement('div');
                note.id = 'jobs-source-status';
                note.style.cssText = 'font-size:0.78rem; margin-top:4px;';
                countLabel.insertAdjacentElement('afterend', note);
            }
            note.textContent = parts.length ? 'Live search: ' + parts.join(' · ') : '';
            note.style.color = Object.values(st).some(v => v.error) ? '#b45309' : '#64748b';
        }

        renderJobsTable(state.jobs);
        renderJobCards(state.jobs);
    } catch (err) {
        console.error('Error fetching jobs:', err);
        if (cardsBox) cardsBox.innerHTML = '<div class="cons-empty">Could not load jobs. Try again.</div>';
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 24px; color: #ef4444;">Failed to load jobs. Please try searching again.</td></tr>`;
        }
    }
}

async function triggerUsScrape() {
    const source = document.getElementById('filter-source')?.value || 'All';
    const portalName = source === 'All' ? 'Dice, LinkedIn' : (document.getElementById('filter-source')?.selectedOptions[0]?.textContent || source);
    showToast(`🚀 Running Live 24h US Requisition Scraper (${portalName})...`, 'info', 6000);
    const query = document.getElementById('filter-query')?.value?.trim() || 'Software Engineer';
    const location = document.getElementById('filter-location')?.value?.trim() || 'United States';

    try {
        const res = await fetch('/api/jobs/scrape-us', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                keywords: [query],
                location: location,
                contract_only: true,
                source,
                type_filter: document.getElementById('filter-job-type')?.value || ''
            })
        });
        const data = await res.json();
        if (data.success) {
            const problems = Object.entries(data.sources || {}).filter(([, v]) => v.error).map(([n, v]) => `${n}: ${v.error}`);
            showToast(`✅ Scraped & saved ${data.count || 0} fresh US requisitions!` + (problems.length ? ` ⚠ ${problems.join(' · ')}` : ''),
                problems.length ? 'warning' : 'success', problems.length ? 12000 : 5000);
            searchJobs(false, { noScrape: true, sources: data.sources });
        } else {
            showToast(`Scrape completed with notice: ${data.message || 'Ready'}`, 'info');
            searchJobs(false);
        }
    } catch (err) {
        showToast('Error during live scrape: ' + err.message, 'error');
        searchJobs(false);
    }
}

// Respects the Jobs tab's Job Market toggle - India scrapes Naukri/Foundit/LinkedIn,
// anything else scrapes the existing US sources unchanged.
async function triggerJobScrape() {
    if (window.IS_INDIVIDUAL) return searchJobs(true, { allowScrape: true });   // the Individual's daily limit applies
    const country = document.getElementById('filter-country')?.value || 'United States';
    if (country === 'India') {
        await triggerIndiaScrape();
    } else if (country === 'Canada') {
        await triggerIndiaScrape('Canada');
    } else {
        await triggerUsScrape();
    }
}

// India (Naukri, Foundit, Indeed, LinkedIn) or Canada (LinkedIn, Indeed Canada): the picked portal only.
async function triggerIndiaScrape(market = 'India') {
    const source = document.getElementById('filter-source')?.value || 'All';
    const portalName = source === 'All' ? (market === 'Canada' ? 'LinkedIn, Indeed Canada' : 'Naukri, Foundit, LinkedIn') : (document.getElementById('filter-source')?.selectedOptions[0]?.textContent || source);
    showToast(`🚀 Running Live ${market} Requisition Scraper (${portalName})...`, 'info', 6000);
    const query = document.getElementById('filter-query')?.value?.trim() || 'Software Engineer';
    const location = document.getElementById('filter-location')?.value?.trim() || market;
    let sources = null;
    try {
        const res = await fetch(market === 'Canada' ? '/api/jobs/scrape-canada' : '/api/jobs/scrape-india', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ keywords: [query], location: location, source, type_filter: document.getElementById('filter-job-type')?.value || '' })
        });
        const data = await res.json().catch(() => ({}));
        sources = data.sources || null;
        const problems = Object.entries(sources || {}).filter(([, v]) => v.error).map(([n, v]) => `${n}: ${v.error}`);
        if (data.success) {
            showToast(`✅ Scraped & saved ${data.count || 0} fresh ${market} requisitions.` + (problems.length ? ` ⚠ ${problems.join(' · ')}` : ''),
                problems.length ? 'warning' : 'success', problems.length ? 12000 : 5000);
        } else {
            showToast(data.error || data.message || `${market} scrape did not return results.`, data.error ? 'error' : 'info');
        }
    } catch (err) {
        showToast(`Error during live ${market} scrape: ` + err.message, 'error');
    } finally {
        searchJobs(false, { noScrape: true, sources });      // just scraped - show it, don't scrape again
    }
}

function renderJobsTable(jobs) {
    const tbody = document.getElementById('jobs-table-body');
    if (!tbody) return;

    if (!jobs || jobs.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9" style="text-align:center; padding: 40px; color: var(--text-muted);">
                    No jobs found matching your search. Try adjusting keywords or click <strong>"Live scrape"</strong> to fetch fresh postings.
                </td>
            </tr>`;
        return;
    }

    const consultantOptions = state.consultants.map(c => 
        `<option value="${c.id}" ${c.id === state.activeConsultantId ? 'selected' : ''}>
            ${escapeHtml(c.name)} (${escapeHtml(c.title || 'Consultant')})
        </option>`
    ).join('');

    tbody.innerHTML = jobs.map(j => {
        const portalClass = (j.source || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const hasEmail = Boolean(j.recruiter_email);
        const reqUrl = j.url || '#';

        return `
        <tr class="job-row" data-job-id="${j.id}">
            <td>
                <div style="font-weight: 600; color: #0f172a; margin-bottom: 2px;">
                    ${escapeHtml(j.title || 'Untitled requirement')}
                </div>
                <div style="font-size: 0.85rem; color: var(--text-muted); display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    ${j.company ? `<span>🏢 ${escapeHtml(j.company)}</span>` : ''}
                    ${j.location ? `<span>📍 ${escapeHtml(j.location)}</span>` : ''}
                    ${j.source === 'Recruiter Post' ? `<span class="post-badge" title="A recruiter's LinkedIn post, read by the AI" style="background:#eef2ff; color:#3730a3; border:1px solid #c7d2fe; border-radius:999px; padding:1px 8px; font-size:0.75rem; font-weight:700;">📣 Post by ${escapeHtml(j.recruiter_name || 'recruiter')}</span>` : ''}
                    ${j.vendor ? `<span class="vendor-badge" title="${j.vendor.count} of your vendor contacts at ${escapeHtml(j.vendor.company)} will be BCC'd on a draft" style="background:#ecfdf5; color:#065f46; border:1px solid #a7f3d0; border-radius:999px; padding:1px 8px; font-size:0.75rem; font-weight:700;">🤝 Known vendor &middot; ${j.vendor.count}</span>` : ''}
                    ${reqUrl && reqUrl !== '#' ? `<a href="${reqUrl}" target="_blank" rel="noopener noreferrer" data-jh-apply="1" data-job-id="${j.id}" data-cand-id="${(jobsActiveConsultant() || {}).id || ''}" style="color:#38bdf8; text-decoration:none;" title="Open original job posting (with the Job Hunt Autofill panel beside it)">View Req ↗</a>` : ''}
                </div>
            </td>
            <td>
                <span class="portal-badge badge-${portalClass}">${escapeHtml(j.source || 'Portal')}</span>
            </td>
            <td>
                <span style="color: #34d399; font-weight: 600;">${escapeHtml(j.salary && !/^Rate on Discussion/i.test(j.salary) ? j.salary : '-')}</span>
                ${j.type_label ? `<div><span class="job-type-badge" style="display:inline-block; margin-top:4px; padding:1px 8px; border-radius:999px; font-size:0.72rem; font-weight:700; background:${j.type_label === 'Contract' ? '#eff6ff' : j.type_label === 'Full-time' ? '#ecfdf5' : '#fef3c7'}; color:${j.type_label === 'Contract' ? '#1d4ed8' : j.type_label === 'Full-time' ? '#047857' : '#92400e'};">${escapeHtml(j.type_label)}</span></div>` : ''}
            </td>
            <td>${jobExperienceBadge(j.experience)}</td>
            <td>
                <div style="display:flex; align-items:center; gap:6px;">
                    <input type="email" class="form-control form-control-sm email-inline-input" data-job-id="${j.id}" value="${escapeHtml(j.recruiter_email || '')}" placeholder="Paste recruiter email..." style="min-width: 180px; font-size: 0.85rem;">
                    <button class="btn btn-secondary btn-xs btn-save-email" data-job-id="${j.id}" title="Save Recruiter Email">💾</button>
                </div>
            </td>
            <td>
                <button type="button" class="btn btn-sm btn-optimize-job" data-job-id="${j.id}" title="Tailor the Target Candidate's resume to this job - review, download and create the draft right here" style="background:#f5f3ff; color:#6d28d9; border:1px solid #c4b5fd; font-weight:700; font-size:0.78rem; padding:6px 10px; border-radius:6px; white-space:nowrap;">
                    ⚡ Optimize Resume
                </button>
            </td>
            <td>
                <select class="form-control form-control-sm job-apply-status" data-job-id="${j.id}" title="How this job was applied to" style="font-size:0.8rem; min-width:120px; ${j.apply_status ? 'background:#ecfdf5;' : ''}">
                    ${[['', 'Not applied'], ['portal', 'Applied in portal'], ['email', 'Email sent'], ['both', 'Portal + email']].map(([v, l]) => `<option value="${v}" ${(j.apply_status || '') === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
            </td>
            <td>
                <select class="form-control form-control-sm job-consultant-select" data-job-id="${j.id}" style="font-size: 0.85rem;">
                    ${consultantOptions}
                </select>
            </td>
            <td style="text-align: right; white-space: nowrap;">
                <button class="btn btn-primary btn-sm btn-draft-job" data-job-id="${j.id}" style="display:inline-flex; align-items:center; gap:4px;">
                    ✉️ 1-Click Draft
                </button>
                <button class="btn btn-sm btn-copilot-job" data-job-id="${j.id}" style="background: linear-gradient(135deg, #2563eb, #38bdf8); color: #ffffff; border: none; font-weight: 600; font-size: 0.75rem; padding: 6px 10px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px; margin-left: 6px;" title="Personalize email with AI Outreach Copilot">
                    🤖 AI
                </button>
            </td>
        </tr>
        `;
    }).join('');

    // Attach inline email save listeners
    tbody.querySelectorAll('.email-inline-input').forEach(input => {
        input.addEventListener('change', (e) => {
            const jobId = e.target.getAttribute('data-job-id');
            saveRecruiterEmail(jobId, e.target.value);
        });
    });

    tbody.querySelectorAll('.btn-save-email').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const jobId = btn.getAttribute('data-job-id');
            const row = btn.closest('tr');
            const input = row.querySelector('.email-inline-input');
            if (input) {
                saveRecruiterEmail(jobId, input.value);
            }
        });
    });

    tbody.querySelectorAll('.job-apply-status').forEach(sel => {
        sel.addEventListener('change', () => {
            const cand = sel.closest('tr').querySelector('.job-consultant-select');
            setJobApplyStatus(parseInt(sel.getAttribute('data-job-id')), sel.value, sel, cand ? parseInt(cand.value) : null);
        });
    });

    // Attach 1-Click Draft listeners
    tbody.querySelectorAll('.btn-draft-job').forEach(btn => {
        btn.addEventListener('click', () => {
            const jobId = btn.getAttribute('data-job-id');
            const row = btn.closest('tr');
            const candSelect = row.querySelector('.job-consultant-select');
            const emailInput = row.querySelector('.email-inline-input');
            const candId = candSelect ? parseInt(candSelect.value) : state.activeConsultantId;
            const recruiterEmail = emailInput ? emailInput.value.trim() : '';

            createJobDraft(jobId, candId, recruiterEmail, btn);
        });
    });

    // Resume Optimizer for this job + the row's Target Candidate
    tbody.querySelectorAll('.btn-optimize-job').forEach(btn => {
        btn.addEventListener('click', () => {
            const row = btn.closest('tr');
            const candSelect = row.querySelector('.job-consultant-select');
            const candId = candSelect ? parseInt(candSelect.value) : state.activeConsultantId;
            if (!candId) {
                showToast('Please select a Target Candidate first', 'warning');
                return;
            }
            jobOptimizeOpen(parseInt(btn.getAttribute('data-job-id')), candId, row);
        });
    });

    // Attach AI Outreach Copilot listeners (personalize the pitch for this job+candidate)
    tbody.querySelectorAll('.btn-copilot-job').forEach(btn => {
        btn.addEventListener('click', () => {
            const jobId = parseInt(btn.getAttribute('data-job-id'));
            const row = btn.closest('tr');
            const candSelect = row.querySelector('.job-consultant-select');
            const candId = candSelect ? parseInt(candSelect.value) : state.activeConsultantId;
            if (!candId) {
                showToast('Please select a consultant first', 'warning');
                return;
            }
            openAiCopilotModal(candId, jobId);
        });
    });
}

async function saveRecruiterEmail(jobId, email) {
    if (!email) return;
    try {
        const res = await fetch('/api/jobs/update-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                job_id: jobId,
                recruiter_email: email.trim()
            })
        });
        const data = await res.json();
        if (data.success) {
            showToast('Recruiter email saved!', 'success', 2000);
            vendorSavedToast(data.vendor);
        }
    } catch (err) {
        console.error('Error updating email:', err);
    }
}

// A vendor recruiter saved to the Vendors list from a requirement (vendors.capture) - said once, after the main message.
function vendorSavedToast(v) {
    if (!v || !['created', 'updated'].includes(v.status)) return;
    const who = [v.name, v.company ? `(${v.company}${v.company_guess ? ' - please check the company name' : ''})` : ''].filter(Boolean).join(' ');
    setTimeout(() => showToast(v.status === 'created' ? `🤝 Saved ${who} to your ${v.region} vendors` : `🤝 Updated ${who} in your ${v.region} vendors`,
        'info', 5000), 2600);
}

async function createJobDraft(jobId, candId, customToEmail = '', btnElement = null, optimizedResumeId = null, custom = {}) {
    if (!candId) {
        showToast('Please select a consultant first', 'warning');
        return;
    }

    if (btnElement) {
        btnElement.disabled = true;
        btnElement.innerText = 'Creating Draft...';
    }

    try {
        const res = await fetch('/api/outreach/create-draft', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                job_id: jobId,
                candidate_id: candId,
                custom_to_email: customToEmail,
                optimized_resume_id: optimizedResumeId,
                custom_subject: custom.subject || '',
                custom_body: custom.body || '',
                requirement_id: custom.requirementId || null
            })
        });

        const data = await res.json();
        if (data.success) {
            const bccNote = (data.bcc && data.bcc.length) ? ` BCC: ${data.bcc.length} vendor contact${data.bcc.length === 1 ? '' : 's'}.` : '';
            const attNote = data.resume_filename ? ` Attached: ${data.resume_filename}.` : '';
            showToast(`✉️ Gmail Draft Created for ${data.candidate_name}! To: ${data.to_email || data.recruiter_email || 'Recruiter'}.${attNote}${bccNote}`, 'success', 7000);
            vendorSavedToast(data.vendor);
            if (!data.resume_attached) {
                showToast('⚠️ ' + (data.resume_note || 'No resume was attached - none is on file for this consultant.'), 'warning', 9000);
            }

            // Update stats
            const statDrafts = document.getElementById('stat-drafted-count');
            if (statDrafts) {
                const cur = parseInt(statDrafts.innerText) || 0;
                statDrafts.innerText = cur + 1;
            }
        } else {
            showToast(data.error || 'Failed to create Gmail draft. Please ensure Gmail is connected.', 'error', 6000);
        }
    } catch (err) {
        showToast('Draft error: ' + err.message, 'error');
    } finally {
        if (btnElement) {
            btnElement.disabled = false;
            btnElement.innerHTML = '✉️ 1-Click Draft';
        }
    }
}

// =========================================================================
// 4. Outbound Pipeline / Drafts Kanban
// =========================================================================
async function loadPipeline() {
    const container = document.getElementById('pipeline-container');
    if (!container) return;

    try {
        const res = await fetch('/api/pipeline');
        const data = await res.json();
        state.pipeline = data;
        renderPipeline(data);
    } catch (err) {
        console.error('Error loading pipeline:', err);
    }
}

function renderPipeline(pipeline) {
    const stages = ['Drafted', 'Applied', 'Interviewing', 'Offer'];
    
    stages.forEach(stage => {
        const colContainer = document.getElementById(`col-${stage}`);
        const countSpan = document.getElementById(`count-${stage}`);
        const items = pipeline[stage] || [];

        if (countSpan) countSpan.innerText = items.length;

        if (colContainer) {
            if (items.length === 0) {
                colContainer.innerHTML = `<div style="text-align:center; padding: 24px; color: var(--text-muted); font-size: 0.85rem;">No applications in ${stage}</div>`;
                return;
            }

            colContainer.innerHTML = items.map(app => {
                const dateStr = app.created_at ? new Date(app.created_at).toLocaleDateString() : 'Recent';
                return `
                <div class="pipeline-card" data-app-id="${app.id}">
                    <div style="font-weight: 600; color: #0f172a; margin-bottom: 4px;">${escapeHtml(app.job_title || 'Software Engineering Role')}</div>
                    <div style="font-size: 0.8rem; color: #38bdf8; margin-bottom: 2px;">👤 ${escapeHtml(app.candidate_name || 'Consultant')}</div>
                    <div style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 6px;">🏢 ${escapeHtml(app.company || 'Client')} (${escapeHtml(app.recruiter_email || 'No email')})</div>
                    <div style="display:flex; justify-content:space-between; align-items:center; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 6px; margin-top: 6px;">
                        <span style="font-size: 0.75rem; color: var(--text-muted);">${dateStr}</span>
                        <div class="stage-actions">
                            ${stage === 'Drafted' ? `<button class="btn btn-xs btn-outline-primary" onclick="updatePipelineStage(${app.id}, 'Applied')">➔ Applied</button>` : ''}
                            ${stage === 'Applied' ? `<button class="btn btn-xs btn-outline-primary" onclick="updatePipelineStage(${app.id}, 'Interviewing')">➔ Interview</button>` : ''}
                            ${stage === 'Interviewing' ? `<button class="btn btn-xs btn-success" onclick="updatePipelineStage(${app.id}, 'Offer')">🎉 Offer</button>` : ''}
                        </div>
                    </div>
                </div>
                `;
            }).join('');
        }
    });
}

async function updatePipelineStage(appId, newStage) {
    try {
        const res = await fetch('/api/pipeline/update-stage', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                application_id: appId,
                stage: newStage
            })
        });
        const data = await res.json();
        if (data.success) {
            showToast(`Application moved to ${newStage}!`, 'success');
            loadPipeline();
        }
    } catch (err) {
        showToast('Error updating stage: ' + err.message, 'error');
    }
}
window.updatePipelineStage = updatePipelineStage;

// =========================================================================
// 5. AI Master Resume Optimization Bot
// =========================================================================
function initResumeBot() {
    const btnOptimize = document.getElementById('btn-run-resume-optimization');
    const btnDownload = document.getElementById('btn-download-optimized-docx');
    const btnPdf = document.getElementById('btn-download-optimized-pdf');
    const candSelect = document.getElementById('resumebot-consultant-select');
    const fileInput = document.getElementById('resumebot-file-input');
    const jdTextarea = document.getElementById('resumebot-jd-text');
    const resumeTextarea = document.getElementById('resumebot-resume-text');
    const notesInput = document.getElementById('resumebot-custom-notes');
    const sourceNote = document.getElementById('resumebot-source-note');

    // Where the text in the resume box came from: 'stored' (the selected consultant's saved
    // resume), 'file' (an attached file), or 'typed' (pasted/edited by hand). Tracked so opening
    // the tab never overwrites something the recruiter attached or typed.
    let sourceMode = 'stored';
    // For an exact-format result the ORIGINAL .docx is what gets edited: the attached File (kept
    // in memory here, never uploaded until Optimize is clicked), or the consultant's stored
    // original Word file (the server holds it). Anything typed/edited falls back to plain text.
    let attachedDocx = null;
    let storedHasDocx = false;
    let pdfSource = null, resultPdfSource = null;
    // Which consultant the stored resume now in the box belongs to, and a counter so only the
    // LATEST load may fill the box. Without it a slow earlier load (e.g. the previously selected
    // consultant's PDF being read for the first time) finished last and replaced the newly
    // selected consultant's resume - the dropdown said Praveen while the box held Sai Teja's.
    let loadedForCandId = null;
    let loadSeq = 0;

    const setSourceNote = (html, tone) => {
        if (!sourceNote) return;
        const colors = { ok: '#047857', warn: '#b45309', error: '#b91c1c', muted: '#64748b' };
        sourceNote.style.color = colors[tone] || colors.muted;
        sourceNote.innerHTML = html;
    };

    // The optimizer only ever works on the text visible in the resume box. Selecting a
    // consultant loads THEIR saved resume there (or says plainly that none is on file) - it is
    // never silently swapped in behind the scenes, which is what used to happen when the box
    // was empty and a different attached resume was ignored.
    async function loadStoredResume(onlyIfPristine = false) {
        if (onlyIfPristine && sourceMode !== 'stored') return;
        const candId = candSelect ? parseInt(candSelect.value) : NaN;
        const seq = ++loadSeq;
        if (fileInput) fileInput.value = '';
        sourceMode = 'stored';
        attachedDocx = null;
        pdfSource = null;
        storedHasDocx = false;
        loadedForCandId = null;
        if (resumeTextarea) resumeTextarea.value = '';   // never show the previous person's resume while loading
        if (!candId) {
            if (resumeTextarea) resumeTextarea.value = '';
            setSourceNote('Select a consultant, attach a file, or paste a resume below.', 'muted');
            return;
        }
        setSourceNote('Loading the resume on file...', 'muted');
        try {
            const res = await fetch(`/api/consultants/${candId}`);
            if (res.status === 401) { window.location.href = '/login'; return; }
            const cand = await res.json().catch(() => ({}));
            // A newer selection (or an attached/typed resume) has taken over: drop this stale result.
            if (seq !== loadSeq || sourceMode !== 'stored' || (candSelect && parseInt(candSelect.value) !== candId)) return;
            const text = (cand.resume_text || '').trim();
            if (resumeTextarea) resumeTextarea.value = text;
            loadedForCandId = text ? candId : null;
            storedHasDocx = !!text && /\.docx$/i.test(cand.resume_filename || '');
            pdfSource = /\.pdf$/i.test(cand.resume_filename || '') ? { candidateId: candId } : null;
            const who = escapeHtml(cand.name || 'this consultant');
            setSourceNote(text
                ? `Using the resume on file for <b>${who}</b> (${text.length.toLocaleString()} characters). `
                    + (storedHasDocx
                        ? 'It is a Word file, so the optimized version will be that same file with only the changes edited in (original formatting kept). '
                        : pdfSource ? 'Download PDF to keep the original layout wherever edits fit. ' : 'Word downloads use the extracted text. ')
                    + 'To optimize a different resume, attach a file or paste text below.'
                : `No resume is on file for <b>${who}</b>. Attach a .docx / .pdf / .txt file or paste the resume text below.`,
                text ? 'ok' : 'warn');
        } catch (err) {
            if (seq !== loadSeq) return;
            setSourceNote('Could not load that consultant\'s resume: ' + escapeHtml(err.message), 'error');
        }
    }
    window.refreshResumeBotSource = loadStoredResume;

    if (candSelect) candSelect.addEventListener('change', () => loadStoredResume(false));
    if (resumeTextarea) resumeTextarea.addEventListener('input', () => {
        loadSeq++;
        sourceMode = 'typed';
        attachedDocx = null;
        storedHasDocx = false;
        setSourceNote(pdfSource ? 'Using the edited text. Download PDF checks whether the edits fit the uploaded layout.' :
            'Using the text in the box. The Word download will use this text.', 'muted');
    });

    if (fileInput) {
        fileInput.addEventListener('change', async () => {
            const file = fileInput.files && fileInput.files[0];
            if (!file) return;
            const seq = ++loadSeq;
            pdfSource = null;
            setSourceNote(`Reading <b>${escapeHtml(file.name)}</b>...`, 'muted');
            const formData = new FormData();
            formData.append('resume_file', file);
            try {
                const res = await fetch('/api/resume-bot/extract-text', { method: 'POST', body: formData });
                if (res.status === 401) { window.location.href = '/login'; return; }
                const data = await res.json().catch(() => ({}));
                if (seq !== loadSeq) return;
                if (!res.ok) {
                    fileInput.value = '';
                    setSourceNote(escapeHtml(data.error || 'Could not read that file.'), 'error');
                    showToast(data.error || 'Could not read that file.', 'error', 6000);
                    return;
                }
                if (resumeTextarea) resumeTextarea.value = data.text;
                sourceMode = 'file';
                storedHasDocx = false;
                attachedDocx = /\.docx$/i.test(data.filename || file.name) ? file : null;
                pdfSource = /\.pdf$/i.test(file.name) ? { file } : null;
                setSourceNote(`Using the attached file <b>${escapeHtml(data.filename)}</b> (${Number(data.chars).toLocaleString()} characters). It is used only for this optimization - it is not saved to any consultant. `
                    + (attachedDocx
                        ? 'Your Word file will be edited in place, so its original formatting is kept.'
                        : pdfSource ? 'Download PDF to apply your edits to this layout.' : 'The Word download uses the extracted text.'), 'ok');
            } catch (err) {
                fileInput.value = '';
                setSourceNote('Could not read that file: ' + escapeHtml(err.message), 'error');
            }
        });
    }

    // Show the selected consultant's saved resume as soon as the page is ready.
    loadStoredResume(true);

    // The same resume workspace as the Optimize window: Word preview, Find, JD keywords, Edit with AI.
    let lastData = null, optSeq = 0;
    const rbw = makeResumeWorkspace('rbw', {
        memKey: () => `rbw:${(candSelect ? candSelect.value : '')}:${_hash((jdTextarea ? jdTextarea.value : '').trim())}`,
        candId: () => (candSelect ? parseInt(candSelect.value) : NaN) || null,
        jd: () => (jdTextarea ? jdTextarea.value : ''),
        textId: 'result-preview-text',
        origId: 'rbw-original',
        onEdit: (ws) => {
            // a chat edit is the version Download and Save version use
            state.lastOptimizedResumeText = ws.text;
            state.lastOptimizedDocxBase64 = ws.docx;
            const d = lastData || {};
            state.lastOptimized = Object.assign(state.lastOptimized || {
                candidateId: (candSelect ? parseInt(candSelect.value) : NaN) || null, jdText: jdTextarea ? jdTextarea.value : '',
                primarySkill: d.primary_skill || '', filename: d.suggested_filename || '' }, { aiText: ws.text, docxB64: ws.docx });
            document.getElementById('result-preview-text').readOnly = false;
            if (btnDownload) btnDownload.style.display = '';
            const saveBtn = document.getElementById('btn-save-optimized-version');
            if (saveBtn) saveBtn.style.display = '';
        },
    });
    rbw.wire();
    rbw.reset();

    // JD from a link: the full description is read from the public posting (free).
    const jdUrl = document.getElementById('resumebot-jd-url');
    const btnReadJd = document.getElementById('btn-resumebot-read-jd');
    async function readJdLink() {
        const url = (jdUrl.value || '').trim();
        if (!url) { showToast('Paste the job link first.', 'warning'); jdUrl.focus(); return; }
        btnReadJd.disabled = true; btnReadJd.textContent = 'Reading...';
        try {
            const res = await fetch('/api/jd/from-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) { showToast(d.error || 'Could not read that link - paste the JD instead.', 'error', 7000); return; }
            jdTextarea.value = d.description;
            showToast(`Job description read from the link (${d.description.length.toLocaleString()} characters).`, 'success');
        } catch (err) { showToast('Could not read that link: ' + err.message, 'error'); }
        finally { btnReadJd.disabled = false; btnReadJd.textContent = 'Read JD'; }
    }
    if (btnReadJd) btnReadJd.addEventListener('click', readJdLink);
    if (jdUrl) jdUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); readJdLink(); } });
    // a link pasted straight into the JD box is read the same way
    if (jdTextarea) jdTextarea.addEventListener('paste', () => setTimeout(() => {
        const v = jdTextarea.value.trim();
        if (/^https?:\/\/\S+$/i.test(v) && jdUrl) { jdUrl.value = v; jdTextarea.value = ''; readJdLink(); }
    }, 0));

    const setList = (id, items, cssClass, prefix, emptyMsg) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = (items && items.length)
            ? items.map(s => `<span class="skill-tag ${cssClass}">${prefix}${escapeHtml(s)}</span>`).join(' ')
            : `<span style="color:#94a3b8; font-size:0.85rem;">${emptyMsg}</span>`;
    };

    if (btnOptimize) {
        btnOptimize.addEventListener('click', async () => {
            const jd = jdTextarea ? jdTextarea.value.trim() : '';
            const resume = resumeTextarea ? resumeTextarea.value.trim() : '';
            const notes = notesInput ? notesInput.value.trim() : '';

            const selectedId = candSelect ? parseInt(candSelect.value) : NaN;
            if (sourceMode === 'stored' && resume && loadedForCandId !== selectedId) {
                showToast('The resume in the box does not belong to the selected consultant - reloading it. Check it, then click Optimize again.', 'warning', 6000);
                loadStoredResume(false);
                return;
            }
            if (!resume) {
                showToast('There is no resume to optimize. Attach a file or paste the resume text first.', 'warning');
                if (resumeTextarea) resumeTextarea.focus();
                return;
            }
            if (!jd) {
                showToast('Please paste the client Job Description (JD) to optimize against.', 'warning');
                if (jdTextarea) jdTextarea.focus();
                return;
            }

            btnOptimize.disabled = true;
            // the workspace starts clean, with the Word file being optimized as its "original"
            const mySeq = ++optSeq;
            const runPdfSource = pdfSource;
            rbw.reset();
            document.getElementById('rbw-original').value = resume;
            if (sourceMode === 'file' && attachedDocx) {
                rbw.loadOriginal(null, await new Promise((ok) => {
                    const fr = new FileReader();
                    fr.onload = () => ok(String(fr.result).split(',')[1] || '');
                    fr.onerror = () => ok('');
                    fr.readAsDataURL(attachedDocx);
                }));
            } else if (sourceMode === 'stored' && storedHasDocx) {
                rbw.loadOriginal(selectedId);
            }
            // Progress: a live timer (the server works in one request, so the page shows elapsed time and
            // what happens in order - it does not pretend to know which step the server is on).
            const optStarted = Date.now();
            const progressEl = document.getElementById('resumebot-progress');
            const tick = () => {
                const s = Math.round((Date.now() - optStarted) / 1000);
                btnOptimize.innerHTML = `<span class="spinner" style="display:inline-block; width:14px; height:14px; margin-right:6px; vertical-align:-2px;"></span>Optimizing... ${s}s`;
                if (progressEl) {
                    progressEl.style.display = 'block';
                    progressEl.innerHTML = `<b>Working - ${s}s.</b> 1) The AI checks the match against the JD, 2) writes only the changes, 3) the changes go into the Word file. Usually under a minute.`;
                }
            };
            tick();
            const optTimer = setInterval(tick, 1000);

            try {
                // What is sent is always the resume the box says is in use:
                //  - an attached .docx  -> the file itself (edited in place, formatting kept)
                //  - the loaded stored resume, if it is a Word file -> the consultant id + a flag so
                //    the server edits that stored original (it never substitutes a different person)
                //  - anything else (PDF/txt/pasted/edited) -> just the visible text
                let fetchOpts;
                const storedCandId = candSelect ? parseInt(candSelect.value) : NaN;
                if (sourceMode === 'file' && attachedDocx) {
                    const fd = new FormData();
                    fd.append('resume_file', attachedDocx);
                    fd.append('jd_text', jd);
                    fd.append('custom_instructions', notes);
                    fetchOpts = { method: 'POST', body: fd };
                } else {
                    const payload = { jd_text: jd, resume_text: resume, custom_instructions: notes };
                    if (sourceMode === 'stored' && storedHasDocx && storedCandId) {
                        payload.candidate_id = storedCandId;
                        payload.use_stored_file = true;
                    }
                    fetchOpts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) };
                }
                const res = await fetch('/api/resume-bot/optimize', fetchOpts);
                if (res.status === 401) { window.location.href = '/login'; return; }
                const data = await res.json().catch(() => ({}));
                if (!res.ok || data.error) {
                    showToast(data.error || 'Optimization failed.', 'error', 6000);
                    return;
                }

                const selectedCand = state.consultants.find(c => c.id === parseInt(candSelect ? candSelect.value : NaN));
                // The Word heading uses the name found in THIS resume (a different person's file
                // must not be headed with the selected consultant's name); the consultant's name
                // is only the fallback when the resume doesn't start with a name.
                state.lastOptimizedCandidateName = data.candidate_name_detected
                    ? data.candidate_name
                    : (selectedCand ? selectedCand.name : (data.candidate_name || 'Consultant'));
                state.lastOptimizedResumeText = data.optimized ? (data.updated_resume_text || '') : '';
                // The edited ORIGINAL file, when the server could edit it in place.
                state.lastOptimizedDocxBase64 = (data.optimized && data.format_preserved) ? (data.docx_base64 || '') : '';

                const resultsCard = document.getElementById('resumebot-results-card');
                if (resultsCard) resultsCard.style.display = 'block';

                const byId = (id) => document.getElementById(id);
                if (byId('result-title')) byId('result-title').innerText = data.match_decision || 'Resume Optimization Complete';
                // When the AI did not run, the only number available is a crude keyword overlap. Show it as
                // exactly that (or not at all) - never as an "ATS match" a recruiter could act on.
                const keywordOnly = data.analysis_source === 'keyword-scan';
                const pct = data.initial_match_percentage;
                if (byId('score-initial')) byId('score-initial').innerText = keywordOnly
                    ? (pct == null ? 'not scored (JD names too few known technologies)' : `${pct}% keyword overlap only - NOT an AI match score`)
                    : `${pct ?? '?'}%`;
                if (byId('score-target')) byId('score-target').innerText = keywordOnly ? 'not calculated' : `${data.target_match_percentage ?? '?'}%`;
                if (byId('score-progress-bar')) byId('score-progress-bar').style.width = keywordOnly ? '0%' : `${data.target_match_percentage ?? 0}%`;
                if (byId('result-domain')) byId('result-domain').innerText = `Domain: ${data.domain_detected || 'Not detected'}`;

                // Which engine produced this - shown per result, so a quota problem is never hidden.
                const aiBadge = byId('result-ai-badge');
                if (aiBadge) {
                    let badge;
                    // Never say "Gemini" here specifically - ai_model already names whichever provider actually
                    // answered (Gemini normally, or the Grok backup on the rare day Gemini can't).
                    const modelTag = data.ai_model ? ` <span style="font-weight:400;">[${escapeHtml(data.ai_model)}]</span>` : '';
                    if (data.ai_powered && data.optimized) badge = `<span class="badge" style="background:#ecfdf5; color:#059669; border:1px solid #a7f3d0;">✨ AI analysis + rewrite (your master prompt)${modelTag}</span>`;
                    else if (data.ai_powered) badge = `<span class="badge" style="background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe;">✨ AI analysis - resume left unchanged${modelTag}</span>`;
                    else badge = `<span class="badge" style="background:#f1f5f9; color:#475569; border:1px solid #e2e8f0;">⚙️ Keyword scan only (no AI)</span>`
                        + (data.ai_unavailable_reason ? `<div style="font-size:0.78rem; color:#b45309; margin-top:4px;">AI skipped: ${escapeHtml(data.ai_unavailable_reason)}</div>` : '');
                    aiBadge.innerHTML = badge + optimizerTimingsHtml(data.timings);
                }

                renderCloudCheck(byId('result-cloud-check'), data.cloud_check);

                const banner = byId('result-not-optimized');
                if (banner) {
                    banner.style.display = data.optimized ? 'none' : 'block';
                    banner.innerText = data.optimized ? '' : (data.not_optimized_reason || 'The resume was not changed.');
                }

                const bd = data.match_breakdown || {};
                if (byId('result-breakdown')) {
                    const labels = { mandatory_skills: ['Mandatory skills', 40], recent_project_relevance: ['Recent project', 25], domain_experience: ['Domain', 15], tools_frameworks_cloud: ['Tools/cloud', 10], certifications_education: ['Certs/education', 5], location_work_authorization: ['Location/work auth', 5] };
                    byId('result-breakdown').innerText = Object.keys(labels).every(k => bd[k] !== undefined)
                        ? 'Weighted match: ' + Object.entries(labels).map(([k, [name, cap]]) => `${name} ${Math.round(bd[k])}/${cap}`).join(' · ')
                        : '';
                }

                setList('result-matched-skills', (data.mandatory_matched_skills || []).map(s => s).concat((data.partial_match_skills || []).map(s => `${s} (partial)`)), 'green', '✓ ', 'No JD skills already present in this resume.');
                setList('result-missing-skills', (data.mandatory_missing_skills || []).map(s => s).concat((data.preferred_missing_skills || []).map(s => `${s} (preferred)`)), 'blue', '− ', 'No missing skills found.');
                setList('result-risky-skills', data.risky_skills_avoided || [], 'blue', '', 'None flagged.');

                const added = data.skills_added || {};
                const addedEl = byId('result-added-skills');
                if (addedEl) {
                    const groups = [['Summary', added.summary], ['Technical Skills', added.technical_skills], ['Projects', added.recent_projects], ['Environment', added.environment]]
                        .filter(([, list]) => list && list.length);
                    addedEl.innerHTML = groups.length
                        ? groups.map(([name, list]) => `<div style="margin-bottom:6px;"><b style="font-size:0.78rem; color:#475569;">${name}:</b> ${list.map(s => `<span class="skill-tag blue">+ ${escapeHtml(s)}</span>`).join(' ')}</div>`).join('')
                        : `<span style="color:#94a3b8; font-size:0.85rem;">${data.optimized ? 'No skills needed adding.' : 'Nothing was added - the resume was not changed.'}</span>`;
                }

                const notesEl = byId('result-ats-notes');
                if (notesEl) notesEl.innerHTML = (data.ats_optimization_notes || []).map(n => `<li>${escapeHtml(n)}</li>`).join('') || '<li style="color:#94a3b8;">No notes.</li>';

                // Format status + a precise change list, so the recruiter can verify every edit.
                const fmtEl = byId('result-format-note');
                resultPdfSource = runPdfSource;
                btnPdf.hidden = !resultPdfSource;
                if (fmtEl) {
                    const preserved = !!(data.optimized && data.format_preserved);
                    const note = preserved
                        ? `✓ Original formatting preserved - the download is your own Word file with only the ${(data.changes || []).length} change(s) below edited in. Everything else (fonts, layout, tables, section order, bullets) is untouched.`
                        : (runPdfSource ? 'Download PDF uses the uploaded layout. Word downloads use the extracted text.' : data.optimized ? (data.format_note || '') : '');
                    fmtEl.style.display = note ? 'block' : 'none';
                    fmtEl.innerText = note;
                    fmtEl.style.background = preserved ? '#ecfdf5' : '#fffbeb';
                    fmtEl.style.border = preserved ? '1px solid #a7f3d0' : '1px solid #fde68a';
                    fmtEl.style.color = preserved ? '#047857' : '#92400e';
                }
                const changesBox = byId('result-changes-box'), changesEl = byId('result-changes');
                if (changesBox && changesEl) {
                    const changes = data.changes || [], skipped = data.skipped_edits || [];
                    const clip = (s, n) => (s && s.length > n) ? s.slice(0, n) + '…' : (s || '');
                    const rows = changes.map(c => c.op === 'insert_after'
                        ? `<div style="margin:0 0 10px; padding:8px 10px; border-left:3px solid #10b981; background:#f0fdf4;"><span style="color:#059669; font-weight:600;">+ New line</span> <span style="color:#64748b;">(added after “${escapeHtml(clip(c.before, 70))}”)</span><div>${escapeHtml(c.after)}</div></div>`
                        : `<div style="margin:0 0 10px; padding:8px 10px; border-left:3px solid #3b82f6; background:#eff6ff;"><span style="color:#1d4ed8; font-weight:600;">Edited line</span><div style="color:#64748b; text-decoration:line-through;">${escapeHtml(clip(c.before, 300))}</div><div>${escapeHtml(c.after)}</div></div>`);
                    const skippedRows = skipped.length
                        ? [`<div style="margin-top:8px; color:#92400e;"><b>${skipped.length} proposed edit(s) were NOT applied</b> (safety checks):</div>`]
                            .concat(skipped.map(s => `<div style="margin:4px 0; color:#92400e; font-size:0.8rem;">• ${escapeHtml(clip(s.new_text, 90))} - <i>${escapeHtml(s.reason)}</i></div>`))
                        : [];
                    changesBox.style.display = (rows.length || skippedRows.length) ? '' : 'none';
                    changesEl.innerHTML = rows.concat(skippedRows).join('');
                }

                if (byId('result-preview-label')) byId('result-preview-label').innerText = data.optimized
                    ? (data.format_preserved ? 'Optimized Resume - text preview (the download keeps your original layout)' : 'Optimized Resume Preview')
                    : 'Resume (unchanged - original text)';
                if (byId('result-preview-text')) {
                    byId('result-preview-text').value = data.updated_resume_text || '';
                    byId('result-preview-text').readOnly = !data.optimized;   // editable once optimized; edits are kept on Save
                }
                lastData = data;
                rbw.showResult(data, () => mySeq !== optSeq);
                if (btnDownload) btnDownload.style.display = data.optimized ? '' : 'none';
                state.lastOptimized = data.optimized ? {
                    candidateId: selectedId, pdfSource: runPdfSource, jdText: jd, aiText: data.updated_resume_text || '',
                    docxB64: data.format_preserved ? (data.docx_base64 || '') : '', primarySkill: data.primary_skill || '',
                    filename: data.suggested_filename || '' } : null;
                if (runPdfSource && data.suggested_filename) data.suggested_filename = data.suggested_filename.replace(/\.docx$/i, '.pdf');
                const saveBtn = byId('btn-save-optimized-version');
                if (saveBtn) saveBtn.style.display = data.optimized ? '' : 'none';
                if (byId('save-version-status')) byId('save-version-status').innerText = data.optimized && data.suggested_filename
                    ? `Saves as ${data.suggested_filename}. Edit the preview first if needed - nothing is saved until you click Save.` : '';

                showToast(data.optimized ? '✨ Resume optimized against the JD with your master prompt.' : 'Analysis done - the resume was not changed (see the note in the results).', data.optimized ? 'success' : 'info', 5000);
                if (resultsCard) resultsCard.scrollIntoView({ behavior: 'smooth' });

            } catch (err) {
                showToast('Optimization error: ' + err.message, 'error');
            } finally {
                clearInterval(optTimer);
                const progressDone = document.getElementById('resumebot-progress');
                if (progressDone) progressDone.style.display = 'none';
                btnOptimize.disabled = false;
                btnOptimize.innerHTML = '⚡ Optimize & Calculate Match %';
            }
        });
    }

    btnPdf.addEventListener('click', async () => {
        if (!resultPdfSource) return;
        try {
            const name = state.lastOptimizedCandidateName || 'Consultant';
            const res = await requestResumePdf('/api/resume-bot/download-pdf', resultPdfSource, {
                edited_text: document.getElementById('result-preview-text').value, candidate_name: name
            });
            saveResumeBlob(await res.blob(), name.replace(/[^\p{L}\p{N}_-]/gu, '_') + '_Resume.pdf');
        } catch (error) { showToast(error.message, 'warning'); }
    });
    if (btnDownload) {
        btnDownload.addEventListener('click', async () => {
            if (!state.lastOptimizedResumeText) {
                showToast('Please run optimization first before downloading.', 'warning');
                return;
            }

            try {
                const safeName = state.lastOptimizedCandidateName.replace(/[^a-zA-Z0-9_-]/g, '_');
                // Exact-format path: the server already edited the original .docx - save it as is.
                const reviewedText = document.getElementById('result-preview-text').value;
                if (state.lastOptimizedDocxBase64 && reviewedText === state.lastOptimizedResumeText) {
                    const bin = atob(state.lastOptimizedDocxBase64);
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    const fileBlob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
                    const fileUrl = window.URL.createObjectURL(fileBlob);
                    const link = document.createElement('a');
                    link.href = fileUrl;
                    link.download = (state.lastOptimized && state.lastOptimized.filename) || `${safeName}_ATS_Tailored_Resume.docx`;
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    setTimeout(() => window.URL.revokeObjectURL(fileUrl), 10000);
                    showToast('📥 Your original Word file, with the tailored changes, downloaded (formatting preserved).', 'success');
                    return;
                }

                const res = await fetch('/api/resume-bot/download-docx', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        resume_text: reviewedText,
                        candidate_name: state.lastOptimizedCandidateName
                    })
                });

                if (res.status === 401) { window.location.href = '/login'; return; }
                if (!res.ok) {
                    showToast('Failed to generate .docx resume.', 'error');
                    return;
                }

                const blob = await res.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = (state.lastOptimized && state.lastOptimized.filename) || `${safeName}_ATS_Tailored_Resume.docx`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                showToast('📥 Word resume (.docx) downloaded successfully!', 'success');
            } catch (err) {
                showToast('Download error: ' + err.message, 'error');
            }
        });
    }
}

// =========================================================================
// 6. Modals Controller & Form Submissions
// =========================================================================
function initModals() {
    // 1. Consultant Modal Close / Cancel
    const btnCloseCand = document.getElementById('btn-close-consultant-modal');
    const btnCancelCand = document.getElementById('btn-cancel-consultant');
    if (btnCloseCand) btnCloseCand.addEventListener('click', closeConsultantModal);
    if (btnCancelCand) btnCancelCand.addEventListener('click', closeConsultantModal);

    // Visa Status options depend on Country: a US-based consultant's real work-authorization
    // categories don't apply to someone still in India who hasn't started any US visa
    // process - showing them anyway would force a misleading answer, same problem as the
    // old "Outside USA" catch-all this replaced.
    const countrySelect = document.getElementById('c-country');
    if (countrySelect) {
        countrySelect.addEventListener('change', () => syncVisaOptionsForCountry());
    }

    // 2. Upload Resume Modal Close / Cancel
    const btnCloseUpload = document.getElementById('btn-close-upload-modal');
    const btnCancelUpload = document.getElementById('btn-cancel-upload');
    if (btnCloseUpload) btnCloseUpload.addEventListener('click', closeUploadResumeModal);
    if (btnCancelUpload) btnCancelUpload.addEventListener('click', closeUploadResumeModal);

    // 3. App Password Modal Close / Cancel
    const btnCloseAppPass = document.getElementById('btn-close-app-pass-modal');
    const btnCancelAppPass = document.getElementById('btn-cancel-app-pass');
    if (btnCloseAppPass) btnCloseAppPass.addEventListener('click', closeAppPasswordModal);
    if (btnCancelAppPass) btnCancelAppPass.addEventListener('click', closeAppPasswordModal);

    // 4. Paste & Draft Modal Close / Cancel
    const btnClosePasteDraft = document.getElementById('btn-close-paste-draft-modal');
    const btnCancelPasteDraft = document.getElementById('btn-cancel-paste-draft');
    if (btnClosePasteDraft) btnClosePasteDraft.addEventListener('click', closePasteDraftModal);
    if (btnCancelPasteDraft) btnCancelPasteDraft.addEventListener('click', closePasteDraftModal);

    // Close on backdrop click for all modals
    document.querySelectorAll('.modal-backdrop, .modal-overlay').forEach(modal => {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.style.display = 'none';
            }
        });
    });

    // Close on Escape key
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            document.querySelectorAll('.modal-backdrop, .modal-overlay').forEach(m => m.style.display = 'none');
        }
    });

    // --- FORM: Save Consultant Profile ---
    const formConsultant = document.getElementById('form-consultant');
    if (formConsultant) {
        formConsultant.addEventListener('submit', async (e) => {
            e.preventDefault();
            const editId = document.getElementById('consultant-edit-id')?.value;
            const submitBtn = document.getElementById('btn-save-consultant');

            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerText = 'Saving...';
            }

            try {
                if (editId) {
                    // Update via PUT
                    const payload = {
                        name: document.getElementById('c-name').value.trim(),
                        email: document.getElementById('c-email').value.trim(),
                        phone: document.getElementById('c-phone').value.trim(),
                        title: document.getElementById('c-title').value.trim(),
                        primary_skills: document.getElementById('c-skills').value.trim(),
                        experience_years: parseInt(document.getElementById('c-exp').value) || null,
                        target_rate: document.getElementById('c-rate').value.trim(),
                        visa_status: document.getElementById('c-visa').value.trim(),
                        location: document.getElementById('c-location').value.trim(),
                        country: document.getElementById('c-country').value.trim(),
                        // the server field is resume_summary ("summary" was silently ignored)
                        resume_summary: document.getElementById('c-summary').value.trim(),
                        autofill_answers: readAutofillFields()
                    };

                    const res = await fetch(`/api/consultants/${editId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.error || 'Could not update the consultant.');
                    // A resume chosen while EDITING used to be ignored (only the create form sent the
                    // file), so drafts had no resume to attach. Upload it to the consultant now.
                    const resumeInput = document.getElementById('c-resume-file');
                    const file = resumeInput && resumeInput.files && resumeInput.files[0];
                    if (file) {
                        const fd = new FormData();
                        fd.append('resume_file', file);
                        const up = await fetch(`/api/consultants/${editId}/upload-resume`, { method: 'POST', body: fd });
                        const upData = await up.json().catch(() => ({}));
                        if (!up.ok) throw new Error('Profile saved, but the resume upload failed: ' + (upData.error || up.status));
                        showToast(`Consultant profile updated - resume "${upData.filename || file.name}" saved.`, 'success');
                    } else {
                        showToast('Consultant profile updated!', 'success');
                    }
                } else {
                    // Create via POST (multipart/form-data to support resume upload)
                    const formData = new FormData(formConsultant);
                    const res = await fetch('/api/consultants', {
                        method: 'POST',
                        body: formData
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Could not create the consultant.');
                    const answers = readAutofillFields();
                    if (data.candidate_id && Object.keys(answers).length) {
                        await fetch(`/api/consultants/${data.candidate_id}`, {
                            method: 'PUT', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ autofill_answers: answers })
                        });
                    }
                    showToast('New US Bench Consultant created!', 'success');
                }

                closeConsultantModal();
                await fetchConsultants();
            } catch (err) {
                showToast('Error saving consultant: ' + err.message, 'error');
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerText = 'Save Consultant';
                }
            }
        });
    }

    // --- FORM: Upload Resume Only ---
    const formUploadResume = document.getElementById('form-upload-resume-only');
    if (formUploadResume) {
        formUploadResume.addEventListener('submit', async (e) => {
            e.preventDefault();
            const candId = document.getElementById('upload-candidate-id')?.value;
            const fileInput = document.getElementById('quick-resume-file');

            if (!candId || !fileInput || !fileInput.files[0]) {
                showToast('Please select a resume file to upload.', 'warning');
                return;
            }

            const formData = new FormData();
            formData.append('resume_file', fileInput.files[0]);

            try {
                const res = await fetch(`/api/consultants/${candId}/upload-resume`, {
                    method: 'POST',
                    body: formData
                });
                const data = await res.json();
                if (data.success) {
                    showToast('Resume uploaded and attached to consultant!', 'success');
                    closeUploadResumeModal();
                    await fetchConsultants();
                } else {
                    showToast(data.error || 'Failed to upload resume', 'error');
                }
            } catch (err) {
                showToast('Upload error: ' + err.message, 'error');
            }
        });
    }

    // --- FORM: App Password Verification ---
    const formAppPass = document.getElementById('form-app-password');
    if (formAppPass) {
        formAppPass.addEventListener('submit', async (e) => {
            e.preventDefault();
            const candId = document.getElementById('app-pass-cand-id')?.value;
            const email = document.getElementById('app-pass-email')?.value?.trim();
            const appPass = document.getElementById('app-pass-key')?.value?.trim();
            const submitBtn = document.getElementById('btn-submit-app-pass');

            if (!candId || !email || !appPass) {
                showToast('Gmail address and 16-character App Password are required.', 'warning');
                return;
            }

            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerText = 'Verifying with Gmail...';
            }

            try {
                const res = await fetch(`/api/consultants/${candId}/set-app-password`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        gmail_account: email,
                        app_password: appPass
                    })
                });

                const data = await res.json();
                if (data.error) {
                    showToast(data.error, 'error', 7000);
                } else {
                    showToast('✅ Gmail App Password verified and connected successfully!', 'success', 5000);
                    closeAppPasswordModal();
                    await fetchConsultants();
                }
            } catch (err) {
                showToast('Verification error: ' + err.message, 'error');
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerText = 'Verify & Connect';
                }
            }
        });
    }

    // --- FORM: Paste Requirement ➔ 1-Click Draft ---
    const formPasteDraft = document.getElementById('form-paste-draft');
    const rawTextarea = document.getElementById('pd-raw-text');

    ['pd-raw-text', 'pd-consultant-select'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(id === 'pd-raw-text' ? 'input' : 'change', pdCloudSchedule);
    });
    ['pd-raw-text', 'pd-email', 'pd-company'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', pdVendorSchedule);
    });

    if (rawTextarea) {
        rawTextarea.addEventListener('input', (e) => {
            const val = e.target.value;
            // Real-time Regex Extraction
            const emailMatch = val.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
            if (emailMatch) {
                const emailInput = document.getElementById('pd-email');
                if (emailInput && !emailInput.value) emailInput.value = emailMatch[1];
            }

            const titleMatch = val.match(/(?:title|role|position|opening)[ \t]*[:\-]?[ \t]*([A-Za-z0-9 \t\/\-#+.]{4,60})/i);
            if (titleMatch) {
                const titleInput = document.getElementById('pd-title');
                if (titleInput && !titleInput.value) titleInput.value = titleMatch[1].trim();
            }

            const rateMatch = val.match(/(\$\s*\d+(?:\.\d+)?\s*(?:\/hr|\/hour|hr|c2c|w2)?)/i);
            if (rateMatch) {
                const rateInput = document.getElementById('pd-rate');
                if (rateInput && !rateInput.value) rateInput.value = rateMatch[1].trim();
            }
        });
    }

    if (formPasteDraft) {
        formPasteDraft.addEventListener('submit', async (e) => {
            e.preventDefault();
            const candId = document.getElementById('pd-consultant-select')?.value;
            const rawText = document.getElementById('pd-raw-text')?.value?.trim();
            const recruiterEmail = document.getElementById('pd-email')?.value?.trim();
            const jobTitle = document.getElementById('pd-title')?.value?.trim();
            const company = document.getElementById('pd-company')?.value?.trim();
            const rate = document.getElementById('pd-rate')?.value?.trim();
            const notes = '';
            const submitBtn = document.getElementById('btn-submit-paste-draft');
            const shown = pdBox.visible() ? pdBox.values() : null;
            if (shown && /\[please (fill|add|confirm):/i.test(shown.body) && !confirm('The email still has [please fill / add / confirm] parts. Create the draft anyway and fill them in Gmail?')) return;

            if (!candId) {
                showToast('Please select a consultant first', 'warning');
                return;
            }

            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerText = 'Creating Gmail Draft with Attached Resume...';
            }

            try {
                const res = await fetch('/api/outreach/paste-and-draft', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        candidate_id: parseInt(candId),
                        raw_jd_text: rawText,
                        recruiter_email: (shown && shown.to) || recruiterEmail,
                        custom_subject: shown ? shown.subject : '',
                        custom_body: shown ? shown.body : '',
                        job_title: jobTitle,
                        company: company,
                        salary: rate,
                        custom_notes: notes,
                        bcc_contact_ids: pdVendorSelectedIds(),
                        optimized_resume_id: pdResume.versionId || null
                    })
                });

                const data = await res.json();
                if (data.success) {
                    vendorSavedToast(data.vendor);
                    // Never claim the resume was attached unless it really was - resume_attached
                    // reflects whether a real file was actually found and attached.
                    const bccNote = (data.bcc && data.bcc.length) ? ` BCC: ${data.bcc.length} vendor contact${data.bcc.length === 1 ? '' : 's'}.` : '';
                    showToast((data.resume_attached
                        ? `⚡ Draft created in ${data.candidate_name}'s Gmail with the resume attached.`
                        : `⚡ Draft created in ${data.candidate_name}'s Gmail.`) + bccNote, 'success', 6000);
                    if (!data.resume_attached) {
                        showToast('⚠️ ' + (data.resume_note || 'No resume was attached - none is on file for this consultant.'), 'warning', 9000);
                    }
                    closePasteDraftModal();

                    // Update stats
                    const statDrafts = document.getElementById('stat-drafted-count');
                    if (statDrafts) {
                        const cur = parseInt(statDrafts.innerText) || 0;
                        statDrafts.innerText = cur + 1;
                    }
                } else {
                    showToast(data.error || 'Failed to create draft.', 'error', 6000);
                }
            } catch (err) {
                showToast('Draft error: ' + err.message, 'error');
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = '⚡ Create Gmail Draft (Attached .docx)';
                }
            }
        });
    }
}

// =========================================================================
// 7. USA Talent Sourcing & Students (2018 - 2026)
// =========================================================================
let studentsLiveSearchRunning = false;
let studentsEmptyMessage = 'No candidates to show yet. Click "Search LinkedIn" to find India-Bachelor\'s + US-Master\'s profiles for the selected year.';

const STUDENT_SKIP_LABELS = {
    wrong_bachelor_year: 'had a different Bachelor\'s year',
    no_bachelor_year: 'had no Bachelor\'s end year on the profile',
    bachelor_not_india: 'had a Bachelor\'s from a non-Indian college',
    no_bachelor: 'listed no Bachelor\'s degree',
    no_us_master: 'had no US Master\'s listed',
    not_in_us: 'are not currently in the USA',
    incomplete: 'had incomplete data',
    // Fully verified people who graduated in ANOTHER year: kept, not lost.
    other_year_banked: 'are verified for a different graduation year and were saved to your team pool for that year (free to view later)'
};

// "2019 x 5 · 2020 x 2" from the pool's per-year counts.
function formatPoolCounts(counts) {
    return Object.entries(counts || {}).filter(([, n]) => n > 0).map(([y, n]) => `${escapeHtml(y)} × ${n}`).join(' · ');
}

function setStudentsSearchStatus(html) {
    const el = document.getElementById('students-search-status');
    if (!el) return;
    el.innerHTML = html || '';
    el.style.display = html ? 'block' : 'none';
}

function summarizeStudentSkips(skipped) {
    return Object.entries(skipped || {})
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${n} ${STUDENT_SKIP_LABELS[k] || k}`)
        .join(' · ');
}

// Verified LinkedIn matches are stored server-side in a shared pool (sourcing_store.py)
// so every recruiter on the team sees each other's finds and nobody re-pays Apify to
// re-discover the same person. The Sourcing tab reads that pool for free on open; only
// "Search LinkedIn" spends credits, and even then continues from wherever the TEAM's last
// search left off (see /api/students/sourced-pool and search-start on the server).

function setPresetFilter(keyword, bachelorYear) {
    const byInput = document.getElementById('filter-student-bachelor-year');
    if (byInput && bachelorYear) byInput.value = bachelorYear;
    // A year shortcut only sets the filter. The live LinkedIn search costs
    // Apify credits, so it only runs when the Search button is clicked.
    loadStudents(false);
}

// runLive=false: instant + free (recruiter-added candidates only).
// runLive=true : also starts the paid live LinkedIn search and streams results in.
async function loadStudents(runLive = false) {
    const by = document.getElementById('filter-student-bachelor-year')?.value?.trim() || '2023';
    const source = document.getElementById('filter-student-source')?.value || '';
    const tbody = document.getElementById('students-table-body');
    const resultsElem = document.getElementById('students-results-wrapper');
    const jsonHeaders = { 'Content-Type': 'application/json' };

    // 1) Instant and free: candidates already on the recruiter's own bench roster.
    let imported = [];
    try {
        const res = await fetch('/api/students/search', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ bachelor_year: by }) });
        if (res.status === 401) { window.location.href = '/login'; return; }
        const data = await res.json();
        imported = data.students || data.candidates || data.results || [];
    } catch (err) {
        console.error('Error loading bench candidates:', err);
    }

    // 2) Instant and free: everything the WHOLE TEAM has already found for this source
    // + year, read straight from the shared database - no Apify call involved.
    let found = [];
    let poolCounts = {};
    if (source) {
        try {
            const poolRes = await fetch(`/api/students/sourced-pool?source=${encodeURIComponent(source)}&bachelor_year=${encodeURIComponent(by)}`);
            if (poolRes.status === 401) { window.location.href = '/login'; return; }
            const poolData = await poolRes.json().catch(() => ({}));
            found = poolData.matches || [];
            poolCounts = poolData.pool_counts || {};
        } catch (err) {
            console.error('Error loading shared sourcing pool:', err);
        }
    }
    state.students = imported.concat(found);
    state.studentsLoaded = true;
    updateStudentMetrics(state.students);
    if (resultsElem) resultsElem.style.display = 'block';

    if (!runLive) {
        studentsEmptyMessage = 'No candidates to show yet. Click "Search LinkedIn" to find India-Bachelor\'s + US-Master\'s profiles for the selected year.';
        renderStudentsGrid(state.students);
        // Everything the team has already paid for, by graduation year - viewing it is free, so the
        // recruiter can see it BEFORE spending on another search.
        const poolLine = formatPoolCounts(poolCounts)
            ? ` <span style="color:#475569;">Your team's pool by graduation year: <b>${formatPoolCounts(poolCounts)}</b> (change the year to view another - free).</span>`
            : '';
        setStudentsSearchStatus((found.length > 0
            ? `Showing <b>${found.length}</b> verified match(es) your team has already found for ${escapeHtml(by)}${imported.length ? ' plus candidates on your bench' : ''}. Click <b>Search LinkedIn</b> to find more (paid: up to about $1.20 per click).`
            : `Nothing saved yet for this year. Click <b>Search LinkedIn</b> to find candidates (paid: up to about $1.20 per click).`) + poolLine);
        return;
    }

    // 2) Paid live search: start an Apify run, then poll it and stream verified matches in.
    if (studentsLiveSearchRunning) {
        showToast('A LinkedIn search is already running - please wait for it to finish.', 'info');
        return;
    }
    studentsLiveSearchRunning = true;
    const btn = document.getElementById('btn-apply-student-filter');
    const btnHtml = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<span>Searching...</span>'; }

    const showSearching = (scanned, found) => {
        if (state.students.length > 0 || !tbody) return;
        tbody.innerHTML = `
            <tr>
                <td colspan="8" style="text-align:center; padding: 36px; color: var(--text-muted);">
                    <div style="display:inline-block; width:32px; height:32px; border:3px solid rgba(99,102,241,0.2); border-top-color:#6366f1; border-radius:50%; animation: spin 0.8s linear infinite; margin-bottom:12px;"></div>
                    <div style="font-weight:600; color:#0f172a; font-size:1rem;">Searching LinkedIn: India Bachelor's (${by}) + US Master's...</div>
                    <div style="font-size:0.85rem; margin-top:4px; color:#64748b;">Scanned ${scanned} profiles so far, ${found} verified match(es). Each profile's education is checked strictly; results appear here as they are found.</div>
                </td>
            </tr>`;
    };

    let matches = [];
    let scanned = 0;
    let skipped = {};
    let cost = null;
    try {
        if (!source) {
            studentsEmptyMessage = 'LinkedIn search is not set up yet. Add APIFY_API_TOKEN in the server settings.';
            setStudentsSearchStatus(`<span style="color:#b45309;">${escapeHtml(studentsEmptyMessage)}</span>`);
            renderStudentsGrid(state.students);
            return;
        }

        // ---- Apify: scan LinkedIn profiles in parallel one-page runs ----
        setStudentsSearchStatus('Starting live LinkedIn search...');
        if (imported.length > 0) renderStudentsGrid(state.students); else showSearching(0, 0);

        let depthPages = parseInt(document.getElementById('filter-student-depth')?.value || '6', 10) || 6;
        // Stop early (and stop paying) once this many verified matches have been found.
        const targetMatches = depthPages <= 3 ? 8 : (depthPages <= 6 ? 15 : 30);
        // ONE page at a time. Live test (2026-09-28): the LinkedIn data provider (the Apify actor) chokes when
        // several runs hit it together - with 3 runs started at once only 1 returned profiles, the others
        // logged "Acquire timeout - too many queued requests" yet Apify still billed them as "succeeded".
        // A single run worked every time (24-25 profiles for $0.20).
        const WAVE = 1;
        const retryDelayMs = (typeof window.SOURCING_RETRY_DELAY_MS === 'number') ? window.SOURCING_RETRY_DELAY_MS : 20000;   // tests shorten this
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const costByRun = {};
        const harvestByRun = {};   // HarvestAPI direct (SOURCING_PROVIDER=harvestapi): search numbers per run
        let pagesUsed = 0;
        let stopMessage = '';
        const retryPages = [];          // pages whose run failed at the provider: one more try each
        const providerFailures = [];    // pages that failed again
        let planLimitHit = false;       // the Apify account is blocked from this scraper: stop, don't pay for doomed runs
        const startedAt = Date.now();
        const timeLeft = () => Date.now() - startedAt < 16 * 60 * 1000;

        // Depth = several one-page Apify runs (a free Apify plan caps each run at ~25 profiles), each
        // polled to the end before the next starts; then decide whether to continue (more pages allowed
        // and the target number of matches not yet reached).
        while ((pagesUsed < depthPages || retryPages.length) && matches.length < targetMatches && timeLeft() && !planLimitHit) {
            const isRetry = retryPages.length > 0;
            const retryPage = isRetry ? retryPages.shift() : null;
            if (isRetry) {
                setStudentsSearchStatus(`The LinkedIn data provider was busy - retrying page ${retryPage} in a moment (a failed page only costs about $0.004)...`);
                await sleep(retryDelayMs);
            }
            const waveSize = Math.min(WAVE, depthPages - pagesUsed);
            // start_page is decided server-side from the TEAM's shared cursor (sourcing_store),
            // not sent from here, so two recruiters searching at once still get non-overlapping pages.
            // A retry re-asks for that same page (the server does not move the cursor for it).
            const body = isRetry ? { bachelor_year: by, pages: 1, retry_start_page: retryPage } : { bachelor_year: by, pages: waveSize };
            const startRes = await fetch('/api/students/search-start', { method: 'POST', headers: jsonHeaders, body: JSON.stringify(body) });
            if (startRes.status === 401) { window.location.href = '/login'; return; }
            const start = await startRes.json().catch(() => ({}));
            if (!startRes.ok) { stopMessage = start.error || 'Could not start the LinkedIn search.'; break; }
            const runs = (start.runs || []).map(r => ({ ...r, offset: 0, done: false, failures: 0, retried: isRetry }));
            if (!isRetry) pagesUsed += runs.length;
            if (start.pages_per_search) depthPages = Math.min(depthPages, start.pages_per_search);   // HarvestAPI trial cap per click
            if (start.warning) stopMessage = start.warning;
            if (runs.length === 0) break;

            while (runs.some(r => !r.done) && timeLeft()) {
                await sleep(4000);
                await Promise.all(runs.filter(r => !r.done).map(async (r) => {
                    try {
                        const pollRes = await fetch('/api/students/search-poll', {
                            method: 'POST',
                            headers: jsonHeaders,
                            body: JSON.stringify({ run_id: r.run_id, dataset_id: r.dataset_id, bachelor_year: by, offset: r.offset, matched_so_far: matches.length, target: targetMatches })
                        });
                        const poll = await pollRes.json().catch(() => ({}));
                        if (!pollRes.ok) { r.failures += 1; if (r.failures >= 3) r.done = true; return; }
                        r.failures = 0;
                        r.offset = poll.next_offset;
                        scanned += poll.scanned_new || 0;
                        Object.entries(poll.skipped || {}).forEach(([k, n]) => { skipped[k] = (skipped[k] || 0) + n; });
                        if (poll.cost_usd !== null && poll.cost_usd !== undefined) costByRun[r.run_id] = Number(poll.cost_usd);
                        if (poll.harvest) harvestByRun[r.run_id] = poll.harvest;
                        const knownUrls = new Set(found.map(c => c.profile_url));
                        const fresh = (poll.new_matches || []).filter(c => !knownUrls.has(c.profile_url));
                        fresh.forEach(c => found.push(c));
                        matches = matches.concat(fresh);
                        r.done = !!poll.done;
                        // The run ended but the provider gave nothing (its log says why): try that page once more,
                        // and if it fails again say so - never present it as "scanned 0, none matched".
                        if (poll.done && poll.provider_error) {
                            if (poll.provider_error_kind === 'plan_limit') {
                                // The Apify account itself is blocked (free accounts get only a few runs of this scraper):
                                // retrying or starting more pages would only pay for runs that cannot work.
                                planLimitHit = true;
                                providerFailures.push({ page: r.start_page, message: poll.provider_error });
                            } else if (!r.retried) retryPages.push(r.start_page);
                            else providerFailures.push({ page: r.start_page, message: poll.provider_error });
                        }
                    } catch (e) {
                        r.failures += 1;
                        if (r.failures >= 3) r.done = true;
                    }
                }));
                state.students = imported.concat(found);
                if (matches.length > 0) renderStudentsGrid(state.students); else showSearching(scanned, 0);
                const secs = Math.round((Date.now() - startedAt) / 1000);
                setStudentsSearchStatus(`Searching: scanned ${scanned} profiles (${pagesUsed} of ${depthPages} pages started), <b>${matches.length}</b> new verified match(es) for ${escapeHtml(by)} (${secs}s).`);
            }
        }
        cost = Object.values(costByRun).reduce((a, b) => a + b, 0);
        retryPages.forEach(p => providerFailures.push({ page: p, message: 'the search ran out of time before this page could be retried' }));

        if (pagesUsed === 0) {
            studentsEmptyMessage = stopMessage || 'Could not start the LinkedIn search.';
            setStudentsSearchStatus(`<span style="color:#b91c1c;">${escapeHtml(studentsEmptyMessage)}</span>`);
            renderStudentsGrid(state.students);
            return;
        }
        if (scanned === 0 && providerFailures.length) {
            studentsEmptyMessage = planLimitHit
                ? `The LinkedIn search could not run: ${providerFailures[0].message}. Nothing is wrong with your filters. (A blocked run costs about $0.004.)`
                : `The LinkedIn data provider returned no profiles: ${providerFailures[0].message}. This is a problem on the provider's side, not with your filters or your Apify key - wait a few minutes and click Search LinkedIn again. Each failed run only costs about $0.004.`;
            setStudentsSearchStatus(`<span style="color:#b91c1c;">${escapeHtml(studentsEmptyMessage)}</span>`);
            renderStudentsGrid(state.students);
            return;
        }
        const failNote = providerFailures.length
            ? ` <span style="color:#b45309;">${providerFailures.length} page(s) (${providerFailures.map(f => f.page).join(', ')}) could not be fetched: ${escapeHtml(providerFailures[0].message)}. ${planLimitHit ? 'The search stopped there so no more credits are wasted.' : 'They are skipped for now - click Search LinkedIn again in a few minutes.'}</span>`
            : '';

        // Every verified match was already saved to the shared pool by the server as it
        // was found (see search-poll), so nothing needs to be persisted from here.
        const skipText = summarizeStudentSkips(skipped);
        // Apify finalizes a run's cost slightly after it ends, so only show it when it is a real figure.
        const harvestRuns = Object.values(harvestByRun);
        const costText = harvestRuns.length ? harvestSummary(harvestRuns, cost)
            : ((cost !== null && Number(cost) > 0) ? ` Apify cost for this search: about $${Number(cost).toFixed(2)}.` : '');
        setStudentsSearchStatus(`Finished: scanned <b>${scanned}</b> profiles from Indian colleges, <b>${matches.length}</b> new verified match(es) (<b>${found.length}</b> total for ${escapeHtml(by)} across your team). ${skipText ? 'Not shown: ' + escapeHtml(skipText).replace(/ · /g, '; ') + '.' : ''}${costText} Click Search LinkedIn again to scan the next pages for more.${failNote}${stopMessage ? ' <span style="color:#b45309;">Note: ' + escapeHtml(stopMessage) + '</span>' : ''}`);
        if (found.length === 0) {
            studentsEmptyMessage = `The search finished: none of the ${scanned} profiles scanned had an Indian Bachelor's ending in ${by} together with a US Master's. Click "Search LinkedIn" again to scan the next pages of results (each search moves on to new profiles).`;
            renderStudentsGrid(state.students);
        }
    } catch (err) {
        console.error('Live LinkedIn search error:', err);
        studentsEmptyMessage = 'The LinkedIn search failed: ' + (err.message || 'unknown error') + '. Please try again.';
        setStudentsSearchStatus(`<span style="color:#ef4444;">${escapeHtml(studentsEmptyMessage)}</span>`);
        renderStudentsGrid(state.students);
    } finally {
        studentsLiveSearchRunning = false;
        if (btn) { btn.disabled = false; btn.innerHTML = btnHtml; }
        if (runLive && typeof eduAfterLiveSearch === 'function') eduAfterLiveSearch();
    }
}

function updateStudentMetrics(students) {
    const totalElem = document.getElementById('stat-students-count');
    const optElem = document.getElementById('stat-students-opt');
    const switchersElem = document.getElementById('stat-students-switchers');
    const onboardedElem = document.getElementById('stat-students-onboarded');

    // Real counts only. (These used to fall back to invented numbers - 70% of the total for "OPT",
    // 40% for "switchers", and "3" onboarded - whenever the true count was zero.)
    const total = students.length;
    const optCount = students.filter(s => {
        const tag = (s.status_badge || s.status_tag || '').toLowerCase();
        return tag.includes('opt') || tag.includes('cpt');
    }).length;

    const switchersCount = students.filter(s => {
        const by = parseInt(s.bachelor_year || s.grad_year);
        return by >= 2014 && by <= 2018;
    }).length;

    if (totalElem) totalElem.innerText = total;
    if (optElem) optElem.innerText = optCount;
    if (switchersElem) switchersElem.innerText = switchersCount;
    if (onboardedElem) onboardedElem.innerText = state.consultants.length;
}

// Shared by the LinkedIn column link and the "Message" quick action, so both always agree on
// which URL a candidate's row actually points at.
function cleanCandidateName(c) {
    return (c.name || 'Candidate')
        .replace(/\b(Ph\.?D|CFP|MS|B\.?Tech|Engineer|Developer|Lead|Architect|Senior|Junior|Associate)\b/gi, '')
        .replace(/[,\/()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function resolveLinkedInUrl(c) {
    const cleanName = cleanCandidateName(c);
    let url = (c.linkedin_url || c.profile_url || '').trim();
    const isDirect = !!(url && url.includes('linkedin.com/in/'));
    if (!isDirect && (!url || !url.startsWith('http') || url.includes('search/results'))) {
        url = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(cleanName)}`;
    }
    return { url, isDirect, cleanName };
}

// A short, honest LinkedIn message: only states education facts this candidate's row actually
// shows as verified - nothing invented, no years-of-experience or placement claims. The recruiter
// pastes it into LinkedIn's own chat box and can edit it first (LinkedIn caps a CONNECTION
// REQUEST note at 300 characters, though an ordinary message to someone you're connected to is not
// capped the same way).
function buildLinkedInDmText(c) {
    const firstName = (c.name || '').trim().split(/\s+/)[0] || 'there';
    const yearVerified = c.year_verified !== false;
    const bYear = (c.bachelor_year || c.grad_year || '').trim();
    const bCollege = (c.bachelor_college || '').trim();
    const mUni = (c.master_university || c.university || '').trim();
    const knownCollege = bCollege && bCollege !== 'College not listed';
    const knownUni = mUni && mUni !== 'University not listed';

    let seen = '';
    if (yearVerified && knownCollege && bYear) {
        seen = ` I saw your ${bCollege} background (${bYear})` + (knownUni ? ` and your Master's at ${mUni}.` : '.');
    } else if (knownUni) {
        seen = ` I saw your Master's at ${mUni}.`;
    }

    return `Hi ${firstName},${seen} We work with US IT clients on contract/C2C roles and wanted to reach out directly - are you currently open to hearing about new opportunities? Happy to share details if so.`;
}

async function copyTextSafely(text) {
    try {
        if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch (err) { /* fall through to the legacy path below */ }
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
    } catch (err) {
        return false;
    }
}

// The "Message" quick action: this is as far as automation goes. It copies a drafted message and
// opens the candidate's LinkedIn profile - the recruiter clicks LinkedIn's own Message button and
// pastes it themselves. Nothing here logs into LinkedIn or sends on the recruiter's behalf:
// automating that step risks LinkedIn restricting the recruiter's own account.
async function onMessageOnLinkedIn(cardObj) {
    const c = typeof cardObj === 'string' ? JSON.parse(cardObj) : cardObj;
    const { url, isDirect } = resolveLinkedInUrl(c);
    window.open(url, '_blank', 'noopener');   // opened synchronously, in the same click, so it isn't popup-blocked
    const text = buildLinkedInDmText(c);
    const copied = await copyTextSafely(text);
    if (!copied) {
        showToast('Could not copy automatically - here is the message to paste yourself: ' + text, 'warning', 15000);
    } else if (isDirect) {
        showToast('💬 Message copied. Paste it into the chat box on the LinkedIn profile that just opened - you send it.', 'success', 6000);
    } else {
        showToast("No direct LinkedIn profile link is on file for this candidate, so a LinkedIn search opened instead. Message copied - once you find them, paste it into the chat.", 'info', 8000);
    }
}
window.onMessageOnLinkedIn = onMessageOnLinkedIn;

function renderStudentsGrid(candidates) {
    const tbody = document.getElementById('students-table-body');
    if (!tbody) return;

    // Strict Double-Lock: ensure only exact target year is rendered, for
    // candidates that actually HAVE year data. Candidates explicitly marked
    // year_verified=false (e.g. the Apify school-search source, which has no
    // year data by design) are exempt from this filter rather than being
    // silently dropped - they're shown with a "verify manually" badge instead.
    const byInput = document.getElementById('filter-student-bachelor-year')?.value?.trim();
    if (byInput && byInput.toLowerCase() !== 'all') {
        const yearMatch = byInput.match(/\b(19\d\d|20\d\d)\b/);
        if (yearMatch && candidates && candidates.length > 0) {
            const targetYear = yearMatch[1];
            candidates = candidates.filter(c => {
                if (c.year_verified === false) return true;
                const candYear = String(c.bachelor_year || c.grad_year || '');
                return candYear === targetYear;
            });
        }
    }

    if (!candidates || candidates.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="8" style="text-align:center; padding: 40px; color: var(--text-muted);">
                    ${escapeHtml(studentsEmptyMessage)} Nothing is ever substituted with fake data.
                </td>
            </tr>`;
        return;
    }

    tbody.innerHTML = candidates.map(c => {
        const rawStatus = (c.status_tag || c.status_badge || c.settlement_pathway || '').toLowerCase();
        // Never claim a visa pathway that the source didn't state ("STEM OPT / 3-year authorization" used to be the default).
        let settlementBadge = c.settlement_badge || "Work authorization not verified";
        let settlementSub = c.settlement_sub || "Confirm with the candidate";
        let settlementBadgeStyle = "background:rgba(16,185,129,0.12); color:#047857; border:1px solid rgba(16,185,129,0.4);";

        if (rawStatus.includes('h1b')) {
            settlementBadge = "🇺🇸 H1B Transfer Eligible";
            settlementSub = "Direct Work Visa";
            settlementBadgeStyle = "background:rgba(245,158,11,0.15); color:#b45309; border:1px solid rgba(245,158,11,0.4);";
        } else if (rawStatus.includes('cpt')) {
            settlementBadge = "🇺🇸 Day 1 CPT Worker";
            settlementSub = "Curricular Practical Training";
            settlementBadgeStyle = "background:rgba(2,132,199,0.10); color:#0369a1; border:1px solid rgba(2,132,199,0.35);";
        }
        const { url: targetLiUrl, cleanName } = resolveLinkedInUrl(c);
        const googleLiUrl = `https://www.google.com/search?q=site:linkedin.com/in/+${encodeURIComponent('"' + cleanName + '"')}+USA`;
        const initials = (c.name || 'US').split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();

        // Honesty: only show a year if one was actually verified from the
        // source text. Some sources (e.g. the Apify school-search) genuinely
        // have no year data at all - never default that to a guessed year.
        const yearVerified = c.year_verified !== false;
        const bTechYear = (c.bachelor_year || c.grad_year || '').trim();
        const bTechYearDisplay = yearVerified && bTechYear ? bTechYear : '⚠️ Verify';
        // Unknown stays "not listed" - it is never filled in with a plausible-sounding guess.
        const bTechCollege = c.bachelor_college || 'College not listed';
        const bTechDegree = c.bachelor_degree || "Bachelor's degree";

        const mDegree = c.master_degree || c.degree || "Master's: not listed";
        const mUni = c.master_university || c.university || 'University not listed';

        return `
        <tr style="border-bottom: 1px solid #e2e8f0; transition: background 0.15s ease;" onmouseover="this.style.background='rgba(37,99,235,0.05)'" onmouseout="this.style.background='transparent'">
            <!-- 1. Candidate Name -->
            <td style="padding: 14px 16px;">
                <div style="display:flex; align-items:center; gap:12px;">
                    <a href="${targetLiUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;" onclick="event.stopPropagation(); window.open('${targetLiUrl}', '_blank'); return true;">
                        <div style="width:38px; height:38px; border-radius:50%; background:linear-gradient(135deg, #4f46e5, #06b6d4); color:#fff; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:13px; cursor:pointer;" title="View LinkedIn Profile">
                            ${initials}
                        </div>
                    </a>
                    <div>
                        <div style="font-weight:600; color:#0f172a; font-size:0.95rem;">
                            <a href="${targetLiUrl}" target="_blank" rel="noopener noreferrer" style="color:inherit; text-decoration:none; display:inline-flex; align-items:center; gap:6px;" onmouseover="this.style.color='#2563eb'" onmouseout="this.style.color='inherit'" onclick="event.stopPropagation(); window.open('${targetLiUrl}', '_blank'); return true;">
                                <span>${escapeHtml(c.name || 'US Candidate')}</span>
                                <span style="color:#0a66c2; font-size:11px; font-weight:700; background:rgba(10,102,194,0.18); padding:1px 6px; border-radius:4px; border:1px solid rgba(10,102,194,0.4);">in &#x2197;</span>
                            </a>
                        </div>
                        <div style="font-size:0.8rem; color:#475569; margin-top:2px; max-width:280px;">
                            ${escapeHtml(c.headline || c.skills || 'Software Engineer')}
                        </div>
                    </div>
                </div>
            </td>

            <!-- 2. India Bachelor's & US Master's Journey -->
            <td style="padding: 14px 16px; font-size:0.85rem;">
                <div style="font-weight:600; color:#1e293b; display:flex; align-items:center; gap:5px;">
                    <span>🇮🇳</span> <span>${escapeHtml(bTechDegree)} (${escapeHtml(bTechYearDisplay)})</span>
                </div>
                <div style="font-size:0.75rem; color:#64748b; margin-bottom:4px;">
                    ${escapeHtml(bTechCollege)}
                </div>
                <div style="font-weight:500; color:#0369a1; display:flex; align-items:center; gap:5px; font-size:0.8rem;">
                    <span>🇺🇸</span> <span>${escapeHtml(mDegree)}</span>
                </div>
                ${!yearVerified ? '<div style="font-size:0.72rem; color:#f59e0b; margin-top:3px;">⚠️ Real profile match, but this source has no graduation year data — confirm on their profile.</div>' : ''}
            </td>

            <!-- 3. Primary Filter: India B.Tech Year (<=2020) -->
            <td style="padding: 14px 16px; text-align:center;">
                <span style="display:inline-block; padding:4px 10px; border-radius:8px; font-size:0.85rem; font-weight:700; ${yearVerified ? 'background:rgba(2,132,199,0.10); color:#0369a1; border:1px solid rgba(2,132,199,0.35);' : 'background:rgba(245,158,11,0.15); color:#b45309; border:1px solid rgba(245,158,11,0.45);'}" title="${yearVerified ? "Bachelor's year confirmed from source text" : 'Year not available from this source — verify manually'}">
                    🎓 ${escapeHtml(bTechYearDisplay)}
                </span>
            </td>

            <!-- 4. US University (Higher Education) -->
            <td style="padding: 14px 16px; color:#334155; font-size:0.85rem;">
                <div style="font-weight:600;">${escapeHtml(mUni)}</div>
                <div style="font-size:0.75rem; color:#64748b;">Master's school (confirm it is in the USA)</div>
            </td>

            <!-- 5. How Settled in USA -->
            <td style="padding: 14px 16px;">
                <div style="display:inline-flex; flex-direction:column; gap:3px;">
                    <span style="display:inline-block; padding:4px 10px; border-radius:8px; font-size:0.78rem; font-weight:700; ${settlementBadgeStyle}">
                        ${escapeHtml(settlementBadge)}
                    </span>
                    <span style="font-size:0.72rem; color:#64748b; font-weight:500;">
                        ${escapeHtml(settlementSub)}
                    </span>
                </div>
            </td>

            <!-- 6. US Location -->
            <td style="padding: 14px 16px; color:#334155; font-size:0.85rem;">
                &#x1F4CD; ${escapeHtml(c.location || 'United States')}
            </td>

            <!-- 7. LinkedIn Profile Direct Link -->
            <td style="padding: 14px 16px;">
                <div style="display:inline-flex; gap:5px; align-items:center;">
                    <a href="${targetLiUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-xs" style="text-decoration:none; display:inline-flex; align-items:center; gap:5px; background:rgba(10,102,194,0.10); border:1px solid #0a66c2; color:#0a66c2; font-weight:600; padding:4px 9px;" title="Direct LinkedIn Profile" onclick="event.stopPropagation(); window.open('${targetLiUrl}', '_blank'); return false;">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.783 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z"/></svg>
                        LinkedIn &#x2197;
                    </a>
                    <a href="${googleLiUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-xs" style="text-decoration:none; display:inline-flex; align-items:center; gap:3px; background:#f8fafc; border:1px solid #cbd5e1; color:#475569; font-weight:500; padding:4px 7px;" title="Find Exact Profile via Google" onclick="event.stopPropagation(); window.open('${googleLiUrl}', '_blank'); return false;">
                        G &#x2197;
                    </a>
                </div>
            </td>

            <!-- 8. Quick Actions -->
            <td style="padding: 14px 16px; text-align:right;">
                <div style="display:inline-flex; gap:6px; align-items:center;">
                    <button class="btn btn-secondary btn-xs" onclick='onMessageOnLinkedIn(${JSON.stringify(c).replace(/'/g, "&apos;")})' style="background:rgba(10,102,194,0.10); color:#0a66c2; border:1px solid rgba(10,102,194,0.35);" title="Copies a drafted message and opens their LinkedIn profile - you paste and send it yourself">
                        💬 Message
                    </button>
                    <button class="btn btn-secondary btn-xs" onclick='onOpenStudentPitch(${JSON.stringify(c).replace(/'/g, "&apos;")})' style="background:rgba(99,102,241,0.10); color:#4338ca; border:1px solid rgba(99,102,241,0.35);">
                        Pitch
                    </button>
                    <button class="btn btn-success btn-xs" onclick='onAddStudentToBench(${JSON.stringify(c).replace(/'/g, "&apos;")})' style="box-shadow: 0 0 10px rgba(16, 185, 129, 0.3);">
                        + Bench
                    </button>
                </div>
            </td>
        </tr>
        `;
    }).join('');
}

async function onAddStudentToBench(cardObj) {
    const c = typeof cardObj === 'string' ? JSON.parse(cardObj) : cardObj;
    try {
        const res = await fetch('/api/students/add-to-bench', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: c.name,
                email: c.email || '',
                phone: c.phone || '',
                headline: c.headline || `${c.skills || 'Software Engineer'}`,
                location: c.location || 'United States',
                skills: c.skills || 'Full Stack, Cloud',
                grad_year: c.grad_year || '2024',
                university: c.university || 'US University',
                profile_url: c.profile_url || c.linkedin_url || ''
            })
        });

        const data = await res.json();
        if (data.success) {
            showToast(`🎉 ${c.name} added to US Bench Consultants!`, 'success');
            await fetchConsultants();
        } else {
            showToast(data.error || 'Failed to add to bench.', 'error');
        }
    } catch (err) {
        showToast('Error adding to bench: ' + err.message, 'error');
    }
}
window.onAddStudentToBench = onAddStudentToBench;

async function onOpenStudentPitch(cardObj) {
    const c = typeof cardObj === 'string' ? JSON.parse(cardObj) : cardObj;
    try {
        const res = await fetch('/api/students/generate-pitch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: c.name,
                headline: c.headline,
                university: c.university,
                skills: c.skills,
                grad_year: c.grad_year
            })
        });

        const data = await res.json();
        const subjInput = document.getElementById('pitch-modal-subject');
        const bodyTextarea = document.getElementById('pitch-modal-body');
        const modal = document.getElementById('modal-student-pitch');

        if (subjInput) subjInput.value = data.subject || `Exclusive Bench Placement & Marketing Opportunity - Adroit ATS`;
        if (bodyTextarea) bodyTextarea.value = data.pitch_body || '';

        if (modal) {
            modal.style.display = 'flex';
        }
    } catch (err) {
        showToast('Error generating pitch: ' + err.message, 'error');
    }
}
window.onOpenStudentPitch = onOpenStudentPitch;

function closeStudentPitchModal() {
    const modal = document.getElementById('modal-student-pitch');
    if (modal) modal.style.display = 'none';
}
window.closeStudentPitchModal = closeStudentPitchModal;

function exportStudentsCSV() {
    const by = document.getElementById('filter-student-bachelor-year')?.value?.trim() || '2023';

    fetch('/api/students/export-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            bachelor_year: by,
            candidates: state.students || []
        })
    })
    .then(res => res.blob())
    .then(blob => {
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Adroit_US_Candidates_${new Date().toISOString().slice(0,10)}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        showToast('Candidates exported to CSV successfully!', 'success');
    })
    .catch(err => {
        showToast('Failed to export CSV: ' + err.message, 'error');
    });
}
window.exportStudentsCSV = exportStudentsCSV;


// =========================================================================
// Path A: Google X-Ray & Live Recruiter Search Engine
// =========================================================================
function buildXRayQuery() {
    const by = document.getElementById('filter-student-bachelor-year')?.value?.trim() || '2023';

    const yearMatch = by.match(/\b(19\d\d|20\d\d)\b/);
    const targetYear = yearMatch ? yearMatch[1] : '2023';

    const parts = [
        'site:linkedin.com/in/',
        '-site:in.linkedin.com',
        '-Hyderabad', '-Bengaluru', '-Bangalore', '-Pune', '-Chennai', '-Mumbai', '-Noida', '-Gurgaon', '-"India"',
        '"United States"',
        '("B.Tech" OR "B.E.")',
        `"${targetYear}"`,
        '("Master" OR "MS" OR "M.S.")'
    ];

    const queryStr = parts.join(' ');
    const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(queryStr)}`;
    const linkedinUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent('("B.Tech" OR "B.E.") "' + targetYear + '" ("Master" OR "MS")')}&geoUrn=%5B%22103644278%22%5D&origin=FACETED_SEARCH`;

    return { queryStr, googleUrl, linkedinUrl };
}

function launchLiveXRaySearch() {
    const { queryStr, googleUrl } = buildXRayQuery();
    showToast('Opening Google X-Ray for the selected passout year...', 'info');
    window.open(googleUrl, '_blank');
}

function launchLiveLinkedInSearch() {
    const { linkedinUrl } = buildXRayQuery();
    showToast(`Launching Direct LinkedIn Talent Search...`, 'info');
    window.open(linkedinUrl, '_blank');
}

function openQuickImportModal() {
    const modal = document.getElementById('modal-quick-import-candidate');
    if (modal) {
        modal.style.display = 'flex';
        const urlInput = document.getElementById('import-cand-linkedin');
        if (urlInput) urlInput.focus();
    }
}

function closeQuickImportModal() {
    const modal = document.getElementById('modal-quick-import-candidate');
    if (modal) modal.style.display = 'none';
}

async function submitQuickImport(e) {
    e.preventDefault();
    const linkedinUrl = document.getElementById('import-cand-linkedin')?.value?.trim();
    const name = document.getElementById('import-cand-name')?.value?.trim();
    const year = document.getElementById('import-cand-year')?.value?.trim() || '2020';
    const headline = document.getElementById('import-cand-headline')?.value?.trim() || 'Technical Consultant';
    const location = document.getElementById('import-cand-location')?.value?.trim() || 'United States';
    const education = document.getElementById('import-cand-education')?.value?.trim() || 'B.Tech India -> MS USA';

    if (!name || !linkedinUrl) {
        showToast('Name and LinkedIn URL are required.', 'error');
        return;
    }

    try {
        const res = await fetch('/api/students/add-to-bench', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: name,
                headline: headline,
                resume_filename: linkedinUrl,
                linkedin_url: linkedinUrl,
                grad_year: year,
                bachelor_year: year,
                location: location,
                university: education,
                summary: `Imported from LinkedIn (${linkedinUrl}). India B.Tech Passout ${year}, Master's in USA.`
            })
        });

        if (res.ok) {
            showToast(`Candidate ${name} successfully added to Active Bench!`, 'success');
            closeQuickImportModal();
            document.getElementById('form-quick-import-candidate')?.reset();
            // Reload candidates table so newly imported profile appears at top
            loadStudents(false);
        } else {
            showToast('Failed to save candidate to bench.', 'error');
        }
    } catch (err) {
        console.error('Import error:', err);
        showToast('Error importing candidate: ' + err.message, 'error');
    }
}

function initStudentsTab() {
    const btnFilter = document.getElementById('btn-apply-student-filter');
    const formSearch = document.getElementById('form-student-search');
    const btnExport = document.getElementById('btn-export-students-csv');
    const btnClosePitch = document.getElementById('btn-close-pitch');
    const btnClosePitchX = document.getElementById('btn-close-pitch-modal');
    const btnCopyPitch = document.getElementById('btn-copy-pitch');

    const btnXRay = document.getElementById('btn-open-live-xray');
    if (btnXRay) {
        btnXRay.addEventListener('click', launchLiveXRaySearch);
    }
    const btnLiveLi = document.getElementById('btn-open-live-linkedin');
    if (btnLiveLi) {
        btnLiveLi.addEventListener('click', launchLiveLinkedInSearch);
    }
    const btnQuickImport = document.getElementById('btn-open-quick-import');
    if (btnQuickImport) {
        btnQuickImport.addEventListener('click', openQuickImportModal);
    }
    const btnCloseImport = document.getElementById('btn-close-import-modal');
    if (btnCloseImport) {
        btnCloseImport.addEventListener('click', closeQuickImportModal);
    }
    const btnCancelImport = document.getElementById('btn-cancel-import');
    if (btnCancelImport) {
        btnCancelImport.addEventListener('click', closeQuickImportModal);
    }
    const formImport = document.getElementById('form-quick-import-candidate');
    if (formImport) {
        formImport.addEventListener('submit', submitQuickImport);
    }

    // Only an explicit Search click starts the paid live LinkedIn search.
    // Changing the year dropdown just refreshes the free bench-roster view.
    if (formSearch) {
        formSearch.addEventListener('submit', (e) => {
            e.preventDefault();
            loadStudents(true);
        });
    }

    if (btnFilter) {
        btnFilter.addEventListener('click', () => {
            if (typeof eduState !== 'undefined' && eduState.filter !== 'P') eduLiveSearch();
            else loadStudents(true);
        });
    }
    if (btnExport) {
        btnExport.addEventListener('click', () => exportStudentsCSV());
    }
    if (btnClosePitch) {
        btnClosePitch.addEventListener('click', () => closeStudentPitchModal());
    }
    if (btnClosePitchX) {
        btnClosePitchX.addEventListener('click', () => closeStudentPitchModal());
    }
    if (btnCopyPitch) {
        btnCopyPitch.addEventListener('click', () => {
            const bodyText = document.getElementById('pitch-modal-body').value;
            navigator.clipboard.writeText(bodyText);
            showToast('Outreach pitch copied to clipboard!', 'success');
        });
    }

    // Explicitly expose on window
    window.setPresetFilter = setPresetFilter;
    window.loadStudents = loadStudents;
    window.renderStudentsGrid = renderStudentsGrid;
    window.onAddStudentToBench = onAddStudentToBench;
    window.onOpenStudentPitch = onOpenStudentPitch;
    window.closeStudentPitchModal = closeStudentPitchModal;
    window.exportStudentsCSV = exportStudentsCSV;

}

// =========================================================================
// 8. Utility Functions
// =========================================================================
function showToast(message, type = 'info', duration = 4000) {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.className = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerText = message;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-10px)';
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

window.buildXRayQuery = buildXRayQuery;
window.launchLiveXRaySearch = launchLiveXRaySearch;
window.launchLiveLinkedInSearch = launchLiveLinkedInSearch;
window.openQuickImportModal = openQuickImportModal;
window.closeQuickImportModal = closeQuickImportModal;
window.submitQuickImport = submitQuickImport;


// =========================================================================
// 9. Recruiter Team & Data Isolation Management (Admin Only)
// =========================================================================

async function loadRecruiters() {
    try {
        const res = await fetch('/api/admin/recruiters');
        if (!res.ok) return;
        const recruiters = await res.json();
        
        const countEl = document.getElementById('stat-team-recruiter-count');
        if (countEl) countEl.innerText = recruiters.length;

        const tbody = document.getElementById('recruiters-table-body');
        if (tbody) {
            tbody.innerHTML = recruiters.map(r => `
                <tr style="border-bottom: 1px solid rgba(255, 255, 255, 0.05);" id="recruiter-row-${r.id}">
                    <td style="padding: 14px 18px; display: flex; align-items: center; gap: 12px;">
                        ${r.avatar_url && !r.avatar_url.includes('unsplash.com')
                            ? `<img src="${escapeHtml(r.avatar_url)}" style="width: 34px; height: 34px; border-radius: 50%; object-fit: cover; border: 1px solid rgba(255,255,255,0.2);">`
                            : `<div class="avatar-initials" style="width: 34px; height: 34px; font-size: 0.75rem;">${consInitials(r.name)}</div>`}
                        <span style="font-weight: 600; color: #0f172a;">${escapeHtml(r.name)}</span>
                    </td>
                    <td style="padding: 14px 18px; color: #cbd5e1;">${escapeHtml(r.email)}</td>
                    <td style="padding: 14px 18px;">
                        <span style="padding: 3px 10px; border-radius: 9999px; font-size: 0.75rem; font-weight: 600; ${r.role && r.role.includes('Admin') ? 'background: rgba(245, 158, 11, 0.15); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.3);' : 'background: rgba(59, 130, 246, 0.15); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.3);'}">
                            ${escapeHtml(r.role || 'Recruiter')}
                        </span>
                    </td>
                    <td style="padding: 14px 18px;">
                        ${r.role === 'Individual' ? `<span class="indiv-row" data-id="${r.id}" style="font-size:0.8rem;">${escapeHtml(r.region || '')} · ${r.searches_today || 0}/${r.daily_limit || 0} searches today ·
                            <label style="display:inline-flex; align-items:center; gap:4px;">limit <input type="number" min="1" max="500" value="${r.daily_limit || 20}" style="width:64px;" onchange="onIndividualSettings(${r.id}, {daily_limit: this.value})"></label> ·
                            <label class="indiv-paid" title="Naukri and LinkedIn recruiter posts - each live search uses Apify credits" style="display:inline-flex; align-items:center; gap:4px;"><input type="checkbox" class="indiv-paid-on" ${r.paid ? 'checked' : ''} onchange="onIndividualSettings(${r.id}, {paid: this.checked})"> Paid portals</label>
                            ${r.paid ? `<label style="display:inline-flex; align-items:center; gap:4px;">${r.paid_today || 0}/<input type="number" class="indiv-paid-limit" min="1" max="500" value="${r.paid_limit || 5}" style="width:56px;" onchange="onIndividualSettings(${r.id}, {paid_limit: this.value})"> paid today</label>` : ''}</span>`
                        : `<span class="recruiter-region" data-id="${r.id}" style="display:inline-flex; gap:10px; font-size:0.8rem; white-space:nowrap;">
                            ${TEAMS.map(t => `<label style="display:inline-flex; align-items:center; gap:4px; cursor:pointer;"><input type="checkbox" value="${t}" ${teamList(r.region).includes(t) ? 'checked' : ''} onchange="onRecruiterTeamsChange(${r.id}, this)"> ${t}</label>`).join('')}
                        </span>`}
                    </td>
                    <td style="padding: 14px 18px; font-weight: 600; color: #38bdf8;">${r.role === 'Individual' ? `${r.applied || 0} applied` : `${r.consultant_count || 0} consultants`}</td>
                    <td style="padding: 14px 18px;">
                        <div style="display: flex; gap: 8px;">
                            ${r.role === 'Individual' ? `<button class="btn btn-secondary btn-sm indiv-toggle" data-id="${r.id}" onclick="onIndividualSettings(${r.id}, {disabled: ${r.disabled ? 'false' : 'true'}})">${r.disabled ? 'Enable' : 'Disable'}</button>` : ''}
                            <button class="btn btn-secondary btn-sm" onclick="window.onResetRecruiterPassword(${r.id}, '${escapeHtml(r.name)}')">Reset Password</button>
                            <button class="btn btn-danger btn-sm" style="background: rgba(239, 68, 68, 0.15); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.3);" onclick="window.onDeleteRecruiter(${r.id}, '${escapeHtml(r.name)}')">Delete</button>
                        </div>
                    </td>
                </tr>
            `).join('');
        }

        const filterSelect = document.getElementById('select-consultant-recruiter-filter');
        const reassignSelect = document.getElementById('reassign-target-user-id');
        if (filterSelect) {
            const currentVal = filterSelect.value;
            filterSelect.innerHTML = `<option value="">All Recruiters (Agency Wide)</option>` +
                recruiters.map(r => `<option value="${r.id}" ${currentVal == r.id ? 'selected' : ''}>${escapeHtml(r.name)} (${r.consultant_count} consultants)</option>`).join('');
        }
        if (reassignSelect) {       // an Individual's account holds their own profile only - never a reassign target
            reassignSelect.innerHTML = recruiters.filter(r => r.role !== 'Individual').map(r => `<option value="${r.id}">${escapeHtml(r.name)} (${escapeHtml(r.email)})</option>`).join('');
        }
    } catch (err) {
        console.error('Error loading recruiters:', err);
    }
}
window.loadRecruiters = loadRecruiters;

function openAddRecruiterModal() {
    const modal = document.getElementById('modal-add-recruiter');
    if (modal) {
        modal.style.display = 'flex';
        const nameInp = document.getElementById('rec-name');
        if (nameInp) nameInp.focus();
    }
}
window.openAddRecruiterModal = openAddRecruiterModal;

function closeAddRecruiterModal() {
    const modal = document.getElementById('modal-add-recruiter');
    if (modal) modal.style.display = 'none';
}
window.closeAddRecruiterModal = closeAddRecruiterModal;

async function submitAddRecruiter(e) {
    e.preventDefault();
    const name = document.getElementById('rec-name')?.value?.trim();
    const email = document.getElementById('rec-email')?.value?.trim();
    const password = document.getElementById('rec-password')?.value?.trim();
    const role = document.getElementById('rec-role')?.value || 'Recruiter';
    const region = [...document.querySelectorAll('#rec-region input[type=checkbox]:checked')].map(b => b.value).join(',');
    const indiv = role === 'Individual';
    const body = { name, email, password, role, region };
    if (indiv) {
        body.title = document.getElementById('rec-title')?.value?.trim() || '';
        body.country = document.getElementById('rec-country')?.value || 'United States';
        body.daily_limit = document.getElementById('rec-limit')?.value || '';
        if (!body.title) { showToast('Job title is required for an Individual.', 'error'); return; }
    } else if (!region) {
        showToast('Tick at least one team.', 'error');
        return;
    }
    if (!name || !email || !password) {
        showToast('Name, email, and password are required.', 'error');
        return;
    }

    try {
        const res = await fetch('/api/admin/recruiters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(indiv ? `Individual ${name} created with their profile.` : `Recruiter ${name} created successfully!`, 'success');
            closeAddRecruiterModal();
            document.getElementById('form-add-recruiter')?.reset();
            onRecRoleChange();
            await loadRecruiters();
        } else {
            showToast(data.error || 'Failed to create recruiter.', 'error');
        }
    } catch (err) {
        showToast('Error creating recruiter: ' + err.message, 'error');
    }
}
window.submitAddRecruiter = submitAddRecruiter;

async function onResetRecruiterPassword(recId, recName) {
    const newPass = prompt(`Enter new password for recruiter ${recName}:`);
    if (!newPass) return;

    try {
        const res = await fetch(`/api/admin/recruiters/${recId}/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ new_password: newPass })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(`Password updated successfully for ${recName}!`, 'success');
        } else {
            showToast(data.error || 'Failed to update password.', 'error');
        }
    } catch (err) {
        showToast('Error updating password: ' + err.message, 'error');
    }
}
window.onResetRecruiterPassword = onResetRecruiterPassword;

async function onDeleteRecruiter(recId, recName) {
    if (!confirm(`Are you sure you want to delete recruiter "${recName}"?\n\nAll of their candidates will be safely reassigned to Admin.`)) {
        return;
    }

    try {
        const res = await fetch(`/api/admin/recruiters/${recId}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(`Recruiter ${recName} deleted. Candidates transferred to Admin.`, 'success');
            await loadRecruiters();
            await fetchConsultants();
        } else {
            showToast(data.error || 'Failed to delete recruiter.', 'error');
        }
    } catch (err) {
        showToast('Error deleting recruiter: ' + err.message, 'error');
    }
}
window.onDeleteRecruiter = onDeleteRecruiter;

async function openReassignModal(candId, candName) {
    const sel = document.getElementById('reassign-target-user-id');
    const cand = (state.consultants || []).find(c => String(c.id) === String(candId));
    if (sel) {
        const list = await consRecruiters();
        sel.innerHTML = list.filter(r => !cand || r.id !== cand.assigned_user_id)
            .map(r => `<option value="${r.id}">${escapeHtml(consRecruiterLabel(r))}</option>`).join('');
    }
    return openReassignModalBase(candId, candName);
}

function openReassignModalBase(candId, candName) {
    const modal = document.getElementById('modal-reassign-consultant');
    const idInput = document.getElementById('reassign-cand-id');
    const nameEl = document.getElementById('reassign-cand-name');
    if (modal && idInput && nameEl) {
        idInput.value = candId;
        nameEl.innerText = candName;
        modal.style.display = 'flex';
    }
}
window.openReassignModal = openReassignModal;

function closeReassignModal() {
    const modal = document.getElementById('modal-reassign-consultant');
    if (modal) modal.style.display = 'none';
}
window.closeReassignModal = closeReassignModal;

async function submitReassign(e) {
    e.preventDefault();
    const candId = document.getElementById('reassign-cand-id')?.value;
    const targetUserId = document.getElementById('reassign-target-user-id')?.value;

    if (!candId || !targetUserId) {
        showToast('Candidate and target recruiter are required.', 'error');
        return;
    }

    try {
        const res = await fetch(`/api/admin/candidates/${candId}/reassign`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ assigned_user_id: targetUserId })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(data.message || 'Consultant transferred successfully!', 'success');
            closeReassignModal();
            await fetchConsultants();
            await loadRecruiters();
        } else {
            showToast(data.error || 'Failed to reassign candidate.', 'error');
        }
    } catch (err) {
        showToast('Error reassigning candidate: ' + err.message, 'error');
    }
}
window.submitReassign = submitReassign;

// Delegate click on transfer buttons
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-trigger-reassign');
    if (btn) {
        const candId = btn.getAttribute('data-id');
        const candName = btn.getAttribute('data-name');
        openReassignModal(candId, candName);
    }
});


// =========================================================================
// Executive Candidates Table View (Row layout with Head Titles)
// =========================================================================
// Admin: assign consultants to recruiters - one (✎ Change) or several (tick + Assign).
const consBulk = { selected: new Set(), recruiters: null, wired: false };

async function consRecruiters() {
    if (!consBulk.recruiters) {
        try { const r = await fetch('/api/admin/recruiters'); consBulk.recruiters = r.ok ? (await r.json()).filter(u => u.role !== 'Individual') : []; } catch (e) { consBulk.recruiters = []; }
    }
    return consBulk.recruiters;
}
const consRecruiterLabel = (r) => `${r.name} - ${(r.role || '').includes('Admin') ? 'Admin' : teamList(r.region).length > 1 ? teamList(r.region).join(' + ') : teamList(r.region)[0] + ' team'}`;

function consBulkRefresh() {
    const bar = document.getElementById('cons-bulk-bar');
    if (!bar) return;
    const visible = new Set((state.consultants || []).map(c => c.id));
    [...consBulk.selected].forEach(id => { if (!visible.has(id)) consBulk.selected.delete(id); });
    const n = consBulk.selected.size;
    bar.style.display = n ? 'flex' : 'none';
    document.getElementById('cons-bulk-count').textContent = `${n} consultant${n === 1 ? '' : 's'} selected`;
    const all = document.getElementById('cons-select-all');
    if (all) all.checked = n > 0 && n === visible.size;
}

async function consBulkWire() {
    if (consBulk.wired || !document.getElementById('cons-bulk-bar')) return;
    consBulk.wired = true;
    document.getElementById('consultants-table-body').addEventListener('change', (e) => {
        const cb = e.target.closest('.cons-select');
        if (!cb) return;
        if (cb.checked) consBulk.selected.add(parseInt(cb.value)); else consBulk.selected.delete(parseInt(cb.value));
        consBulkRefresh();
    });
    document.getElementById('cons-select-all').addEventListener('change', (e) => {
        (state.consultants || []).forEach(c => { if (e.target.checked) consBulk.selected.add(c.id); else consBulk.selected.delete(c.id); });
        document.querySelectorAll('.cons-select').forEach(cb => { cb.checked = e.target.checked; });
        consBulkRefresh();
    });
    document.getElementById('cons-bulk-clear').addEventListener('click', () => {
        consBulk.selected.clear();
        document.querySelectorAll('.cons-select').forEach(cb => { cb.checked = false; });
        consBulkRefresh();
    });
    document.getElementById('cons-bulk-assign').addEventListener('click', async () => {
        const to = document.getElementById('cons-bulk-recruiter').value;
        if (!to || !consBulk.selected.size) return;
        const btn = document.getElementById('cons-bulk-assign');
        btn.disabled = true;
        try {
            const res = await fetch('/api/admin/candidates/reassign', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ candidate_ids: [...consBulk.selected], assigned_user_id: parseInt(to) }) });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) { showToast(d.error || 'Could not assign.', 'error'); return; }
            const skipped = d.skipped || [];
            showToast(`${d.moved.length} consultant${d.moved.length === 1 ? '' : 's'} assigned to ${d.recruiter_name}.`
                + (skipped.length ? ` Not moved: ${skipped.map(s => `${s.name} (${s.reason})`).join(' ')}` : ''), skipped.length ? 'warning' : 'success', skipped.length ? 12000 : 5000);
            consBulk.selected.clear();
            await fetchConsultants();
            if (typeof loadRecruiters === 'function') loadRecruiters();
        } finally { btn.disabled = false; }
    });
    const list = await consRecruiters();
    document.getElementById('cons-bulk-recruiter').innerHTML = list.map(r => `<option value="${r.id}">${escapeHtml(consRecruiterLabel(r))}</option>`).join('');
}

function renderConsultantsTable() {
    const tbody = document.getElementById('consultants-table-body');
    if (!tbody) {
        renderConsultantsGrid();
        return;
    }

    if (!state.consultants || state.consultants.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="10" style="text-align: center; padding: 40px; color: #64748b;">
                    No candidates found. Click <strong>"Add New Candidate Profile"</strong> to add your first bench candidate.
                </td>
            </tr>`;
        return;
    }

    consBulkWire();
    setTimeout(consBulkRefresh, 0);
    tbody.innerHTML = state.consultants.map(c => {
        const initials = (c.name || "C").split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
        const hasResume = Boolean(c.resume_filename || c.resume_path);
        const gmailConnected = Boolean(c.gmail_connected);
        const cleanName = (c.name || "Consultant").replace(/[,\/]/g, '').trim();
        const liUrl = (c.linkedin_url && c.linkedin_url.startsWith('http') && !c.linkedin_url.endsWith('-devops/') && !c.linkedin_url.endsWith('-data-analyst/'))
            ? c.linkedin_url
            : `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(cleanName)}&origin=GLOBAL_SEARCH_HEADER`;

        const isAdmin = !!(window.CURRENT_USER || {}).admin;
        return `
        <tr style="border-bottom: 1px solid #f1f5f9; transition: background 0.15s ease;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='transparent'">
            ${isAdmin ? `<td style="padding: 14px 0 14px 18px;"><input type="checkbox" class="cons-select" value="${c.id}" ${consBulk.selected.has(c.id) ? 'checked' : ''} title="Select to assign several at once"></td>` : ''}
            <td style="padding: 14px 18px;">
                <div style="display: flex; align-items: center; gap: 12px;">
                    <div style="width: 36px; height: 36px; border-radius: 50%; background: #eff6ff; color: #2563eb; font-weight: 700; font-size: 0.85rem; display: flex; align-items: center; justify-content: center; border: 1px solid #bfdbfe; flex-shrink: 0;">
                        ${initials}
                    </div>
                    <div>
                        <div style="font-weight: 700; color: #0f172a; display: flex; align-items: center; gap: 6px;">
                            <a href="${liUrl}" target="_blank" rel="noopener noreferrer" style="color: inherit; text-decoration: none;" onmouseover="this.style.color='#2563eb'" onmouseout="this.style.color='inherit'">
                                ${escapeHtml(c.name)}
                            </a>
                            <a href="${liUrl}" target="_blank" rel="noopener noreferrer" style="color: #0284c7; font-size: 0.75rem; text-decoration: none;" title="LinkedIn Profile">↗</a>
                        </div>
                        <div style="font-size: 0.78rem; color: #64748b; margin-top: 2px;">${escapeHtml(c.title || 'Technical Consultant')}</div>
                    </div>
                </div>
            </td>
            <td style="padding: 14px 18px;">
                <span style="display: inline-block; padding: 3px 10px; border-radius: 9999px; font-size: 0.78rem; font-weight: 700; background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0;">
                    ${escapeHtml(c.target_rate || '—')}
                </span>
            </td>
            <td style="padding: 14px 18px;">
                <span style="display: inline-block; padding: 3px 10px; border-radius: 9999px; font-size: 0.78rem; font-weight: 600; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe;">
                    ${escapeHtml(c.visa_status || (c.country === 'India' ? 'India-based' : 'Visa not set'))}
                </span>
            </td>
            <td style="padding: 14px 18px; font-weight: 600; color: #334155;">
                ${c.experience_years ? c.experience_years + '+ Yrs' : '—'}
            </td>
            <td style="padding: 14px 18px; color: #64748b; font-size: 0.85rem;">
                <span title="${consMarket(c)} market">${{ India: '🇮🇳', Canada: '🇨🇦' }[consMarket(c)] || '🇺🇸'}</span>
                ${escapeHtml(c.location || 'United States')}
            </td>
            <td style="padding: 14px 18px;">
                <span style="font-weight: 600; color: #0284c7; font-size: 0.85rem;">
                    👤 ${escapeHtml(c.recruiter_name || 'Assigned')}
                </span>
                ${isAdmin ? `<div><button type="button" class="btn-trigger-reassign" data-id="${c.id}" data-name="${escapeHtml(c.name)}"
                    style="margin-top:4px; padding:2px 8px; font-size:0.72rem; font-weight:700; color:#6d28d9; background:#f5f3ff; border:1px solid #c4b5fd; border-radius:6px; cursor:pointer;"
                    title="Admin: assign this consultant to another recruiter">✎ Change</button></div>` : ''}
            </td>
            <td style="padding: 14px 18px;">
                <div style="display: flex; flex-direction: column; gap: 6px;">
                    <button
                        onclick="browseJobsForCandidate(${c.id}, '${escapeHtml(c.title || '').replace(/'/g, '')}', '${escapeHtml(c.country || 'United States').replace(/'/g, '')}')"
                        style="display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; border-radius: 6px; font-size: 0.75rem; font-weight: 600; cursor: pointer; white-space: nowrap; transition: background 0.15s ease;"
                        onmouseover="this.style.background='#dbeafe'" onmouseout="this.style.background='#eff6ff'"
                        title="Find matching 24h jobs for this candidate">
                        🔍 Browse Jobs
                    </button>
                    <button type="button" class="btn-open-tracker" onclick="openTracker(${c.id})"
                        style="display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; background: #f5f3ff; color: #6d28d9; border: 1px solid #c4b5fd; border-radius: 6px; font-size: 0.75rem; font-weight: 600; cursor: pointer; white-space: nowrap;"
                        title="Every application of this consultant: status, follow-ups, interviews, history">
                        📋 Applications
                    </button>
                    <span id="job-match-count-${c.id}" style="font-size: 0.72rem; color: #64748b; font-weight: 500; padding-left: 2px;"></span>
                </div>
            </td>
            <td style="padding: 14px 18px;">
                ${hasResume ? `
                    <span style="display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 6px; font-size: 0.75rem; font-weight: 600; background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0;">
                        📄 .DOCX Ready
                    </span>
                ` : `
                    <button class="btn btn-xs btn-upload-cand-resume" data-id="${c.id}" data-name="${escapeHtml(c.name)}" style="display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 6px; font-size: 0.75rem; font-weight: 600; background: #fffbeb; color: #b45309; border: 1px solid #fde68a; cursor:pointer;">
                        ⚠️ Upload Resume
                    </button>
                `}
            </td>
            <td style="padding: 14px 18px;">
                <div style="display:flex; flex-direction:column; gap:6px; align-items:flex-start;">
                    ${gmailConnected ? `
                        <span style="display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 600; color: #059669;">
                            <span style="width: 7px; height: 7px; border-radius: 50%; background: #059669;"></span> Connected
                        </span>
                        ${c.gmail_account ? `<span style="font-size:0.72rem; color:#475569;">${escapeHtml(c.gmail_account)}</span>` : ''}
                        <div style="display:flex; gap:4px;">${gmailManageButtons(c)}</div>
                    ` : `
                        <div style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">
                            <button class="btn btn-xs btn-open-app-pass" data-id="${c.id}" data-name="${escapeHtml(c.name)}" data-email="${escapeHtml(c.email || '')}" style="display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 6px; font-size: 0.75rem; font-weight: 600; background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; cursor:pointer;">
                                🔑 App Password
                            </button>
                            ${window.HAS_GOOGLE_OAUTH ? `
                            <a href="/api/consultants/${c.id}/connect-gmail" style="display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 6px; font-size: 0.75rem; font-weight: 600; background: #eff6ff; color: #2563eb; border: 1px solid #bfdbfe; text-decoration: none;">
                                OAuth
                            </a>` : ''}
                        </div>
                    `}
                    <button class="btn btn-xs btn-paste-draft-for-candidate" data-id="${c.id}" style="display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 6px; font-size: 0.75rem; font-weight: 600; background: #f0fdf4; color: #15803d; border: 1px solid #bbf7d0; cursor:pointer; white-space: nowrap;" title="Paste a job requirement and create a Gmail draft applying ${escapeHtml(c.name)} for it">
                        📋 Paste Req &amp; Draft
                    </button>
                </div>
            </td>
            <td style="padding: 14px 18px; text-align: right;">
                <div style="display: flex; align-items: center; justify-content: flex-end; gap: 8px;">
                    <button class="btn btn-sm" onclick="openAiCopilotModal(${c.id})" style="background: linear-gradient(135deg, #2563eb, #38bdf8); color: #ffffff; border: none; font-weight: 600; font-size: 0.75rem; padding: 5px 12px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px;" title="Open AI Personalization Chatbot">
                        <span>🤖 AI Outreach</span>
                    </button>
                    <button class="btn btn-secondary btn-sm btn-edit-consultant" data-id="${c.id}" style="padding: 5px 10px; font-size: 0.75rem;" title="Edit Profile">
                        ✏️
                    </button>
                    <button class="btn btn-secondary btn-sm btn-delete-consultant" data-id="${c.id}" data-name="${escapeHtml(c.name)}" style="padding: 5px 10px; font-size: 0.75rem; color: #ef4444;" title="Delete Candidate">
                        🗑️
                    </button>
                </div>
            </td>
        </tr>`;
    }).join('');

    // Attach row events
    tbody.querySelectorAll('.btn-edit-consultant').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            const c = state.consultants.find(item => item.id === candId);
            if (c) openConsultantModal(c);
        });
    });

    tbody.querySelectorAll('.btn-delete-consultant').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            const candName = btn.getAttribute('data-name');
            deleteConsultant(candId, candName);
        });
    });

    tbody.querySelectorAll('.btn-open-app-pass').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            const name = btn.getAttribute('data-name');
            const email = btn.getAttribute('data-email');
            openAppPasswordModal(candId, name, email);
        });
    });

    tbody.querySelectorAll('.btn-upload-cand-resume').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            const name = btn.getAttribute('data-name');
            openUploadResumeModal(candId, name);
        });
    });

    // Per-consultant "Paste Req & Draft": opens the SAME paste-requirement modal the header
    // button uses, pre-selected to this row's consultant - no need to also find them in the
    // dropdown. Works whether or not Gmail shows Connected yet; submitting still requires it,
    // same as every other draft path, and reports a clear error if it isn't connected.
    tbody.querySelectorAll('.btn-paste-draft-for-candidate').forEach(btn => {
        btn.addEventListener('click', () => {
            const candId = parseInt(btn.getAttribute('data-id'));
            openPasteDraftModal(candId);
        });
    });

    const filterInput = document.getElementById('filter-consultants-search');
    if (filterInput && filterInput.value.trim()) {
        const q = filterInput.value.toLowerCase().trim();
        tbody.querySelectorAll('tr').forEach(row => {
            row.style.display = row.innerText.toLowerCase().includes(q) ? '' : 'none';
        });
    }
}

// =========================================================================
// Recruiter AI Outreach Personalization Chatbot
// =========================================================================
let currentCopilotCandId = null;
let currentCopilotJobId = null;

let currentCopilotVersionId = null;

async function openAiCopilotModal(candId, jobId = null, opts = {}) {
    currentCopilotVersionId = opts.versionId || null;
    currentCopilotCandId = candId || (state.consultants && state.consultants.length > 0 ? state.consultants[0].id : 1);
    
    if (!jobId && state.jobs && state.jobs.length > 0) {
        currentCopilotJobId = state.jobs[0].id;
    } else {
        currentCopilotJobId = jobId || 1;
    }

    const cand = (state.consultants || []).find(c => c.id === currentCopilotCandId) || {};
    const job = (state.jobs || []).find(j => j.id === currentCopilotJobId) || {};

    const modal = document.getElementById('modal-ai-copilot');
    if (!modal) return;

    const subEl = document.getElementById('copilot-context-subtitle');
    if (subEl) {
        subEl.innerText = `Personalizing pitch for ${cand.name || 'Candidate'} → ${job.title || 'Technical Role'} (${job.company || 'Hiring Team'})`;
    }
    const toEmailEl = document.getElementById('copilot-to-email');
    if (toEmailEl) toEmailEl.value = job.recruiter_email || '';
    copilotUndoStack = [];
    copilotSyncUndo();
    const changedNote = document.getElementById('copilot-changed-note');
    if (changedNote) changedNote.textContent = '';

    const msgContainer = document.getElementById('copilot-chat-messages');
    if (msgContainer) {
        msgContainer.innerHTML = `
            <div style="display: flex; gap: 10px; align-items: flex-start;">
                <div style="width: 28px; height: 28px; border-radius: 50%; background: #eff6ff; color: #2563eb; display: flex; align-items: center; justify-content: center; font-size: 0.9rem; flex-shrink: 0;">🤖</div>
                <div style="background: #f1f5f9; color: #1e293b; padding: 10px 14px; border-radius: 12px; font-size: 0.85rem; max-width: 88%; line-height: 1.5;" id="copilot-welcome">
                    Here is the standard email for <strong>${escapeHtml(cand.name || 'Candidate')}</strong>. Tell me what to change - tone, length, availability, skills to highlight. I only use facts saved on the consultant's profile; if something is missing I'll ask you instead of making it up.
                </div>
            </div>
        `;
    }

    try {
        const res = await fetch('/api/ai/personalize-draft', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                candidate_id: currentCopilotCandId,
                job_id: currentCopilotJobId,
                instruction: '',
                current_subject: '',
                current_body: '',
                jd_text: opts.jdText || '',
                to_email: opts.toEmail || '',
                optimized_resume_id: currentCopilotVersionId
            })
        });
        const data = await res.json();
        if (data.success) {
            const subjEl = document.getElementById('copilot-subject');
            if (subjEl) subjEl.value = data.subject || '';
            const bodyEl = document.getElementById('copilot-body');
            if (bodyEl) bodyEl.value = data.body || '';
            if (data.to_email && toEmailEl && !toEmailEl.value) toEmailEl.value = data.to_email;
            const resName = document.getElementById('copilot-resume-name');
            if (resName) resName.textContent = data.attachment ? `${data.attachment} (${data.attachment_kind})` : 'No resume on file - the email will go without an attachment';
            const bccInfo = document.getElementById('copilot-bcc-info');
            if (bccInfo) bccInfo.textContent = (data.bcc || []).length ? `BCC (your vendor contacts at this company): ${data.bcc.join(', ')}` : '';
            const rateChip = document.getElementById('copilot-chip-rate');
            if (rateChip) rateChip.style.display = data.rate_on_file ? '' : 'none';
            if (data.to_email && toEmailEl) toEmailEl.value = data.to_email;
            const cl = document.getElementById('copilot-checklist');
            if (cl) {
                const items = data.checklist || [];
                cl.innerHTML = items.length ? '<b style="color:#334155;">What this job asks</b><br>' + items.map(i =>
                    `<span style="color:${i.ok ? '#059669' : '#b45309'};">${i.ok ? '✓' : '⚠'} ${escapeHtml(i.text)}</span>`).join('<br>') : '';
                cl.style.display = items.length ? '' : 'none';
                const welcome = document.getElementById('copilot-welcome');
                if (welcome && items.length) welcome.innerHTML = `Here is the application email for <strong>${escapeHtml(cand.name || 'the consultant')}</strong>, written from the job description and the resume that will be attached. Check the ⚠ items above the email (and any [please fill] parts) before saving. Tell me what to change.`;
            }
        }
    } catch (e) {
        console.error('Error fetching baseline pitch:', e);
    }

    modal.style.display = 'flex';
    const input = document.getElementById('copilot-user-input');
    if (input) input.focus();
}

let copilotUndoStack = [];

function copilotSyncUndo() {
    const b = document.getElementById('btn-copilot-undo');
    if (b) b.disabled = !copilotUndoStack.length;
}

function undoCopilotChange() {
    const prev = copilotUndoStack.pop();
    if (!prev) return;
    document.getElementById('copilot-subject').value = prev.subject;
    document.getElementById('copilot-body').value = prev.body;
    const note = document.getElementById('copilot-changed-note');
    if (note) note.textContent = '↶ Undone';
    copilotSyncUndo();
}

function closeAiCopilotModal() {
    const modal = document.getElementById('modal-ai-copilot');
    if (modal) modal.style.display = 'none';
}

function applyCopilotQuickPrompt(promptText) {
    const input = document.getElementById('copilot-user-input');
    if (input) {
        input.value = promptText;
        sendCopilotInstruction();
    }
}

async function sendCopilotInstruction() {
    const input = document.getElementById('copilot-user-input');
    const instruction = (input.value || '').trim();
    if (!instruction) return;

    input.value = '';
    const msgContainer = document.getElementById('copilot-chat-messages');
    if (msgContainer) {
        msgContainer.innerHTML += `
            <div style="display: flex; gap: 10px; align-items: flex-start; justify-content: flex-end;">
                <div style="background: #2563eb; color: #ffffff; padding: 10px 14px; border-radius: 12px; font-size: 0.85rem; max-width: 85%; line-height: 1.5;">
                    ${escapeHtml(instruction)}
                </div>
                <div style="width: 28px; height: 28px; border-radius: 50%; background: #e2e8f0; color: #475569; display: flex; align-items: center; justify-content: center; font-size: 0.75rem; font-weight: 700; flex-shrink: 0;">YOU</div>
            </div>
        `;
        msgContainer.scrollTop = msgContainer.scrollHeight;
    }

    const sendBtn = document.getElementById('btn-copilot-send');
    if (sendBtn) {
        sendBtn.disabled = true;
        sendBtn.innerText = 'Thinking...';
    }

    try {
        const curSubject = document.getElementById('copilot-subject') ? document.getElementById('copilot-subject').value : '';
        const curBody = document.getElementById('copilot-body') ? document.getElementById('copilot-body').value : '';

        const res = await fetch('/api/ai/personalize-draft', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                candidate_id: currentCopilotCandId,
                job_id: currentCopilotJobId,
                instruction: instruction,
                current_subject: curSubject,
                current_body: curBody,
                history: chatMem.history(`cp:${currentCopilotCandId}:${currentCopilotJobId}`)
            })
        });

        const data = await res.json();
        if (data.success) {
            const subjEl = document.getElementById('copilot-subject');
            const bodyEl = document.getElementById('copilot-body');
            const note = document.getElementById('copilot-changed-note');
            if (data.applied) {
                copilotUndoStack.push({ subject: curSubject, body: curBody });
                copilotSyncUndo();
                if (subjEl) subjEl.value = data.subject;
                if (bodyEl) {
                    bodyEl.value = data.body;
                    bodyEl.style.boxShadow = '0 0 0 3px #bbf7d0';
                    setTimeout(() => { bodyEl.style.boxShadow = ''; }, 1500);
                }
                if (note) note.textContent = `✓ ${data.lines_changed} line${data.lines_changed === 1 ? '' : 's'} changed`;
            } else if (note) {
                note.textContent = '';
            }
            const changes = (data.changes || []).length ? `<ul style="margin:6px 0 0 18px; padding:0;">${data.changes.map(c => `<li>${escapeHtml(c)}</li>`).join('')}</ul>` : '';
            const needs = (data.needs_info || []).length ? `<div style="margin-top:6px; padding:6px 8px; border-radius:8px; background:#fffbeb; border:1px solid #fde68a; color:#92400e;">❓ ${data.needs_info.map(escapeHtml).join('<br>❓ ')}</div>` : '';
            const tone = data.applied ? '#f1f5f9' : '#fef2f2';
            const ruleId = data.save_rule ? await autoRemember(parseInt(currentCopilotCandId), 'email', data.save_rule) : null;
            if (msgContainer) {
                msgContainer.innerHTML += `
                    <div class="copilot-reply" style="display: flex; gap: 10px; align-items: flex-start;">
                        <div style="width: 28px; height: 28px; border-radius: 50%; background: #eff6ff; color: #2563eb; display: flex; align-items: center; justify-content: center; font-size: 0.9rem; flex-shrink: 0;">🤖</div>
                        <div style="background: ${tone}; color: #1e293b; padding: 10px 14px; border-radius: 12px; font-size: 0.85rem; max-width: 88%; line-height: 1.5;">
                            ${escapeHtml(data.reply || '')}${changes}${needs}${chatSuggestionsHtml(data.suggestions, 'cp-sugg')}${chatRuleHtml(data.save_rule, 'email', ruleId, parseInt(currentCopilotCandId))}
                        </div>
                    </div>
                `;
                const ck = `cp:${currentCopilotCandId}:${currentCopilotJobId}`;
                chatMem.push(ck, { role: 'user', text: instruction, html: escapeHtml(instruction) });
                chatMem.push(ck, { role: 'assistant', text: [data.reply || '', ...(data.suggestions || []).map(s => 'Suggested: ' + s.label)].join(' | '), html: escapeHtml(data.reply || '') });
                msgContainer.querySelectorAll('.cp-sugg').forEach(b => b.onclick = () => applyCopilotQuickPrompt(b.dataset.instr));
                msgContainer.querySelectorAll('.chat-save-rule').forEach(b => b.onclick = async () => {
                    if (await saveRule(parseInt(currentCopilotCandId), b.dataset.kind, b.dataset.rule)) { b.disabled = true; b.textContent = '📌 Saved as a rule'; }
                });
                msgContainer.scrollTop = msgContainer.scrollHeight;
            }
        } else {
            showToast(data.error || 'Failed to personalize pitch', 'error');
        }
    } catch (e) {
        showToast('Error communicating with AI assistant: ' + e.message, 'error');
    } finally {
        if (sendBtn) {
            sendBtn.disabled = false;
            sendBtn.innerText = 'Send';
        }
    }
}

async function submitCopilotDraftToGmail() {
    const toEmailEl = document.getElementById('copilot-to-email');
    const toEmail = toEmailEl ? toEmailEl.value.trim() : '';
    const subjectEl = document.getElementById('copilot-subject');
    const subject = subjectEl ? subjectEl.value.trim() : '';
    const bodyEl = document.getElementById('copilot-body');
    const body = bodyEl ? bodyEl.value.trim() : '';
    const saveBtn = document.getElementById('btn-copilot-save-draft');

    if (/\[please (fill|add|confirm):/i.test(body) && !confirm('The email still has [please fill / add / confirm] parts. Save it to Gmail anyway and fill them there?')) return;
    if (!toEmail || !toEmail.includes('@')) {
        showToast('Please enter a valid recipient recruiter email', 'warning');
        if (toEmailEl) toEmailEl.focus();
        return;
    }

    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerText = 'Saving to Gmail...';
    }

    try {
        const res = await fetch('/api/outreach/create-draft', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                candidate_id: currentCopilotCandId,
                job_id: currentCopilotJobId,
                custom_to_email: toEmail,
                custom_subject: subject,
                custom_body: body,
                optimized_resume_id: currentCopilotVersionId
            })
        });

        const data = await res.json();
        if (data.success) {
            showToast(`✉️ Personalized Gmail Draft successfully saved for ${data.candidate_name}!`, 'success', 6000);
            vendorSavedToast(data.vendor);
            if (!data.resume_attached) {
                showToast('⚠️ ' + (data.resume_note || 'No resume was attached - none is on file for this consultant.'), 'warning', 9000);
            }
            closeAiCopilotModal();
            const statDrafts = document.getElementById('stat-drafted-count');
            if (statDrafts) statDrafts.innerText = (parseInt(statDrafts.innerText) || 0) + 1;
        } else {
            showToast(data.error || 'Failed to save draft in Gmail', 'error', 6000);
        }
    } catch (e) {
        showToast('Error creating draft: ' + e.message, 'error');
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerText = '🚀 Save to Gmail Draft';
        }
    }
}
// =========================================================================
// Candidate -> Jobs: Browse matching live jobs for a specific candidate
// =========================================================================
// A pasted requirement ("Manual Paste") keeps the full job description. Scraped postings only keep a
// one-line summary, so for those the recruiter is asked to paste the full description from the posting.
const FULL_JD_MIN_CHARS = 400;
// LinkedIn / Dice postings: the server reads the full description from the posting (free).
// Any posting link is worth one try: the server reads LinkedIn, Dice, Workday, Greenhouse, Lever and any
// page with standard job-posting data, and says why when it can't (e.g. Naukri's reCAPTCHA).
const JD_AUTO_FETCH_RE = /^https?:\/\/[^\s]+$/i;

function setActiveConsultant(candidateId) {
    const id = parseInt(candidateId);
    if (!id || !(state.consultants || []).some(c => c.id === id)) return;
    state.activeConsultantId = id;
    state.jobsAll = false;
    ['global-active-consultant', 'pd-consultant-select'].forEach(selId => {
        const sel = document.getElementById(selId);
        if (sel) sel.value = String(id);
    });
    updateActiveConsultantUI();
    updateTableConsultantSelects();
}

async function browseJobsForCandidate(candidateId, candidateTitle, candidateCountry) {
    // The consultant's experience drives the Jobs experience filter (Any when not on file).
    // 0. This consultant becomes the Target Candidate on every job row (it used to stay on
    //    whoever was selected before, e.g. the first consultant, instead of the one clicked).
    setActiveConsultant(candidateId);
    jobsApplyConsultant(jobsActiveConsultant());

    // 1. Switch to the Jobs tab first
    switchTab('jobs');

    // 2. Wait a tick for the tab pane to become visible, then set the
    //    search query to the candidate title and trigger the job search
    setTimeout(async () => {
        // Trigger the job search
        await searchJobs(false);
        updateTableConsultantSelects();
        autoVendorDrafts(parseInt(candidateId));

        // After results load, update the match-count badge on the candidate row
        setTimeout(() => {
            const matchSpan = document.getElementById('job-match-count-' + candidateId);
            if (matchSpan) {
                const count = (state.jobs || []).length;
                matchSpan.textContent = count > 0
                    ? count + ' job' + (count === 1 ? '' : 's') + ' found'
                    : 'No matches yet';
                matchSpan.style.color = count > 0 ? '#059669' : '#94a3b8';
            }
        }, 3000);
    }, 200);
}

// =========================================================================
// Education Filters (Sourcing): Filter A = Indian college -> US Master's,
// Filter B = US university -> Indian undergrad. Reads the team's saved
// LinkedIn profiles via /api/education/* - free, never calls Apify.
// =========================================================================
const eduState = {
    filter: 'P',
    searchedOnce: false,
    institutions: { A: null, B: null },
    selected: { A: null, B: null },
    page: 1,
    pages: 1,
    lastParams: null,
};

const EDU_TEXT = {
    A: { label: "Indian college (Bachelor's)", placeholder: 'Type a college, e.g. JNTUH, Osmania, VIT',
         hint: "Year range applies to the Bachelor's at the chosen college. With a range set, entries with no year are left out." },
    B: { label: "US university (Master's)", placeholder: 'Type a university, e.g. UT Dallas, UNT, NJIT',
         hint: "Year range applies to the Master's at the chosen university. With a range set, entries with no year are left out." },
};

async function eduLoadInstitutions(filter) {
    if (eduState.institutions[filter]) return eduState.institutions[filter];
    const res = await fetch(`/api/education/institutions?filter=${filter}`);
    if (res.status === 401) { window.location.href = '/login'; return []; }
    const data = await res.json().catch(() => ({}));
    eduState.institutions[filter] = data.institutions || [];
    return eduState.institutions[filter];
}

function eduRenderInstList(query) {
    const list = document.getElementById('edu-inst-list');
    if (!list) return;
    const insts = eduState.institutions[eduState.filter] || [];
    const q = (query || '').trim().toLowerCase();
    // Look-alike spellings match too ("srinidhi" finds "Sreenidhi", "sri"/"sree", single/double letters).
    // Generic words ("college of engineering") are ignored, so the distinctive name decides.
    const keyWords = q.split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !EDU_GENERIC_WORDS.has(w)).map(eduSoundsLike).filter(w => w.length >= 3);
    const soundsMatch = i => keyWords.length > 0 && [i.name, ...(i.aliases || [])].some(a => {
        const sa = eduSoundsLike(a);
        return keyWords.every(w => sa.includes(w));
    });
    const hits = insts.filter(i => !q
        || i.name.toLowerCase().includes(q)
        || (i.city || '').toLowerCase().includes(q)
        || (i.aliases || []).some(a => a.toLowerCase().includes(q))
        || soundsMatch(i)).slice(0, 15);
    if (!hits.length) {
        const how = (window.currentUserRole || '').includes('Admin') || document.getElementById('add-college-panel')
            ? 'Add it in Admin &amp; Settings &rarr; "Add a college / university".' : 'Ask an admin to add it in Admin &amp; Settings.';
        list.innerHTML = `<div style="padding:10px 12px; color:#64748b; font-size:13px;">No college in the list matches "${escapeHtml(query)}". ${how}</div>`;
    } else {
        list.innerHTML = hits.map(i => `
            <div class="edu-inst-option" role="option" data-id="${escapeHtml(i.id)}" style="padding:8px 12px; cursor:pointer; border-bottom:1px solid #f1f5f9; display:flex; justify-content:space-between; gap:10px;">
                <span><b style="color:#0f172a;">${escapeHtml(i.name)}</b>${i.group ? ' <span style="font-size:10px; font-weight:800; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:4px; padding:1px 5px;">ALL CAMPUSES</span>' : ''}${i.city ? `<span style="color:#64748b;"> - ${escapeHtml(i.city)}</span>` : ''}${i.group
                    ? `<br><span style="color:#94a3b8; font-size:11px;">Includes: ${escapeHtml((i.members || []).join('; '))}</span>`
                    : ((i.aliases || []).length ? `<br><span style="color:#94a3b8; font-size:11px;">${escapeHtml(i.aliases.slice(0, 4).join(', '))}</span>` : '')}</span>
                <span style="color:${i.profiles ? '#047857' : '#94a3b8'}; font-size:12px; white-space:nowrap;">${i.profiles} candidate${i.profiles === 1 ? '' : 's'}</span>
            </div>`).join('');
    }
    list.style.display = 'block';
}

function eduSelectInstitution(id) {
    const inst = (eduState.institutions[eduState.filter] || []).find(i => i.id === id);
    if (!inst) return;
    // A different college: the previous search's summary no longer describes what's on screen.
    const prev = eduState.selected[eduState.filter];
    if ((!prev || prev.id !== inst.id) && !eduLiveRunning && !studentsLiveSearchRunning) setStudentsSearchStatus('');
    eduState.selected[eduState.filter] = inst;
    const input = document.getElementById('edu-inst-input');
    if (input) input.value = inst.name;
    const list = document.getElementById('edu-inst-list');
    if (list) list.style.display = 'none';
    eduSearch(1);
}

async function eduSwitchFilter(filter) {
    eduState.filter = filter;
    document.querySelectorAll('.edu-tab').forEach(btn => {
        const on = btn.getAttribute('data-filter') === filter;
        btn.style.background = on ? '#2563eb' : '#ffffff';
        btn.style.color = on ? '#ffffff' : '#334155';
        btn.style.borderColor = on ? '#2563eb' : '#cbd5e1';
    });
    const isP = filter === 'P';
    const isAll = filter === 'ALL';
    document.querySelectorAll('.edu-only-p').forEach(el => { el.style.display = isP ? '' : 'none'; });
    if (!eduLiveRunning && !studentsLiveSearchRunning) setStudentsSearchStatus('');
    document.querySelectorAll('.edu-only-ab').forEach(el => { el.style.display = (isP || isAll) ? 'none' : ''; });
    // The paid LinkedIn search needs a passout year or a college, so it isn't offered on "All saved profiles".
    const live = document.getElementById('btn-apply-student-filter');
    if (live) live.style.display = isAll ? 'none' : '';
    if (!isP && !isAll) {
        const t = EDU_TEXT[filter];
        const label = document.getElementById('edu-inst-label');
        const input = document.getElementById('edu-inst-input');
        if (label) label.textContent = t.label;
        const yl = document.getElementById('edu-year-label');
        if (yl) yl.textContent = filter === 'A' ? "Bachelor's passout year" : "Master's passout year";
        if (input) { input.placeholder = t.placeholder; input.value = eduState.selected[filter] ? eduState.selected[filter].name : ''; }
    }
    document.getElementById('edu-results-wrap').style.display = 'none';
    document.getElementById('edu-pager').style.display = 'none';
    document.getElementById('btn-edu-export').disabled = true;
    eduSetStatus('');
    if (isP || isAll) { eduSearch(1); return; }
    await eduLoadInstitutions(filter);
    if (eduState.selected[filter]) eduSearch(1);
}

// Paid LinkedIn search for the college / university chosen in Filter A or B (Apify, same caps as
// the Passout search: one page = 25 profiles, up to 6 pages / about $1.20, stops at 15 matches).
// Every scanned profile is saved; verified people appear in the table when it finishes.
let eduLiveRunning = false;
const EDU_LIVE_MAX_PAGES = 6;
const EDU_LIVE_TARGET = 15;

async function eduLiveSearch() {
    const f = eduState.filter;
    const inst = eduState.selected[f];
    if (!inst) {
        eduSetStatus(`<span style="color:#b45309;">Pick ${f === 'A' ? 'an Indian college' : 'a US university'} first, then click Search LinkedIn.</span>`);
        return;
    }
    const passoutYear = document.getElementById('edu-passout-year')?.value || '';
    if (!passoutYear) {
        eduSetStatus(`<span style="color:#b45309;">Choose the ${f === 'A' ? "Bachelor's" : "Master's"} passout year first, then click Search LinkedIn - only people who passed out in exactly that year are kept.</span>`);
        return;
    }
    if (eduLiveRunning || studentsLiveSearchRunning) {
        showToast('A LinkedIn search is already running - please wait for it to finish.', 'info');
        return;
    }
    eduLiveRunning = true;
    const btn = document.getElementById('btn-apply-student-filter');
    const btnHtml = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<span>Searching LinkedIn...</span>'; }
    const jsonHeaders = { 'Content-Type': 'application/json' };
    const body = { filter: f, institution_id: inst.id };
    body.year_from = passoutYear;
    body.year_to = passoutYear;
    const pollMs = (typeof window.EDU_LIVE_POLL_MS === 'number') ? window.EDU_LIVE_POLL_MS : 4000;   // tests shorten this
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const what = f === 'A' ? `a Bachelor's from <b>${escapeHtml(inst.name)}</b> and a US Master's`
        : `a Master's from <b>${escapeHtml(inst.name)}</b> and an Indian Bachelor's`;
    let pages = 0, scanned = 0, found = 0, banked = 0, cost = 0, stopMsg = '', exhausted = false;
    const harvestRuns = [];
    const progress = () => setStudentsSearchStatus(`Searching LinkedIn for people with ${what}: scanned <b>${scanned}</b> profiles, <b>${found}</b> verified so far...`);
    try {
        let maxPages = EDU_LIVE_MAX_PAGES;
        while (pages < maxPages && found < EDU_LIVE_TARGET) {
            progress();
            const sr = await fetch('/api/education/live-start', { method: 'POST', headers: jsonHeaders, body: JSON.stringify(body) });
            if (sr.status === 401) { window.location.href = '/login'; return; }
            const sd = await sr.json().catch(() => ({}));
            if (!sr.ok) { stopMsg = sd.error || 'Could not start the LinkedIn search.'; break; }
            const run = (sd.runs || [])[0];
            if (!run) { stopMsg = 'Could not start the LinkedIn search.'; break; }
            pages++;
            if (sd.pages_per_search) maxPages = Math.min(maxPages, sd.pages_per_search);   // HarvestAPI trial cap per click
            let offset = 0, done = false, runCost = 0, runScanned = 0;
            const startedAt = Date.now();
            while (!done && Date.now() - startedAt < 6 * 60 * 1000) {
                await sleep(pollMs);
                const pr = await fetch('/api/education/live-poll', {
                    method: 'POST', headers: jsonHeaders,
                    body: JSON.stringify({ ...body, run_id: run.run_id, dataset_id: run.dataset_id, offset, matched_so_far: found }),
                });
                const pd = await pr.json().catch(() => ({}));
                if (!pr.ok) { stopMsg = pd.error || 'Lost contact with the LinkedIn search.'; break; }
                offset = (typeof pd.next_offset === 'number') ? pd.next_offset : offset;
                runScanned += pd.scanned_new || 0;
                scanned += pd.scanned_new || 0;
                found += pd.new_matches || 0;
                banked += pd.passout_banked || 0;
                if (typeof pd.cost_usd === 'number') runCost = pd.cost_usd;
                if (pd.harvest && pd.done) harvestRuns.push(pd.harvest);
                if (pd.provider_error) stopMsg = pd.provider_error;
                done = !!pd.done;
                progress();
            }
            cost += runCost;
            if (stopMsg) break;
            if (runScanned === 0) { exhausted = true; break; }   // LinkedIn has no more profiles for this school
        }
    } catch (err) {
        stopMsg = 'The LinkedIn search failed: ' + (err.message || 'unknown error');
    } finally {
        eduLiveRunning = false;
        if (btn) { btn.disabled = false; btn.innerHTML = btnHtml; }
        let summary = `Finished: scanned <b>${scanned}</b> LinkedIn profiles, <b>${found}</b> new verified ${found === 1 ? 'person' : 'people'} with ${what}.`;
        if (banked) summary += ` ${banked} also saved under their Passout year.`;
        summary += harvestRuns.length ? harvestSummary(harvestRuns, cost) : ` Apify cost: about $${cost.toFixed(2)}.`;
        if (stopMsg) summary += ` <span style="color:#b91c1c;">${escapeHtml(stopMsg)}</span>`;
        else if (exhausted) summary += ' LinkedIn has no more profiles for this school.';
        else summary += ' Click Search LinkedIn again to scan the next profiles.';
        setStudentsSearchStatus(summary);
        eduState.institutions = { A: null, B: null };   // candidate counts changed
        if (eduState.filter === f && eduState.selected[f] && eduState.selected[f].id === inst.id) eduSearch(1);
    }
}

// Opening the Sourcing tab shows the current tab's results (free - saved profiles only).
function eduOnTabOpen() {
    if (!document.getElementById('edu-panel')) return;
    if (!eduState.searchedOnce) eduSwitchFilter(eduState.filter);
}

// After a paid LinkedIn search finishes, its profiles are in the database: refresh what's shown.
function eduAfterLiveSearch() {
    eduState.institutions = { A: null, B: null };
    if (eduState.filter === 'P' || eduState.filter === 'ALL') eduSearch(1);
}

function eduSetStatus(html) {
    const el = document.getElementById('edu-status');
    if (el) el.innerHTML = html;
}

function eduParams(page) {
    const p = new URLSearchParams({ filter: eduState.filter, page: String(page || 1), page_size: '25' });
    const fields = [['location', 'edu-location'], ['keyword', 'edu-keyword'], ['status', 'edu-status-filter']];
    for (const [key, id] of [['mine', 'edu-f-mine'], ['followup_due', 'edu-f-followup'], ['has_contact', 'edu-f-contact']]) {
        if (document.getElementById(id)?.checked) p.set(key, '1');
    }
    document.querySelectorAll('.edu-work-f').forEach(cb => { if (cb.checked) p.set(cb.getAttribute('data-key'), '1'); });
    for (const key of ['colleges', 'years', 'states']) {
        if (eduFacetSel[key].length) p.set(key, eduFacetSel[key].join(','));
    }
    if (eduState.filter === 'P') {
        p.set('passout_year', document.getElementById('filter-student-bachelor-year')?.value || 'All');
    } else {
        const inst = eduState.selected[eduState.filter];
        p.set('institution_id', inst ? inst.id : '');
        // One passout year = exactly that year (the server treats year_from = year_to as exact).
        const py = document.getElementById('edu-passout-year')?.value || '';
        if (py) { p.set('year_from', py); p.set('year_to', py); }
    }
    for (const [key, id] of fields) {
        const v = (document.getElementById(id)?.value || '').trim();
        if (v) p.set(key, v);
    }
    return p;
}

async function eduSearch(page) {
    const isP = eduState.filter === 'P';
    const isAll = eduState.filter === 'ALL';
    const inst = eduState.selected[eduState.filter];
    if (!isP && !isAll && !inst) {
        eduSetStatus(`<span style="color:#b45309;">Pick ${eduState.filter === 'A' ? 'an Indian college' : 'a US university'} from the list first.</span>`);
        return;
    }
    const params = eduParams(page);
    eduState.searchedOnce = true;
    eduSetStatus('Searching...');
    const res = await fetch('/api/education/search?' + params.toString());
    if (res.status === 401) { window.location.href = '/login'; return; }
    const data = await res.json().catch(() => ({}));
    const wrap = document.getElementById('edu-results-wrap');
    const pager = document.getElementById('edu-pager');
    const exportBtn = document.getElementById('btn-edu-export');
    if (!res.ok) {
        eduSetStatus(`<span style="color:#b91c1c;">${escapeHtml(data.error || 'Search failed.')}</span>`);
        wrap.style.display = 'none'; pager.style.display = 'none'; exportBtn.disabled = true;
        return;
    }
    eduState.page = data.page; eduState.pages = data.pages; eduState.lastParams = params;
    eduRenderCounts(data.counts, data.total);
    eduRenderFacets(data.facets);
    const other = eduState.filter === 'B' ? "an Indian Bachelor's" : "a US Master's";
    const py = document.getElementById('filter-student-bachelor-year')?.value || 'All';
    const what = isAll ? 'saved LinkedIn profiles (all of them, no education rule)' : isP ? `an Indian Bachelor's (${py === 'All' ? '2015 - 2023' : escapeHtml(py)}) and a US Master's`
        : `${eduState.filter === 'A' ? "a Bachelor's" : "a Master's"} from <b>${escapeHtml(inst.name)}</b> and ${other}`;
    if (!data.total) {
        eduSetStatus(isAll ? 'No saved profiles match these filters.' : isP
            ? `No saved candidates with ${what} yet. Click <b>Search LinkedIn</b> to find some.`
            : `No saved profiles match <b>${escapeHtml(inst.name)}</b> + ${other} with these filters.`);
        wrap.style.display = 'none'; pager.style.display = 'none'; exportBtn.disabled = true;
        return;
    }
    eduSetStatus(isAll ? `<b>${data.total}</b> ${what}.` : `<b>${data.total}</b> candidate${data.total === 1 ? '' : 's'} with ${what}.`);
    const td = 'padding:10px 12px; border-bottom:1px solid #f1f5f9; vertical-align:top; color:#0f172a;';
    const statusOptions = (cur) => TRK_STATUSES.map(s => `<option${s === cur ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('');
    const icon = (on, ch, title) => `<span title="${title}${on ? '' : ' - not saved yet'}" style="font-size:15px; opacity:${on ? 1 : 0.25};">${ch}</span>`;
    document.getElementById('edu-results').innerHTML = data.results.map(r => `
        <tr data-pid="${r.id}" class="trk-row" style="cursor:pointer;" title="Click to open the tracking card">
            <td style="${td} font-weight:600;"><a href="${escapeHtml(r.linkedin_url)}" target="_blank" rel="noopener noreferrer" title="Open LinkedIn profile" style="color:#1d4ed8; text-decoration:none;">${escapeHtml(r.name)} <span style="font-size:11px;">↗</span></a>
                <div style="margin-top:4px;"><button type="button" class="trk-card-open" data-id="${r.id}" style="padding:2px 8px; font-size:11px; font-weight:700; border:1px solid #cbd5e1; border-radius:6px; background:#ffffff; color:#1d4ed8; cursor:pointer;">📋 Card${r.comment_count ? ` · 💬 ${r.comment_count}` : ''}</button></div></td>
            <td style="${td}">${escapeHtml(r.headline)}${r.current_company ? `<div style="color:#64748b; font-size:12px;">${escapeHtml(r.current_company)}</div>` : ''}${eduWorkBadges(r)}</td>
            <td style="${td}">${escapeHtml(r.current_location || r.location)}</td>
            <td style="${td}">${escapeHtml(r.indian_college)}</td>
            <td style="${td}">${escapeHtml(r.us_masters)}</td>
            <td style="${td}"><select class="trk-status" data-id="${r.id}" data-current="${escapeHtml(r.status)}" style="${trkStatusStyle(r.status)}">${statusOptions(r.status)}</select></td>
            <td style="${td} white-space:nowrap;">${icon(r.has_email, '✉️', 'Email')} ${icon(r.has_phone, '📞', 'Phone')}</td>
            <td style="${td}">${escapeHtml(r.visa || '–')}</td>
            <td style="${td}">${escapeHtml(r.owner_name || '–')}</td>
            <td style="${td} white-space:nowrap;">${trkFollowUp(r.follow_up_date)}</td>
        </tr>`).join('');
    wrap.style.display = 'block';
    pager.style.display = data.pages > 1 ? 'flex' : 'none';
    document.getElementById('edu-page-info').textContent = `Page ${data.page} of ${data.pages}`;
    document.getElementById('btn-edu-prev').disabled = data.page <= 1;
    document.getElementById('btn-edu-next').disabled = data.page >= data.pages;
    exportBtn.disabled = false;
}

// "From LinkedIn" badges on a row: Open to work, employment type, workplace type (blank = LinkedIn shows none).
function eduWorkBadges(r) {
    const chip = (text, bg, fg) => `<span style="display:inline-block; margin:4px 4px 0 0; padding:1px 7px; border-radius:999px; font-size:11px; font-weight:700; background:${bg}; color:${fg};">${escapeHtml(text)}</span>`;
    const out = [];
    if (r.open_to_work === 1) out.push(chip('🟢 Open to work', '#dcfce7', '#166534'));
    if (r.employment_type) out.push(chip(r.employment_type, '#ede9fe', '#5b21b6'));
    if (r.workplace_type) out.push(chip(r.workplace_type, '#e0f2fe', '#075985'));
    return out.length ? `<div class="edu-work-badges">${out.join('')}</div>` : '';
}

// Always-visible numbers: everything scraped, this week, matches; counts beside each LinkedIn checkbox.
function eduRenderCounts(c, shown) {
    const box = document.getElementById('edu-counter');
    if (!c || !box) return;
    const n = (v) => Number(v || 0).toLocaleString();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('edu-st-total', n(c.total_scraped)); set('edu-st-total-sub', 'all LinkedIn profiles saved');
    set('edu-st-week', n(c.added_this_week)); set('edu-st-week-sub', 'last 7 days');
    set('edu-st-match', n(c.matching)); set('edu-st-match-sub', 'with the filters below');
    set('edu-st-otw', n(c.open_to_work)); set('edu-st-otw-sub', `in this search (${n(c.before_work)})`);
    set('edu-st-contact', n(c.has_contact)); set('edu-st-contact-sub', 'email or phone saved');
    box.innerHTML = c.no_work_data ? `${n(c.no_work_data)} of these were scraped before Open-to-work / job type was saved, so the LinkedIn checkboxes skip them until they are scraped again.`
        + ((window.CURRENT_USER || {}).admin ? ` <button type="button" id="btn-fill-work-info" title="Reads the stored results of past LinkedIn searches again - no new scraping, costs well under 1 cent" style="margin-left:6px; padding:2px 10px; font-size:12px; font-weight:700; border:1px solid #93c5fd; border-radius:6px; background:#eff6ff; color:#1d4ed8; cursor:pointer;">↻ Fill from past searches (free)</button>` : '') : '';
    box.style.display = c.no_work_data ? 'block' : 'none';
    document.querySelectorAll('.edu-wc').forEach(s => {
        s.textContent = `(${n(c[s.getAttribute('data-key')])})`;
        s.style.cssText = 'color:#64748b; font-size:12px;';
    });
}

// ---- "Filter saved profiles" checkbox dropdowns: College / Passout year / Location ----
const eduFacetSel = { colleges: [], years: [], states: [] };
const EDU_FACET_EMPTY = { colleges: 'Any college', years: 'Any year', states: 'Any location' };
let eduFacetOpts = { colleges: [], years: [], states: [] };
let eduFacetOpen = null;

function eduFacetLabel(key, value) {
    const o = (eduFacetOpts[key] || []).find(x => String(x.value) === String(value));
    return o ? o.label : String(value);
}

function eduRenderFacetPanel(key) {
    const panel = document.querySelector(`.edu-dd-panel[data-facet="${key}"]`);
    if (!panel) return;
    const q = (panel.querySelector('.edu-dd-search')?.value || '').trim().toLowerCase();
    const opts = (eduFacetOpts[key] || []).filter(o => !q || o.label.toLowerCase().includes(q));
    const chosen = new Set(eduFacetSel[key].map(String));
    const search = key === 'colleges' ? `<input type="text" class="edu-dd-search" data-facet="${key}" placeholder="🔍 Type a college name..." value="${escapeHtml(q)}" style="width:100%; height:34px; box-sizing:border-box; border:1px solid #cbd5e1; border-radius:7px; padding:0 10px; font-size:13px; margin-bottom:8px;">` : '';
    const list = opts.length ? opts.map(o => `
        <label style="display:flex; align-items:center; gap:8px; padding:6px; font-size:13px; border-radius:6px; cursor:pointer;">
            <input type="checkbox" class="edu-dd-opt" data-facet="${key}" value="${escapeHtml(String(o.value))}"${chosen.has(String(o.value)) ? ' checked' : ''} style="width:15px; height:15px;">
            <span style="flex:1;">${escapeHtml(o.label)}</span><span style="color:#64748b; font-size:12px; font-weight:600;">${Number(o.count).toLocaleString()}</span>
        </label>`).join('') : `<div style="padding:8px 6px; font-size:12px; color:#64748b;">${q ? 'No match.' : 'No saved profiles to pick from yet.'}</div>`;
    const extra = key === 'states' && eduFacetOpts.location_not_listed
        ? `<div style="font-size:11px; color:#94a3b8; padding:4px 6px;">${Number(eduFacetOpts.location_not_listed).toLocaleString()} profile(s) have no US state or country in their location.</div>` : '';
    const keepFocus = document.activeElement && document.activeElement.classList.contains('edu-dd-search');
    panel.innerHTML = `${search}<div style="max-height:260px; overflow-y:auto;">${list}</div>${extra}
        <div style="display:flex; justify-content:space-between; border-top:1px solid #e2e8f0; margin-top:6px; padding-top:8px; font-size:12px;">
            <button type="button" class="edu-dd-clear" data-facet="${key}" style="border:none; background:none; color:#2563eb; font-weight:700; cursor:pointer; padding:0;">Clear</button>
            <span style="color:#64748b;">numbers = saved profiles</span></div>`;
    if (keepFocus) { const s = panel.querySelector('.edu-dd-search'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }
}

function eduRenderFacets(f) {
    if (f) eduFacetOpts = f;
    for (const key of ['colleges', 'years', 'states']) {
        const btn = document.querySelector(`.edu-dd-btn[data-facet="${key}"]`);
        if (!btn) continue;
        const sel = eduFacetSel[key];
        const label = sel.length ? sel.map(v => eduFacetLabel(key, v)).join(', ') : EDU_FACET_EMPTY[key];
        btn.querySelector('.edu-dd-label').innerHTML = escapeHtml(label) + (sel.length ? ` <span style="background:#2563eb; color:#ffffff; border-radius:999px; font-size:11px; padding:1px 7px;">${sel.length}</span>` : '');
        btn.style.borderColor = sel.length ? '#2563eb' : '#cbd5e1';
        if (eduFacetOpen === key) eduRenderFacetPanel(key);
    }
    const chips = document.getElementById('edu-facet-chips');
    if (!chips) return;
    const all = ['colleges', 'years', 'states'].flatMap(key => eduFacetSel[key].map(v => ({ key, v })));
    chips.innerHTML = all.length ? `<span style="font-weight:700; color:#475569;">Selected:</span>` + all.map(({ key, v }) =>
        `<span style="background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; border-radius:999px; padding:3px 6px 3px 10px; font-weight:600;">${escapeHtml(eduFacetLabel(key, v))}<button type="button" class="edu-chip-x" data-facet="${key}" data-value="${escapeHtml(String(v))}" title="Remove" style="border:none; background:none; color:#64748b; cursor:pointer; font-weight:800; margin-left:4px;">×</button></span>`).join('')
        + `<button type="button" id="edu-facet-clear-all" style="border:none; background:none; color:#2563eb; font-weight:700; cursor:pointer;">Clear all</button>` : '';
    chips.style.display = all.length ? 'flex' : 'none';
}

function eduFacetToggle(key) {
    eduFacetOpen = eduFacetOpen === key ? null : key;
    document.querySelectorAll('.edu-dd-panel').forEach(p => { p.style.display = p.getAttribute('data-facet') === eduFacetOpen ? 'block' : 'none'; });
    if (eduFacetOpen) eduRenderFacetPanel(eduFacetOpen);
}

function eduFacetChanged() {
    eduRenderFacets(null);
    if (eduState.filter === 'P' || eduState.filter === 'ALL' || eduState.selected[eduState.filter]) eduSearch(1);
}

function initEduFacets() {
    const wrap = document.getElementById('edu-facets');
    if (!wrap) return;
    wrap.addEventListener('click', (e) => {
        const btn = e.target.closest('.edu-dd-btn');
        if (btn) { eduFacetToggle(btn.getAttribute('data-facet')); return; }
        const clr = e.target.closest('.edu-dd-clear');
        if (clr) { eduFacetSel[clr.getAttribute('data-facet')] = []; eduFacetChanged(); }
    });
    wrap.addEventListener('change', (e) => {
        if (!e.target.classList.contains('edu-dd-opt')) return;
        const key = e.target.getAttribute('data-facet');
        const v = key === 'years' ? parseInt(e.target.value) : e.target.value;
        eduFacetSel[key] = e.target.checked ? [...eduFacetSel[key], v] : eduFacetSel[key].filter(x => String(x) !== String(v));
        eduFacetChanged();
    });
    wrap.addEventListener('input', (e) => { if (e.target.classList.contains('edu-dd-search')) eduRenderFacetPanel(e.target.getAttribute('data-facet')); });
    document.getElementById('edu-facet-chips')?.addEventListener('click', (e) => {
        const x = e.target.closest('.edu-chip-x');
        if (x) {
            const key = x.getAttribute('data-facet');
            eduFacetSel[key] = eduFacetSel[key].filter(v => String(v) !== x.getAttribute('data-value'));
            eduFacetChanged();
        } else if (e.target.closest('#edu-facet-clear-all')) {
            for (const key of ['colleges', 'years', 'states']) eduFacetSel[key] = [];
            eduFacetChanged();
        }
    });
    document.addEventListener('click', (e) => {
        if (eduFacetOpen && !e.target.closest('.edu-dd')) eduFacetToggle(eduFacetOpen);
    });
}

async function eduFillWorkInfo(btn) {
    btn.disabled = true;
    btn.textContent = 'Reading past searches... (up to 2-3 min)';
    try {
        const res = await fetch('/api/admin/sourcing/fill-work-info', { method: 'POST' });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { showToast(d.error || 'Could not fill the LinkedIn details.', 'error', 7000); return; }
        let msg = `Filled ${d.filled} profile${d.filled === 1 ? '' : 's'} from ${d.searches_read} past search${d.searches_read === 1 ? '' : 'es'}.`;
        if (d.still_missing) msg += ` ${d.still_missing} still have no data (their searches have expired at Apify - they fill in when found again).`;
        if (d.partial) msg += ' Not finished in time - click again to continue.';
        if (d.error) msg += ' ' + d.error;
        showToast(msg, d.filled ? 'success' : 'info', 10000);
    } finally {
        trkRefreshTable();
    }
}

function eduExportExcel() {
    if (!eduState.lastParams) return;
    const p = new URLSearchParams(eduState.lastParams);
    p.delete('page'); p.delete('page_size');
    const a = document.createElement('a');
    a.href = '/api/education/export-xlsx?' + p.toString();
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('Preparing Excel file...', 'info');
}

function initEducationFilters() {
    if (!document.getElementById('edu-panel')) return;
    document.querySelectorAll('.edu-tab').forEach(btn => btn.addEventListener('click', () => eduSwitchFilter(btn.getAttribute('data-filter'))));
    const input = document.getElementById('edu-inst-input');
    const list = document.getElementById('edu-inst-list');
    input.addEventListener('focus', async () => {
        await eduLoadInstitutions(eduState.filter);
        const sel = eduState.selected[eduState.filter];
        eduRenderInstList(sel && input.value === sel.name ? '' : input.value);
    });
    input.addEventListener('input', async () => { await eduLoadInstitutions(eduState.filter); eduRenderInstList(input.value); });
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            const first = list.querySelector('.edu-inst-option');
            if (first) { e.preventDefault(); eduSelectInstitution(first.getAttribute('data-id')); }
        } else if (e.key === 'Escape') {
            list.style.display = 'none';
        }
    });
    list.addEventListener('mousedown', (e) => {
        const opt = e.target.closest('.edu-inst-option');
        if (opt) { e.preventDefault(); eduSelectInstitution(opt.getAttribute('data-id')); }
    });
    input.addEventListener('blur', () => setTimeout(() => { list.style.display = 'none'; }, 150));
    document.getElementById('btn-edu-search').addEventListener('click', () => eduSearch(1));
    document.getElementById('btn-edu-export').addEventListener('click', eduExportExcel);
    document.getElementById('btn-edu-prev').addEventListener('click', () => eduSearch(Math.max(1, eduState.page - 1)));
    document.getElementById('btn-edu-next').addEventListener('click', () => eduSearch(Math.min(eduState.pages, eduState.page + 1)));
    document.getElementById('filter-student-bachelor-year')?.addEventListener('change', () => { if (eduState.filter === 'P') eduSearch(1); });
    document.getElementById('edu-passout-year')?.addEventListener('change', () => { if (eduState.filter !== 'P' && eduState.selected[eduState.filter]) eduSearch(1); });
    ['edu-location', 'edu-keyword'].forEach(id => {
        document.getElementById(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); eduSearch(1); } });
    });
}

// ---- Admin: school names that didn't match the college list ----
const EDU_GENERIC_WORDS = new Set(['college', 'colleges', 'engineering', 'engg', 'institute', 'institution', 'university', 'univ',
    'technology', 'technological', 'science', 'sciences', 'and', 'the', 'for', 'women', 'school', 'campus', 'group', 'institutions']);

function eduSoundsLike(text) {
    return (text || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '')
        .replace(/ee|ea|ie|ii|y/g, 'i').replace(/oo|ou/g, 'u').replace(/ph/g, 'f').replace(/w/g, 'v')
        .replace(/([bcdfgjklmnpqrstvxz])h/g, '$1').replace(/(.)\1+/g, '$1');
}

async function addCollege() {
    const v = id => (document.getElementById(id)?.value || '').trim();
    const status = document.getElementById('ac-status');
    const res = await fetch('/api/education/institutions/add', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: v('ac-name'), country: v('ac-country'), city: v('ac-city'), aliases: v('ac-aliases') })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { status.innerHTML = `<span style="color:#b91c1c;">${escapeHtml(data.error || 'Could not add the college.')}</span>`; return; }
    status.innerHTML = `<span style="color:#059669;">Added <b>${escapeHtml(data.name)}</b>. It is now in the Filter ${v('ac-country') === 'USA' ? 'B' : 'A'} list` +
        (data.entries_linked ? `; ${data.entries_linked} saved education entr${data.entries_linked === 1 ? 'y' : 'ies'} linked to it.` : '.') + '</span>';
    ['ac-name', 'ac-city', 'ac-aliases'].forEach(id => { document.getElementById(id).value = ''; });
    eduState.institutions = { A: null, B: null };   // reload the autocomplete lists
    loadUnmappedInstitutions();
}

async function loadUnmappedInstitutions() {
    const addBtn = document.getElementById('ac-add');
    if (addBtn && !addBtn.dataset.wired) { addBtn.dataset.wired = '1'; addBtn.addEventListener('click', addCollege); }
    const body = document.getElementById('unmapped-body');
    const status = document.getElementById('unmapped-status');
    if (!body) return;
    const res = await fetch('/api/education/unmapped');
    if (!res.ok) { status.textContent = 'Could not load the list.'; return; }
    const data = await res.json().catch(() => ({}));
    const items = data.items || [];
    const options = (data.institutions || []).map(i => `<option value="${escapeHtml(i.canonical_id)}">${escapeHtml(i.country)}: ${escapeHtml(i.name)}</option>`).join('');
    status.textContent = items.length
        ? `${items.length} school name(s) need a decision.`
        : 'Nothing to review - every school name on saved profiles is recognised.';
    const td = 'padding:10px 16px; border-bottom:1px solid #f1f5f9; vertical-align:top; color:#0f172a;';
    body.innerHTML = items.map(it => `
        <tr data-id="${it.id}">
            <td style="${td} font-weight:600;">${escapeHtml(it.name)}</td>
            <td style="${td}">${String(it.profiles || 0)}</td>
            <td style="${td} color:#64748b;">${it.suggested_name ? escapeHtml(it.suggested_name) : '-'}</td>
            <td style="${td}">
                <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                    <select class="unmapped-pick" style="height:34px; max-width:330px; border:1px solid #cbd5e1; border-radius:6px; padding:0 6px; background:#fff; color:#0f172a;">
                        <option value="">Existing college...</option>${options}
                    </select>
                    <button type="button" class="btn btn-primary unmapped-map" style="padding:6px 10px;">Link</button>
                    <span style="color:#94a3b8;">or new:</span>
                    <input type="text" class="unmapped-new-name" value="${escapeHtml(it.name)}" style="height:34px; width:220px; border:1px solid #cbd5e1; border-radius:6px; padding:0 8px; color:#0f172a;">
                    <select class="unmapped-new-country" style="height:34px; border:1px solid #cbd5e1; border-radius:6px; background:#fff; color:#0f172a;">
                        <option value="">Country...</option><option>India</option><option>USA</option><option>Other</option>
                    </select>
                    <input type="text" class="unmapped-new-city" placeholder="City" style="height:34px; width:110px; border:1px solid #cbd5e1; border-radius:6px; padding:0 8px; color:#0f172a;">
                    <button type="button" class="btn btn-secondary unmapped-create" style="padding:6px 10px;">Add new</button>
                </div>
            </td>
        </tr>`).join('');
    body.querySelectorAll('tr').forEach(row => {
        const id = row.getAttribute('data-id');
        row.querySelector('.unmapped-map').addEventListener('click', () => {
            const cid = row.querySelector('.unmapped-pick').value;
            if (!cid) { showToast('Pick a college from the list first.', 'error'); return; }
            mapUnmappedInstitution(id, { canonical_id: cid });
        });
        row.querySelector('.unmapped-create').addEventListener('click', () => {
            const name = row.querySelector('.unmapped-new-name').value.trim();
            const country = row.querySelector('.unmapped-new-country').value;
            if (!name || !country) { showToast('A new college needs a name and a country.', 'error'); return; }
            mapUnmappedInstitution(id, { new_name: name, country, city: row.querySelector('.unmapped-new-city').value.trim() });
        });
    });
}

async function mapUnmappedInstitution(id, payload) {
    const res = await fetch(`/api/education/unmapped/${id}/map`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || 'Could not save.', 'error'); return; }
    showToast(`Linked to ${data.canonical_name} - ${data.entries_updated} education entr${data.entries_updated === 1 ? 'y' : 'ies'} updated.`, 'success');
    eduState.institutions = { A: null, B: null };   // counts changed
    loadUnmappedInstitutions();
}

// ---- Sourcing tracker: per-candidate card (status, contact details, owner, activity) ----
const TRK_STATUSES = ['New', 'Contacted', 'No response', 'Interested', 'Not interested', 'Added to bench'];
const TRK_COLORS = {
    'New': ['#f1f5f9', '#334155'], 'Contacted': ['#eff6ff', '#1d4ed8'], 'No response': ['#fff7ed', '#c2410c'],
    'Interested': ['#ecfdf5', '#047857'], 'Not interested': ['#fef2f2', '#b91c1c'], 'Added to bench': ['#f5f3ff', '#6d28d9'],
};
let trkCurrentId = null;
let trkRecruiters = null;

function trkStatusStyle(status) {
    const [bg, fg] = TRK_COLORS[status] || TRK_COLORS['New'];
    return `background:${bg}; color:${fg}; border:1px solid ${fg}33; border-radius:6px; padding:4px 6px; font-size:12px; font-weight:700; cursor:pointer;`;
}

function trkToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function trkFollowUp(dateStr) {
    if (!dateStr) return '<span style="color:#94a3b8;">–</span>';
    const today = trkToday();
    if (dateStr < today) return `<span style="color:#b91c1c; font-weight:700;">⚠ Overdue (${escapeHtml(dateStr)})</span>`;
    if (dateStr === today) return '<span style="color:#b91c1c; font-weight:700;">🔔 Today</span>';
    return `<span style="color:#334155;">${escapeHtml(dateStr)}</span>`;
}

function trkActivityHtml(thread) {
    const me = window.CURRENT_USER || {};
    if (!thread.length) return '<div style="color:#64748b; font-size:12px;">No activity yet.</div>';
    const iconFor = { status: '🔄', field: '✏️', owner: '👤', bench: '➕', linkedin: '💬' };
    return thread.map(c => c.kind === 'comment'
        ? `<div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px; margin:6px 0;">
               <div style="font-size:12px; color:#64748b; margin-bottom:3px;"><b style="color:#0f172a;">💬 ${escapeHtml(c.author)}</b> · ${escapeHtml(c.at)}
               ${(me.admin || me.id === c.user_id) ? `<button type="button" class="trk-del" data-cid="${c.id}" title="Delete comment" style="float:right; border:none; background:none; color:#b91c1c; cursor:pointer; font-size:12px;">Delete</button>` : ''}</div>
               <div style="font-size:13px; color:#0f172a; white-space:pre-wrap;">${escapeHtml(c.text)}</div>
           </div>`
        : `<div style="font-size:12px; color:#475569; margin:5px 0;">${iconFor[c.kind] || '•'} ${escapeHtml(c.text)} <span style="color:#94a3b8;">- ${escapeHtml(c.author)}, ${escapeHtml(c.at)}</span></div>`).join('');
}

// '+14695550100' -> '+1 469 555 0100', '+919876543210' -> '+91 98765 43210' (display only)
function trkPhoneDisplay(p) {
    const d = String(p || '').replace(/\D/g, '');
    if (!p) return '';
    if (p.startsWith('+1') && d.length === 11) return `+1 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
    if (p.startsWith('+91') && d.length === 12) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
    return p;
}

function trkSelect(id, options, value, placeholder) {
    return `<select id="${id}" class="trk-input">${placeholder !== null ? `<option value="">${escapeHtml(placeholder)}</option>` : ''}${options.map(o => `<option${o === value ? ' selected' : ''}>${escapeHtml(o)}</option>`).join('')}</select>`;
}

function trkRenderCard(c, warnings) {
    const drawer = document.getElementById('trk-drawer');
    if (!drawer) return;
    liCard = c;
    const me = window.CURRENT_USER || {};
    const f = c.fields || {};
    const o = c.options || {};
    const lbl = 'display:block; font-size:11px; font-weight:700; color:#64748b; text-transform:uppercase; letter-spacing:0.4px; margin:10px 0 4px;';
    const edu = (c.education || []).filter(e => e.degree_level === 'Bachelors' || e.degree_level === 'Masters')
        .map(e => `${escapeHtml(e.institution_name)}${e.degree ? ' - ' + escapeHtml(e.degree) : ''}${e.end_year ? ' (' + e.end_year + ')' : ''}`).join(' → ');
    const ownerNote = c.owner_user_id && c.owner_user_id !== me.id
        ? `<div style="margin-top:8px; padding:8px 10px; border-radius:8px; background:#fff7ed; border:1px solid #fed7aa; color:#9a3412; font-size:12px;">👤 <b>${escapeHtml(c.owner_name)}</b> is working with this candidate. You can still view, update and comment.</div>` : '';
    const ownerCtl = me.admin
        ? `<select id="trk-owner" class="trk-input" style="width:auto;"><option value="">– No owner –</option>${(trkRecruiters || []).map(u => `<option value="${u.id}"${u.id === c.owner_user_id ? ' selected' : ''}>${escapeHtml(u.name)}</option>`).join('')}</select>`
        : `<b>${escapeHtml(c.owner_name || '–')}</b>`;
    const warn = (warnings || []).length
        ? `<div style="margin-top:10px; padding:8px 10px; border-radius:8px; background:#fef2f2; border:1px solid #fecaca; color:#991b1b; font-size:12px;">⚠ ${warnings.map(escapeHtml).join('<br>⚠ ')}</div>` : '';
    drawer.innerHTML = `
      <div style="padding:18px 20px; border-bottom:1px solid #e2e8f0; position:sticky; top:0; background:#ffffff; z-index:1;">
        <div style="display:flex; justify-content:space-between; gap:10px; align-items:flex-start;">
          <div>
            <div style="font-size:1.1rem; font-weight:800; color:#0f172a;">${escapeHtml(c.name)} <a href="${escapeHtml(c.linkedin_url)}" target="_blank" rel="noopener noreferrer" style="font-size:12px; color:#1d4ed8;">LinkedIn ↗</a></div>
            <div style="font-size:13px; color:#475569; margin-top:2px;">${escapeHtml([c.headline, c.company, c.linkedin_location].filter(Boolean).join(' · '))}</div>
            ${edu ? `<div style="font-size:12px; color:#64748b; margin-top:4px;">🎓 ${edu}</div>` : ''}
          </div>
          <button type="button" id="trk-close" aria-label="Close" style="border:none; background:none; font-size:22px; color:#64748b; cursor:pointer; line-height:1;">×</button>
        </div>
      </div>
      <div style="padding:6px 20px 20px;">
        <div style="display:flex; gap:12px; align-items:flex-end; flex-wrap:wrap;">
          <div><label style="${lbl}">Status</label><select id="trk-card-status" style="${trkStatusStyle(c.status)} padding:7px 8px;">${(o.statuses || TRK_STATUSES).map(s => `<option${s === c.status ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}</select></div>
          <div><label style="${lbl}">Owner</label><div style="font-size:13px; color:#0f172a; padding:6px 0;">${ownerCtl}</div></div>
        </div>
        ${ownerNote}
        ${liReachOutHtml(c)}
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:0 12px; margin-top:6px;">
          <div style="grid-column:1 / -1;"><label style="${lbl}" for="trk-email">Email</label><input id="trk-email" class="trk-input" type="email" value="${escapeHtml(f.contact_email)}" placeholder="name@example.com"></div>
          <div style="grid-column:1 / -1;"><label style="${lbl}" for="trk-phone">Phone (with country code)</label><input id="trk-phone" class="trk-input" type="tel" value="${escapeHtml(trkPhoneDisplay(f.contact_phone))}" placeholder="+1 469 555 0100"></div>
          <div><label style="${lbl}" for="trk-visa">Visa status</label>${trkSelect('trk-visa', o.visa || [], f.visa_status, '– Not known –')}</div>
          <div><label style="${lbl}" for="trk-location">Current location</label><input id="trk-location" class="trk-input" value="${escapeHtml(f.current_location)}" placeholder="e.g. Dallas, TX"></div>
          <div><label style="${lbl}" for="trk-relocate">Open to relocate</label>${trkSelect('trk-relocate', o.relocate || [], f.open_to_relocate, '– Not known –')}</div>
          <div><label style="${lbl}" for="trk-rate">Expected rate</label><input id="trk-rate" class="trk-input" value="${escapeHtml(f.expected_rate)}" placeholder="e.g. $65/hr C2C"></div>
          <div><label style="${lbl}" for="trk-availability">Availability</label>${trkSelect('trk-availability', o.availability || [], f.availability, '– Not known –')}</div>
          <div><label style="${lbl}" for="trk-followup">Next follow-up</label><input id="trk-followup" class="trk-input" type="date" value="${escapeHtml(f.follow_up_date)}"></div>
          <div><label style="${lbl}" for="trk-visa-expiry">Visa expiry</label><input id="trk-visa-expiry" class="trk-input" type="date" value="${escapeHtml(f.visa_expiry)}"></div>
          <div><label style="${lbl}" for="trk-current-rate">Current rate / salary</label><input id="trk-current-rate" class="trk-input" value="${escapeHtml(f.current_rate)}" placeholder="e.g. $55/hr W2"></div>
          <div><label style="${lbl}" for="trk-experience">Experience (years)</label><input id="trk-experience" class="trk-input" type="number" min="0" max="60" step="0.5" value="${escapeHtml(f.experience_years)}" placeholder="e.g. 8"></div>
          <div><label style="${lbl}" for="trk-work-mode">Work mode</label>${trkSelect('trk-work-mode', o.work_mode || [], f.work_mode, '– Not known –')}</div>
          <div style="grid-column:1 / -1;"><label style="${lbl}" for="trk-skills">Primary skills</label><input id="trk-skills" class="trk-input" maxlength="500" value="${escapeHtml(f.primary_skills)}" placeholder="e.g. Java, Spring Boot, AWS, Kafka"></div>
          <div style="grid-column:1 / -1;"><label style="${lbl}" for="trk-pref-locations">Preferred locations</label><input id="trk-pref-locations" class="trk-input" maxlength="500" value="${escapeHtml(f.preferred_locations)}" placeholder="e.g. Dallas, Austin, Remote"></div>
          <div style="grid-column:1 / -1;"><label style="${lbl}" for="trk-certs">Certifications</label><input id="trk-certs" class="trk-input" maxlength="500" value="${escapeHtml(f.certifications)}" placeholder="e.g. AWS Solutions Architect, CKA"></div>
          <div><label style="${lbl}" for="trk-github">GitHub ${f.github_url ? `<a href="${escapeHtml(f.github_url)}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8; text-transform:none;">open ↗</a>` : ''}</label><input id="trk-github" class="trk-input" value="${escapeHtml(f.github_url)}" placeholder="github.com/username"></div>
          <div><label style="${lbl}" for="trk-portfolio">Portfolio / website ${f.portfolio_url ? `<a href="${escapeHtml(f.portfolio_url)}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8; text-transform:none;">open ↗</a>` : ''}</label><input id="trk-portfolio" class="trk-input" value="${escapeHtml(f.portfolio_url)}" placeholder="e.g. janedoe.dev"></div>
          <div><label style="${lbl}" for="trk-referred">Referred by / source</label><input id="trk-referred" class="trk-input" maxlength="120" value="${escapeHtml(f.referred_by)}" placeholder="e.g. Ravi K / Dice"></div>
          <div><label style="${lbl}" for="trk-marital" title="Kept on this card only - never copied to the bench or sent to clients">Marital status 🔒</label>${trkSelect('trk-marital', o.marital || [], f.marital_status, '– Not known –')}</div>
          <div style="grid-column:1 / -1;"><label style="${lbl}" for="trk-resume">Resume</label>
            ${c.resume ? `<div id="trk-resume-current" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:13px; margin-bottom:6px;">📄 <a href="/api/sourcing/profiles/${c.id}/resume" style="color:#1d4ed8; font-weight:600;">${escapeHtml(c.resume.filename)}</a>
                <span style="color:#94a3b8; font-size:12px;">${escapeHtml([c.resume.uploaded_by, c.resume.at].filter(Boolean).join(', '))}</span>
                <button type="button" id="trk-resume-del" style="border:none; background:none; color:#b91c1c; cursor:pointer; font-size:12px;">Remove</button></div>` : ''}
            <input id="trk-resume" type="file" accept=".docx,.pdf" style="font-size:12px;">
            <div style="font-size:11px; color:#94a3b8; margin-top:3px;">Word or PDF, up to 5 MB${c.resume ? ' - choosing a file replaces the current one' : ''}. Copied to the consultant on Add to Bench.</div>
          </div>
        </div>
        ${warn}
        <div style="display:flex; gap:10px; margin-top:14px; flex-wrap:wrap;">
          <button type="button" id="trk-save" style="height:38px; padding:0 18px; border:none; border-radius:8px; background:#2563eb; color:#ffffff; font-weight:700; cursor:pointer;">Save</button>
          ${c.bench_candidate_id
              ? '<span style="height:38px; display:inline-flex; align-items:center; padding:0 14px; border-radius:8px; background:#f5f3ff; color:#6d28d9; font-weight:700;">✓ On the bench</span>'
              : '<button type="button" id="trk-bench" title="Create a bench consultant from this card (needs an email)" style="height:38px; padding:0 14px; border:1px solid #c4b5fd; border-radius:8px; background:#f5f3ff; color:#6d28d9; font-weight:700; cursor:pointer;">➕ Add to Bench</button>'}
        </div>
        <div style="margin-top:20px; font-size:12px; font-weight:800; color:#334155; text-transform:uppercase; letter-spacing:0.4px;">Activity</div>
        <div style="display:flex; gap:8px; margin-top:8px; align-items:flex-start;">
          <textarea id="trk-comment" rows="2" maxlength="2000" placeholder="e.g. Called - interested, will send resume tonight" style="flex:1; border:1px solid #cbd5e1; border-radius:8px; padding:8px 10px; font-size:13px; font-family:inherit; resize:vertical;"></textarea>
          <button type="button" id="trk-post" style="height:38px; padding:0 12px; border:none; border-radius:8px; background:#0f172a; color:#ffffff; font-weight:700; cursor:pointer;">Post</button>
        </div>
        <div id="trk-activity" style="margin-top:8px;">${trkActivityHtml(c.thread || [])}</div>
      </div>`;
    drawer.querySelectorAll('.trk-input').forEach(el => {
        el.style.cssText = 'width:100%; height:38px; box-sizing:border-box; border:1px solid #cbd5e1; border-radius:8px; padding:0 10px; font-size:13px; color:#0f172a; background:#ffffff;';
    });
}

async function trkLoadRecruiters() {
    if (trkRecruiters !== null || !(window.CURRENT_USER || {}).admin) return;
    try {
        const res = await fetch('/api/admin/recruiters');
        const data = res.ok ? await res.json() : [];
        trkRecruiters = (Array.isArray(data) ? data : (data.recruiters || [])).filter(u => u.role !== 'Individual').map(u => ({ id: u.id, name: u.name }));
    } catch (e) { trkRecruiters = []; }
}

async function trkOpen(profileId) {
    trkCurrentId = parseInt(profileId);
    await trkLoadRecruiters();
    const res = await fetch(`/api/sourcing/profiles/${trkCurrentId}/card`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || 'Could not open the card.', 'error'); return; }
    trkRenderCard(data, []);
    document.getElementById('trk-backdrop').style.display = 'block';
    document.getElementById('trk-drawer').style.transform = 'translateX(0)';
}

function trkClose() {
    trkCurrentId = null;
    document.getElementById('trk-backdrop').style.display = 'none';
    document.getElementById('trk-drawer').style.transform = 'translateX(105%)';
}

async function trkRequest(url, body, method = 'POST') {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || 'Something went wrong.', 'error', 6000); return null; }
    return data;
}

function trkRefreshTable() {
    if (eduState.filter === 'P' || eduState.filter === 'ALL' || eduState.selected[eduState.filter]) eduSearch(eduState.page || 1);
}

async function trkSaveCard() {
    const v = (id) => (document.getElementById(id)?.value || '').trim();
    const data = await trkRequest(`/api/sourcing/profiles/${trkCurrentId}/card`, {
        contact_email: v('trk-email'), contact_phone: v('trk-phone'), visa_status: v('trk-visa'),
        current_location: v('trk-location'), open_to_relocate: v('trk-relocate'), expected_rate: v('trk-rate'),
        availability: v('trk-availability'), follow_up_date: v('trk-followup'),
        visa_expiry: v('trk-visa-expiry'), current_rate: v('trk-current-rate'), experience_years: v('trk-experience'),
        work_mode: v('trk-work-mode'), primary_skills: v('trk-skills'), preferred_locations: v('trk-pref-locations'),
        certifications: v('trk-certs'), github_url: v('trk-github'), portfolio_url: v('trk-portfolio'),
        referred_by: v('trk-referred'), marital_status: v('trk-marital'),
    });
    if (!data) return;
    trkRenderCard(data, data.warnings || []);
    showToast((data.warnings || []).length ? 'Saved - but see the warning on the card.' : 'Saved.', (data.warnings || []).length ? 'warning' : 'success');
    trkRefreshTable();
}

async function trkSetStatus(profileId, status, select) {
    const data = await trkRequest(`/api/sourcing/profiles/${profileId}/status`, { status });
    if (!data) { if (select) select.value = select.getAttribute('data-current') || 'New'; return; }
    if (select) { select.setAttribute('data-current', status); select.setAttribute('style', trkStatusStyle(status)); }
    if (trkCurrentId === parseInt(profileId)) trkRenderCard(data, []);
    showToast(`Status: ${status}`, 'success');
    trkRefreshTable();
}

async function trkPostComment() {
    const box = document.getElementById('trk-comment');
    const text = (box?.value || '').trim();
    if (!text) { showToast('Write a comment first.', 'warning'); return; }
    const data = await trkRequest(`/api/sourcing/profiles/${trkCurrentId}/comments`, { comment: text });
    if (!data) return;
    box.value = '';
    document.getElementById('trk-activity').innerHTML = trkActivityHtml(data.thread || []);
    showToast('Comment posted.', 'success');
    trkRefreshTable();
}

async function trkDeleteComment(commentId) {
    if (!confirm('Delete this comment?')) return;
    const data = await trkRequest(`/api/sourcing/comments/${commentId}`, null, 'DELETE');
    if (!data) return;
    document.getElementById('trk-activity').innerHTML = trkActivityHtml(data.thread || []);
    trkRefreshTable();
}

async function trkAddToBench() {
    if (!confirm('Add this candidate to your bench as a consultant?')) return;
    const data = await trkRequest(`/api/sourcing/profiles/${trkCurrentId}/add-to-bench`, {});
    if (!data) return;
    trkRenderCard(data, []);
    showToast(`${data.name} added to your bench.`, 'success');
    if (typeof fetchConsultants === 'function') fetchConsultants();
    trkRefreshTable();
}

async function trkReassign(userId) {
    const data = await trkRequest(`/api/sourcing/profiles/${trkCurrentId}/owner`, { user_id: userId || null });
    if (!data) return;
    trkRenderCard(data, []);
    showToast('Owner updated.', 'success');
    trkRefreshTable();
}

async function trkUploadResume(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`/api/sourcing/profiles/${trkCurrentId}/resume`, { method: 'POST', body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || 'Could not upload the resume.', 'error', 6000); input.value = ''; return; }
    trkRenderCard(data, []);
    showToast('Resume attached.', 'success');
}

async function trkDeleteResume() {
    if (!confirm('Remove the attached resume?')) return;
    const data = await trkRequest(`/api/sourcing/profiles/${trkCurrentId}/resume`, null, 'DELETE');
    if (!data) return;
    trkRenderCard(data, []);
    showToast('Resume removed.', 'success');
}

// ---- Message a sourced candidate on LinkedIn ----
// Job Hunt drafts the message; the extension (1.5+) opens the profile in the recruiter's own LinkedIn and types it
// into LinkedIn's box. The recruiter clicks Send on LinkedIn - nothing is sent from here or by the extension.
const LI_NOTE_LIMIT = 300;
const LI_MESSAGE_LIMIT = 1200;
const LI_DEFAULT_TEMPLATE = "Hi {first_name}, your background as {title} caught my eye. I'm hiring for a {role} role and think you could be a great fit. Open to a quick chat this week? - {my_name}";
let liCard = null;
let liWaiting = false;

function liGet(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
function liSet(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private window */ } }

function liReachOutHtml(c) {
    const s = c.linkedin_sent;
    const quick = (act, label) => `<button type="button" class="trk-li-quick" data-act="${act}" style="height:32px; padding:0 10px; border:1px solid #cbd5e1; border-radius:8px; background:#ffffff; color:#334155; font-size:12px; font-weight:600; cursor:pointer;">${label}</button>`;
    return `<div id="trk-li" style="margin-top:12px; padding:12px; border:1px solid #e2e8f0; border-radius:10px; background:#f8fafc;">
        ${s ? `<div id="trk-li-sent" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:13px; color:#065f46; margin-bottom:10px;">
                 <span style="padding:3px 10px; border-radius:9999px; background:#ecfdf5; border:1px solid #a7f3d0; font-weight:700;">Messaged on LinkedIn</span>
                 <span style="color:#475569;">${escapeHtml(s.at)} · ${escapeHtml(s.author)}</span></div>
               <div style="font-size:11px; font-weight:700; color:#64748b; text-transform:uppercase; letter-spacing:0.4px; margin-bottom:6px;">When they reply</div>
               <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px;">${quick('Interested', 'Interested')}${quick('Not interested', 'Not interested')}${quick('No response', 'No response')}${quick('followup', 'Follow up in 3 days')}</div>` : ''}
        <button type="button" id="trk-li-open" style="height:38px; padding:0 14px; border:none; border-radius:8px; background:#2563eb; color:#ffffff; font-weight:700; cursor:pointer;">💬 ${s ? 'Message again on LinkedIn' : 'Message on LinkedIn'}</button>
        <div style="font-size:11px; color:#64748b; margin-top:6px;">Opens a draft. You send it from your own LinkedIn.</div>
    </div>`;
}

function liFill(template, c) {
    const role = document.getElementById('li-role')?.value.trim() || '[role]';
    const me = (window.CURRENT_USER || {}).name || '';
    const first = (c.name || '').trim().split(/\s+/)[0] || '';
    return template.replace(/\{first_name\}/g, first).replace(/\{name\}/g, c.name || '')
        .replace(/\{title\}/g, c.headline || 'a professional').replace(/\{company\}/g, c.company || '')
        .replace(/\{role\}/g, role).replace(/\{my_name\}/g, me.split(/\s+/)[0] || me)
        .replace(/\{my_company\}/g, document.getElementById('li-company')?.value.trim() || '');
}

function liMode() { return document.querySelector('input[name="li-mode"]:checked')?.value || 'note'; }
function liLimit() { return liMode() === 'note' ? LI_NOTE_LIMIT : LI_MESSAGE_LIMIT; }

function liCount() {
    const box = document.getElementById('li-text');
    const out = document.getElementById('li-count');
    if (!box || !out) return;
    const n = box.value.length, lim = liLimit();
    out.textContent = `${n} / ${lim}`;
    out.style.color = n > lim ? '#b91c1c' : '#047857';
    document.getElementById('li-go').disabled = !box.value.trim() || n > lim;
}

function liClose() { document.getElementById('li-modal')?.remove(); }

function liOpenDraft() {
    const c = liCard;
    if (!c) return;
    const me = window.CURRENT_USER || {};
    if (c.linkedin_sent && c.linkedin_sent.user_id !== me.id
        && !confirm(`${c.linkedin_sent.author} already messaged ${c.name} on LinkedIn (${c.linkedin_sent.at}). Message them anyway?`)) return;
    liClose();
    const m = document.createElement('div');
    m.id = 'li-modal';
    m.setAttribute('style', 'position:fixed; inset:0; z-index:1300; background:rgba(15,23,42,0.6); display:flex; align-items:center; justify-content:center; padding:16px;');
    const lbl = 'display:block; font-size:12px; font-weight:600; color:#334155; margin:0 0 4px;';
    const inp = 'width:100%; height:38px; box-sizing:border-box; border:1px solid #cbd5e1; border-radius:8px; padding:0 10px; font-size:13px; color:#0f172a;';
    const pill = 'display:flex; gap:6px; align-items:center; padding:8px 12px; border:1px solid #cbd5e1; border-radius:10px; font-size:13px; cursor:pointer; flex:1 1 220px;';
    m.innerHTML = `<section role="dialog" aria-modal="true" aria-labelledby="li-title" style="width:min(640px, 100%); max-height:100%; overflow:auto; background:#ffffff; border-radius:14px; box-shadow:0 20px 25px -5px rgba(0,0,0,0.15);">
      <header style="display:flex; justify-content:space-between; align-items:flex-start; padding:18px 22px; border-bottom:1px solid #e2e8f0;">
        <div><h3 id="li-title" style="margin:0; font-size:1.1rem; color:#0f172a;">Message on LinkedIn</h3>
             <div style="font-size:13px; color:#64748b;">${escapeHtml([c.name, c.headline].filter(Boolean).join(' · '))}</div></div>
        <button type="button" id="li-x" aria-label="Close" style="border:none; background:none; font-size:22px; color:#64748b; cursor:pointer; line-height:1;">×</button>
      </header>
      <div style="padding:16px 22px; display:flex; flex-direction:column; gap:12px;">
        <div role="radiogroup" aria-label="How LinkedIn will send it" style="display:flex; gap:8px; flex-wrap:wrap;">
          <label style="${pill}"><input type="radio" name="li-mode" value="note" checked> <span><b>Connection note</b><br><span style="font-size:12px; color:#64748b;">Not connected · max 300 characters (200 on a free account)</span></span></label>
          <label style="${pill}"><input type="radio" name="li-mode" value="message"> <span><b>Message / InMail</b><br><span style="font-size:12px; color:#64748b;">Already connected, or Premium</span></span></label>
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <div style="flex:2 1 240px;"><label for="li-role" style="${lbl}">Role you're hiring for</label><input id="li-role" style="${inp}" maxlength="150" placeholder="e.g. Senior Java Developer, Hyderabad (hybrid)" value="${escapeHtml(liGet('jh-li-role'))}"></div>
          <div style="flex:1 1 160px;"><label for="li-company" style="${lbl}">Your company (optional)</label><input id="li-company" style="${inp}" maxlength="100" value="${escapeHtml(liGet('jh-li-company'))}"></div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" id="li-ai" style="height:34px; padding:0 14px; border-radius:9999px; border:1px solid #2563eb; background:#eff6ff; color:#1d4ed8; font-weight:600; cursor:pointer;">✨ AI draft</button>
          <button type="button" id="li-tpl" style="height:34px; padding:0 14px; border-radius:9999px; border:1px solid #cbd5e1; background:#ffffff; color:#475569; font-weight:600; cursor:pointer;">My template</button>
          <button type="button" id="li-tpl-save" style="height:34px; padding:0 10px; border:none; background:none; color:#1d4ed8; font-size:12px; cursor:pointer;">Save this as my template</button>
        </div>
        <div><label for="li-text" style="${lbl}">Message (you can edit)</label>
          <textarea id="li-text" rows="6" style="width:100%; box-sizing:border-box; border:1px solid #cbd5e1; border-radius:10px; padding:10px 12px; font-size:14px; line-height:1.55; font-family:inherit; color:#0f172a; resize:vertical;"></textarea>
          <div style="display:flex; justify-content:space-between; gap:8px; font-size:12px; color:#64748b; margin-top:4px;">
            <span>Template words: {first_name} {title} {company} {role} {my_name} {my_company}</span><span id="li-count" style="font-weight:700;"></span></div>
        </div>
        <div style="font-size:12px; color:#475569; background:#fffbeb; border:1px solid #fde68a; border-radius:8px; padding:8px 10px;">The Job Hunt extension (1.5 or newer) opens the profile and types this into LinkedIn's box. <b>You click Send on LinkedIn.</b> No extension? Use Copy text and paste it.</div>
      </div>
      <footer style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; padding:14px 22px; background:#f8fafc; border-top:1px solid #e2e8f0;">
        <button type="button" id="li-sent" style="border:none; background:none; color:#1d4ed8; font-size:13px; cursor:pointer; padding:0;">I already sent it - mark it</button>
        <div style="display:flex; gap:10px;">
          <button type="button" id="li-copy" style="height:40px; padding:0 16px; border:1px solid #cbd5e1; border-radius:10px; background:#ffffff; color:#334155; font-weight:600; cursor:pointer;">Copy text</button>
          <button type="button" id="li-go" style="height:40px; padding:0 16px; border:none; border-radius:10px; background:#2563eb; color:#ffffff; font-weight:600; cursor:pointer;">Open in LinkedIn →</button>
        </div>
      </footer>
    </section>`;
    document.body.appendChild(m);
    const box = document.getElementById('li-text');
    box.value = liFill(liGet('jh-li-template') || LI_DEFAULT_TEMPLATE, c);
    liCount();
    m.addEventListener('input', (e) => {
        if (e.target.id === 'li-text') liCount();
        if (e.target.id === 'li-role') liSet('jh-li-role', e.target.value.trim());
        if (e.target.id === 'li-company') liSet('jh-li-company', e.target.value.trim());
    });
    m.addEventListener('change', (e) => { if (e.target.name === 'li-mode') liCount(); });
    m.addEventListener('click', (e) => {
        const id = e.target.closest('button')?.id;
        if (e.target === m || id === 'li-x') liClose();
        else if (id === 'li-tpl') { box.value = liFill(liGet('jh-li-template') || LI_DEFAULT_TEMPLATE, c); liCount(); }
        else if (id === 'li-tpl-save') liSaveTemplate();
        else if (id === 'li-ai') liAiDraft(e.target.closest('button'));
        else if (id === 'li-copy') navigator.clipboard?.writeText(box.value).then(() => showToast('Copied - paste it on LinkedIn.', 'success'));
        else if (id === 'li-go') liGo();
        else if (id === 'li-sent') liMarkSent();
    });
    document.getElementById('li-role').focus();
}

function liSaveTemplate() {
    const c = liCard;
    let t = document.getElementById('li-text').value;
    // this candidate's details go back to template words, so the template fits the next person
    const first = (c.name || '').trim().split(/\s+/)[0];
    const role = document.getElementById('li-role').value.trim();
    if (role) t = t.split(role).join('{role}');
    if (c.headline) t = t.split(c.headline).join('{title}');
    if (first) t = t.split(first).join('{first_name}');
    liSet('jh-li-template', t);
    showToast('Saved as your template (on this browser).', 'success');
}

async function liAiDraft(btn) {
    const role = document.getElementById('li-role').value.trim();
    if (!role) { showToast("Type the role you're hiring for first.", 'warning'); document.getElementById('li-role').focus(); return; }
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'Writing…';
    try {
        const data = await trkRequest(`/api/sourcing/profiles/${liCard.id}/linkedin-draft`,
            { role, mode: liMode(), company: document.getElementById('li-company').value.trim() });
        if (data && data.message) { document.getElementById('li-text').value = data.message; liCount(); }
    } finally { btn.disabled = false; btn.textContent = label; }
}

function liGo() {
    const c = liCard, text = document.getElementById('li-text').value.trim();
    if (!c.linkedin_url) { showToast('This candidate has no LinkedIn address.', 'error'); return; }
    const payload = encodeURIComponent(JSON.stringify({ p: c.id, k: liMode(), m: text, n: c.name || '' }));
    window.open(c.linkedin_url.split('#')[0] + '#jh-li=' + payload, '_blank', 'noopener');
    liWaiting = true;
    liClose();
    showToast('LinkedIn opened. Click Send there, then press "I sent it" in the Job Hunt box on LinkedIn.', 'info', 8000);
}

async function liMarkSent() {
    const data = await trkRequest(`/api/sourcing/profiles/${liCard.id}/linkedin-sent`, { mode: liMode() });
    if (!data) return;
    liClose();
    trkRenderCard(data, []);
    showToast('Marked: messaged on LinkedIn.', 'success');
    trkRefreshTable();
}

async function liQuick(act) {
    if (act === 'followup') {
        const d = new Date(Date.now() + 3 * 86400000);
        const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const data = await trkRequest(`/api/sourcing/profiles/${trkCurrentId}/card`, { follow_up_date: ymd });
        if (!data) return;
        trkRenderCard(data, data.warnings || []);
        showToast(`Follow-up set for ${ymd}.`, 'success');
        trkRefreshTable();
    } else {
        trkSetStatus(trkCurrentId, act, null);
    }
}

async function liRefreshOnReturn() {
    // back from LinkedIn: show the "Messaged on LinkedIn" mark the extension saved
    if (!liWaiting || !trkCurrentId) return;
    liWaiting = false;
    const res = await fetch(`/api/sourcing/profiles/${trkCurrentId}/card`);
    if (!res.ok) return;
    trkRenderCard(await res.json(), []);
    trkRefreshTable();
}

function initSourcingTracker() {
    const tbody = document.getElementById('edu-results');
    const drawer = document.getElementById('trk-drawer');
    if (!tbody || !drawer) return;
    tbody.addEventListener('change', (e) => {
        if (e.target.classList.contains('trk-status')) trkSetStatus(e.target.getAttribute('data-id'), e.target.value, e.target);
    });
    tbody.addEventListener('click', (e) => {
        if (e.target.closest('a, select, input')) return;          // LinkedIn link / status dropdown keep their own job
        const row = e.target.closest('tr.trk-row');
        if (row) trkOpen(row.getAttribute('data-pid'));
    });
    drawer.addEventListener('click', (e) => {
        if (e.target.closest('#trk-close')) trkClose();
        else if (e.target.closest('#trk-save')) trkSaveCard();
        else if (e.target.closest('#trk-post')) trkPostComment();
        else if (e.target.closest('#trk-bench')) trkAddToBench();
        else if (e.target.closest('.trk-del')) trkDeleteComment(e.target.closest('.trk-del').getAttribute('data-cid'));
        else if (e.target.closest('#trk-resume-del')) trkDeleteResume();
        else if (e.target.closest('#trk-li-open')) liOpenDraft();
        else if (e.target.closest('.trk-li-quick')) liQuick(e.target.closest('.trk-li-quick').getAttribute('data-act'));
    });
    window.addEventListener('focus', liRefreshOnReturn);
    drawer.addEventListener('change', (e) => {
        if (e.target.id === 'trk-resume') trkUploadResume(e.target);
        else if (e.target.id === 'trk-card-status') trkSetStatus(trkCurrentId, e.target.value, null);
        else if (e.target.id === 'trk-owner') trkReassign(e.target.value);
    });
    document.getElementById('trk-backdrop')?.addEventListener('click', trkClose);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && trkCurrentId) trkClose(); });
    document.getElementById('edu-status-filter')?.addEventListener('change', trkRefreshTable);
    initEduFacets();
    document.getElementById('edu-counter')?.addEventListener('click', (e) => {
        const b = e.target.closest('#btn-fill-work-info');
        if (b) eduFillWorkInfo(b);
    });
    ['edu-f-mine', 'edu-f-followup', 'edu-f-contact', 'edu-f-otw', 'edu-f-contract', 'edu-f-fulltime', 'edu-f-remote', 'edu-f-hybrid', 'edu-f-onsite'].forEach(id =>
        document.getElementById(id)?.addEventListener('change', trkRefreshTable));
}

// ---- Jobs: experience filter (slider) + Experience column ----
function jobsMyExperience() {
    const v = parseInt(document.getElementById('filter-experience')?.value);
    return isNaN(v) ? null : v;
}

function jobExpValue(years) {           // a consultant's years as the filter's value ('' = Any when not on file)
    const y = parseInt(years);
    return y > 0 ? String(Math.min(15, y)) : '';
}

function setJobsExperience(years) {
    const sel = document.getElementById('filter-experience');
    if (sel) sel.value = jobExpValue(years);
}

function jobExperienceBadge(exp) {
    if (!exp) return '';
    const styles = {
        posting: ['#ecfdf5', '#047857', 'From the posting'],
        text: ['#eff6ff', '#1d4ed8', 'From the job description'],
        title: ['#fff7ed', '#c2410c', 'Guessed from the job title - no years stated'],
        '': ['#f1f5f9', '#64748b', 'The posting does not state experience'],
    };
    const [bg, fg, tip] = styles[exp.source] || styles[''];
    return `<span title="${tip}" style="display:inline-block; padding:2px 8px; border-radius:9999px; font-size:0.75rem; font-weight:700; background:${bg}; color:${fg}; white-space:nowrap;">${escapeHtml(exp.label || 'Not stated')}</span>`;
}

(function initJobsExperienceFilter() {
    const start = () => document.getElementById('filter-experience')?.addEventListener('change', () => searchJobs(false));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();


// =========================================================================
// Vendors: each recruiter's private vendor contacts (admins see everyone's)
// =========================================================================
const vendorsState = { contacts: [], isAdmin: false, preview: null, filename: '', timer: null, wired: false, region: '' };

function vendorsWire() {
    if (vendorsState.wired) return;
    vendorsState.wired = true;
    const $ = id => document.getElementById(id);
    $('vendors-search').addEventListener('input', () => {
        clearTimeout(vendorsState.timer);
        vendorsState.timer = setTimeout(loadVendors, 250);
    });
    $('vendors-owner').addEventListener('change', loadVendors);
    $('vendors-file').addEventListener('change', e => {
        const f = e.target.files[0];
        e.target.value = '';
        if (f) vendorsUploadPreview(f);
    });
    $('vendors-add-btn').addEventListener('click', () => vendorsOpenForm(null));
    $('vf-cancel').addEventListener('click', () => { $('vendors-form').style.display = 'none'; });
    $('vf-save').addEventListener('click', vendorsSaveForm);
    $('vp-cancel').addEventListener('click', () => { vendorsState.preview = null; $('vendors-preview').style.display = 'none'; });
    $('vp-import').addEventListener('click', vendorsImport);
    document.querySelectorAll('.vendors-region-tab').forEach(b => b.addEventListener('click', () => {
        vendorsState.region = b.getAttribute('data-region');
        document.getElementById('vendors-form').style.display = 'none';
        vendorsState.preview = null;
        document.getElementById('vendors-preview').style.display = 'none';
        loadVendors();
    }));
}

async function vendorsMoveRegion(id, region) {
    const res = await fetch(`/api/vendors/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ region }) });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Could not move', 'error'); return; }
    showToast(`Moved to your ${region} vendors`, 'success');
    loadVendors();
}

async function loadVendors() {
    vendorsWire();
    const q = document.getElementById('vendors-search').value.trim();
    const owner = document.getElementById('vendors-owner').value;
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (owner) params.set('owner', owner);
    if (vendorsState.region) params.set('region', vendorsState.region);
    try {
        const res = await fetch('/api/vendors?' + params.toString());
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load vendors');
        vendorsState.contacts = data.contacts;
        vendorsState.isAdmin = data.is_admin;
        vendorsState.region = data.region;
        const counts = data.region_counts || {};
        document.querySelectorAll('.vendors-region-tab').forEach(b => {
            const r = b.getAttribute('data-region');
            b.classList.toggle('on', r === data.region);
            b.querySelector('.vrt-count').textContent = `(${counts[r] || 0})`;
        });
        const exp = new URLSearchParams(params);
        exp.set('region', data.region);
        exp.set('format', 'xlsx');
        document.getElementById('vendors-export').href = '/api/vendors?' + exp.toString();
        const sel = document.getElementById('vendors-owner');
        if (data.is_admin) {
            sel.style.display = '';
            document.getElementById('vendors-subtitle').textContent =
                "As an admin you see every recruiter's vendor list. Drafts only ever BCC the drafting recruiter's own contacts.";
            if (!owner && !q) {
                sel.innerHTML = '<option value="">All recruiters</option>' +
                    data.owners.map(o => `<option value="${o.id}">${escapeHtml(o.name || ('User ' + o.id))}</option>`).join('');
            }
        }
        const n = data.contacts.length;
        document.getElementById('vendors-count').textContent =
            `${data.region} list: ${n} contact${n === 1 ? '' : 's'} at ${data.companies} compan${data.companies === 1 ? 'y' : 'ies'}`;
        renderVendors();
    } catch (err) {
        document.getElementById('vendors-count').textContent = err.message;
    }
}

function renderVendors() {
    const body = document.getElementById('vendors-body');
    const showOwner = vendorsState.isAdmin;
    document.querySelectorAll('.vendors-owner-col').forEach(el => { el.style.display = showOwner ? '' : 'none'; });
    if (!vendorsState.contacts.length) {
        body.innerHTML = `<tr><td colspan="9" style="text-align:center; color:#64748b; padding:24px;">No ${escapeHtml(vendorsState.region || '')} vendor contacts yet. Download the template, fill it in Excel and upload it - or add one contact at a time.</td></tr>`;
        return;
    }
    const statuses = ['active', 'unsubscribed', 'bounced'];
    const onlyAuto = document.getElementById('vendors-auto')?.checked;
    const list = onlyAuto ? vendorsState.contacts.filter(c => c.source === 'auto') : vendorsState.contacts;
    if (!list.length) {
        body.innerHTML = `<tr><td colspan="9" style="text-align:center; color:#64748b; padding:24px;">No contacts added automatically yet - they appear when you enter a recruiter's email on a job, create a draft, or a requirement arrives in Gmail.</td></tr>`;
        return;
    }
    const fmtDate = (s) => (s || '').slice(0, 10);
    body.innerHTML = list.map(c => `
        <tr data-id="${c.id}">
            <td style="color:#0f172a; font-weight:600;">${escapeHtml(c.company_name)}${c.company_guess ? ' <span class="vendor-guess" title="Taken from the email address - click Edit to set the real company name" style="font-size:0.7rem; font-weight:700; color:#92400e; background:#fef3c7; border-radius:999px; padding:0 6px;">check name</span>' : ''}
                ${c.found_via || c.last_job_title ? `<div class="vendor-found" style="font-size:0.74rem; font-weight:400; color:#64748b; margin-top:2px;">${c.found_via ? 'Found via ' + escapeHtml(c.found_via) : ''}${c.last_job_title ? ` &middot; last: ${c.last_job_url ? `<a href="${escapeHtml(c.last_job_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.last_job_title)} ↗</a>` : escapeHtml(c.last_job_title)}` : ''}${c.last_seen_at ? ` (${escapeHtml(fmtDate(c.last_seen_at))})` : ''}${(c.req_count || 0) > 1 ? ` &middot; ${c.req_count} requirements` : ''}</div>` : ''}</td>
            <td style="color:#0f172a;">${escapeHtml(c.contact_name || '')}${c.linkedin_url ? ` <a href="${escapeHtml(c.linkedin_url)}" target="_blank" rel="noopener noreferrer" title="LinkedIn profile">in ↗</a>` : ''}${c.title ? `<div style="font-size:0.75rem; color:#64748b;">${escapeHtml(c.title)}</div>` : ''}</td>
            <td style="color:#0f172a;">${escapeHtml(c.email)}${c.region_hint ? `<div class="vendor-region-hint" style="font-size:0.75rem; color:#92400e; margin-top:2px;">Looks like an ${escapeHtml(c.region_hint)} contact &middot; <a href="#" onclick="vendorsMoveRegion(${c.id}, '${c.region_hint}'); return false;">Move to ${escapeHtml(c.region_hint)}</a></div>` : ''}</td>
            <td style="color:#0f172a; white-space:nowrap;">${escapeHtml(c.phone || '')}</td>
            <td class="vendor-notes" title="${escapeHtml(c.notes || '')}" style="color:#475569; font-size:0.8rem; max-width:170px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(c.notes || '')}</td>
            <td><select class="form-control vendor-status" style="padding:2px 6px; font-size:0.8rem; min-width:100px;" onchange="vendorsSetStatus(${c.id}, this.value)">
                ${statuses.map(s => `<option value="${s}" ${c.status === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}
            </select></td>
            <td style="font-size:0.8rem; color:#0f172a;">${c.last_emailed_at ? escapeHtml(c.last_emailed_at.slice(0, 10)) : '-'}</td>
            <td class="vendors-owner-col" style="color:#0f172a;${showOwner ? '' : ' display:none;'}">${escapeHtml(c.owner_name || '')}</td>
            <td style="white-space:nowrap;">
                <button class="btn btn-secondary btn-xs" onclick="vendorsOpenForm(${c.id})">Edit</button>
                <button class="btn btn-danger btn-xs" onclick="vendorsDelete(${c.id})">Delete</button>
            </td>
        </tr>`).join('');
}

document.addEventListener('change', (e) => { if (e.target && e.target.id === 'vendors-auto') renderVendors(); });

function vendorsOpenForm(id) {
    const c = id ? vendorsState.contacts.find(x => x.id === id) : null;
    const $ = k => document.getElementById(k);
    $('vf-id').value = c ? c.id : '';
    $('vendors-form-title').textContent = c ? 'Edit contact' : 'Add contact';
    $('vf-company').value = c ? c.company_name : '';
    $('vf-name').value = c ? (c.contact_name || '') : '';
    $('vf-email').value = c ? c.email : '';
    $('vf-email').disabled = !!c;
    $('vf-phone').value = c ? (c.phone || '') : '';
    $('vf-title').value = c ? (c.title || '') : '';
    $('vf-notes').value = c ? (c.notes || '') : '';
    $('vf-region').value = c ? (c.region || 'USA') : (vendorsState.region || 'USA');
    $('vendors-form').style.display = '';
    $('vf-company').focus();
}

async function vendorsSaveForm() {
    const v = k => document.getElementById(k).value.trim();
    const id = v('vf-id');
    const body = id
        ? { company_name: v('vf-company'), contact_name: v('vf-name'), phone: v('vf-phone'), title: v('vf-title'), notes: v('vf-notes'), region: v('vf-region') }
        : { company: v('vf-company'), name: v('vf-name'), email: v('vf-email'), phone: v('vf-phone'), title: v('vf-title'), notes: v('vf-notes'), region: v('vf-region') };
    const res = await fetch(id ? `/api/vendors/${id}` : '/api/vendors', {
        method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Could not save', 'error'); return; }
    document.getElementById('vendors-form').style.display = 'none';
    showToast(id ? 'Contact updated' : `Contact added to your ${data.region || v('vf-region')} vendors`, 'success');
    vendorsState.region = v('vf-region');
    loadVendors();
}

async function vendorsSetStatus(id, status) {
    const res = await fetch(`/api/vendors/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Could not update', 'error'); loadVendors(); return; }
    const c = vendorsState.contacts.find(x => x.id === id);
    if (c) c.status = status;
    showToast(status === 'active' ? 'Contact will be used in drafts again' : `Marked ${status} - never put in a draft`, 'success');
}

async function vendorsDelete(id) {
    const c = vendorsState.contacts.find(x => x.id === id);
    if (!confirm(`Delete ${c ? c.email : 'this contact'}?`)) return;
    const res = await fetch(`/api/vendors/${id}`, { method: 'DELETE' });
    if (!res.ok) { showToast('Could not delete', 'error'); return; }
    showToast('Contact deleted', 'success');
    loadVendors();
}

async function vendorsUploadPreview(file) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('region', vendorsState.region || 'USA');
    const res = await fetch('/api/vendors/upload-preview', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Could not read that file', 'error'); return; }
    vendorsState.preview = data.rows;
    vendorsState.filename = data.filename;
    const k = data.counts;
    document.getElementById('vp-filename').textContent = `${data.filename} → your ${vendorsState.region || 'USA'} list`;
    document.getElementById('vp-counts').innerHTML =
        `<b style="color:#059669;">${k.new} new</b> &middot; <span style="color:#64748b;">${k.duplicate} already in your list / repeated</span> &middot; <span style="color:#b91c1c;">${k.problem} with a problem (skipped)</span>`;
    const label = { new: ['New', '#059669'], duplicate: ['Duplicate', '#64748b'], problem: ['Problem', '#b91c1c'] };
    document.querySelector('#vp-table tbody').innerHTML = data.rows.slice(0, 500).map(r => `
        <tr><td>${r.line}</td><td style="color:#0f172a;">${escapeHtml(r.company || '')}</td><td style="color:#0f172a;">${escapeHtml(r.name || '')}</td>
        <td style="color:#0f172a;">${escapeHtml(r.email || '')}</td><td style="color:#0f172a;">${escapeHtml(r.phone || '')}</td><td class="vendor-notes" title="${escapeHtml(r.notes || '')}" style="color:#475569; font-size:0.8rem; max-width:170px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(r.notes || '')}</td>
        <td style="color:${label[r.status][1]}; font-weight:600;">${label[r.status][0]}${r.reason ? ` <span style="font-weight:400;">- ${escapeHtml(r.reason)}</span>` : ''}</td></tr>`).join('');
    const btn = document.getElementById('vp-import');
    btn.disabled = k.new === 0;
    btn.textContent = k.new ? `Import ${k.new} new contact${k.new === 1 ? '' : 's'}` : 'Nothing new to import';
    document.getElementById('vendors-preview').style.display = '';
}

async function vendorsImport() {
    if (!vendorsState.preview) return;
    const rows = vendorsState.preview.filter(r => r.status === 'new');
    const btn = document.getElementById('vp-import');
    btn.disabled = true;
    const res = await fetch('/api/vendors/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows, filename: vendorsState.filename, region: vendorsState.region || 'USA' })
    });
    const data = await res.json();
    btn.disabled = false;
    if (!res.ok) { showToast(data.error || 'Import failed', 'error'); return; }
    vendorsState.preview = null;
    document.getElementById('vendors-preview').style.display = 'none';
    showToast(`Imported ${data.added} vendor contact${data.added === 1 ? '' : 's'} into your ${data.region || ''} list`, 'success');
    loadVendors();
}


// =========================================================================
// Paste Requirement & Draft: BCC the recruiter's own vendor contacts at that company
// =========================================================================
const pdVendor = { timer: null, seq: 0, contacts: [], unknown: [], company: '', region: '', max: 10, unticked: new Set() };

function pdVendorEmails() {
    const text = document.getElementById('pd-raw-text')?.value || '';
    const to = (document.getElementById('pd-email')?.value || '').trim();
    const found = text.match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
    return [...new Set([to, ...found].map(e => e.replace(/^[.']+|[.']+$/g, '').toLowerCase()).filter(e => e.includes('@')))];
}

function pdVendorReset() {
    clearTimeout(pdVendor.timer);
    pdVendor.seq++;
    pdVendor.contacts = [];
    pdVendor.unknown = [];
    pdVendor.unticked = new Set();
    const box = document.getElementById('pd-vendor-box');
    if (box) { box.innerHTML = ''; box.style.display = 'none'; }
}

function pdVendorSchedule() {
    clearTimeout(pdVendor.timer);
    pdVendor.timer = setTimeout(pdVendorCheck, 400);
}

async function pdVendorCheck() {
    const emails = pdVendorEmails();
    const company = (document.getElementById('pd-company')?.value || '').trim();
    const seq = ++pdVendor.seq;
    if (!emails.length && !company) { pdVendorReset(); return; }
    try {
        const res = await fetch('/api/vendors/match', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ emails, company, candidate_id: document.getElementById('pd-consultant-select')?.value || null })
        });
        const data = await res.json();
        if (seq !== pdVendor.seq || !res.ok) return;   // a newer check is running
        const to = (document.getElementById('pd-email')?.value || '').trim().toLowerCase();
        pdVendor.contacts = (data.contacts || []).filter(c => c.email.toLowerCase() !== to);
        pdVendor.unknown = data.unknown_emails || [];
        pdVendor.company = data.company || '';
        pdVendor.region = data.region || '';
        pdVendor.max = data.max_bcc || 10;
        const companyInput = document.getElementById('pd-company');
        if (companyInput && !companyInput.value.trim() && pdVendor.company && pdVendor.contacts.length) companyInput.value = pdVendor.company;
        pdVendorRender();
    } catch (err) { /* the draft still works without the vendor box */ }
}

function pdVendorRender() {
    const box = document.getElementById('pd-vendor-box');
    if (!box) return;
    const parts = [];
    const n = pdVendor.contacts.length;
    // ticked by default, except ones the recruiter unticked (kept across re-checks), up to the cap
    const tickedIds = new Set(pdVendor.contacts.filter(c => !pdVendor.unticked.has(c.id)).slice(0, pdVendor.max).map(c => c.id));
    if (n) {
        const capped = n > pdVendor.max;
        parts.push(`<div style="font-weight:700; color:#065f46; margin-bottom:6px;">🤝 Known vendor: ${escapeHtml(pdVendor.company)} (${escapeHtml(pdVendor.region || 'USA')} list) &middot; <span id="pd-vendor-count"></span></div>
            <div style="display:flex; flex-direction:column; gap:4px; max-height:170px; overflow:auto;">
            ${pdVendor.contacts.map(c => `<label style="display:flex; gap:8px; align-items:center; font-weight:400; text-transform:none; color:#0f172a; margin:0;">
                <input type="checkbox" class="pd-bcc" value="${c.id}" ${tickedIds.has(c.id) ? 'checked' : ''}>
                <span>${escapeHtml(c.contact_name || '')}${c.contact_name ? ' &middot; ' : ''}${escapeHtml(c.email)}</span></label>`).join('')}
            </div>
            ${capped ? `<div style="font-size:0.78rem; color:#64748b; margin-top:4px;">At most ${pdVendor.max} contacts per draft - tick the ones you want.</div>` : ''}`);
    }
    const company = (document.getElementById('pd-company')?.value || '').trim();
    pdVendor.unknown.forEach(e => {
        parts.push(`<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:${parts.length ? 8 : 0}px; color:#0f172a;">
            <span style="font-size:0.85rem;">${escapeHtml(e)} isn't in your ${escapeHtml(pdVendor.region || 'USA')} vendors.</span>
            <button type="button" class="btn btn-secondary btn-xs pd-save-vendor" data-email="${escapeHtml(e)}">➕ Save to my ${escapeHtml(pdVendor.region || 'USA')} vendors</button></div>`);
    });
    if (!parts.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
    box.innerHTML = parts.join('');
    box.style.display = '';
    box.querySelectorAll('.pd-bcc').forEach(cb => cb.addEventListener('change', () => {
        const id = parseInt(cb.value);
        if (cb.checked) pdVendor.unticked.delete(id); else pdVendor.unticked.add(id);
        pdVendorCount();
    }));
    box.querySelectorAll('.pd-save-vendor').forEach(b => b.addEventListener('click', () => pdVendorSave(b.dataset.email, company)));
    pdVendorCount();
}

function pdVendorCount() {
    const boxes = [...document.querySelectorAll('#pd-vendor-box .pd-bcc')];
    const ticked = boxes.filter(b => b.checked).length;
    boxes.forEach(b => { b.disabled = !b.checked && ticked >= pdVendor.max; });
    const el = document.getElementById('pd-vendor-count');
    if (el) el.textContent = ticked ? `${ticked} contact${ticked === 1 ? '' : 's'} will be BCC'd` : 'no contacts will be BCC\'d';
}

function pdVendorSelectedIds() {
    return [...document.querySelectorAll('#pd-vendor-box .pd-bcc:checked')].map(b => parseInt(b.value)).slice(0, pdVendor.max);
}

async function pdVendorSave(email, company) {
    const res = await fetch('/api/vendors', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, company: company || pdVendor.company, notes: 'Saved from a pasted requirement',
            candidate_id: document.getElementById('pd-consultant-select')?.value || null })
    });
    const data = await res.json();
    if (!res.ok) {
        showToast((data.error || 'Could not save') + (/company/i.test(data.error || '') ? ' - type the company first.' : ''), 'warning', 6000);
        return;
    }
    showToast(`${email} saved to your ${data.region || ''} vendors`, 'success');
    pdVendorCheck();
}


// =========================================================================
// Browse Jobs: automatic drafts for jobs from the recruiter's known vendors
// (max 10 per consultant per day, never the same job twice - enforced by the server)
// =========================================================================
async function autoVendorDrafts(candidateId) {
    const jobIds = (state.jobs || []).filter(j => j.vendor && j.vendor.count).map(j => j.id);
    if (!candidateId || !jobIds.length) return;
    try {
        const res = await fetch('/api/outreach/auto-vendor-drafts', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ candidate_id: candidateId, job_ids: jobIds })
        });
        const data = await res.json();
        if (!res.ok) return;
        const name = data.candidate_name || 'this consultant';
        const n = data.created.length;
        if (n) {
            const bcc = data.created.reduce((a, c) => a + c.bcc, 0);
            showToast(`🤝 ${n} known-vendor draft${n === 1 ? '' : 's'} created in ${name}'s Gmail (${bcc} vendor contact${bcc === 1 ? '' : 's'} in BCC). ` +
                      `${data.remaining_today} auto-draft${data.remaining_today === 1 ? '' : 's'} left today. Review them in Gmail Drafts - nothing is sent.`, 'success', 10000);
            data.created.forEach(c => {
                const btn = document.querySelector(`#jobs-table-body tr[data-job-id="${c.job_id}"] .btn-draft-job`);
                if (btn) btn.insertAdjacentHTML('beforebegin', '<span class="auto-drafted-tag" style="font-size:0.72rem; color:#065f46; font-weight:700; margin-right:6px;">✓ Auto-drafted</span>');
            });
        }
        if (data.error) {
            showToast(`Known-vendor drafts for ${name}: ${data.error}`, 'warning', 8000);
        } else if (!n && data.skipped.daily_limit) {
            showToast(`Daily limit reached: ${name} already has 10 automatic known-vendor drafts today.`, 'info', 6000);
        }
    } catch (err) { /* browsing still works without the automatic drafts */ }
}

// HarvestAPI direct trial: what the provider actually returned, and the ESTIMATED cost (HarvestAPI's
// docs publish no per-call prices - the exact figure is in the HarvestAPI dashboard).
function harvestSummary(runs, cost) {
    const found = runs.reduce((a, h) => a + (h.search_found || 0), 0);
    const fetched = runs.reduce((a, h) => a + (h.profiles_ok || 0), 0);
    const totals = runs.map(h => h.search_total).filter(t => typeof t === 'number');
    const total = totals.length ? Math.max(...totals) : null;
    return ` HarvestAPI: the search returned ${found} profile${found === 1 ? '' : 's'}` +
        (total !== null ? ` (LinkedIn reports ${total.toLocaleString()} in total)` : '') +
        `, ${fetched} full profile${fetched === 1 ? '' : 's'} fetched. Estimated cost: about $${Number(cost || 0).toFixed(2)} - check the exact usage in your HarvestAPI dashboard.`;
}

// "Took 38.2s - AI analysis 14.1s (reused) - AI rewrite 22.9s - Word file 0.3s" under the result.
function optimizerTimingsHtml(t) {
    if (!t || typeof t.total_s !== 'number') return '';
    const parts = [];
    if (typeof t.analysis_s === 'number') parts.push(`AI analysis ${t.analysis_cached ? 'reused (0s)' : t.analysis_s.toFixed(1) + 's'}`);
    if (typeof t.rewrite_s === 'number') parts.push(`AI rewrite ${t.rewrite_s.toFixed(1)}s${t.rewrite_mode === 'full' ? ' (full-resume mode)' : ''}`);
    if (typeof t.apply_s === 'number') parts.push(`Word file ${t.apply_s.toFixed(1)}s`);
    return `<div class="optimizer-timings" style="font-size:0.75rem; color:#64748b; margin-top:4px;">Took ${t.total_s.toFixed(1)}s${parts.length ? ' &middot; ' + parts.join(' &middot; ') : ''}</div>`;
}

// =========================================================================
// Cloud alignment (cloud_align.py): the JD's primary cloud vs the resume / consultant.
// Equivalent services are talking points to CONFIRM with the consultant - never written into the resume.
// =========================================================================
function renderCloudCheck(el, cc) {
    if (!el) return;
    if (!cc || !cc.target) { el.style.display = 'none'; el.innerHTML = ''; return; }
    const ok = !!cc.ok;
    el.style.display = 'block';
    el.style.background = ok ? '#ecfdf5' : '#fffbeb';
    el.style.border = ok ? '1px solid #a7f3d0' : '1px solid #fde68a';
    el.style.color = ok ? '#065f46' : '#92400e';
    const ticks = Object.entries(cc.sections || {}).map(([k, v]) => `${v ? '✓' : '✗'} ${escapeHtml(k.replace('_', ' '))}`).join(' &middot; ');
    const eq = (cc.equivalents || []).length
        ? `<div style="margin-top:6px; color:#78350f;">Equivalent services to ask the consultant about (only if they really used them): ` +
          cc.equivalents.slice(0, 8).map(e => `${escapeHtml(e.from)} &rarr; ${escapeHtml(e.to)}`).join(', ') + '</div>'
        : '';
    el.innerHTML = `<b>${ok ? '☁ Cloud check passed' : '⚠ Cloud mismatch'}:</b> ${escapeHtml(cc.message)}<div style="margin-top:4px; font-size:0.8rem;">${ticks}</div>${eq}`;
}

let pdCloudTimer = null;
function pdCloudSchedule() {
    clearTimeout(pdCloudTimer);
    pdCloudTimer = setTimeout(pdCloudCheck, 450);
}

async function pdCloudCheck() {
    const note = document.getElementById('pd-cloud-note');
    const jd = document.getElementById('pd-raw-text')?.value || '';
    if (!note) return;
    if (jd.trim().length < 20) { note.style.display = 'none'; return; }
    const cid = parseInt(document.getElementById('pd-consultant-select')?.value || '');
    try {
        const res = await fetch('/api/jd/cloud', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jd_text: jd, candidate_id: cid || null }) });
        const d = await res.json();
        if (res.ok && d.any_cloud) {
            note.style.display = 'block';
            note.style.background = '#eff6ff'; note.style.border = '1px solid #bfdbfe'; note.style.color = '#1e3a8a';
            note.innerHTML = `☁ <b>JD accepts any major cloud</b> (${escapeHtml((d.mentioned || []).join(', '))})` +
                (d.consultant_clouds && d.consultant_clouds.length ? ` - the consultant's ${escapeHtml(d.consultant_clouds.join(', '))} experience counts.` : '.');
            return;
        }
        if (!res.ok || !d.primary) { note.style.display = 'none'; return; }
        const others = (d.mentioned || []).filter(c => c !== d.primary);
        const cand = (state.consultants || []).find(c => c.id === cid);
        note.style.display = 'block';
        if (d.mismatch) {
            note.style.background = '#fffbeb'; note.style.border = '1px solid #fde68a'; note.style.color = '#92400e';
            note.innerHTML = `⚠ <b>JD cloud: ${escapeHtml(d.primary)}</b>${others.length ? ` (also mentions ${escapeHtml(others.join(', '))})` : ''} - ` +
                `${escapeHtml(cand ? cand.name : 'this consultant')}'s profile shows ${escapeHtml(d.consultant_clouds.join(', '))}. ` +
                `Optimize the resume for this JD and confirm their ${escapeHtml(d.primary)} experience before sending.`;
        } else {
            note.style.background = '#eff6ff'; note.style.border = '1px solid #bfdbfe'; note.style.color = '#1e3a8a';
            note.innerHTML = `☁ <b>JD cloud: ${escapeHtml(d.primary)}</b>${others.length ? ` (also mentions ${escapeHtml(others.join(', '))})` : ''}` +
                (d.consultant_clouds && d.consultant_clouds.length ? ` - matches the consultant's profile.` : '');
        }
    } catch (err) { note.style.display = 'none'; }
}

// =========================================================================
// Saved, JD-tailored resume versions (resume_versions.py): nothing is saved until the recruiter
// clicks Save; the file is named Name_PrimarySkill.docx (_v2, _v3 ... never overwritten).
// =========================================================================
async function saveResumeVersion(v) {
    if (v.pdfSource) {
        const res = await requestResumePdf('/api/optimized-resumes', v.pdfSource, {
            candidate_id: v.candidateId, job_id: v.jobId || '', jd_text: v.jdText,
            edited_text: v.editedText, primary_skill: v.primarySkill || '', format: 'pdf'
        });
        return res.json();
    }
    const res = await fetch('/api/optimized-resumes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidate_id: v.candidateId, job_id: v.jobId || null, jd_text: v.jdText, ai_text: v.aiText,
            edited_text: v.editedText, docx_base64: v.docxB64 || '', primary_skill: v.primarySkill || '' })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not save the resume.');
    return data;
}

async function requestResumePdf(url, source, fields) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    if (source.candidateId) form.set('candidate_id', source.candidateId);
    if (source.file) form.set('source_pdf', source.file);
    if (source.versionId) form.set('source_version_id', source.versionId);
    const submit = () => fetch(url, { method: 'POST', body: form });
    let res = await submit();
    if (res.status === 409) {
        const problem = await res.json();
        if (!problem.can_reflow) throw new Error(problem.error);
        if (!window.confirm(problem.error + '\n\nUse a standard PDF layout with all your reviewed text?')) {
            throw new Error('PDF export cancelled.');
        }
        form.set('pdf_layout', 'reflow');
        res = await submit();
    }
    if (!res.ok) throw new Error((await res.json()).error || 'Could not generate the PDF.');
    return res;
}

document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('btn-save-optimized-version');
    if (btn) btn.addEventListener('click', async () => {
        const lo = state.lastOptimized;
        const status = document.getElementById('save-version-status');
        if (!lo || !lo.candidateId) { showToast('Select the consultant this resume belongs to, then optimize and save.', 'warning'); return; }
        btn.disabled = true;
        try {
            const d = await saveResumeVersion({ ...lo, editedText: document.getElementById('result-preview-text').value });
            status.innerHTML = `<span style="color:#059669;">✓ Saved as <b>${escapeHtml(d.filename)}</b></span>` +
                ` &middot; <a href="/api/optimized-resumes/${d.id}/download">download</a>` + (d.note ? ` <span style="color:#b45309;">${escapeHtml(d.note)}</span>` : '');
            showToast(`Saved ${d.filename}`, 'success');
        } catch (err) { showToast(err.message, 'error', 6000); }
        finally { btn.disabled = false; }
    });
    initDraftOptimize();
});

// ---- The optimize panel, opened from Paste Requirement & Draft (mode 'paste') or a Jobs row (mode 'job'):
// Optimize -> review / edit side by side -> Save (+ use in the draft / create the job's draft) | Download | Re-optimize | Discard.
// Nothing is saved until the recruiter clicks Save / Download / Create Draft.
const pdResume = { versionId: null, filename: '', result: null, candId: null };
// runSeq: every open / optimize run gets a new number. A slow answer from an earlier run (another job,
// or a window that was closed) carries an old number and is ignored - it must never land in this window.
const optPanel = { mode: 'paste', candId: null, jobId: null, emailInput: null, saved: null, savedText: '', runSeq: 0 };
// Unsaved optimize results per consultant + job, kept while the page is open: closing the window (x) and
// reopening the same job brings the result back instead of running the AI again. Discard forgets it.
const optCache = {};
const _hash = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };
const optKey = () => optPanel.mode === 'job' ? `${optPanel.candId}:${optPanel.jobId}`
    : `${optPanel.candId}:p:${_hash((document.getElementById('do-jd')?.value || '').trim())}`;

function pdResumeReset() {
    pdResume.versionId = null; pdResume.filename = ''; pdResume.result = null; pdResume.candId = null; pdResume.versionText = '';
    const el = document.getElementById('pd-resume-version');
    if (el) el.innerHTML = "Attaching: the consultant's original resume.";
}

function initDraftOptimize() {
    const $ = id => document.getElementById(id);
    if (!$('btn-pd-optimize')) return;
    $('btn-pd-optimize').addEventListener('click', () => {
        const candId = parseInt($('pd-consultant-select')?.value || '');
        const jd = ($('pd-raw-text')?.value || '').trim();
        if (!candId) { showToast('Select the consultant first.', 'warning'); return; }
        if (jd.length < 30) { showToast('Paste the requirement (JD) first.', 'warning'); return; }
        openOptimizePanel({ mode: 'paste', candId, jdText: jd });
    });
    $('btn-do-reoptimize').addEventListener('click', () => draftOptimizeRun(false));
    $('btn-do-next').addEventListener('click', () => {
        if (optPanel.step === 1) optSteps(2);
        else if (optPanel.step === 2) optApply();
        else if (optPanel.step === 3) optSteps(4);
    });
    $('btn-do-back').addEventListener('click', () => { if (optPanel.step > 1) optSteps(optPanel.step - 1); });
    $('btn-do-asis').addEventListener('click', optAsIs);
    const close = () => {
        $('modal-draft-optimize').style.display = 'none';
        if (optPanel.mode !== 'job' && doBox.visible()) pdBox.set(doBox.values(), 'Carried over from the Optimize window - check it, then Create Gmail Draft.');
    };
    $('btn-close-draft-optimize').addEventListener('click', close);
    $('btn-do-discard').addEventListener('click', () => { pdResume.result = null; delete optCache[optKey()]; close(); showToast('Discarded - nothing was saved.', 'info'); });
    $('do-optimized').addEventListener('input', () => { const c = optCache[optKey()]; if (c) c.edited = $('do-optimized').value; });
    $('btn-do-save').addEventListener('click', () => (window.IS_INDIVIDUAL ? indivSaveTailored() : optPanel.mode === 'job' ? jobOptimizeSaveAndDraft() : draftOptimizeSave()));
    $('btn-do-download').addEventListener('click', optimizeDownload);
    $('pd-consultant-select')?.addEventListener('change', () => { if (pdResume.versionId) pdResumeReset(); pdConsultantChanged(); pdVendorSchedule(); });
    rv.wire();
    $('pd-raw-text')?.addEventListener('input', () => { clearTimeout(pdState.readTimer); pdState.readTimer = setTimeout(pdRead, 1200); });
}

// opts: {mode, candId, jdText?, jobId?, emailInput?}. Returns true when an earlier result for this job
// was brought back (nothing to run).
async function openOptimizePanel(opts) {
    const $ = id => document.getElementById(id);
    Object.assign(optPanel, { mode: opts.mode, candId: opts.candId, jobId: opts.jobId || null, emailInput: opts.emailInput || null, saved: null, savedText: '',
                              pdfVersionId: null, requirement: opts.requirement || null });
    optPanel.runSeq++;               // anything still running for the previous window is now stale
    rv.reset();
    rv.loadOriginal(opts.candId);
    pdResume.result = null;
    $('do-optimized').value = '';
    $('do-original').value = '';
    $('do-cloud').style.display = 'none';
    $('do-filename').innerHTML = '';
    $('do-status').innerHTML = '';
    doBox.reset();
    pdResume.result = null;
    $('do-jd').value = opts.jdText || '';
    $('do-jd-wrap').style.display = opts.mode === 'job' ? '' : 'none';
    $('do-title').textContent = opts.title ? `⚡ Optimize Resume - ${opts.title}` : '⚡ Optimize Resume for this Requirement';
    $('btn-do-save').innerHTML = window.IS_INDIVIDUAL ? '💾 Save tailored resume' : opts.requirement ? '✉️ Create Draft (reply in their thread)' : (opts.mode === 'job' ? '✉️ Save &amp; Create Draft' : '💾 Save &amp; use in this draft');
    $('btn-do-download').style.display = 'none';
    optPanel.analysis = null;
    optPanel.busy = false;
    $('do-step1').innerHTML = '';
    $('do-step2').innerHTML = '';
    optSteps(1);
    $('modal-draft-optimize').style.display = 'flex';
    if (await optRestore(opts)) return true;      // e.g. a requirement whose resume the scan already tailored (older ones)
    if (opts.requirement && !(opts.jdText || '').trim()) { await rqShowOriginal(); return true; }   // nothing to check against
    if (opts.mode === 'job' && !opts.jdText) return false;     // the job's JD is still loading (jobOptimizeOpen)
    draftOptimizeRun(true);
    return false;
}

// Same consultant + job again: the unsaved result from earlier (this page), else the version saved for this job.
async function optRestore(opts) {
    const $ = id => document.getElementById(id);
    const seq = optPanel.runSeq;
    const cached = optCache[optKey()];
    let original = '';
    const loadOriginal = async () => {
        try { const c = await (await fetch(`/api/consultants/${optPanel.candId}`)).json(); original = (c.resume_text || '').trim(); } catch (e) { /* shown empty */ }
        if (seq !== optPanel.runSeq) return;
        $('do-original').value = original || 'No resume text on file for this consultant.';
    };
    if (cached) {
        await loadOriginal();
        pdResume.result = cached.result;
        pdResume.candId = optPanel.candId;
        if (cached.jd) $('do-jd').value = cached.jd;
        $('do-optimized').value = cached.edited;
        rv.original = $('do-original').value;
        rv.keywords = rvKeywordsFrom(cached.result);
        rv.text = cached.edited;
        rv.docx = cached.docx || '';
        rv.edited = !!cached.chatEdited;
        rv.render();
        renderCloudCheck($('do-cloud'), cached.result.cloud_check);
        $('do-status').innerHTML = `<b>Your earlier result for this job</b> (not saved yet) - match ${cached.result.initial_match_percentage ?? '?'}% &rarr; ${cached.result.target_match_percentage ?? '?'}%. Nothing was run again. Click <b>Re-optimize</b> to run the AI again.`;
    } else {
        if (opts.mode !== 'job') return false;      // pasted requirement: only an unsaved earlier result can come back
        let v = null;
        try { v = (await (await fetch(`/api/optimized-resumes/for-job?candidate_id=${optPanel.candId}&job_id=${optPanel.jobId}`)).json()).version; } catch (e) { v = null; }
        if (seq !== optPanel.runSeq) return true;      // the window moved on - nothing more to do here
        if (!v || !v.text) return false;
        await loadOriginal();
        if (seq !== optPanel.runSeq) return true;
        pdResume.result = { optimized: true, updated_resume_text: v.text, saved_version: true };
        pdResume.candId = optPanel.candId;
        $('do-optimized').value = v.text;
        rv.original = $('do-original').value;
        rv.text = v.text;
        rv.docx = v.docx_base64 || '';
        rv.render();
        $('do-cloud').style.display = 'none';
        optPanel.saved = { id: v.id, filename: v.filename };
        if (/\.pdf$/i.test(v.filename)) optPanel.pdfVersionId = v.id;
        optPanel.savedText = v.text;
        $('do-status').innerHTML = `<b>Showing the resume you saved for this job</b> - ${escapeHtml(v.filename)} (${escapeHtml(v.created_at)}). Nothing was run again. Click <b>Re-optimize</b> to run the AI again.`;
        $('do-filename').innerHTML = `✓ Saved as <b>${escapeHtml(v.filename)}</b> - it will be attached to this job's draft.`;
    }
    $('btn-do-save').disabled = false;
    $('btn-do-download').style.display = '';
    $('btn-do-download').textContent = rv.origPdf || optPanel.pdfVersionId ? '⬇ Download PDF' : '⬇ Download';
    $('btn-do-reoptimize').disabled = false;
    optSteps(3);                                // an earlier result: straight to the resume
    if (($('do-jd').value || '').trim().length < 30) $('do-jd').value = opts.jdText || opts.summary || '';
    if (optPanel.requirement) {
        $('do-status').innerHTML = `<b>Review before the draft is created</b> - the resume tailored for this requirement (changes in green), then the reply (Next). Edit either, then click <b>Create Draft</b>.`;
        rqFillEmail();
    } else {
        doEmailGenerate();
    }
    return true;
}

// Review of a requirement whose resume needed no changes: the original Word file is shown and attached.
async function rqShowOriginal() {
    const $ = id => document.getElementById(id);
    const seq = optPanel.runSeq;
    let text = '';
    try { text = ((await (await fetch(`/api/consultants/${optPanel.candId}`)).json()).resume_text || '').trim(); } catch (e) { /* shown empty */ }
    if (seq !== optPanel.runSeq) return;
    $('do-original').value = text;
    $('do-optimized').value = text;
    pdResume.result = { optimized: true, requirement_original: true, updated_resume_text: text, format_preserved: false };
    pdResume.candId = optPanel.candId;
    await rv.showResult({ optimized: false, updated_resume_text: text }, () => seq !== optPanel.runSeq);
    rv.text = text;
    $('do-status').innerHTML = '<b>Review before the draft is created</b> - no changes were needed, so the consultant\'s original resume will be attached. Check it, then the reply (Next), then click <b>Create Draft</b>.';
    $('btn-do-save').disabled = false;
    $('btn-do-reoptimize').disabled = false;
    optSteps(3);
    rqFillEmail();
}

// The reply written during the scan (no new AI call): To, Subject, body and the JD's checklist.
function rqFillEmail() {
    const r = optPanel.requirement;
    if (!r) return;
    const items = r.checklist || [];
    doBox.set({ to: r.to, subject: r.subject, body: r.body,
        checklist: items.length ? '<b style="color:#334155;">What this job asks</b><br>' + items.map(i =>
            `<span style="color:${i.ok ? '#059669' : '#b45309'};">${i.ok ? '✓' : '⚠'} ${escapeHtml(i.text)}</span>`).join('<br>') : '' },
        'Prepared from the recruiter\'s email - check and edit it. The draft gets exactly this email, as a reply in their thread.');
}

// ---- The Optimize window's steps: 1 Match check -> 2 Choose changes -> 3 Review resume -> 4 Email.
// Steps 1-2 come from the analysis only (mode "analyze"); the resume is changed only after the recruiter
// ticks the changes (mode "apply"); "Send resume as is" goes straight to the email with the original.
const OPT_STEPS = ['Match check', 'Choose changes', 'Review resume', 'Email'];

function optSteps(n) {
    const $ = id => document.getElementById(id);
    optPanel.step = n;
    $('do-steps').innerHTML = OPT_STEPS.map((t, i) => `<li class="${i + 1 < n ? 'done' : i + 1 === n ? 'on' : ''}"${i + 1 === n ? ' aria-current="step"' : ''}>` +
        `<span class="n">${i + 1 < n ? '✓' : i + 1}</span>${t}</li>`).join('');
    for (let i = 1; i <= 4; i++) $(`do-step${i}`).style.display = i === n ? '' : 'none';
    const show = (id, on) => { $(id).style.display = on ? '' : 'none'; };
    show('btn-do-back', n === 2 || n === 4 || (n === 3 && !!optPanel.analysis));
    show('btn-do-asis', n <= 2 && !optPanel.busy);
    show('btn-do-next', (n === 1 && !!optPanel.analysis) || n === 2 || n === 3);
    show('btn-do-save', n === 4);
    if (n < 3) show('btn-do-download', false);
    $('btn-do-back').textContent = n === 4 ? '← Back to the resume' : n === 3 ? '← Change the choices' : '← Back';
    $('btn-do-next').disabled = false;
    if (n === 1) $('btn-do-next').textContent = 'See suggested changes →';
    if (n === 2) optChoicesChanged();
    if (n === 3) $('btn-do-next').textContent = 'Next: the email →';
}

const optChecked = () => [...document.querySelectorAll('#do-step2 input[data-ch]:checked')].map(i => i.dataset.ch);

function optProjected() {
    const r = (optPanel.analysis || {}).review || { items: [], initial: 0, target: 0 };
    const on = new Set(optChecked());
    const counted = r.items.filter(i => i.kind !== 'missing');
    const share = counted.length ? counted.filter(i => on.has(i.id)).length / counted.length : 0;
    const extra = r.items.filter(i => i.kind === 'missing' && on.has(i.id)).length * 3;
    return Math.min(98, Math.round(r.initial + (r.target - r.initial) * share + extra));
}

function optChoicesChanged() {
    const $ = id => document.getElementById(id);
    const n = optChecked().length;
    const est = $('do-proj');
    if (est) est.textContent = n ? `about ${optProjected()}%` : 'no change';
    $('btn-do-next').textContent = n ? `Apply ${n} change${n === 1 ? '' : 's'} →` : 'Tick a change, or send as is';
    $('btn-do-next').disabled = !n;
}

const MC_PARTS = [['mandatory_skills', 'Must-have skills', 40], ['recent_project_relevance', 'Recent projects', 25],
                  ['domain_experience', 'Domain', 15], ['tools_frameworks_cloud', 'Tools & cloud', 10]];
const MC_OK = { yes: ['✓', '#047857', 'matches'], partial: ['~', '#b45309', 'partly'], no: ['✗', '#b91c1c', 'gap'], info: ['•', '#64748b', ''] };

function optRenderMatch(d) {
    const pct = d.initial_match_percentage ?? 0;
    const tone = pct >= 75 ? ['#047857', '#059669'] : pct >= 60 ? ['#b45309', '#d97706'] : ['#b91c1c', '#dc2626'];
    const band = pct >= 85 ? 'Strong match' : pct >= 70 ? 'Good match' : pct >= 60 ? 'Fair match' : 'Low match';
    const parts = d.match_breakdown || {};
    const bars = MC_PARTS.filter(([k]) => parts[k] != null).map(([k, label, cap]) => {
        const v = Math.max(0, Math.min(cap, parts[k]));
        const w = Math.round(v / cap * 100);
        return `<div class="mc-bar"><div class="t"><b>${label}</b><span>${Math.round(v)} / ${cap}</span></div>` +
            `<div class="track"><div class="fill" style="width:${w}%; background:${w >= 75 ? '#059669' : w >= 50 ? '#d97706' : '#dc2626'};"></div></div></div>`;
    }).join('');
    const okCell = (ok) => { const [s, c, t] = MC_OK[ok] || MC_OK.info; return `<span class="mc-ok" style="color:${c};" title="${t}">${s}</span>`; };
    const rows = (d.rows || []).map(r => `<tr><td>${okCell(r.ok)}${escapeHtml(r.label)}</td><td>${escapeHtml(r.job || '')}</td><td>${escapeHtml(r.resume || '')}</td></tr>`).join('');
    const chip = (s, cls, mark) => `<span class="mc-chip ${cls}">${mark} ${escapeHtml(s)}</span>`;
    const strong = d.mandatory_matched_skills || [], partial = d.partial_match_skills || [], missing = d.mandatory_missing_skills || [];
    const skills = strong.map(s => chip(s, 'yes', '✓')).concat(partial.map(s => chip(s, 'partial', '~')), missing.map(s => chip(s, 'no', '✗'))).join('');
    const gaps = partial.length + missing.length;
    document.getElementById('do-step1').innerHTML = `<div class="mc-wrap">
        <div class="mc-card"><div class="mc-h">Match with the JD</div>
            <div class="mc-pct" style="color:${tone[0]};">${pct}%</div><div class="mc-band">${band}</div>${bars}</div>
        <div class="mc-card" style="min-width:0;"><div class="mc-h">${gaps ? `${gaps} gap${gaps === 1 ? '' : 's'} to look at` : 'No gaps found'}</div>
            <div style="overflow-x:auto;"><table class="mc-table"><thead><tr><th></th><th>The job asks</th><th>The resume shows</th></tr></thead><tbody>${rows}
            <tr><td>${okCell(missing.length ? 'no' : partial.length ? 'partial' : 'yes')}Skills</td><td colspan="2"><div class="mc-chips">${skills || '—'}</div></td></tr></tbody></table></div>
            <div style="font-size:0.78rem; color:#475569; margin-top:8px;"><b style="color:#047857;">✓</b> matches &nbsp; <b style="color:#b45309;">~</b> in the resume under other words &nbsp; <b style="color:#b91c1c;">✗</b> not in the resume</div></div>
    </div>`;
}

function optRenderChoices(d) {
    const r = d.review || { items: [], initial: d.initial_match_percentage || 0, target: d.initial_match_percentage || 0 };
    const item = (i) => {
        const why = i.kind === 'align' ? 'Reorders and rewords his summary and latest project for this job - adds no new facts.'
            : i.kind === 'safe' ? `Found in his resume: "${escapeHtml(i.evidence)}"`
            : i.kind === 'unproven' ? "Fits his work, but his resume doesn't say it in words - tick only if it's true."
            : 'Must-have in the job, not in his resume - add only if he really has it (goes in Skills only).';
        return `<label class="ch-item ${i.kind === 'missing' ? 'missing' : i.kind === 'unproven' ? '' : 'safe'}"><input type="checkbox" data-ch="${escapeHtml(i.id)}"${i.checked ? ' checked' : ''}>` +
            `<span><b>${escapeHtml(i.label)}</b><small>${why}</small></span></label>`;
    };
    const group = (title, color, list) => list.length ? `<div class="ch-group" style="color:${color};">${title}</div>${list.map(item).join('')}` : '';
    const backed = r.items.filter(i => i.kind === 'align' || i.kind === 'safe');
    const unproven = r.items.filter(i => i.kind === 'unproven');
    const missing = r.items.filter(i => i.kind === 'missing');
    const box = document.getElementById('do-step2');
    box.innerHTML = `<div class="mc-wrap" style="grid-template-columns: minmax(0, 1fr) minmax(220px, 280px);">
        <div style="min-width:0;"><div style="display:flex; justify-content:space-between; align-items:baseline;"><h4 style="margin:0; font-size:1.05rem;">Suggested changes</h4>
            <span style="font-size:0.8rem; color:#64748b;">Only the ticked changes are made</span></div>
            ${group('Backed by his resume', '#047857', backed)}${group('Not stated in his resume', '#b45309', unproven)}${group('Not in the resume - add only if he really has it', '#b91c1c', missing)}</div>
        <div style="display:flex; flex-direction:column; gap:12px;">
            <div class="mc-card"><div class="mc-h">Match after these changes</div>
                <div class="ch-proj"><span style="font-size:1.6rem; color:#94a3b8;">${r.initial}%</span><span aria-hidden="true" style="color:#94a3b8;">→</span>
                <span id="do-proj" style="font-size:1.6rem; color:#047857;"></span></div></div>
            <div class="mc-card" style="font-size:0.82rem; color:#334155; line-height:1.5;"><b>What stays the same</b><br>Employers, dates, titles and years of experience never change. His layout and fonts stay as in his Word file.</div>
        </div></div>`;
    box.querySelectorAll('input[data-ch]').forEach(i => i.addEventListener('change', optChoicesChanged));
}

// "Apply N changes": the rewrite with only the ticked changes, then step 3 (the reviewed resume).
async function optApply() {
    const $ = id => document.getElementById(id);
    const ids = optChecked();
    if (!ids.length) return;
    const jd = ($('do-jd').value || '').trim();
    const candId = optPanel.candId;
    const seq = ++optPanel.runSeq;
    const key = optKey();
    const stale = () => seq !== optPanel.runSeq;
    optPanel.busy = true;
    ['btn-do-next', 'btn-do-back', 'btn-do-asis', 'btn-do-reoptimize'].forEach(id => { $(id).disabled = true; });
    const started = Date.now();
    const tick = () => { if (!stale()) $('do-status').innerHTML = `<b>Making ${ids.length} change${ids.length === 1 ? '' : 's'} - ${Math.round((Date.now() - started) / 1000)}s.</b> Only what you ticked is changed. Nothing is saved until you click Save.`; };
    tick();
    const timer = setInterval(tick, 1000);
    try {
        const res = await fetch('/api/resume-bot/optimize', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jd_text: jd, candidate_id: candId, use_stored_file: true, mode: 'apply', approved: ids }) });
        const data = await res.json().catch(() => ({}));
        if (stale()) {
            if (res.ok && data.optimized) optCache[key] = { result: data, edited: data.updated_resume_text || '', jd, docx: data.format_preserved ? (data.docx_base64 || '') : '' };
            return;
        }
        if (!res.ok || data.error) throw new Error(data.error || 'The changes could not be made.');
        await optShowResult(data, key, jd, stale);
        optSteps(3);
    } catch (err) {
        if (!stale()) $('do-status').innerHTML = `<span style="color:#b91c1c;">${escapeHtml(err.message)}</span>`;
    } finally {
        clearInterval(timer);
        optPanel.busy = false;
        if (!stale()) {
            ['btn-do-next', 'btn-do-back', 'btn-do-asis', 'btn-do-reoptimize'].forEach(id => { $(id).disabled = false; });
            if (optPanel.step === 2) optChoicesChanged();
        }
    }
}

// The rewritten resume on screen (step 3) + the email written from it (step 4).
async function optShowResult(data, key, jd, stale) {
    const $ = id => document.getElementById(id);
    pdResume.result = data;
    $('do-optimized').value = data.updated_resume_text || '';
    if (data.optimized) optCache[key] = { result: data, edited: data.updated_resume_text || '', jd, docx: data.format_preserved ? (data.docx_base64 || '') : '' };
    await rv.showResult(data, stale);
    renderCloudCheck($('do-cloud'), data.cloud_check);
    const est = optPanel.analysis ? optProjected() : data.target_match_percentage;
    $('do-status').innerHTML = (data.optimized
        ? `<b>${(data.approved_changes || []).length || ''} change${(data.approved_changes || []).length === 1 ? '' : 's'} made</b> - match ${data.initial_match_percentage ?? '?'}% &rarr; about ${est ?? '?'}%. Changes are highlighted - edit anything, then go on to the email.`
        : `<b>Not changed:</b> ${escapeHtml(data.not_optimized_reason || 'the resume was left as it is.')}` +
          (data.ai_unavailable_reason ? `<div style="color:#b45309; margin-top:4px;"><b>Why the AI didn't run:</b> ${escapeHtml(data.ai_unavailable_reason)}</div>` : '')) +
        optimizerTimingsHtml(data.timings);
    const suggested = rv.origPdf ? (data.suggested_filename || '').replace(/\.docx$/i, '.pdf') : data.suggested_filename;
    $('do-filename').innerHTML = suggested ? `Will be saved as <b>${escapeHtml(suggested)}</b>.` : '';
    $('btn-do-save').disabled = !data.optimized;
    $('btn-do-download').style.display = data.optimized ? '' : 'none';
    $('btn-do-download').textContent = rv.origPdf ? '⬇ Download PDF' : '⬇ Download';
    if (optPanel.requirement) rqFillEmail();          // the reply prepared from the vendor's email stays the reply
    else if (data.optimized || (optPanel.mode !== 'job' && data.ai_powered !== false)) doEmailGenerate();
}

// "Send resume as is": the consultant's original resume is attached; straight to the email.
async function optAsIs() {
    const $ = id => document.getElementById(id);
    const seq = ++optPanel.runSeq;
    let text = ($('do-original').value || '').trim();
    if (!text || text === 'Loading...') {
        try { text = ((await (await fetch(`/api/consultants/${optPanel.candId}`)).json()).resume_text || '').trim(); } catch (e) { text = ''; }
    }
    if (seq !== optPanel.runSeq) return;
    $('do-optimized').value = text;
    pdResume.result = { optimized: true, requirement_original: true, updated_resume_text: text, format_preserved: false };
    pdResume.candId = optPanel.candId;
    await rv.showResult({ optimized: false, updated_resume_text: text }, () => seq !== optPanel.runSeq);
    rv.text = text;
    $('do-filename').innerHTML = "The consultant's original resume will be attached, unchanged.";
    $('do-status').innerHTML = "<b>Sending his resume as it is</b> - check the email, then create the draft.";
    $('btn-do-save').disabled = false;
    if (optPanel.requirement) rqFillEmail(); else doEmailGenerate();
    optSteps(4);
}

async function draftOptimizeRun(firstTime) {
    const $ = id => document.getElementById(id);
    const candId = optPanel.candId;
    const jd = ($('do-jd').value || '').trim();
    if (!candId) { showToast('Select the consultant first.', 'warning'); return; }
    if (jd.length < 30) { $('do-status').innerHTML = '<span style="color:#b45309;">Paste the job description into the box above, then click Re-optimize.</span>'; $('btn-do-reoptimize').disabled = false; return; }
    $('do-cloud').style.display = 'none';
    $('btn-do-save').disabled = true;
    $('btn-do-download').style.display = 'none';
    $('btn-do-reoptimize').disabled = true;
    optPanel.saved = null;
    const seq = ++optPanel.runSeq;
    const key = optKey();                       // this run's job, fixed now - not whatever is open when it answers
    const stale = () => seq !== optPanel.runSeq;
    pdResume.result = null;
    if (firstTime || pdResume.candId !== candId || !$('do-original').value.trim()) {
        $('do-original').value = 'Loading...';
        $('do-optimized').value = '';
        try {
            const r = await fetch(`/api/consultants/${candId}`);
            const c = await r.json();
            if (stale()) return;
            $('do-original').value = (c.resume_text || '').trim() || 'No resume text on file for this consultant.';
        } catch (err) { if (!stale()) $('do-original').value = 'Could not load the original resume.'; }
    }
    if (stale()) return;
    pdResume.candId = candId;
    const started = Date.now();
    // Step 1: the analysis only - the resume is changed after the recruiter ticks the changes (step 2)
    optPanel.analysis = null;
    optSteps(1);
    $('do-step1').innerHTML = '';
    $('do-step2').innerHTML = '';
    const tick = () => { if (!stale()) $('do-status').innerHTML = `<b>Checking the match - ${Math.round((Date.now() - started) / 1000)}s.</b> The AI compares the resume with the job. Nothing is changed yet.`; };
    tick();
    const timer = setInterval(tick, 1000);
    try {
        const job = optPanel.jobId ? (state.jobs || []).find(j => j.id === optPanel.jobId) : null;
        const res = await fetch('/api/resume-bot/optimize', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jd_text: jd, candidate_id: candId, use_stored_file: true, mode: 'analyze',
                                   job_id: optPanel.jobId || null, job_title: job ? job.title : '' }) });
        const data = await res.json().catch(() => ({}));
        if (stale()) return;                    // a late answer for another job / a closed window: never shown here
        if (!res.ok || data.error) throw new Error(data.error || 'The match check failed.');
        optPanel.analysis = data;
        optRenderMatch(data);
        optRenderChoices(data);
        const n = ((data.review || {}).items || []).length;
        $('do-status').innerHTML = `<b>Match ${data.initial_match_percentage ?? '?'}%</b> - see what fits and what's missing, then look at the ${n} suggested change${n === 1 ? '' : 's'}.` +
            (data.ai_model ? `<span style="color:#64748b;"> · ${escapeHtml(data.ai_model)}</span>` : '');
        optSteps(1);
    } catch (err) {
        if (!stale()) $('do-status').innerHTML = `<span style="color:#b91c1c;">${escapeHtml(err.message)}</span> You can still send his resume as it is.`;
    } finally {
        clearInterval(timer);
        if (!stale()) $('btn-do-reoptimize').disabled = false;
    }
}

// =========================================================================
// Resume workspace: a preview of the real Word file (changes highlighted, Find, JD keywords) and
// "Edit with AI" - the recruiter's instructions are applied to the Word file itself (resume_editor.py),
// so the format stays; Undo steps back. One component, used in two places (templates/dashboard.html
// macro resume_workspace): the Optimize window (prefix 'rv') and the Resume Optimizer tab ('rbw').
// host = { candId(), jd(), textId, origId, onEdit(ws) } - what the place it sits in provides.
// =========================================================================
const rvEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rvNorm = (t) => (t || '').replace(/\s+/g, ' ').trim().toLowerCase();

function rvB64ToBlob(b64) {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Blob([u], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

function rvKeywordsFrom(result) {
    const r = result || {};
    return [...new Set([...(r.mandatory_matched_skills || []), ...(r.partial_match_skills || []), ...(r.mandatory_missing_skills || [])]
        .map(x => String(x).trim()).filter(Boolean))].slice(0, 18);
}

function rvCount(text, k) {
    const s = rvNorm(k);
    if (!s) return 0;
    return (text.match(new RegExp('(^|[^a-z0-9])' + rvEsc(s) + '(?=$|[^a-z0-9])', 'g')) || []).length;
}

// Chat memory for the resume and email chats: the conversation per consultant + job, kept in this browser
// (survives closing the window / reloading). Sent with each message so the AI remembers what was said.
const chatMem = {
    mem: {},
    get(key) {
        if (!key) return [];
        if (!this.mem[key]) {
            try { this.mem[key] = JSON.parse(localStorage.getItem('jh-chat:' + key) || '[]'); } catch (e) { this.mem[key] = []; }
            if (!Array.isArray(this.mem[key])) this.mem[key] = [];
        }
        return this.mem[key];
    },
    push(key, msg) {
        if (!key) return;
        const a = this.get(key);
        a.push(msg);
        while (a.length > 24) a.shift();
        try { localStorage.setItem('jh-chat:' + key, JSON.stringify(a)); } catch (e) { /* kept for this page only */ }
    },
    history(key) { return this.get(key).map(m => ({ role: m.role, text: m.text })); },
};
const CHAT_REVIEW = '__review__';
const chatLabel = (instruction) => instruction === CHAT_REVIEW ? '💡 Review & suggest' : instruction;

// Admins see and manage 📌 Rules; recruiters never need to - the AI learns from their edits (email_memory.learn_from_edit)
function isAdmin() { return !!(window.CURRENT_USER || {}).admin; }

// 📌 Rules: standing instructions per consultant for every email / resume (consultant_rules.py)
const rules = { candId: null, list: [], wired: false, onChange: [] };

async function rulesLoad(candId) {
    try {
        const d = await (await fetch(`/api/consultants/${candId}/rules`)).json();
        if (Array.isArray(d.rules)) { rules.candId = candId; rules.list = d.rules; }
    } catch (e) { /* the links just show no count */ }
    rules.onChange.forEach(fn => fn());
    return rules.list;
}
const rulesCount = (candId, kind) => rules.candId === candId ? rules.list.filter(r => r.kind === kind).length : 0;
const rulesName = (candId) => ((state.consultants || []).find(c => c.id === parseInt(candId)) || {}).name || 'this consultant';

function rulesRender() {
    const $ = id => document.getElementById(id);
    ['email', 'resume'].forEach(kind => {
        const items = rules.list.filter(r => r.kind === kind);
        $(`rules-${kind}`).innerHTML = items.length ? items.map((r, i) => `<div style="display:flex; gap:8px; align-items:flex-start; padding:5px 0; border-bottom:1px solid #f1f5f9; font-size:0.84rem;">
            <span style="color:#64748b;">${i + 1}.</span><span style="flex:1; color:#0f172a;">${escapeHtml(r.text)}</span>
            <button type="button" class="btn btn-secondary btn-xs rules-del" data-id="${r.id}" title="Delete this rule">✕</button></div>`).join('')
            : `<div style="font-size:0.8rem; color:#94a3b8;">No ${kind} rules yet.</div>`;
    });
    document.querySelectorAll('#modal-rules .rules-del').forEach(b => b.addEventListener('click', async () => {
        await fetch(`/api/consultants/${rules.candId}/rules/${b.dataset.id}`, { method: 'DELETE' });
        await rulesLoad(rules.candId);
        rulesRender();
    }));
}

async function openRules(candId, kind) {
    const $ = id => document.getElementById(id);
    if (!candId) { showToast('Select the consultant first.', 'warning'); return; }
    if (!rules.wired) {
        rules.wired = true;
        $('btn-close-rules').addEventListener('click', () => { $('modal-rules').style.display = 'none'; });
        // Add = the AI checks the rule first: a clean wording to approve, and duplicates / conflicts with saved rules
        const save = async (text) => {
            const r = await saveRule(rules.candId, $('rules-kind').value, text);
            if (r) { $('rules-text').value = ''; $('rules-check').style.display = 'none'; rulesRender(); }
        };
        const add = async () => {
            const text = $('rules-text').value.trim();
            if (!text) return;
            const btn = $('rules-add');
            btn.disabled = true; btn.textContent = 'Checking...';
            let d = {};
            try {
                const res = await fetch(`/api/consultants/${rules.candId}/rules/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ kind: $('rules-kind').value, text }) });
                d = await res.json().catch(() => ({}));
                if (!res.ok) { $('rules-msg').textContent = d.error || 'Could not check the rule.'; return; }
            } finally { btn.disabled = false; btn.textContent = 'Add'; }
            const same = (d.clean || '').trim().toLowerCase() === text.toLowerCase();
            const warn = [...(d.duplicates || []).map(x => `Already said by rule ${x.n}: "${x.text}"`),
                          ...(d.conflicts || []).map(x => `Conflicts with rule ${x.n} ("${x.text}") - ${x.why}`)];
            if (same && !warn.length) { await save(text); return; }
            const box = $('rules-check');
            box.innerHTML = `<b>Before saving</b>` +
                (!same ? `<div style="margin-top:6px;">Suggested wording:<div style="background:#fff; border:1px solid #c7d2fe; border-radius:8px; padding:6px 8px; margin-top:3px;">${escapeHtml(d.clean)}</div></div>` : '') +
                warn.map(w => `<div style="color:#92400e; margin-top:6px;">⚠ ${escapeHtml(w)} - delete the old one with ✕ above if the new rule replaces it.</div>`).join('') +
                (d.advice ? `<div style="margin-top:6px; color:#475569;">${escapeHtml(d.advice)}</div>` : '') +
                `<div style="display:flex; gap:8px; margin-top:8px;">` +
                (!same ? `<button type="button" class="btn btn-primary btn-sm" id="rules-use-clean">Save suggested wording</button>` : '') +
                `<button type="button" class="btn btn-secondary btn-sm" id="rules-use-mine">${same ? 'Save anyway' : 'Save as I typed'}</button>` +
                `<button type="button" class="btn btn-secondary btn-sm" id="rules-check-cancel">Cancel</button></div>`;
            box.style.display = '';
            if (!same) $('rules-use-clean').addEventListener('click', () => save(d.clean));
            $('rules-use-mine').addEventListener('click', () => save(text));
            $('rules-check-cancel').addEventListener('click', () => { box.style.display = 'none'; });
        };
        $('rules-add').addEventListener('click', add);
        $('rules-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    }
    $('rules-title').textContent = `📌 Rules for ${rulesName(candId)}`;
    $('rules-kind').value = kind || 'email';
    $('rules-msg').textContent = '';
    $('rules-check').style.display = 'none';
    await rulesLoad(candId);
    rulesRender();
    $('modal-rules').style.display = 'flex';
    $('rules-text').focus();
}

async function saveRule(candId, kind, text) {
    const res = await fetch(`/api/consultants/${candId}/rules`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, text }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
        const msg = document.getElementById('rules-msg');
        if (msg && document.getElementById('modal-rules').style.display === 'flex') msg.textContent = d.error || 'Could not save.';
        else showToast(d.error || 'Could not save the rule.', 'warning');
        return null;
    }
    rules.candId = candId;
    rules.list = d.rules;
    rules.onChange.forEach(fn => fn());
    showToast(`📌 Saved - followed in every ${kind} for ${rulesName(candId)}.`, 'success');
    return d.rules;
}

// A general preference the recruiter tells a chat ("don't mention the resume was updated") is remembered as a
// consultant rule straight away - with Undo, for when it was meant for this one email only.
async function autoRemember(candId, kind, rule) {
    if (!candId || !rule) return null;
    try {
        const res = await fetch(`/api/consultants/${candId}/rules`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind, text: rule }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) return /already saved/i.test(d.error || '') ? 'existing' : null;
        rules.candId = candId;
        rules.list = d.rules;
        rules.onChange.forEach(fn => fn());
        const ids = (d.rules || []).filter(r => r.kind === kind).map(r => r.id);
        return ids.length ? Math.max(...ids) : null;             // the rule just added is the newest one
    } catch (e) { return null; }
}

function chatRuleHtml(rule, kind, savedId, candId) {
    if (!rule) return '';
    if (savedId === 'existing') return `<div style="margin-top:6px; font-size:0.8rem; color:#166534;">📌 Already a rule for every ${kind}: “${escapeHtml(rule)}”</div>`;
    if (savedId) return `<div class="chat-rule-saved" style="margin-top:6px; font-size:0.8rem; color:#166534;">📌 Remembered for every ${kind}: “${escapeHtml(rule)}” `
        + `<button type="button" class="btn btn-secondary btn-xs chat-rule-undo" data-cand="${candId}" data-id="${savedId}">Undo</button></div>`;
    return `<div style="margin-top:6px;"><button type="button" class="btn btn-secondary btn-xs chat-save-rule" data-kind="${kind}" data-rule="${escapeHtml(rule)}" title="${escapeHtml(rule)}">📌 Save as a rule for every ${kind}</button></div>`;
}

document.addEventListener('click', async (e) => {
    const b = e.target.closest && e.target.closest('.chat-rule-undo');
    if (!b || b.disabled) return;
    b.disabled = true;
    const res = await fetch(`/api/consultants/${b.dataset.cand}/rules/${b.dataset.id}`, { method: 'DELETE' });
    if (res.ok) {
        b.closest('.chat-rule-saved').innerHTML = '↩ Not remembered - this was for this email only.';
        if (rules.candId === parseInt(b.dataset.cand)) { await rulesLoad(rules.candId); rules.onChange.forEach(fn => fn()); }
    } else { b.disabled = false; showToast('Could not undo - remove it under Rules.', 'warning'); }
});

function chatSuggestionsHtml(list, cls) {
    if (!list || !list.length) return '';
    return `<div style="margin-top:6px; display:flex; flex-direction:column; gap:4px;"><b style="font-size:0.75rem; color:#475569;">💡 I'd suggest next:</b>` +
        list.map(s => `<div style="display:flex; gap:6px; align-items:center;"><span style="flex:1;">${escapeHtml(s.label)}</span>` +
            `<button type="button" class="btn btn-secondary btn-xs ${cls}" data-instr="${escapeHtml(s.instruction)}" title="${escapeHtml(s.instruction)}">Apply</button></div>`).join('') + '</div>';
}

function makeResumeWorkspace(prefix, host) {
    const el = (name) => document.getElementById(`${prefix}-${name}`);
    const ws = { docx: '', text: '', original: '', origDocx: '', origPdf: false, origPromise: null, undo: [], tab: 'preview', marks: [], cur: -1,
                 keywords: [], edited: false, seq: 0, renderSeq: 0, findTimer: null };

    ws.reset = () => {
        Object.assign(ws, { docx: '', text: '', original: '', origDocx: '', origPdf: false, origPromise: null, undo: [], marks: [], cur: -1, keywords: [], edited: false });
        ws.seq++;
        if (!el('preview')) return;
        el('preview').innerHTML = '<div style="color:#475569; font-size:0.85rem; padding:20px;">The resume preview appears here when it is ready.</div>';
        el('kw').style.display = 'none';
        el('undo').disabled = true;
        el('find').value = '';
        el('find-count').textContent = '';
        const box = el('chat-msgs');
        while (box.children.length > 1) box.lastChild.remove();
        ws.chatKey = null;
        ws.setTab('preview');
    };

    // The conversation for this consultant + job comes back when the same resume is opened again.
    ws.restoreChat = () => {
        const key = host.memKey ? host.memKey() : '';
        if (!el('chat-msgs') || key === ws.chatKey) return;
        ws.chatKey = key;
        if (ws.showRules) ws.showRules();
        const box = el('chat-msgs');
        while (box.children.length > 1) box.lastChild.remove();
        chatMem.get(key).forEach(m => bubble(m.html, m.who));
    };

    // The original Word file: the consultant's stored .docx (GET), or a base64 string already in hand.
    ws.loadOriginal = (candId, b64) => {
        const seq = ws.seq;
        ws.origPromise = (async () => {
            if (b64) { ws.origDocx = b64; return; }
            if (!candId) return;
            try {
                const d = await (await fetch(`/api/consultants/${candId}/resume-docx`)).json();
                if (seq === ws.seq) {
                    ws.origDocx = d.docx_base64 || '';
                    ws.origPdf = /\.pdf$/i.test(d.filename || '');
                }
            } catch (e) { /* the text preview is used instead */ }
        })();
        return ws.origPromise;
    };

    // After an optimize run: the optimized Word file, or the original one when the resume was left unchanged.
    ws.showResult = async (data, isStale) => {
        if (ws.origPromise) await ws.origPromise;
        if (isStale && isStale()) return;
        ws.original = document.getElementById(host.origId).value;
        ws.keywords = rvKeywordsFrom(data);
        ws.text = data.updated_resume_text || ws.original;
        ws.docx = data.format_preserved && data.docx_base64 ? data.docx_base64 : (!data.optimized ? ws.origDocx : '');
        ws.undo = [];
        ws.edited = false;
        el('undo').disabled = true;
        ws.render();
    };

    ws.setTab = (t) => {
        ws.tab = t;
        document.querySelectorAll(`#${prefix}-workspace .rv-tab`).forEach(b => b.classList.toggle('on', b.getAttribute('data-tab') === t));
        el('pane-preview').style.display = t === 'preview' ? '' : 'none';
        el('pane-text').style.display = t === 'text' ? '' : 'none';
        el('pane-original').style.display = t === 'original' ? '' : 'none';
    };

    const paras = () => {
        const box = el('preview');
        return [...box.querySelectorAll(box.classList.contains('rv-text') ? ':scope > div > div' : 'p')];
    };

    const renderText = (box) => {
        const text = ws.text || document.getElementById(host.textId).value || '';
        box.classList.add('rv-text');
        box.innerHTML = '<div style="background:#fff; padding:24px 28px; max-width:820px; margin:0 auto; font-size:0.85rem; line-height:1.5; box-shadow:0 2px 10px rgba(15,23,42,0.12);">' +
            text.split('\n').map(l => `<div>${escapeHtml(l) || '&nbsp;'}</div>`).join('') +
            '<div style="color:#64748b; margin-top:12px; font-size:0.78rem;">Text preview - this resume has no Word (.docx) file, so the AI chat can\'t edit it here.</div></div>';
    };

    ws.render = async () => {
        ws.restoreChat();
        const box = el('preview');
        const mySeq = ++ws.renderSeq;
        box.classList.remove('rv-text');
        if (ws.docx) await loadDocxPreview();
        if (mySeq !== ws.renderSeq) return;
        if (ws.docx && window.docx && window.docx.renderAsync) {
            const tmp = document.createElement('div');
            try {
                await window.docx.renderAsync(rvB64ToBlob(ws.docx), tmp, null, { inWrapper: true, breakPages: false, ignoreLastRenderedPageBreak: true });
                if (mySeq !== ws.renderSeq) return;
                box.innerHTML = '';
                box.append(...tmp.childNodes);
            } catch (e) {
                if (mySeq !== ws.renderSeq) return;
                renderText(box);
            }
        } else {
            renderText(box);
        }
        ws.markChanges();
        ws.renderKeywords();
        if (el('find').value.trim()) ws.find();
    };

    ws.markChanges = () => {
        const orig = new Set((ws.original || '').split('\n').map(rvNorm).filter(Boolean));
        const show = el('show-changes').checked;
        paras().forEach(p => {
            const t = rvNorm(p.textContent);
            p.classList.toggle('rv-changed', show && !!t && orig.size > 0 && !orig.has(t));
        });
    };

    ws.renderKeywords = () => {
        const box = el('kw');
        if (!ws.keywords.length) { box.style.display = 'none'; return; }
        const text = paras().map(p => rvNorm(p.textContent)).join('\n');
        box.innerHTML = '<b style="color:#475569;">JD keywords in this resume:</b> ' + ws.keywords.map(k => {
            const n = rvCount(text, k);
            const style = n === 0 ? 'background:#fee2e2; color:#991b1b;' : n >= 8 ? 'background:#fef3c7; color:#92400e;' : 'background:#ecfdf5; color:#065f46;';
            const tip = n === 0 ? 'Not in the resume' : n >= 8 ? 'Many times - avoid keyword stuffing' : 'Click to find it';
            return `<button type="button" class="rv-kwbtn" data-k="${escapeHtml(k)}" title="${tip}" style="border:none; border-radius:999px; padding:1px 8px; margin:0 3px 3px 0; cursor:pointer; font-size:0.75rem; ${style}">${escapeHtml(k)} <b>${n}</b></button>`;
        }).join('');
        box.style.display = '';
    };

    const clearFind = () => {
        const box = el('preview');
        box.querySelectorAll('mark.rv-find').forEach(m => m.replaceWith(document.createTextNode(m.textContent)));
        box.normalize();
        ws.marks = [];
        ws.cur = -1;
    };

    const findShow = () => {
        const q = el('find').value.trim();
        ws.marks.forEach((m, i) => m.classList.toggle('rv-current', i === ws.cur));
        el('find-count').textContent = ws.marks.length ? `${ws.cur + 1} of ${ws.marks.length}` : (q ? '0 found' : '');
        if (ws.cur >= 0) ws.marks[ws.cur].scrollIntoView({ block: 'center' });
    };

    ws.find = () => {
        clearFind();
        const q = el('find').value.trim();
        if (q) {
            const re = new RegExp(rvEsc(q), 'gi');
            const walker = document.createTreeWalker(el('preview'), NodeFilter.SHOW_TEXT);
            const nodes = [];
            while (walker.nextNode()) nodes.push(walker.currentNode);
            nodes.forEach(n => {
                const t = n.nodeValue;
                re.lastIndex = 0;
                if (!re.test(t)) return;
                re.lastIndex = 0;
                const frag = document.createDocumentFragment();
                let last = 0, m;
                while ((m = re.exec(t))) {
                    frag.append(t.slice(last, m.index));
                    const mk = document.createElement('mark');
                    mk.className = 'rv-find';
                    mk.textContent = m[0];
                    frag.append(mk);
                    ws.marks.push(mk);
                    last = m.index + m[0].length;
                }
                frag.append(t.slice(last));
                n.replaceWith(frag);
            });
            ws.cur = ws.marks.length ? 0 : -1;
        }
        findShow();
    };

    const findStep = (d) => {
        if (!ws.marks.length) { ws.find(); return; }
        ws.cur = (ws.cur + d + ws.marks.length) % ws.marks.length;
        findShow();
    };

    const bubble = (html, who) => {
        const box = el('chat-msgs');
        const d = document.createElement('div');
        const styles = { me: 'align-self:flex-end; background:#2563eb; color:#fff;', ok: 'background:#f1f5f9;', warn: 'background:#fffbeb; border:1px solid #fde68a; color:#92400e;' };
        d.style.cssText = `padding:8px 10px; border-radius:10px; max-width:92%; line-height:1.45; ${styles[who] || styles.ok}`;
        d.className = 'rv-msg rv-msg-' + who;
        d.innerHTML = html;
        box.appendChild(d);
        d.querySelectorAll('.rv-sugg').forEach(b => b.addEventListener('click', () => ws.send(b.dataset.instr)));
        d.querySelectorAll('.chat-save-rule').forEach(b => b.addEventListener('click', async () => {
            if (await saveRule(host.candId(), b.dataset.kind, b.dataset.rule)) { b.disabled = true; b.textContent = '📌 Saved as a rule'; }
        }));
        box.scrollTop = box.scrollHeight;
    };

    const afterEdit = () => {
        ws.edited = true;
        document.getElementById(host.textId).value = ws.text;
        el('undo').disabled = !ws.undo.length;
        host.onEdit(ws);
        ws.render();
    };

    ws.send = async (instr) => {
        const instruction = (instr || el('instr').value || '').trim();
        if (!instruction) return;
        if (!ws.docx) { bubble('This resume has no Word (.docx) file to edit - edit it in the Text tab instead.', 'warn'); return; }
        ws.restoreChat();
        const key = ws.chatKey;
        const history = chatMem.history(key);               // the conversation so far (before this message)
        const mine = escapeHtml(chatLabel(instruction));
        bubble(mine, 'me');
        chatMem.push(key, { role: 'user', text: chatLabel(instruction), html: mine, who: 'me' });
        el('instr').value = '';
        const btn = el('send');
        btn.disabled = true; btn.textContent = '...';
        const seq = ws.seq;
        try {
            const kw = (el('kw').innerText || '').replace(/^JD keywords in this resume:\s*/, '');
            const res = await fetch('/api/resume-editor/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ candidate_id: host.candId(), docx_base64: ws.docx, instruction, original_text: ws.original, jd_text: host.jd(),
                    history, keywords: kw }) });
            const d = await res.json().catch(() => ({}));
            if (seq !== ws.seq) return;                       // another resume was opened meanwhile
            if (!res.ok) { bubble(escapeHtml(d.error || 'Could not edit the resume.'), 'warn'); return; }
            if (d.changed) {
                ws.undo.push({ docx: ws.docx, text: ws.text });
                ws.docx = d.docx_base64;
                ws.text = d.text;
                afterEdit();
            }
            const list = (d.applied || []).map(a => `<li>${a.op === 'delete' ? 'Removed' : a.op === 'insert_after' ? 'Added' : 'Changed'}: ${escapeHtml((a.after || a.before || '').slice(0, 110))}</li>`).join('');
            const needs = (d.needs_info || []).length ? `<div>❓ ${d.needs_info.map(escapeHtml).join('<br>❓ ')}</div>` : '';
            const ruleCand = host.candId();
            const ruleId = d.save_rule ? await autoRemember(ruleCand, 'resume', d.save_rule) : null;
            const html = escapeHtml(d.reply || '') + (list ? `<ul style="margin:4px 0 0 16px; padding:0;">${list}</ul>` : '') + needs
                + chatSuggestionsHtml(d.suggestions, 'rv-sugg') + chatRuleHtml(d.save_rule, 'resume', ruleId, ruleCand);
            const who = d.changed || !(d.skipped || []).length ? 'ok' : 'warn';      // advice is not a warning
            bubble(html, who);
            chatMem.push(key, { role: 'assistant', html, who,
                text: [d.reply || '', ...(d.applied || []).map(a => 'Changed: ' + (a.after || a.before || '').slice(0, 120)),
                       ...(d.suggestions || []).map(s => 'Suggested: ' + s.label)].join(' | ') });
        } catch (err) {
            bubble(escapeHtml(err.message), 'warn');
        } finally { btn.disabled = false; btn.textContent = 'Send'; }
    };

    ws.wire = () => {
        if (!el('workspace')) return;
        document.querySelectorAll(`#${prefix}-workspace .rv-tab`).forEach(b => b.addEventListener('click', () => ws.setTab(b.getAttribute('data-tab'))));
        el('find').addEventListener('input', () => { clearTimeout(ws.findTimer); ws.findTimer = setTimeout(ws.find, 250); });
        el('find').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); } });
        el('find-next').addEventListener('click', () => findStep(1));
        el('find-prev').addEventListener('click', () => findStep(-1));
        el('show-changes').addEventListener('change', ws.markChanges);
        el('fullscreen').addEventListener('click', () => el('workspace').classList.toggle('rv-full'));
        el('kw').addEventListener('click', (e) => { const b = e.target.closest('.rv-kwbtn'); if (b) { ws.setTab('preview'); el('find').value = b.getAttribute('data-k'); ws.find(); } });
        el('preview').addEventListener('click', (e) => {
            if (e.target.closest('mark')) return;
            const p = e.target.closest('p') || e.target.closest('.rv-text > div > div');
            const t = p ? p.textContent.trim() : '';
            if (!t) return;
            el('instr').value = `In the line "${t.slice(0, 140)}${t.length > 140 ? '…' : ''}": `;
            el('instr').focus();
        });
        el('send').addEventListener('click', () => ws.send());
        el('instr').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ws.send(); } });
        document.querySelectorAll(`#${prefix}-workspace .rv-chip`).forEach(b => b.addEventListener('click', () => ws.send(b.getAttribute('data-instr'))));
        const rulesLink = el('rules');
        if (rulesLink && !isAdmin()) rulesLink.style.display = 'none';     // recruiters don't manage rules - the AI learns
        const showRules = () => {
            const cid = host.candId();
            if (rulesLink) rulesLink.textContent = `📌 Rules${cid && rulesCount(cid, 'resume') ? ` (${rulesCount(cid, 'resume')})` : ''}`;
        };
        rules.onChange.push(showRules);
        if (rulesLink) rulesLink.addEventListener('click', (e) => { e.preventDefault(); openRules(host.candId(), 'resume'); });
        ws.showRules = () => { const cid = host.candId(); if (cid && rules.candId !== cid) rulesLoad(cid); else showRules(); };
        el('undo').addEventListener('click', () => {
            const prev = ws.undo.pop();
            if (!prev) return;
            ws.docx = prev.docx;
            ws.text = prev.text;
            afterEdit();
            bubble('↶ Undone - back to the previous version.', 'ok');
        });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && el('workspace').classList.contains('rv-full')) el('workspace').classList.remove('rv-full'); });
    };
    return ws;
}

// The Optimize window's workspace. A chat edit counts as an unsaved optimized result of this job.
const rv = makeResumeWorkspace('rv', {
    memKey: () => 'rv:' + optKey(),
    candId: () => optPanel.candId,
    jd: () => document.getElementById('do-jd').value,
    textId: 'do-optimized',
    origId: 'do-original',
    onEdit: (ws) => {
        const $ = (id) => document.getElementById(id);
        optPanel.saved = null;
        const r = pdResume.result || {};
        pdResume.result = Object.assign({}, r, { optimized: true, updated_resume_text: ws.text, format_preserved: true, docx_base64: ws.docx });
        const c = optCache[optKey()];
        optCache[optKey()] = Object.assign(c || { result: pdResume.result, jd: $('do-jd').value }, { edited: ws.text, docx: ws.docx, chatEdited: true });
        $('btn-do-save').disabled = false;
        $('btn-do-download').style.display = '';
    },
});

// Save once per edited text: Download and Create Draft reuse the saved version unless the text changed.
async function optimizeEnsureSaved() {
    const $ = id => document.getElementById(id);
    const data = pdResume.result;
    if (!data || !(data.optimized || rv.edited)) throw new Error('Optimize the resume first (or edit it with the AI chat).');
    const edited = $('do-optimized').value;
    if (optPanel.saved && optPanel.savedText === edited) return optPanel.saved;
    // The Word file shown in the preview (with the chat's edits); text-box edits are applied onto it.
    const docxB64 = rv.docx || (data.format_preserved ? (data.docx_base64 || '') : '');
    const pdfSource = rv.origPdf || optPanel.pdfVersionId ? { candidateId: optPanel.candId, versionId: optPanel.pdfVersionId } : null;
    const d = await saveResumeVersion({ candidateId: optPanel.candId, jobId: optPanel.jobId, jdText: $('do-jd').value,
        aiText: rv.docx ? (rv.text || edited) : (data.updated_resume_text || ''),
        editedText: edited, docxB64, pdfSource, primarySkill: data.primary_skill || '' });
    optPanel.saved = d;
    optPanel.savedText = edited;
    if (/\.pdf$/i.test(d.filename)) optPanel.pdfVersionId = d.id;
    delete optCache[optKey()];      // saved: reopening this job now shows the saved version
    $('do-filename').innerHTML = `✓ Saved as <b>${escapeHtml(d.filename)}</b>` + (d.note ? ` <span style="color:#b45309;">${escapeHtml(d.note)}</span>` : '');
    return d;
}

async function optimizeDownload() {
    try {
        await rv.origPromise;
        if (rv.origPdf && optPanel.saved && !/\.pdf$/i.test(optPanel.saved.filename) &&
            optPanel.savedText === document.getElementById('do-optimized').value) {
            const res = await requestResumePdf('/api/resume-bot/download-pdf', { candidateId: optPanel.candId }, {
                review_version_id: optPanel.saved.id
            });
            saveResumeBlob(await res.blob(), optPanel.saved.filename.replace(/\.docx$/i, '.pdf'));
            return;
        }
        const d = await optimizeEnsureSaved();
        window.location.href = `/api/optimized-resumes/${d.id}/download`;
    } catch (err) { showToast(err.message, 'error', 6000); }
}

async function draftOptimizeSave() {
    const $ = id => document.getElementById(id);
    if (pdResume.result && pdResume.result.requirement_original && !rv.edited && $('do-optimized').value === rv.text) {
        // "Send resume as is": nothing to save - the draft attaches the consultant's original resume
        const email = doBox.visible() ? doBox.values() : null;
        pdResumeReset();
        $('modal-draft-optimize').style.display = 'none';
        if (email) pdBox.set(email, "Email from the Optimize window, with the consultant's original resume - check it, then Create Gmail Draft.");
        else pdBox.generate();
        showToast("The original resume will be attached to this draft.", 'success', 5000);
        return;
    }
    $('btn-do-save').disabled = true;
    try {
        const d = await optimizeEnsureSaved();
        pdResume.versionId = d.id;
        pdResume.filename = d.filename;
        pdResume.versionText = $('do-optimized').value;
        $('pd-resume-version').innerHTML = `Attaching: <b style="color:#059669;">${escapeHtml(d.filename)}</b> (tailored, saved) ` +
            `&middot; <a href="/api/optimized-resumes/${d.id}/download">view</a> &middot; <a href="#" id="pd-use-original">use original instead</a>` +
            (d.note ? `<div style="color:#b45309;">${escapeHtml(d.note)}</div>` : '');
        $('pd-use-original').addEventListener('click', (e) => { e.preventDefault(); pdResumeReset(); });
        $('modal-draft-optimize').style.display = 'none';
        if (doBox.visible()) {
            pdBox.set(doBox.values(), `Email from the Optimize window, written from ${d.filename} - check it, then Create Gmail Draft.`);
            showToast(`Saved ${d.filename} - it and this email will be used for the draft.`, 'success', 6000);
        } else {
            showToast(`Saved ${d.filename} - it will be attached to this draft. Writing the email from it...`, 'success', 6000);
            pdBox.generate();
        }
    } catch (err) {
        showToast(err.message, 'error', 6000);
        $('btn-do-save').disabled = false;
    }
}

// ---- Jobs tab: Optimize Resume opens the panel in place (no tab switch)
async function jobOptimizeOpen(jobId, candId, row) {
    const job = (state.jobs || []).find(j => j.id === jobId);
    if (!job) { showToast('Job not found - refresh the Jobs list.', 'error'); return; }
    if (!candId) { showToast('Please select a Target Candidate first', 'warning'); return; }
    const header = [job.title, job.company].filter(Boolean).join(' - ');
    const desc = (job.description || '').trim();
    // has_full_description: the list sent a summary only (company-site jobs) - the stored full text is fetched below
    let full = (job.full_description || '').trim() || (!job.has_full_description && (job.source === 'Manual Paste' || desc.length >= FULL_JD_MIN_CHARS) ? desc : '');
    const emailInput = row ? row.querySelector('.email-inline-input') : null;
    const restored = await openOptimizePanel({ mode: 'job', candId, jobId, emailInput, title: header,
        jdText: full, summary: [header, desc].filter(Boolean).join('\n\n') });
    if (restored || full) return;
    const $ = id => document.getElementById(id);
    const summary = [header + (job.location ? ` (${job.location})` : ''), desc].filter(Boolean).join('\n\n');
    $('do-jd').value = summary;
    let why = '';
    if (JD_AUTO_FETCH_RE.test(job.url || '')) {
        $('do-status').innerHTML = '<b>Reading the full job description from the posting...</b>';
        try {
            const seq = optPanel.runSeq;
            const r = await fetch(`/api/jobs/${job.id}/full-description`, { method: 'POST' });
            const d = await r.json().catch(() => ({}));
            if (seq !== optPanel.runSeq) return;       // another job was opened meanwhile
            if (r.ok && d.description) {
                job.full_description = d.description;
                if ($('do-jd').value === summary) $('do-jd').value = d.description;
                return draftOptimizeRun(true);
            }
            why = d.error || '';
        } catch (err) { why = 'The full description could not be read automatically.'; }
    }
    $('do-jd-wrap').open = true;
    $('do-original').value = '';
    $('do-status').innerHTML = `<span style="color:#b45309;">${why ? escapeHtml(why) + ' ' : ''}Only a short summary is saved for this job. ${job.url ? `<a href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer">Open the posting ↗</a>, copy` : 'Copy'} the full job description into the box above, then click Re-optimize.</span>`;
    $('btn-do-reoptimize').disabled = false;
}

// ---- Shared email component: "Email that will be sent" (checklist, To, Subject, Body, Ask AI, Undo,
// Rewrite). Used by the Optimize window ('do') and the Paste Requirement window ('pd'), so both behave the
// same. ctx() returns what the server needs: candidate_id, job_id or the pasted job fields, jd_text,
// resume_text (optimized text on screen) / optimized_resume_id, to_email.
function emailBox(prefix, ctx) {
    const $ = (id) => document.getElementById(id);
    const box = { undo: [], rendered: false, seq: 0 };
    const render = () => {
        if (box.rendered) return;
        box.rendered = true;
        $(`${prefix}-email-box`).innerHTML = `
            <div style="border:1px solid #e2e8f0; border-radius:10px; padding:12px 14px; background:#ffffff;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
                    <span style="font-size:0.85rem; font-weight:800; color:#0f172a;">✉️ Email that will be sent</span>
                    <div style="display:flex; gap:6px; align-items:center;">
                        <span id="${prefix}-email-note" style="font-size:0.75rem; color:#059669; font-weight:600;"></span>
                        <button type="button" class="btn btn-secondary btn-sm" id="btn-${prefix}-email-undo" disabled>↶ Undo</button>
                        <button type="button" class="btn btn-secondary btn-sm" id="btn-${prefix}-email-rewrite" title="Write the email again from the resume as it is now">↻ Rewrite email from the resume</button>
                    </div>
                </div>
                <div id="${prefix}-email-status" style="font-size:0.82rem; color:#1e3a8a; margin-bottom:6px;"></div>
                <div id="${prefix}-email-checklist" style="display:none; font-size:0.8rem; line-height:1.6; padding:8px 10px; border-radius:8px; background:#f8fafc; border:1px solid #e2e8f0; margin-bottom:8px;"></div>
                <div id="${prefix}-email-thinking" style="display:none; font-size:0.8rem; line-height:1.6; padding:8px 10px; border-radius:8px; background:#eef2ff; border:1px solid #c7d2fe; color:#1e1b4b; margin-bottom:8px;"></div>
                <div style="display:grid; grid-template-columns: 1fr 1.4fr; gap:8px; margin-bottom:8px;">
                    <div><div style="display:flex; justify-content:space-between; align-items:baseline; gap:6px;"><label style="font-size:0.75rem; font-weight:700; color:#475569;">To</label>
                        <button type="button" class="link-btn em-find-btn" id="btn-${prefix}-email-find" style="display:none; font-size:0.78rem; padding:0;" title="The hiring team at this company (Apollo). Searching is free; each new email is 1 credit.">🔍 Find recruiter (Apollo)</button></div>
                        <input id="${prefix}-email-to" class="form-control" style="font-size:0.85rem;" placeholder="recruiter@company.com"></div>
                    <div><label style="font-size:0.75rem; font-weight:700; color:#475569;">Subject</label><input id="${prefix}-email-subject" class="form-control" style="font-size:0.85rem; font-weight:600;"></div>
                </div>
                <div id="${prefix}-email-team" class="em-team" style="display:none;"></div>
                <textarea id="${prefix}-email-body" rows="12" class="form-control" style="font-size:0.84rem; line-height:1.55;"></textarea>
                <div id="${prefix}-email-chat" style="display:none; margin-top:8px; max-height:220px; overflow-y:auto; padding:8px; border:1px solid #e2e8f0; border-radius:8px; background:#f8fafc; font-size:0.8rem; flex-direction:column; gap:6px;"></div>
                <div style="display:flex; gap:8px; margin-top:8px;">
                    <input id="${prefix}-email-instr" class="form-control" placeholder="Ask or tell the AI, e.g. 'is this right for the JD?' or 'say we found it on LinkedIn'" style="flex:1; font-size:0.85rem;">
                    <button type="button" class="btn btn-primary btn-sm" id="btn-${prefix}-email-ai">Ask AI</button>
                    <button type="button" class="btn btn-secondary btn-sm" id="btn-${prefix}-email-review" title="The AI reviews this email for this job and suggests improvements - nothing is changed">💡 Review &amp; suggest</button>
                </div>
                <div style="font-size:0.75rem; color:#64748b; margin-top:6px;">The AI remembers this job's conversation and learns from your edits for this consultant<span${isAdmin() ? '' : ' style="display:none;"'}> - see <a href="#" id="${prefix}-email-rules" style="font-weight:700;">📌 Rules</a></span>.</div>
            </div>`;
        $(`btn-${prefix}-email-rewrite`).addEventListener('click', () => box.generate());
        $(`btn-${prefix}-email-find`).addEventListener('click', () => box.findTeam());
        $(`btn-${prefix}-email-ai`).addEventListener('click', () => box.ask());
        $(`btn-${prefix}-email-review`).addEventListener('click', () => box.ask(CHAT_REVIEW));
        $(`${prefix}-email-rules`).addEventListener('click', (e) => { e.preventDefault(); openRules(ctx().candidate_id, 'email'); });
        rules.onChange.push(() => {
            const cid = ctx().candidate_id, n = cid ? rulesCount(parseInt(cid), 'email') : 0;
            $(`${prefix}-email-rules`).textContent = `📌 Rules${n ? ` (${n})` : ''}`;
        });
        $(`${prefix}-email-instr`).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); box.ask(); } });
        $(`btn-${prefix}-email-undo`).addEventListener('click', () => {
            const prev = box.undo.pop();
            if (prev) { $(`${prefix}-email-subject`).value = prev.subject; $(`${prefix}-email-body`).value = prev.body; }
            $(`btn-${prefix}-email-undo`).disabled = !box.undo.length;
            $(`${prefix}-email-note`).textContent = prev ? '↶ Undone' : '';
        });
    };
    box.reset = () => { box.seq++; box.teamSeq = (box.teamSeq || 0) + 1; box.undo = []; box.chatKey = null; const el = $(`${prefix}-email-box`); if (el) el.style.display = 'none'; if (box.rendered) { $(`${prefix}-email-body`).value = ''; box.teamReady(); } };
    // "Find recruiter (Apollo)" next to To: the hiring team at the job's company, the same search as Super Apply.
    // Searching is free; saved people with a verified email fill To at no cost; a new email is 1 credit, asked first.
    box.teamReady = () => {
        if (!box.rendered) return;
        const team = $(`${prefix}-email-team`);
        team.style.display = 'none';
        team.innerHTML = '';
        $(`btn-${prefix}-email-find`).style.display = ctx().job_id ? '' : 'none';
    };
    const useEmail = (email, who) => {
        $(`${prefix}-email-to`).value = email;
        $(`${prefix}-email-note`).textContent = `To: ${who || email}`;
        $(`${prefix}-email-team`).querySelectorAll('.em-person').forEach(r => r.classList.toggle('picked', r.dataset.email === email));
    };
    box.findTeam = async () => {
        const jobId = ctx().job_id;
        if (!jobId) return;
        const team = $(`${prefix}-email-team`);
        const seq = box.teamSeq = (box.teamSeq || 0) + 1;
        team.style.display = '';
        team.innerHTML = '<div class="em-team-status">Looking up recruiters and HR at this company (free)…</div>';
        let d = {}, res = null;
        try {
            res = await fetch('/api/super-apply/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job_id: jobId }) });
            d = await res.json().catch(() => ({}));
        } catch (e) { d = { error: 'Could not reach Job Hunt. Try again.' }; }
        if (seq !== box.teamSeq) return;
        const close = '<button type="button" class="link-btn em-team-close">Close</button>';
        const company = d.company || '';
        if (!res || !res.ok) {
            const apollo = 'https://app.apollo.io/#/people?qKeywords=' + encodeURIComponent(company);
            const linkedin = 'https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent(`recruiter ${company}`);
            team.innerHTML = `<div class="em-team-status"><span class="sa-err">${escapeHtml(d.error || 'Apollo search failed.')}</span>${close}</div>`
                + (d.plan_blocked ? `<div class="em-team-status"><span>Find a recruiter yourself: <a href="${apollo}" target="_blank" rel="noopener">Search in Apollo ↗</a>
                    or <a href="${linkedin}" target="_blank" rel="noopener">Recruiters on LinkedIn ↗</a>, then paste their verified email in <b>To</b>.</span></div>` : '');
        } else if (!(d.people || []).length) {
            team.innerHTML = `<div class="em-team-status"><span>Apollo found no recruiters or HR at <b>${escapeHtml(company)}</b>. No credits used.</span>${close}</div>`;
        } else {
            team.innerHTML = `<div class="em-team-status"><span>${d.people.length} at <b>${escapeHtml(company)}</b> - recruiters first. Pick one for <b>To</b>.</span>${close}</div>`
                + d.people.map(p => `
                <div class="em-person" data-id="${escapeHtml(p.id)}" data-email="${escapeHtml(p.email || '')}">
                    <div class="em-p-main"><b>${escapeHtml(p.name)}</b> <span>${escapeHtml(p.title || '')}${p.location ? ' · ' + escapeHtml(p.location) : ''}</span>
                        ${p.linkedin_url ? `<a href="${escapeHtml(p.linkedin_url)}" target="_blank" rel="noopener">LinkedIn ↗</a>` : ''}</div>
                    <div class="em-p-act">${p.saved && p.verified && p.email
                        ? `<span class="em-mail">✓ ${escapeHtml(p.email)}</span><button type="button" class="btn btn-primary btn-sm em-use">Use</button>`
                        : p.saved ? '<span class="sa-warn">No verified email (checked before)</span>'
                        : p.has_email === false ? '<span class="cons-muted">no email in Apollo</span>'
                        : '<button type="button" class="btn btn-secondary btn-sm em-reveal">Get email · 1 credit</button>'}</div>
                </div>`).join('');
            team.querySelectorAll('.em-use').forEach(b => b.addEventListener('click', () => {
                const row = b.closest('.em-person');
                useEmail(row.dataset.email, row.querySelector('b').textContent);
            }));
            team.querySelectorAll('.em-reveal').forEach(b => b.addEventListener('click', () => box.reveal(b, jobId)));
        }
        team.querySelector('.em-team-close')?.addEventListener('click', () => { team.style.display = 'none'; });
    };
    box.reveal = async (btn, jobId) => {
        const row = btn.closest('.em-person');
        const name = row.querySelector('b').textContent;
        if (!confirm(`Get ${name}'s email from Apollo?\n\nThis uses 1 Apollo credit (none if Apollo can't match the person). Only a verified email is used.`)) return;
        btn.disabled = true;
        btn.textContent = 'Getting email…';
        const act = row.querySelector('.em-p-act');
        try {
            const res = await fetch('/api/super-apply/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ job_id: jobId, person_id: row.dataset.id }) });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) { act.innerHTML = `<span class="sa-err">${escapeHtml(d.error || 'Apollo error')}</span>`; return; }
            if (!d.verified) { act.innerHTML = `<span class="sa-warn">${escapeHtml(d.note || 'No verified email - nothing filled in.')}</span>`; return; }
            if (d.name) row.querySelector('b').textContent = d.name;
            row.dataset.email = d.email;
            act.innerHTML = `<span class="em-mail">✓ ${escapeHtml(d.email)}</span><button type="button" class="btn btn-primary btn-sm em-use">Use</button>`;
            act.querySelector('.em-use').addEventListener('click', () => useEmail(d.email, d.name || name));
            useEmail(d.email, d.name || name);
        } catch (e) {
            btn.disabled = false;
            btn.textContent = 'Get email · 1 credit';
        }
    };
    box.memKey = () => { const c = ctx(); return `em:${c.candidate_id}:${c.job_id || _hash(((c.job_title || '') + '|' + (c.jd_text || '').slice(0, 600)).trim())}`; };
    const chatLine = (m) => {
        const mine = m.role === 'user';
        return `<div style="align-self:${mine ? 'flex-end' : 'flex-start'}; max-width:92%; padding:6px 9px; border-radius:9px; line-height:1.45; ${mine ? 'background:#2563eb; color:#fff;' : 'background:#fff; border:1px solid #e2e8f0; color:#0f172a;'}">${m.html}</div>`;
    };
    box.showChat = () => {           // the conversation for this consultant + job
        if (!box.rendered) return;
        const key = box.memKey();
        box.chatKey = key;
        const msgs = chatMem.get(key);
        const log = $(`${prefix}-email-chat`);
        log.style.display = msgs.length ? 'flex' : 'none';
        log.innerHTML = msgs.map(chatLine).join('');
        log.querySelectorAll('.em-sugg').forEach(b => b.addEventListener('click', () => box.ask(b.dataset.instr)));
        log.querySelectorAll('.chat-save-rule').forEach(b => b.addEventListener('click', async () => {
            if (await saveRule(parseInt(ctx().candidate_id), b.dataset.kind, b.dataset.rule)) { b.disabled = true; b.textContent = '📌 Saved as a rule'; }
        }));
        log.scrollTop = log.scrollHeight;
        const cid = parseInt(ctx().candidate_id);
        if (cid && rules.candId !== cid) rulesLoad(cid);
    };
    box.visible = () => { const el = $(`${prefix}-email-box`); return !!el && el.style.display !== 'none' && !!(box.rendered && $(`${prefix}-email-body`).value.trim()); };
    box.values = () => ({ to: $(`${prefix}-email-to`).value.trim(), subject: $(`${prefix}-email-subject`).value.trim(), body: $(`${prefix}-email-body`).value.trim(),
        checklist: box.rendered ? $(`${prefix}-email-checklist`).innerHTML : '' });
    box.set = (v, note) => {      // an email carried over from another box (Optimize window -> Paste window)
        render();
        $(`${prefix}-email-box`).style.display = '';
        if ($(`${prefix}-email-body`).value && $(`${prefix}-email-body`).value !== v.body) { box.undo.push({ subject: $(`${prefix}-email-subject`).value, body: $(`${prefix}-email-body`).value }); $(`btn-${prefix}-email-undo`).disabled = false; }
        $(`${prefix}-email-to`).value = v.to || '';
        $(`btn-${prefix}-email-find`).style.display = ctx().job_id ? '' : 'none';
        $(`${prefix}-email-subject`).value = v.subject || '';
        $(`${prefix}-email-body`).value = v.body || '';
        $(`${prefix}-email-checklist`).innerHTML = v.checklist || '';
        $(`${prefix}-email-checklist`).style.display = v.checklist ? '' : 'none';
        $(`${prefix}-email-status`).innerHTML = escapeHtml(note || '');
        box.showChat();
    };
    box.generate = async () => {
        render();
        $(`${prefix}-email-box`).style.display = '';
        $(`${prefix}-email-status`).innerHTML = '<b>Thinking, writing and checking the email</b> - the job description, the resume that will be attached and the consultant\'s rules (about 15 seconds)...';
        $(`btn-${prefix}-email-rewrite`).disabled = true;
        const seq = ++box.seq;
        try {
            const res = await fetch('/api/outreach/application-preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ctx()) });
            const d = await res.json().catch(() => ({}));
            if (seq !== box.seq) return;           // reset / reopened / rewritten again meanwhile
            if (!res.ok) { $(`${prefix}-email-status`).innerHTML = `<span style="color:#b91c1c;">${escapeHtml(d.error || 'Could not write the email.')}</span>`; return; }
            if ($(`${prefix}-email-body`).value) { box.undo.push({ subject: $(`${prefix}-email-subject`).value, body: $(`${prefix}-email-body`).value }); $(`btn-${prefix}-email-undo`).disabled = false; }
            $(`${prefix}-email-to`).value = d.to || '';
            $(`${prefix}-email-subject`).value = d.subject || '';
            $(`${prefix}-email-body`).value = d.body || '';
            $(`btn-${prefix}-email-find`).style.display = ctx().job_id ? '' : 'none';
            const items = d.checklist || [];
            $(`${prefix}-email-checklist`).innerHTML = items.length ? '<b style="color:#334155;">What this job asks</b><br>' + items.map(i =>
                `<span style="color:${i.ok ? '#059669' : '#b45309'};">${i.ok ? '✓' : '⚠'} ${escapeHtml(i.text)}</span>`).join('<br>') : '';
            $(`${prefix}-email-checklist`).style.display = items.length ? '' : 'none';
            $(`${prefix}-email-status`).innerHTML = 'Check and edit the email - the draft gets exactly this email and the resume shown as attached.'
                + (d.fallback ? ' <span style="color:#b45309;">(Standard email used - the AI could not write one that only uses facts from the resume.)</span>' : '')
                + (!d.to && ctx().job_id ? ' <b style="color:#b45309;">No recruiter email yet - use 🔍 Find recruiter (Apollo) above To.</b>' : '');
            // what the AI thought about: the plan / check notes, and rules that repeat or contradict each other
            const notes = (d.notes || []).map(n => '• ' + escapeHtml(n));
            const clash = isAdmin() ? (d.rule_conflicts || []).map(n => '⚠ ' + escapeHtml(n) + ' - open 📌 Rules to clean them up') : [];
            const think = $(`${prefix}-email-thinking`);
            think.innerHTML = notes.length || clash.length ? `<b>🧠 What the AI did</b><br>${[...notes, ...clash].join('<br>')}` : '';
            think.style.display = think.innerHTML ? '' : 'none';
            $(`${prefix}-email-note`).textContent = '';
            box.showChat();
        } catch (err) {
            $(`${prefix}-email-status`).innerHTML = `<span style="color:#b91c1c;">${escapeHtml(err.message)}</span>`;
        } finally { $(`btn-${prefix}-email-rewrite`).disabled = false; }
    };
    box.ask = async (given) => {
        const instruction = (typeof given === 'string' && given) ? given : $(`${prefix}-email-instr`).value.trim();
        if (!instruction) return;
        const btn = $(`btn-${prefix}-email-ai`);
        btn.disabled = true; btn.textContent = 'Thinking...';
        const key = box.memKey();
        const history = chatMem.history(key);               // the conversation so far (before this message)
        chatMem.push(key, { role: 'user', text: chatLabel(instruction), html: escapeHtml(chatLabel(instruction)) });
        box.showChat();
        try {
            const cur = { subject: $(`${prefix}-email-subject`).value, body: $(`${prefix}-email-body`).value };
            const c = ctx();
            const res = await fetch('/api/ai/personalize-draft', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(Object.assign({}, c, { instruction, current_subject: cur.subject, current_body: cur.body, history })) });
            const d = await res.json().catch(() => ({}));
            if (!res.ok || !d.success) { showToast(d.error || 'The AI could not answer.', 'error'); return; }
            const extraQ = (d.needs_info || []).length ? `<div>❓ ${d.needs_info.map(escapeHtml).join('<br>❓ ')}</div>` : '';
            const ruleCand = parseInt(c.candidate_id);
            const ruleId = d.save_rule ? await autoRemember(ruleCand, 'email', d.save_rule) : null;
            chatMem.push(key, { role: 'assistant', html: escapeHtml(d.reply || '') + extraQ + chatSuggestionsHtml(d.suggestions, 'em-sugg') + chatRuleHtml(d.save_rule, 'email', ruleId, ruleCand),
                text: [d.reply || '', ...(d.changes || []).map(x => 'Changed: ' + x), ...(d.suggestions || []).map(s => 'Suggested: ' + s.label)].join(' | ') });
            box.showChat();
            if (d.applied) {
                box.undo.push(cur);
                $(`btn-${prefix}-email-undo`).disabled = false;
                $(`${prefix}-email-subject`).value = d.subject;
                $(`${prefix}-email-body`).value = d.body;
                $(`${prefix}-email-instr`).value = '';
                $(`${prefix}-email-note`).textContent = `✓ ${d.lines_changed} line${d.lines_changed === 1 ? '' : 's'} changed`;
            }
            const extra = (d.needs_info || []).length ? ' ❓ ' + d.needs_info.join(' ❓ ') : '';
            $(`${prefix}-email-status`).innerHTML = `<span style="color:${d.applied ? '#334155' : '#b45309'};">${escapeHtml((d.reply || '') + extra)}</span>`;
        } finally { btn.disabled = false; btn.textContent = 'Ask AI'; }
    };
    return box;
}

// The Optimize window's email (Jobs tab): written from the optimized resume on screen.
const doBox = emailBox('do', () => {
    const paste = optPanel.mode !== 'job';
    const v = (id) => (document.getElementById(id)?.value || '').trim();
    return { candidate_id: optPanel.candId, job_id: paste ? null : optPanel.jobId, jd_text: document.getElementById('do-jd').value,
        job_title: paste ? v('pd-title') : '', company: paste ? v('pd-company') : '',
        resume_text: document.getElementById('do-optimized').value, tailored: !!(pdResume.result && pdResume.result.optimized),
        to_email: paste ? v('pd-email') : (optPanel.emailInput ? optPanel.emailInput.value : '').trim() };
});
const doEmailGenerate = () => (window.IS_INDIVIDUAL ? null : doBox.generate());   // Individual plan: no Gmail email

// ---- Paste Requirement window: AI reading, match %, "already applied", and the same email component
const pdState = { readTimer: null, read: null, lastRaw: '' };
const pdVal = (id) => (document.getElementById(id)?.value || '').trim();
const pdBox = emailBox('pd', () => ({ candidate_id: parseInt(pdVal('pd-consultant-select')) || null, job_title: pdVal('pd-title'), company: pdVal('pd-company'),
    jd_text: pdVal('pd-raw-text'), to_email: pdVal('pd-email'), optimized_resume_id: pdResume.versionId || null, resume_text: pdResume.versionText || '',
    tailored: !!pdResume.versionId }));

function pdInfo() {
    const el = document.getElementById('pd-ai-info');
    const r = pdState.read;
    if (!el) return;
    if (!r) { el.style.display = 'none'; el.innerHTML = ''; return; }
    const bits = [r.title, r.company, r.location, r.employment_type, r.rate].filter(Boolean).map(escapeHtml).join(' · ');
    const skills = (r.skills || []).length ? `<div style="color:#475569;">Skills: ${r.skills.map(escapeHtml).join(', ')}</div>` : '';
    const m = pdState.match;
    const match = !m ? '' : m.loading ? '<div style="color:#1e3a8a;">Checking the match for this consultant...</div>'
        : m.error ? `<div style="color:#b45309;">Match check unavailable: ${escapeHtml(m.error)}</div>`
        : `<div id="pd-match" style="font-weight:700; color:${m.match >= 60 ? '#059669' : '#b45309'};">Match for this consultant: ${m.match ?? '?'}%`
          + (m.match != null && m.match < 60 ? ' - weak match, consider another consultant' : '') + `</div>`;
    const dups = (pdState.dups || []).length ? `<div id="pd-dups" style="color:#b45309;">⚠ Already in the tracker: ${pdState.dups.map(d =>
        `${escapeHtml(d.title || '')}${d.company ? ' - ' + escapeHtml(d.company) : ''} (${escapeHtml(d.status)}, ${escapeHtml(d.when)}, ${escapeHtml(d.why)})`).join('; ')}</div>` : '';
    el.innerHTML = `<div><b>${r.ai ? '✨ AI read:' : 'Read:'}</b> ${bits || '(no details found)'}</div>${skills}${match}${dups}`;
    el.style.display = '';
}

async function pdRead() {
    const raw = pdVal('pd-raw-text');
    if (raw.length < 80 || raw === pdState.lastRaw) return;
    pdState.lastRaw = raw;
    try {
        const res = await fetch('/api/outreach/read-requirement', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ raw_text: raw, candidate_id: parseInt(pdVal('pd-consultant-select')) || null }) });
        const r = await res.json().catch(() => ({}));
        if (!res.ok || raw !== pdVal('pd-raw-text')) return;
        pdState.read = r;
        pdState.dups = r.duplicates || [];
        const fill = (id, v) => { const el = document.getElementById(id); if (el && v && !el.value.trim()) el.value = v; };   // never overwrite what was typed
        fill('pd-title', r.title); fill('pd-company', r.company); fill('pd-email', r.recruiter_email); fill('pd-rate', r.rate);
        pdInfo();
        pdMatch();
        pdBox.generate();
    } catch (err) { /* reading is a convenience - the form still works by hand */ }
}

async function pdMatch() {
    const cid = parseInt(pdVal('pd-consultant-select'));
    const jd = pdVal('pd-raw-text');
    if (!cid || jd.length < 80 || !pdState.read) return;
    pdState.match = { loading: true };
    pdInfo();
    try {
        const res = await fetch('/api/outreach/match-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ candidate_id: cid, jd_text: jd }) });
        const d = await res.json().catch(() => ({}));
        if (cid !== parseInt(pdVal('pd-consultant-select'))) return;
        pdState.match = res.ok ? d : { error: d.error || 'unknown' };
    } catch (err) { pdState.match = { error: err.message }; }
    pdInfo();
}

async function pdConsultantChanged() {
    if (!pdState.read) return;
    const cid = parseInt(pdVal('pd-consultant-select'));
    try {
        const res = await fetch('/api/outreach/read-requirement', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ duplicates_only: true, candidate_id: cid, title: pdVal('pd-title'), company: pdVal('pd-company'), recruiter_email: pdVal('pd-email') }) });
        pdState.dups = (await res.json().catch(() => ({}))).duplicates || [];
    } catch (err) { pdState.dups = []; }
    pdInfo();
    pdMatch();
    pdBox.generate();
}

function pdResetAi() {
    clearTimeout(pdState.readTimer);
    Object.assign(pdState, { read: null, lastRaw: '', match: null, dups: [] });
    pdInfo();
    pdBox.reset();
}

async function jobOptimizeSaveAndDraft() {
    const $ = id => document.getElementById(id);
    const to = $('do-email-to').value.trim();
    const subject = $('do-email-subject').value.trim();
    const body = $('do-email-body').value.trim();
    if (!doBox.visible() || !body) { showToast('Wait for the email to be written (below the resumes), then save.', 'warning'); return; }
    if (!to || !to.includes('@')) { showToast('Add the recipient email (To) in the email section first.', 'warning'); $('do-email-to').focus(); return; }
    if (/\[please (fill|add|confirm):/i.test(body) && !confirm('The email still has [please fill / add / confirm] parts. Create the draft anyway and fill them in Gmail?')) return;
    $('btn-do-save').disabled = true;
    try {
        const req = optPanel.requirement;
        // the original resume ("Send resume as is" / a requirement that needed no changes) is attached as it is
        const unchanged = pdResume.result && pdResume.result.requirement_original && !rv.edited && $('do-optimized').value === rv.text;
        const d = unchanged ? { id: null } : await optimizeEnsureSaved();
        $('modal-draft-optimize').style.display = 'none';
        await createJobDraft(optPanel.jobId, optPanel.candId, to, null, d.id, { subject, body, requirementId: req ? req.id : null });
        if (req) optPanel.requirement = null;
    } catch (err) {
        showToast(err.message, 'error', 6000);
    } finally { $('btn-do-save').disabled = false; }
}

// ---- Jobs tab: "Applied" column (per job)
async function setJobApplyStatus(jobId, status, selectEl, candidateId = null) {
    const res = await fetch(`/api/jobs/${jobId}/apply-status`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, candidate_id: candidateId }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || 'Could not save the status.', 'error'); return; }
    const job = (state.jobs || []).find(j => j.id === jobId);
    if (job) job.apply_status = status;
    if (selectEl) selectEl.style.background = status ? '#ecfdf5' : '#fff';
    showToast(`Marked: ${d.label}`, 'success', 2500);
}


// =========================================================================
// Applications & Inbox: one window, three tabs - Applications (application_tracker.py), New requirements
// (inbox_requirements.py), Recruiter replies (reply_inbox.py). Each tab is a short list on the left and the
// details + the one next step on the right; one consultant picker and one "Check Gmail now" for all three.
// =========================================================================
const trk = { candId: '', statuses: [], methods: [], rows: [], wired: false, pane: 'apps', current: null };

function openTracker(candId, pane, focusAppId) {
    const $ = id => document.getElementById(id);
    aiWire();
    const sel = $('trk-consultant');
    sel.innerHTML = '<option value="">All my consultants</option>' + (state.consultants || [])
        .map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    sel.value = candId ? String(candId) : '';
    trk.candId = sel.value;
    $('trk-add').style.display = 'none';
    aiMsg('');
    $('modal-tracker').style.display = 'flex';
    aiShow(window.IS_INDIVIDUAL ? 'apps' : (pane || 'apps'), focusAppId);
    if (!window.IS_INDIVIDUAL) aiCounts();    // Individual plan: no Gmail requirements / replies
}
function openReplies(candId, focusAppId) { openTracker(candId, 'replies', focusAppId); }
function openRequirements(candId) { openTracker(candId, 'reqs'); }

function aiWire() {
    if (trk.wired) return;
    trk.wired = true;
    const $ = id => document.getElementById(id);
    $('btn-close-tracker').addEventListener('click', () => { $('modal-tracker').style.display = 'none'; clearTimeout(rq.poll); });
    document.querySelectorAll('.ai-tab').forEach(b => b.addEventListener('click', () => aiShow(b.dataset.pane)));
    $('trk-consultant').addEventListener('change', () => { trk.candId = $('trk-consultant').value; aiShow(trk.pane); aiCounts(); });
    $('ai-check').addEventListener('click', aiCheck);
    // Applications
    ['trk-status', 'trk-due'].forEach(id => $(id).addEventListener('change', appLoad));
    $('trk-search').addEventListener('input', appRender);
    $('trk-add-btn').addEventListener('click', () => {
        if (!trk.candId) { aiMsg('Choose a consultant first (top left), then add the application.', 'warn'); return; }
        $('trk-add').style.display = '';
        $('trk-a-title').focus();
    });
    $('trk-a-cancel').addEventListener('click', () => { $('trk-add').style.display = 'none'; });
    $('trk-a-save').addEventListener('click', appAddSave);
    $('trk-list').addEventListener('click', (e) => { const it = e.target.closest('.trk-item'); if (it) appOpen(parseInt(it.dataset.appId)); });
    // Requirements
    $('rq-status').addEventListener('change', rqLoad);
    $('rq-list').addEventListener('click', (e) => { const it = e.target.closest('.rq-item'); if (it) rqOpen(parseInt(it.dataset.id)); });
    // Replies
    $('rp-open').addEventListener('change', rpLoad);
    $('rp-mode').addEventListener('change', async () => {
        const res = await fetch('/api/me/auto-reply-mode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: $('rp-mode').value }) });
        const d = await res.json().catch(() => ({}));
        showToast(res.ok ? 'Auto-reply setting saved' : (d.error || 'Could not save'), res.ok ? 'success' : 'error');
    });
    $('rp-list').addEventListener('click', (e) => { const it = e.target.closest('.rp-item'); if (it) rpOpen(parseInt(it.getAttribute('data-id'))); });
}

function aiShow(pane, focusAppId) {
    trk.pane = pane;
    document.querySelectorAll('.ai-tab').forEach(b => b.classList.toggle('active', b.dataset.pane === pane));
    ['apps', 'reqs', 'replies'].forEach(p => { document.getElementById(`ai-pane-${p}`).style.display = p === pane ? '' : 'none'; });
    if (pane === 'apps') appLoad();
    if (pane === 'reqs') rqLoad();
    if (pane === 'replies') {
        rp.focusApp = focusAppId || null;
        if (focusAppId) document.getElementById('rp-open').checked = false;
        document.getElementById('rp-detail').innerHTML = '<div class="ai-empty">Pick a reply on the left.</div>';
        rpLoad();
    }
}

function aiMsg(text, kind) {
    const colors = { ok: '#059669', warn: '#b45309', err: '#b91c1c' };
    document.getElementById('ai-msg').innerHTML = text ? `<span style="color:${colors[kind] || '#475569'};">${escapeHtml(text)}</span>` : '';
}
const trkMsg = aiMsg, rpMsg = aiMsg;

function aiBadge(id, n, hot) {
    const el = document.getElementById(id);
    el.textContent = n ? String(n) : '';
    el.classList.toggle('hot', !!(hot && n));
}

// The tab badges: applications total, requirements waiting for review, replies not answered yet.
async function aiCounts() {
    const cid = trk.candId;
    const [rq_, rp_] = await Promise.all([
        fetch('/api/requirements' + (cid ? `?candidate_id=${cid}` : '')).then(r => r.json()).catch(() => ({})),
        fetch('/api/replies?open=1' + (cid ? `&candidate_id=${cid}` : '')).then(r => r.json()).catch(() => ({}))]);
    aiBadge('ai-count-reqs', (rq_.requirements || []).filter(r => r.status === 'review').length, true);
    aiBadge('ai-count-replies', (rp_.replies || []).filter(r => !r.handled).length, true);
}

// One button for all three tabs: new recruiter replies + new requirement emails.
async function aiCheck() {
    const btn = document.getElementById('ai-check');
    const cid = trk.candId;
    btn.disabled = true;
    aiMsg('Reading new mail from Gmail (nothing is marked read or changed)...', '');
    try {
        const r1 = cid
            ? await fetch('/api/applications/check-replies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ candidate_id: parseInt(cid) }) })
            : await fetch('/api/replies/check-all', { method: 'POST' });
        const d1 = await r1.json().catch(() => ({}));
        const r2 = await fetch('/api/requirements/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cid ? { candidate_id: parseInt(cid) } : {}) });
        const d2 = await r2.json().catch(() => ({}));
        const parts = [];
        parts.push(r1.ok ? `${d1.new_replies || 0} new recruiter repl${d1.new_replies === 1 ? 'y' : 'ies'}` : (d1.error || 'Replies could not be checked'));
        parts.push(r2.ok ? (d2.started ? 'new requirement emails are being read - results appear under "New requirements" (about a minute each)' : (d2.message || 'requirements checked'))
                         : (d2.error || 'Requirements could not be checked'));
        if ((d1.errors || []).length) parts.push('Problems: ' + d1.errors.join('; '));
        aiMsg(parts.join(' · ') + '.', r1.ok && r2.ok ? 'ok' : 'warn');
        aiShow(trk.pane);
        aiCounts();
        if (r2.ok && d2.started) setTimeout(() => { if (trk.pane === 'reqs') rqLoad(); aiCounts(); }, 20000);
    } finally { btn.disabled = false; }
}

// ---------------------------------------------------------------- Applications

async function appLoad() {
    const $ = id => document.getElementById(id);
    const params = new URLSearchParams();
    if (trk.candId) params.set('candidate_id', trk.candId);
    if ($('trk-status').value) params.set('status', $('trk-status').value);
    if ($('trk-due').checked) params.set('due', '1');
    $('trk-export').href = '/api/applications/export-xlsx' + (trk.candId ? `?candidate_id=${trk.candId}` : '');
    const res = await fetch('/api/applications?' + params.toString());
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { aiMsg(d.error || 'Could not load applications.', 'err'); return; }
    trk.rows = d.applications;
    if (!trk.statuses.length) {
        trk.statuses = d.statuses;
        trk.methods = d.methods;
        $('trk-status').innerHTML = '<option value="">All statuses</option><option value="open">Open (in progress)</option>' +
            d.statuses.map(s => `<option value="${s.value}">${escapeHtml(s.label)}</option>`).join('');
        $('trk-a-status').innerHTML = d.statuses.map(s => `<option value="${s.value}" ${s.value === 'Applied' ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('');
        $('trk-a-method').innerHTML = d.methods.map(m => `<option value="${m.value}">${escapeHtml(m.value ? m.label : 'How applied?')}</option>`).join('');
    }
    const s = d.summary;
    const chip = (label, n, color) => `<span class="ai-pill" style="background:${color};">${label}: ${n}</span>`;
    $('trk-summary').innerHTML = chip('Applied this week', s.applied_this_week, '#eff6ff') + chip('Responses', s.responded, '#ecfdf5') +
        chip('Interviews', s.interviews, '#f5f3ff') + chip('Placed', s.placed, '#dcfce7') +
        (s.follow_ups_due ? chip('Follow-ups due', s.follow_ups_due, '#fef3c7') : '');
    aiBadge('ai-count-apps', s.total, false);
    appRender();
    if (trk.current && trk.rows.some(r => r.id === trk.current)) appOpen(trk.current);
}

const TRK_STATUS_COLORS = { Drafted: '#e0f2fe', Applied: '#eff6ff', Responded: '#ecfdf5', Screening: '#ecfdf5', Submitted: '#f5f3ff', Interviewing: '#ede9fe',
                            Offer: '#dcfce7', Hired: '#bbf7d0', Rejected: '#fee2e2', 'No response': '#f1f5f9', 'On hold': '#fef3c7', Withdrawn: '#f1f5f9', Saved: '#f1f5f9' };

// What the recruiter should do next for this application - one line, worked out from what is on file.
function appNextStep(r) {
    const today = new Date().toISOString().slice(0, 10);
    if (r.replies_open) return { text: 'Answer the recruiter\'s reply', warn: true, action: 'reply' };
    if (r.follow_up_due) return { text: 'Follow up today', warn: true };
    if (r.interview_at && r.interview_at.slice(0, 10) >= today) return { text: `Interview ${r.interview_at.slice(0, 10)}`, warn: false };
    switch (r.stage) {
        case 'Saved': return { text: 'Apply or create a draft', warn: false };
        case 'Drafted': return { text: 'Open Gmail Drafts and press Send', warn: false };
        case 'Applied': return { text: r.follow_up_date ? `Follow up on ${r.follow_up_date}` : 'Waiting for a reply', warn: false };
        case 'Responded': case 'Screening': return { text: 'Keep in touch with the recruiter', warn: false };
        case 'Submitted': return { text: 'Waiting for client feedback', warn: false };
        case 'Interviewing': return { text: 'Interview in progress', warn: false };
        case 'Offer': return { text: 'Close the offer', warn: false };
        default: return { text: '', warn: false };
    }
}

function appRender() {
    const list = document.getElementById('trk-list');
    const q = (document.getElementById('trk-search').value || '').trim().toLowerCase();
    const rows = trk.rows.filter(r => !q || `${r.job_title} ${r.job_company} ${r.candidate_name}`.toLowerCase().includes(q));
    if (!rows.length) {
        list.innerHTML = `<div class="ai-empty">${trk.rows.length ? 'Nothing matches the search.' : 'No applications yet. Drafts, the Jobs "Applied" column and "+ Add application" all appear here.'}</div>`;
        return;
    }
    list.innerHTML = rows.map(r => {
        const next = appNextStep(r);
        return `<div class="ai-item trk-item ${trk.current === r.id ? 'sel' : ''}" data-app-id="${r.id}">
            <div class="ai-item-top"><span class="ai-item-title">${escapeHtml(r.job_title || '')}</span>
                <span class="ai-date">${escapeHtml((r.applied_date || r.drafted_at || '').slice(0, 10))}</span></div>
            <div class="ai-item-sub">${escapeHtml(r.job_company || '')}${!trk.candId && r.candidate_name ? ' · ' + escapeHtml(r.candidate_name) : ''}</div>
            <div style="margin-top:4px;"><span class="ai-pill" style="background:${TRK_STATUS_COLORS[r.stage] || '#f1f5f9'};">${escapeHtml(r.status_label || r.stage || '')}</span>
                ${next.text ? `<span class="ai-next ${next.warn ? 'warn' : ''}">→ ${escapeHtml(next.text)}</span>` : ''}
                ${r.reply_count ? `<span class="ai-pill" style="margin-left:4px; ${r.replies_open ? 'background:#fef3c7;' : ''}">💬 ${r.reply_count}</span>` : ''}</div>
        </div>`;
    }).join('');
}

async function appOpen(id) {
    const r = trk.rows.find(x => x.id === id);
    if (!r) return;
    trk.current = id;
    document.querySelectorAll('.trk-item').forEach(el => el.classList.toggle('sel', parseInt(el.dataset.appId) === id));
    const next = appNextStep(r);
    const opt = (list, cur) => list.map(o => `<option value="${o.value}" ${o.value === (cur || '') ? 'selected' : ''}>${escapeHtml(o.value ? o.label : '-')}</option>`).join('');
    const detail = document.getElementById('trk-detail');
    detail.innerHTML = `
        <div style="font-weight:800; font-size:1rem; color:#0f172a;">${escapeHtml(r.job_title || '')}</div>
        <div style="font-size:0.85rem; color:#475569;">${escapeHtml(r.job_company || '')}${r.job_location ? ' · ' + escapeHtml(r.job_location) : ''} · ${escapeHtml(r.candidate_name || '')}
            ${r.job_url ? ` · <a href="${escapeHtml(r.job_url)}" target="_blank" rel="noopener noreferrer">posting ↗</a>` : ''}</div>
        ${next.text ? `<div class="ai-step ${next.warn ? 'warn' : ''}" style="margin-top:12px;"><span><b>Next step:</b> ${escapeHtml(next.text)}</span>
            ${next.action === 'reply' ? '<button type="button" class="btn btn-primary btn-sm" id="trk-go-reply">Answer now</button>' : ''}</div>` : ''}
        <div class="ai-h">Details</div>
        <div class="ai-grid" data-app-id="${r.id}">
            <div><label>Status</label><select class="form-control trk-f" data-f="status">${opt(trk.statuses, r.stage)}</select></div>
            <div><label>How applied</label><select class="form-control trk-f" data-f="apply_method">${opt(trk.methods, r.apply_method)}</select></div>
            <div><label>Recruiter email</label><input class="form-control trk-f" data-f="recruiter_email" value="${escapeHtml(r.recruiter_email || '')}" placeholder="email"></div>
            <div><label>Rate</label><input class="form-control trk-f" data-f="rate" value="${escapeHtml(r.rate || '')}" placeholder="e.g. $70/hr"></div>
            <div><label>Follow-up date</label><input type="date" class="form-control trk-f" data-f="follow_up_date" value="${escapeHtml(r.follow_up_date || '')}"></div>
            <div><label>Interview date / round</label><div style="display:flex; gap:6px;"><input type="date" class="form-control trk-f" data-f="interview_at" value="${escapeHtml((r.interview_at || '').slice(0, 10))}">
                <input class="form-control trk-f" data-f="interview_round" value="${escapeHtml(r.interview_round || '')}" placeholder="round" style="max-width:90px;"></div></div>
        </div>
        <div style="margin-top:8px;"><label style="font-size:0.75rem; font-weight:600; color:#475569; text-transform:none;">Notes</label>
            <textarea class="form-control trk-f" data-f="notes" rows="2" style="font-size:0.82rem;">${escapeHtml(r.notes || '')}</textarea></div>
        <div style="font-size:0.82rem; color:#334155; margin-top:10px;">
            <b>Resume sent:</b> ${r.resume_filename ? `<a href="/api/optimized-resumes/${r.resume_version_id}/download">${escapeHtml(r.resume_filename)}</a>` : '<span style="color:#64748b;">original resume</span>'}
            &nbsp;·&nbsp; <b>Applied / drafted:</b> ${escapeHtml((r.applied_date || r.drafted_at || '-').slice(0, 10))}
            ${r.last_reply_at ? ` &nbsp;·&nbsp; <b style="color:#059669;">Last reply:</b> ${escapeHtml(r.last_reply_at.slice(0, 10))}` : ''}</div>
        <div class="ai-h">Emails ${r.reply_count ? `(${r.reply_count})` : ''}</div>
        <div id="trk-emails" style="font-size:0.82rem; color:#64748b;">${r.reply_count ? 'Loading...' : 'No recruiter reply yet. "Check Gmail now" reads new replies.'}</div>
        <div class="ai-h">History</div>
        <div id="trk-history" style="font-size:0.8rem; color:#334155;">Loading...</div>`;
    detail.querySelectorAll('.trk-f').forEach(el => el.addEventListener('change', () => appSave(el)));
    const go = document.getElementById('trk-go-reply');
    if (go) go.addEventListener('click', () => openReplies(r.candidate_id, r.id));
    fetch(`/api/applications/${id}/events`).then(x => x.json()).then(d => {
        if (trk.current !== id) return;
        document.getElementById('trk-history').innerHTML = (d.events || []).map(e =>
            `<div>${escapeHtml(e.created_at)} · <b>${escapeHtml(e.who)}</b> · ${escapeHtml(e.detail || e.kind)}</div>`).join('') || 'No history yet.';
    }).catch(() => {});
    if (r.reply_count) {
        const d = await fetch(`/api/replies?candidate_id=${r.candidate_id}`).then(x => x.json()).catch(() => ({}));
        if (trk.current !== id) return;
        const mine = (d.replies || []).filter(x => x.application_id === id)   // real replies first, out-of-office last
            .sort((x, y) => (x.category === 'auto_reply') - (y.category === 'auto_reply'));
        document.getElementById('trk-emails').innerHTML = mine.map(x => `
            <div class="trk-email" data-id="${x.id}" style="border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px; margin-bottom:6px; cursor:pointer;">
                <div style="display:flex; justify-content:space-between; gap:8px;"><b style="color:#0f172a;">${escapeHtml(x.from_name || x.from_email)}</b><span class="ai-date">${escapeHtml((x.received_at || '').slice(0, 16))}</span></div>
                <div style="color:#334155;">${escapeHtml(x.subject || '')}</div>
                <span class="ai-pill" style="background:${RP_CAT_COLORS[x.category] || '#f1f5f9'}; margin-top:3px;">${escapeHtml(x.category_label)}</span>
                ${x.handled ? '<span style="font-size:0.72rem; color:#059669; font-weight:700; margin-left:4px;">✓ handled</span>' : '<span style="font-size:0.72rem; color:#b45309; font-weight:700; margin-left:4px;">needs an answer</span>'}
            </div>`).join('') || 'No recruiter reply yet.';
        document.querySelectorAll('.trk-email').forEach(el => el.addEventListener('click', () => {
            aiShow('replies'); rpOpen(parseInt(el.dataset.id));
        }));
    }
}

async function appSave(el) {
    const id = parseInt(el.closest('[data-app-id]') ? el.closest('[data-app-id]').dataset.appId : trk.current) || trk.current;
    const res = await fetch(`/api/applications/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [el.getAttribute('data-f')]: el.value }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || 'Could not save.', 'error'); return; }
    const i = trk.rows.findIndex(r => r.id === id);
    if (i >= 0) trk.rows[i] = d.application;
    appRender();
    if (el.getAttribute('data-f') === 'status' || el.getAttribute('data-f') === 'follow_up_date' || el.getAttribute('data-f') === 'interview_at') appOpen(id);
    showToast('Saved', 'success', 1500);
}

async function appAddSave() {
    const v = id => document.getElementById(id).value.trim();
    const res = await fetch('/api/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidate_id: parseInt(trk.candId), job_title: v('trk-a-title'), company: v('trk-a-company'),
            job_url: v('trk-a-url'), recruiter_email: v('trk-a-email'), status: v('trk-a-status'), apply_method: v('trk-a-method') }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { aiMsg(d.error || 'Could not add.', 'err'); return; }
    ['trk-a-title', 'trk-a-company', 'trk-a-url', 'trk-a-email'].forEach(id => { document.getElementById(id).value = ''; });
    document.getElementById('trk-add').style.display = 'none';
    aiMsg('Application added.', 'ok');
    if (d.application && d.application.id) trk.current = d.application.id;
    appLoad();
}

// ---------------------------------------------------------------- Recruiter replies
const rp = { wired: true, rows: [], current: null, focusApp: null };
const RP_CAT_COLORS = { interview: '#dcfce7', question: '#e0f2fe', needs_resume: '#ede9fe', rejection: '#fee2e2', auto_reply: '#f1f5f9', other: '#f1f5f9' };

async function rpLoad() {
    const $ = id => document.getElementById(id);
    const p = new URLSearchParams();
    if (trk.candId) p.set('candidate_id', trk.candId);
    if ($('rp-open').checked) p.set('open', '1');
    const res = await fetch('/api/replies?' + p.toString());
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { aiMsg(d.error || 'Could not load replies.', 'err'); return; }
    rp.rows = d.replies || [];
    if (!$('rp-mode').options.length) {   // filled once: a list refresh never overwrites the choice being saved
        $('rp-mode').innerHTML = Object.entries(d.modes || {}).map(([k, v]) => `<option value="${k}" ${k === d.mode ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('');
    }
    if ($('rp-open').checked) aiBadge('ai-count-replies', rp.rows.filter(r => !r.handled).length, true);
    const rows = rp.focusApp ? [...rp.rows.filter(r => r.application_id === rp.focusApp), ...rp.rows.filter(r => r.application_id !== rp.focusApp)] : rp.rows;
    $('rp-list').innerHTML = rows.length ? rows.map(r => `
        <div class="ai-item rp-item ${rp.current && rp.current.id === r.id ? 'sel' : ''}" data-id="${r.id}" style="${r.handled ? 'opacity:0.65;' : ''}">
            <div class="ai-item-top"><span class="ai-item-title">${escapeHtml(r.from_name || r.from_email)}</span>
                <span class="ai-date">${escapeHtml((r.received_at || '').slice(0, 16))}</span></div>
            <div class="ai-item-sub" style="color:#334155;">${escapeHtml(r.subject || '')}</div>
            <div class="ai-item-sub">${escapeHtml(r.candidate_name || '')} · ${escapeHtml(r.job_title || '')}</div>
            <div style="margin-top:4px;"><span class="ai-pill" style="background:${RP_CAT_COLORS[r.category] || '#f1f5f9'};">${escapeHtml(r.category_label)}</span>
            ${r.sent_at ? '<span style="font-size:0.7rem; color:#059669; font-weight:700; margin-left:4px;">✓ answered automatically</span>' : r.gmail_draft_at ? '<span style="font-size:0.7rem; color:#059669; font-weight:700; margin-left:4px;">✓ draft in Gmail</span>' : r.has_draft ? '<span style="font-size:0.7rem; color:#2563eb; font-weight:700; margin-left:4px;">✎ reply ready</span>' : ''}</div>
        </div>`).join('') : '<div class="ai-empty">No replies to answer. "Check Gmail now" reads new ones - or turn off "Only not answered" to see all.</div>';
    if (rp.focusApp) {   // from an application: open that application's real reply (not an out-of-office)
        const mine = rows.filter(r => r.application_id === rp.focusApp);
        const pick = mine.find(r => r.category !== 'auto_reply' && !r.handled) || mine.find(r => r.category !== 'auto_reply') || mine[0];
        rp.focusApp = null;
        if (pick) rpOpen(pick.id);
    }
}

async function rpOpen(id) {
    const res = await fetch(`/api/replies/${id}`);
    const r = await res.json().catch(() => ({}));
    if (!res.ok) { aiMsg(r.error || 'Could not open the reply.', 'err'); return; }
    rp.current = r;
    rp.undo = [];
    document.querySelectorAll('.rp-item').forEach(el => el.classList.toggle('sel', parseInt(el.getAttribute('data-id')) === id));
    const chip = (t) => `<button type="button" class="btn-prompt-chip rp-chip">${escapeHtml(t)}</button>`;
    const done = r.sent_at ? `Sent automatically ${escapeHtml(String(r.sent_at).slice(0, 16))}` : r.gmail_draft_at ? `Saved as a Gmail draft ${escapeHtml(String(r.gmail_draft_at).slice(0, 16))} - open Gmail and press Send` : '';
    document.getElementById('rp-detail').innerHTML = `
        <div style="display:flex; justify-content:space-between; gap:10px; align-items:flex-start;">
            <div><div style="font-weight:800; color:#0f172a;">${escapeHtml(r.subject || '')}</div>
                <div style="font-size:0.8rem; color:#475569;">From ${escapeHtml(r.from_name ? `${r.from_name} <${r.from_email}>` : r.from_email)} · ${escapeHtml(r.received_at || '')}</div>
                <div style="font-size:0.8rem; color:#475569;">${escapeHtml(r.candidate_name || '')} → ${escapeHtml(r.job_title || '')} (${escapeHtml(r.job_company || '')})</div></div>
            <span class="ai-pill" style="background:${RP_CAT_COLORS[r.category] || '#f1f5f9'};" title="${escapeHtml(r.category_reason || '')}">${escapeHtml(r.category_label)}</span>
        </div>
        <div class="ai-step ${done ? '' : 'warn'}" style="margin-top:10px;"><span><b>${done ? 'Done:' : 'Next step:'}</b> ${done || 'Check the reply below, then save it to Gmail'}</span></div>
        <div class="ai-h">Recruiter wrote</div>
        <div id="rp-body" style="white-space:pre-wrap; font-size:0.85rem; color:#0f172a; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px; max-height:220px; overflow-y:auto;">${escapeHtml(r.body || '(no text)')}</div>
        ${r.category_reason ? `<div style="font-size:0.75rem; color:#64748b; margin-top:4px;">Why "${escapeHtml(r.category_label)}": ${escapeHtml(r.category_reason)}</div>` : ''}
        <div class="ai-h">Your reply</div>
        ${r.draft_note ? `<div id="rp-note" style="font-size:0.78rem; color:#92400e; background:#fffbeb; border:1px solid #fde68a; border-radius:8px; padding:6px 8px; margin-bottom:6px;">${escapeHtml(r.draft_note)}</div>` : '<div id="rp-note"></div>'}
        <textarea id="rp-draft" rows="8" class="form-control" style="width:100%; font-size:0.85rem; line-height:1.5;" placeholder="Write the reply, or ask the AI below.">${escapeHtml(r.draft_body || '')}</textarea>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:8px;">${chip('Write a reply')}${chip('Shorter')}${chip('Share availability for a call')}${chip('Say the resume is attached')}${chip('Politely ask for the rate and client name')}</div>
        <div style="display:flex; gap:8px; margin-top:8px;">
            <input id="rp-instr" class="form-control" placeholder="Tell the AI what to say, e.g. 'He can talk Tuesday 2-5 PM IST'" style="flex:1;">
            <button type="button" class="btn btn-primary btn-sm" id="rp-ai">Ask AI</button>
            <button type="button" class="btn btn-secondary btn-sm" id="rp-undo" disabled>↶ Undo</button>
        </div>
        <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-top:12px; padding-top:10px; border-top:1px solid #f1f5f9;">
            <label style="display:flex; align-items:center; gap:6px; font-size:0.82rem; margin:0; text-transform:none; font-weight:500;"><input type="checkbox" id="rp-attach" ${r.category === 'needs_resume' ? 'checked' : ''}> Attach resume</label>
            <span style="flex:1"></span>
            <button type="button" class="btn btn-secondary btn-sm" id="rp-handled">${r.handled ? 'Mark not answered' : 'No answer needed'}</button>
            <button type="button" class="btn btn-primary btn-sm" id="rp-save">🚀 Save reply to Gmail (same thread)</button>
        </div>
        <div style="font-size:0.75rem; color:#94a3b8; margin-top:6px;">Saved in the consultant's Gmail Drafts as "Re: ..." in this recruiter's thread - open Gmail and press Send.</div>`;
    const $ = id => document.getElementById(id);
    document.querySelectorAll('.rp-chip').forEach(b => b.addEventListener('click', () => rpAi(b.textContent)));
    $('rp-ai').addEventListener('click', () => rpAi($('rp-instr').value.trim()));
    $('rp-instr').addEventListener('keydown', (e) => { if (e.key === 'Enter') rpAi($('rp-instr').value.trim()); });
    $('rp-undo').addEventListener('click', () => { const prev = rp.undo.pop(); if (prev !== undefined) $('rp-draft').value = prev; $('rp-undo').disabled = !rp.undo.length; });
    $('rp-save').addEventListener('click', rpSave);
    $('rp-handled').addEventListener('click', async () => {
        await fetch(`/api/replies/${r.id}/handled`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handled: !r.handled }) });
        rpLoad(); rpOpen(r.id); aiCounts();
    });
}

async function rpAi(instruction) {
    if (!rp.current || !instruction) return;
    const $ = id => document.getElementById(id);
    const btn = $('rp-ai');
    btn.disabled = true; btn.textContent = 'Thinking...';
    try {
        const current = $('rp-draft').value;
        const res = await fetch(`/api/replies/${rp.current.id}/ai`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ instruction, current_body: current }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { aiMsg(d.error || 'The AI could not answer.', 'err'); return; }
        const notes = [d.note, ...(d.needs_info || []).map(q => '❓ ' + q)].filter(Boolean);
        $('rp-note').innerHTML = notes.length ? `<div style="font-size:0.78rem; color:${d.applied ? '#334155' : '#92400e'}; background:${d.applied ? '#f1f5f9' : '#fffbeb'}; border:1px solid ${d.applied ? '#e2e8f0' : '#fde68a'}; border-radius:8px; padding:6px 8px; margin-bottom:6px;">${notes.map(escapeHtml).join('<br>')}</div>` : '';
        if (d.applied) {
            rp.undo.push(current);
            $('rp-undo').disabled = false;
            $('rp-draft').value = d.body;
            $('rp-instr').value = '';
        }
    } finally { btn.disabled = false; btn.textContent = 'Ask AI'; }
}

async function rpSave() {
    const $ = id => document.getElementById(id);
    const btn = $('rp-save');
    btn.disabled = true;
    try {
        const res = await fetch(`/api/replies/${rp.current.id}/save-draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: $('rp-draft').value, attach_resume: $('rp-attach').checked }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { showToast(d.error || 'Could not save the draft.', 'error', 7000); return; }
        showToast(`Reply saved in Gmail Drafts (same thread)${d.attached ? ' with ' + d.attached : ''} - open Gmail to send it.`, 'success', 7000);
        rpLoad();
        rpOpen(rp.current.id);
        aiCounts();
    } finally { btn.disabled = false; }
}

// ---------------------------------------------------------------- New requirements
const rq = { wired: true, poll: null, recheckId: null, recheckUntil: 0, rows: [], current: null };
const RQ_COLORS = { review: '#dbeafe', drafted: '#dcfce7', drafted_input: '#fef9c3', low_match: '#fef3c7', not_requirement: '#f1f5f9', filtered: '#f1f5f9', error: '#fee2e2', checking: '#e0f2fe' };

async function rqLoad() {
    const $ = id => document.getElementById(id);
    const cid = trk.candId;
    const res = await fetch('/api/requirements' + (cid ? `?candidate_id=${cid}` : ''));
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { aiMsg(d.error || 'Could not load.', 'err'); return; }
    $('rq-min').textContent = d.min_match;
    rq.rows = d.requirements || [];
    aiBadge('ai-count-reqs', rq.rows.filter(r => r.status === 'review').length, true);
    const want = $('rq-status').value;
    const rows = rq.rows.filter(r => !want || r.status === want || (want === 'drafted' && r.status === 'drafted_input') || (want === 'error' && r.status === 'checking'));
    $('rq-list').innerHTML = rows.length ? rows.map(r => `
        <div class="ai-item rq-item ${rq.current === r.id ? 'sel' : ''}" data-id="${r.id}">
            <div class="ai-item-top"><span class="ai-item-title">${escapeHtml(r.job_title || r.subject || '')}</span>
                <span class="ai-date">${escapeHtml((r.received_at || '').slice(0, 16))}</span></div>
            <div class="ai-item-sub">${escapeHtml(r.from_name || r.from_email || '')}${!cid && r.candidate_name ? ' · for ' + escapeHtml(r.candidate_name) : ''}</div>
            <div style="margin-top:4px;"><span class="ai-pill" style="background:${RQ_COLORS[r.status] || '#f1f5f9'};">${escapeHtml(r.status_label)}</span>
                ${r.match_pct != null ? `<span class="ai-pill" style="margin-left:4px;">${r.match_pct}% match</span>` : ''}
                ${r.status === 'review' ? '<span class="ai-next warn">→ Review &amp; create the draft</span>' : ''}</div>
        </div>`).join('') : `<div class="ai-empty">${want ? 'Nothing with this result yet - choose "All".' : 'No requirement emails checked yet - click "Check Gmail now".'}</div>`;
    if (rq.current && rows.some(r => r.id === rq.current)) rqOpen(rq.current);
    else if (rq.current) { rq.current = null; $('rq-detail').innerHTML = '<div class="ai-empty">Pick an email on the left.</div>'; }
    clearTimeout(rq.poll);
    // "Check again": keep refreshing until that email has its new result (the scan may run on another server worker)
    const waiting = rq.recheckId && Date.now() < rq.recheckUntil &&
        rq.rows.some(r => r.id === rq.recheckId && (r.status === 'checking' || (r.status === 'error' && !r.attempts)));
    if (rq.recheckId && !waiting) {
        const r = rq.rows.find(x => x.id === rq.recheckId);
        if (r) aiMsg(`Checked again: ${r.status_label}.`, 'ok');
        rq.recheckId = null;
    }
    const open = $('modal-tracker').style.display === 'flex' && trk.pane === 'reqs';
    if (waiting && open) {
        rq.poll = setTimeout(rqLoad, 6000);
    } else if (d.scanning && open) {
        aiMsg('Reading requirement emails and tailoring resumes... (about a minute per requirement)', '');
        rq.poll = setTimeout(rqLoad, 8000);
    }
}

// What each result means, in one line, and what the recruiter can do about it.
const RQ_NEXT = {
    review: 'Review the tailored resume and the reply, then create the Gmail draft.',
    drafted: 'The draft is in the consultant\'s Gmail Drafts - open Gmail and press Send.',
    drafted_input: 'The draft is in Gmail but needs details only you know - fill them in Gmail, then Send.',
    low_match: 'The resume matches less than the minimum, so no draft was made. Check again if you think it fits.',
    not_requirement: 'The AI read this as not a job requirement. If it is one, click "Check again".',
    filtered: 'Skipped as an automatic / notification email. If it is a real requirement, click "Check again".',
    error: 'Something went wrong - it is tried again automatically on the next check.',
    checking: 'Being checked right now...',
};

function rqOpen(id) {
    const r = rq.rows.find(x => x.id === id);
    if (!r) return;
    rq.current = id;
    document.querySelectorAll('.rq-item').forEach(el => el.classList.toggle('sel', parseInt(el.dataset.id) === id));
    const warn = ['review', 'drafted_input', 'not_requirement', 'filtered', 'low_match'].includes(r.status);
    document.getElementById('rq-detail').innerHTML = `
        <div style="font-weight:800; font-size:1rem; color:#0f172a;">${escapeHtml(r.subject || '')}</div>
        <div style="font-size:0.82rem; color:#475569;">From ${escapeHtml(r.from_name ? `${r.from_name} <${r.from_email}>` : (r.from_email || ''))} · ${escapeHtml((r.received_at || '').slice(0, 16))}</div>
        <div style="font-size:0.82rem; color:#475569;">For ${escapeHtml(r.candidate_name || '')}${r.job_title ? ` → ${escapeHtml(r.job_title)}${r.job_company ? ' · ' + escapeHtml(r.job_company) : ''}` : ''}</div>
        <div class="ai-step ${warn ? 'warn' : ''}" style="margin-top:12px;"><span><b>${escapeHtml(r.status_label)}${r.match_pct != null ? ` · ${r.match_pct}% match` : ''}</b><br>${escapeHtml(RQ_NEXT[r.status] || '')}</span>
            ${r.status === 'review' ? `<button type="button" class="btn btn-primary btn-sm rq-review" data-id="${r.id}">👁 Review &amp; create draft</button>` : ''}
            ${['not_requirement', 'filtered', 'low_match'].includes(r.status) ? `<button type="button" class="btn btn-secondary btn-sm rq-recheck" data-id="${r.id}">↻ Check again</button>` : ''}</div>
        ${r.reason ? `<div class="ai-h">Details</div><div style="font-size:0.82rem; color:#334155;">${escapeHtml(r.reason)}</div>` : ''}
        ${r.resume_version_id ? `<div class="ai-h">Tailored resume</div><a href="/api/optimized-resumes/${r.resume_version_id}/download">${escapeHtml(r.resume_filename || 'tailored resume')}</a>` : ''}
        <div class="ai-h">The email (what the AI read)</div>
        <div id="rq-email" style="white-space:pre-wrap; font-size:0.82rem; color:#0f172a; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px; max-height:300px; overflow-y:auto;">${r.has_email_text ? 'Loading...' : '<span style="color:#64748b;">Not saved for emails checked before this was added - click "Check again" to read it again and keep its text.</span>'}</div>`;
    document.querySelectorAll('#rq-detail .rq-recheck').forEach(b => b.addEventListener('click', () => rqRecheck(b)));
    document.querySelectorAll('#rq-detail .rq-review').forEach(b => b.addEventListener('click', () => rqReview(parseInt(b.dataset.id))));
    if (r.has_email_text) {
        fetch(`/api/requirements/${id}`).then(x => x.json()).then(d => {
            const box = document.getElementById('rq-email');
            if (rq.current === id && box) box.textContent = d.email_text || '(empty)';
        }).catch(() => {});
    }
}

// Review: the tailored resume and the prepared reply in the Optimize window; the draft is created from there.
async function rqReview(id) {
    const res = await fetch(`/api/requirements/${id}`);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || 'Could not open it.', 'error'); return; }
    if (d.status !== 'review') { showToast(`This one is already: ${d.status_label}.`, 'info'); rqLoad(); return; }
    document.getElementById('modal-tracker').style.display = 'none';
    clearTimeout(rq.poll);
    const title = [d.job.title, d.job.company].filter(Boolean).join(' - ') || d.subject;
    await openOptimizePanel({ mode: 'job', candId: d.candidate_id, jobId: d.job_id, title, jdText: d.job.description,
        requirement: Object.assign({ id: d.id }, d.draft) });
}

async function rqRecheck(btn) {
    btn.disabled = true;
    const res = await fetch(`/api/requirements/${btn.dataset.id}/recheck`, { method: 'POST' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { aiMsg(d.error || 'Could not check it again.', 'err'); btn.disabled = false; return; }
    aiMsg(d.started ? 'Checking it again - reading the whole email and checking the match (about a minute)...' : (d.message || ''), '');
    rq.recheckId = parseInt(btn.dataset.id);
    rq.recheckUntil = Date.now() + 4 * 60 * 1000;
    setTimeout(rqLoad, 3000);
}

// =========================================================================
// USA / India teams (regions.py): admins switch the team they look at; recruiters are locked to theirs.
// The Jobs market follows the team (US jobs for USA, India jobs for India).
// =========================================================================
const TEAM_JOB_COUNTRY = { USA: 'United States', India: 'India', Canada: 'Canada' };
const TEAMS = ['USA', 'India', 'Canada'];
// A user's stored teams: 'USA' / 'USA,Canada' / the older 'Both' (= USA + India).
function teamList(v) {
    if (v === 'Both') return ['USA', 'India'];
    const t = String(v || 'USA').split(',').map(x => x.trim()).filter(x => TEAMS.includes(x));
    return t.length ? t : ['USA'];
}

async function setRecruiterRegion(id, region) {
    const res = await fetch(`/api/admin/recruiters/${id}/region`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ region }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || 'Could not change the team.', 'error'); return false; }
    const t = teamList(d.region);
    showToast(t.length > 1 ? `Now works for ${t.join(' + ')}` : `Moved to the ${t[0]} team`, 'success');
    return true;
}

async function onRecruiterTeamsChange(id, box) {
    const wrap = box.closest('.recruiter-region');
    const picked = [...wrap.querySelectorAll('input:checked')].map(b => b.value);
    if (!picked.length) { box.checked = true; showToast('A recruiter needs at least one team.', 'warning'); return; }
    if (!(await setRecruiterRegion(id, picked.join(',')))) box.checked = !box.checked;
}
window.onRecruiterTeamsChange = onRecruiterTeamsChange;

function applyTeamLock() {
    const country = TEAM_JOB_COUNTRY[window.VIEW_REGION];
    const sel = document.getElementById('filter-country');
    if (!sel || !country) return;
    sel.value = country;
    sel.disabled = true;
    sel.title = `Jobs follow your team (${window.VIEW_REGION})`;
    if (typeof syncJobsMarketUi === 'function') syncJobsMarketUi();
}

document.addEventListener('DOMContentLoaded', () => {
    const sw = document.getElementById('view-region-switch');
    if (sw) sw.addEventListener('change', async () => {
        await fetch('/api/view-region', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ region: sw.value }) });
        window.location.reload();
    });
    applyTeamLock();
});


// =========================================================================
// Chrome Autofill extension: download + connection key
// =========================================================================
(function initExtensionModal() {
    const nav = document.getElementById('nav-extension');
    const modal = document.getElementById('modal-extension');
    if (!nav || !modal) return;
    nav.addEventListener('click', (e) => { e.preventDefault(); modal.style.display = 'flex'; });
    document.getElementById('btn-close-extension')?.addEventListener('click', () => { modal.style.display = 'none'; });
    document.getElementById('btn-ext-key')?.addEventListener('click', async () => {
        const msg = document.getElementById('ext-key-msg');
        try {
            const res = await fetch('/api/extension/key', { method: 'POST' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not create a key.');
            msg.innerHTML = 'Paste this key into the extension:<textarea class="form-control" rows="3" readonly id="ext-key-text" style="margin-top:6px;"></textarea>';
            const box = document.getElementById('ext-key-text');
            box.value = data.key;
            box.select();
            try {
                await navigator.clipboard.writeText(data.key);
                msg.insertAdjacentText('afterbegin', 'Copied. ');
            } catch (e) { /* clipboard blocked - the key is shown to copy by hand */ }
            msg.style.color = 'var(--text-muted)';
        } catch (err) {
            msg.textContent = err.message;
            msg.style.color = 'var(--danger, #ef4444)';
        }
    });
})();


// =========================================================================
// Consultants: cards home + one page per consultant (jobs, applications, requirements & replies, profile)
// The table view (bulk assign etc.) stays one click away.
// =========================================================================
const consUi = { view: 'cards', chip: 'all', overview: {}, openId: null, pane: 'jobs', jobs: {} };
try { consUi.view = localStorage.getItem('consView') === 'table' ? 'table' : 'cards'; } catch (e) { /* storage blocked */ }

async function loadConsOverview() {
    try {
        const res = await fetch('/api/consultants/overview');
        const d = await res.json().catch(() => ({}));
        consUi.overview = (res.ok && d.overview) || {};
    } catch (e) { consUi.overview = {}; }
    renderConsultantCards();
    if (consUi.openId) renderConsWorkspaceHeader();
}

function consInitials(name) {
    return (name || 'C').split(/\s+/).filter(Boolean).map(n => n[0]).join('').substring(0, 2).toUpperCase();
}

function consNeedsAttention(c) {
    return !c.gmail_connected || !(c.resume_filename || c.resume_path) || ((consUi.overview[c.id] || {}).replies_waiting > 0);
}

function consMarket(c) { const k = c.country || 'United States'; return k === 'India' ? 'India' : k === 'Canada' ? 'Canada' : 'US'; }
function consCountry(c) { return { India: 'India', Canada: 'Canada' }[consMarket(c)] || 'United States'; }

function setConsView(view) {
    consUi.view = view;
    try { localStorage.setItem('consView', view); } catch (e) { /* ignore */ }
    const cards = document.getElementById('cons-cards'), table = document.getElementById('cons-table-wrap');
    if (cards) cards.hidden = view !== 'cards';
    if (table) table.hidden = view !== 'table';
    document.querySelectorAll('.cons-view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    const chips = document.getElementById('cons-chips');
    if (chips) chips.style.visibility = view === 'cards' ? 'visible' : 'hidden';
}

function renderConsultantCards() {
    const box = document.getElementById('cons-cards');
    if (!box) return;
    const all = state.consultants || [];
    const counts = { all: all.length, us: all.filter(c => consMarket(c) === 'US').length, india: all.filter(c => consMarket(c) === 'India').length,
        canada: all.filter(c => consMarket(c) === 'Canada').length, attention: all.filter(consNeedsAttention).length };
    const chips = document.getElementById('cons-chips');
    if (chips) {
        chips.innerHTML = [['all', 'All'], ['us', 'US bench'], ['india', 'India'], ...(counts.canada ? [['canada', 'Canada']] : []), ['attention', 'Needs attention']]
            .map(([k, l]) => `<button type="button" class="cons-chip ${consUi.chip === k ? 'active' : ''}" data-chip="${k}">${l} (${counts[k]})</button>`).join('');
        chips.querySelectorAll('.cons-chip').forEach(b => b.addEventListener('click', () => { consUi.chip = b.dataset.chip; renderConsultantCards(); }));
    }
    const q = (document.getElementById('filter-consultants-search')?.value || '').toLowerCase().trim();
    const list = all.filter(c => consUi.chip === 'all' || (consUi.chip === 'us' && consMarket(c) === 'US') ||
        (consUi.chip === 'india' && consMarket(c) === 'India') || (consUi.chip === 'canada' && consMarket(c) === 'Canada') || (consUi.chip === 'attention' && consNeedsAttention(c)));
    if (!all.length) {
        box.innerHTML = '<div class="cons-empty">No consultants yet. Click <b>+ Add Consultant Profile</b> to add your first bench consultant.</div>';
        return;
    }
    box.innerHTML = list.map(c => {
        const o = consUi.overview[c.id] || {};
        const hasResume = Boolean(c.resume_filename || c.resume_path);
        const warn = !c.gmail_connected ? 'Gmail not connected - connect to send' : (!hasResume ? 'No resume on file' : '');
        return `
        <div class="cons-card" data-id="${c.id}" tabindex="0" title="Open ${escapeHtml(c.name)}'s page">
            <div class="cons-card-head">
                <div class="cons-av">${consInitials(c.name)}</div>
                <div class="cons-card-name"><b>${escapeHtml(c.name)}</b><span>${escapeHtml(c.title || 'Consultant')}${c.experience_years ? ' · ' + c.experience_years + '+ yrs' : ''}</span></div>
            </div>
            <div class="cons-tags">
                ${c.target_rate ? `<span class="cons-tag green">${escapeHtml(c.target_rate)}</span>` : ''}
                <span class="cons-tag blue">${escapeHtml(c.visa_status || (consMarket(c) === 'India' ? 'India-based' : 'Visa not set'))}</span>
                ${c.location ? `<span class="cons-tag">${escapeHtml(c.location)}</span>` : ''}
            </div>
            <div class="cons-stats">
                <div><b>${o.applied_this_week || 0}</b><span>Applied this week</span></div>
                <div><b>${o.open || 0}</b><span>Open applications</span></div>
                <div><b class="${o.replies_waiting ? 'hot' : ''}">${o.replies_waiting || 0}</b><span>Replies waiting</span></div>
            </div>
            <div class="cons-foot ${warn ? 'warn' : ''}"><span class="cons-dot"></span>${warn ? escapeHtml(warn) : `Gmail connected · ${escapeHtml(c.recruiter_name || 'Recruiter')}`}</div>
        </div>`;
    }).join('') || '<div class="cons-empty">No consultants in this group.</div>';
    box.querySelectorAll('.cons-card').forEach(card => {
        const open = () => openConsultantWorkspace(parseInt(card.dataset.id));
        card.addEventListener('click', open);
        card.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
        if (q) card.style.display = card.innerText.toLowerCase().includes(q) ? '' : 'none';
    });
}

// ---------------------------------------------------------------- one consultant's page
function openConsultantWorkspace(cid, pane) {
    const c = (state.consultants || []).find(x => x.id === cid);
    if (!c) return;
    consUi.openId = cid;
    consUi.pane = pane || 'jobs';
    if (typeof setActiveConsultant === 'function') setActiveConsultant(cid);
    document.getElementById('cons-home').hidden = true;
    const ws = document.getElementById('cons-workspace');
    ws.hidden = false;
    renderConsWorkspaceHeader();
    showConsPane(consUi.pane);
    window.scrollTo(0, 0);
}

function closeConsultantWorkspace() {
    consUi.openId = null;
    const ws = document.getElementById('cons-workspace');
    if (ws) ws.hidden = true;
    const home = document.getElementById('cons-home');
    if (home) home.hidden = false;
    renderConsultantCards();
}

function renderConsWorkspaceHeader() {
    const c = (state.consultants || []).find(x => x.id === consUi.openId);
    const head = document.getElementById('cons-ws-head');
    if (!c || !head) return;
    const o = consUi.overview[c.id] || {};
    const hasResume = Boolean(c.resume_filename || c.resume_path);
    head.innerHTML = `
        <button type="button" class="cons-back" id="cons-ws-back">← All consultants</button>
        <div class="cons-ws-top">
            <div class="cons-av big">${consInitials(c.name)}</div>
            <div class="cons-ws-id">
                <h2>${escapeHtml(c.name)} <span>· ${escapeHtml(c.title || 'Consultant')}</span></h2>
                <div class="cons-tags">
                    ${c.target_rate ? `<span class="cons-tag green">${escapeHtml(c.target_rate)}</span>` : ''}
                    <span class="cons-tag blue">${escapeHtml(c.visa_status || 'Visa not set')}</span>
                    ${c.experience_years ? `<span class="cons-tag">${c.experience_years}+ yrs</span>` : ''}
                    ${c.location ? `<span class="cons-tag">${escapeHtml(c.location)}</span>` : ''}
                    ${hasResume ? `<span class="cons-tag">📄 ${escapeHtml(c.resume_filename || 'Resume on file')}</span>` : `<button type="button" class="cons-tag amber" id="cons-ws-upload">⚠️ Upload resume</button>`}
                    ${c.gmail_connected ? `<span class="cons-tag green">● ${escapeHtml(c.gmail_account || 'Gmail connected')}</span>` : `<button type="button" class="cons-tag amber" id="cons-ws-gmail">Connect Gmail</button>`}
                    <span class="cons-tag">👤 ${escapeHtml(c.recruiter_name || 'Recruiter')}</span>
                </div>
            </div>
            <div class="cons-ws-actions">
                <button type="button" class="btn btn-secondary btn-sm" id="cons-ws-edit">✏️ Edit profile</button>
                <button type="button" class="btn btn-secondary btn-sm" id="cons-ws-ai">🤖 AI Outreach</button>
                <button type="button" class="btn btn-sm" id="cons-ws-paste" style="background:#16a34a;color:#fff;border:none;">📋 Paste requirement</button>
            </div>
        </div>
        <div class="cons-tabs">
            <button type="button" class="cons-tab" data-pane="jobs">Matched jobs</button>
            <button type="button" class="cons-tab" data-pane="apps">Applications <i>${o.total || 0}</i></button>
            <button type="button" class="cons-tab" data-pane="reqs">Requirements &amp; replies <i class="${o.replies_waiting ? 'hot' : ''}">${o.replies_waiting || 0}</i></button>
            <button type="button" class="cons-tab" data-pane="profile">Profile &amp; resume</button>
        </div>`;
    head.querySelectorAll('.cons-tab').forEach(b => {
        b.classList.toggle('active', b.dataset.pane === consUi.pane);
        b.addEventListener('click', () => showConsPane(b.dataset.pane));
    });
    document.getElementById('cons-ws-back').addEventListener('click', closeConsultantWorkspace);
    document.getElementById('cons-ws-edit').addEventListener('click', () => openConsultantModal(c));
    document.getElementById('cons-ws-ai').addEventListener('click', () => openAiCopilotModal(c.id));
    document.getElementById('cons-ws-paste').addEventListener('click', () => openPasteDraftModal(c.id));
    document.getElementById('cons-ws-upload')?.addEventListener('click', () => openUploadResumeModal(c.id, c.name));
    document.getElementById('cons-ws-gmail')?.addEventListener('click', () => openAppPasswordModal(c.id, c.name, c.email || ''));
}

function showConsPane(pane) {
    consUi.pane = pane;
    document.querySelectorAll('#cons-ws-head .cons-tab').forEach(b => b.classList.toggle('active', b.dataset.pane === pane));
    const body = document.getElementById('cons-ws-body');
    const c = (state.consultants || []).find(x => x.id === consUi.openId);
    if (!body || !c) return;
    if (pane === 'jobs') return consPaneJobs(c, body);
    if (pane === 'apps') return consPaneApps(c, body);
    if (pane === 'reqs') return consPaneReqs(c, body);
    return consPaneProfile(c, body);
}

// ---- Matched jobs: today's jobs for this consultant's title + market (no paid scrape here)
function consCoreTitle(t) {
    return (t || '').replace(/^(senior|lead|principal|staff|junior|sr|jr|associate)\s+/i, '').replace(/[|&,]/g, ' ').trim().split(/\s+/).slice(0, 3).join(' ');
}

// Work model as the posting states it (location, title, first part of the description): remote / hybrid / onsite.
function jobWorkModels(j) {
    const t = `${j.location || ''} ${j.title || ''} ${(j.description || '').slice(0, 2000)}`.toLowerCase();
    const out = new Set();
    if (/\bremote\b|work from home|\bwfh\b|work-from-home/.test(t)) out.add('remote');
    if (/\bhybrid\b/.test(t)) out.add('hybrid');
    if (/\bon-?site\b|\bin[- ]office\b|\bonsite\b|work from office|\bwfo\b/.test(t)) out.add('onsite');
    return out;
}

function filterWorkModel(jobs, model) {
    return model ? (jobs || []).filter(j => jobWorkModels(j).has(model)) : (jobs || []);
}

// The match comes from the server (job_match.py): of the skills the job asks for, how many this consultant has.
function jobMatchWord(m) {
    return !m || m.pct == null ? '' : m.pct >= 60 ? 'STRONG' : m.pct >= 35 ? 'GOOD' : 'STRETCH';
}

// No percentage: the consultant has no skills on file, or the posting names too few to compare.
function jobMatchNote(m) {
    if (m.no_profile) return 'add skills';
    return m.asked ? `${m.hit.length} of ${m.asked} skill${m.asked === 1 ? '' : 's'}` : 'no skills named';
}

function jobMatchRing(m) {
    if (!m) return '';
    if (m.pct == null) {
        const tip = m.no_profile ? 'This consultant has no skills or resume on file.'
            : m.asked ? `This posting names only ${m.asked} skill${m.asked === 1 ? '' : 's'}: too few for a percentage.` : 'This posting names no skills we recognise.';
        return `<div class="cons-ring none" title="${tip}">${jobMatchNote(m)}</div>`;
    }
    const col = m.pct >= 60 ? '#16a34a' : m.pct >= 35 ? '#2563eb' : '#d97706';
    return `<div class="cons-ring" style="--p:${m.pct};--col:${col}" title="This job asks for ${m.asked} skills; the consultant's skills and resume show ${m.hit.length}."><div><span>${m.pct}%</span></div><small>${jobMatchWord(m)}<br>${m.hit.length} of ${m.asked} skills</small></div>`;
}

// Best first; a posting that names too few skills for a percentage sits below real matches when it overlaps at all.
function jobMatchRank(m) {
    if (!m) return -1;
    return m.pct != null ? m.pct : (m.hit.length ? 30 : -1);
}

// The consultant's market decides the portals (a Canadian consultant never sees Dice or Naukri) - the same lists
// as the Jobs page.
const CONS_JOB_SOURCES = {
    'United States': [['All', 'All portals'], ['Company site', '🏢 Company career sites'], ['LinkedIn', 'LinkedIn'], ['Dice', 'Dice'],
        ['Indeed', 'Indeed'], ['ZipRecruiter', 'ZipRecruiter'], ['Monster', 'Monster'], ['Recruiter Post', 'LinkedIn recruiter posts'], ['Email', 'Requirement emails']],
    'India': [['All', 'All portals'], ['Company site', '🏢 Company career sites'], ['Naukri', 'Naukri'], ['Foundit', 'Foundit / Monster India'],
        ['Indeed', 'Indeed India'], ['LinkedIn', 'LinkedIn'], ['Recruiter Post', 'LinkedIn recruiter posts'], ['Email', 'Requirement emails']],
    'Canada': [['All', 'All Canada portals'], ['Company site', '🏢 Company career sites'], ['LinkedIn', 'LinkedIn'], ['Indeed', 'Indeed Canada'],
        ['ZipRecruiter', 'ZipRecruiter Canada'], ['Recruiter Post', 'LinkedIn recruiter posts'], ['Email', 'Requirement emails']],
};
function consJobSources(country) {
    const list = CONS_JOB_SOURCES[country] || CONS_JOB_SOURCES['United States'];
    if (!window.IS_INDIVIDUAL) return list;
    const keep = (window.INDIVIDUAL_SOURCES || {})[country] || ['LinkedIn'];
    return list.filter(([v]) => keep.includes(v) || v === 'Email');
}

async function consPaneJobs(c, body) {
    const country = consCountry(c);
    consUi.jf = consUi.jf || {};
    const f = consUi.jf[c.id] = consUi.jf[c.id] || { query: consCoreTitle(c.title), location: '', posted: '24', type: '', source: 'All', work: '', roles: [], exp: jobExpValue(c.experience_years) };
    const sources = consJobSources(country);
    if (!sources.some(([v]) => v === f.source)) f.source = sources[0][0];      // a portal of another market
    const sel = (id, opts, val) => `<select id="${id}" class="form-control">${opts.map(([v, l]) => `<option value="${v}" ${String(val) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    body.innerHTML = `
        <div class="cons-filter">
            <div class="cf-q"><label>Role / skills</label><input type="text" id="cons-jf-query" class="form-control" value="${escapeHtml(f.query)}" placeholder="e.g. Data Analyst, Python, Power BI"></div>
            <div><label>Roles</label><div id="cons-jf-roles"></div></div>
            <div><label>Location</label><input type="text" id="cons-jf-loc" class="form-control" value="${escapeHtml(f.location)}" placeholder="${country === 'India' ? 'Hyderabad, Remote…' : country === 'Canada' ? 'Toronto, Remote…' : 'Dallas, Remote…'}"></div>
            <div><label>Posted within</label>${sel('cons-jf-posted', [['24', 'Last 24 hours'], ['72', 'Last 3 days'], ['168', 'Last week'], ['336', 'Last 2 weeks']], f.posted)}</div>
            <div><label>Work model</label>${sel('cons-jf-work', [['', 'Any'], ['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'On-site']], f.work)}</div>
            <div><label>Job type</label>${sel('cons-jf-type', [['', 'All types'], ['Contract', 'Contract'], ['Full-time', 'Full-time'], ['Part-time', 'Part-time']], f.type)}</div>
            <div><label>Experience</label>${sel('cons-jf-exp', JOB_EXP_OPTIONS, f.exp)}</div>
            <div><label>Source</label>${sel('cons-jf-source', sources, f.source)}</div>
            <div class="cf-go"><button type="button" class="btn btn-primary" id="cons-jf-go">🔍 Search</button></div>
        </div>
        <div class="cons-pane-bar"><span id="cons-jobs-count">${escapeHtml(country)} jobs for ${escapeHtml(c.name)}</span>
            <button type="button" class="btn btn-primary btn-sm" id="cons-jobs-live" title="Ask the job portals for new jobs matching these filters">🔄 Find new jobs from portals</button></div>
        <div id="cons-jobs-list" class="cons-loading">Finding jobs for ${escapeHtml(c.name)}…</div>`;
    const read = () => {
        f.query = document.getElementById('cons-jf-query').value.trim();
        f.location = document.getElementById('cons-jf-loc').value.trim();
        f.posted = document.getElementById('cons-jf-posted').value;
        f.type = document.getElementById('cons-jf-type').value;
        f.source = document.getElementById('cons-jf-source').value;
        f.work = document.getElementById('cons-jf-work').value;
        f.exp = document.getElementById('cons-jf-exp').value;
    };
    const go = () => { read(); consPaneJobs(c, body); };
    document.getElementById('cons-jf-go').addEventListener('click', () => {      // Search asks again: picks up applications made since (extension, job page)
        Object.keys(consUi.jobs).filter(k => k.startsWith(`${c.id}|`)).forEach(k => delete consUi.jobs[k]);
        go();
    });
    ['cons-jf-query', 'cons-jf-loc'].forEach(id => document.getElementById(id).addEventListener('keydown', e => { if (e.key === 'Enter') go(); }));
    ['cons-jf-posted', 'cons-jf-type', 'cons-jf-source', 'cons-jf-work', 'cons-jf-exp'].forEach(id => document.getElementById(id).addEventListener('change', go));
    document.getElementById('cons-jobs-live').addEventListener('click', () => { read(); consFindLiveJobs(c, f, country, body); });
    rolePicker(document.getElementById('cons-jf-roles'), {
        get: () => f.roles,
        set: v => { f.roles = v; if (v.length && f.query === consCoreTitle(c.title)) f.query = ''; },   // picked roles replace the title keyword
        countsBody: () => ({ country, location: f.location, source: f.source, type_filter: f.type, posted_within_hours: parseInt(f.posted) || 24 }),
        onChange: () => { const q = f.query; read(); f.query = document.getElementById('cons-jf-query').value.trim() === consCoreTitle(c.title) && f.roles.length ? q : f.query; consPaneJobs(c, body); },
    });

    const key = `${c.id}|${f.query}|${f.location}|${f.posted}|${f.type}|${f.source}|${f.exp}|${f.roles.join(',')}`;
    let jobs = consUi.jobs[key];
    if (!jobs) {
        try {
            const res = await fetch('/api/jobs/search', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: f.query, location: f.location || country, source: f.source, country, is_24h_only: true, live_scrape: false,
                    no_scrape: true, candidate_id: c.id, type_filter: f.type, posted_within_hours: parseInt(f.posted) > 24 ? parseInt(f.posted) : null, roles: f.roles,
                    my_experience: f.exp === '' ? null : parseInt(f.exp), include_unstated: true }) });
            const d = await res.json().catch(() => ({}));
            jobs = Array.isArray(d) ? d : (d.jobs || d.results || []);
            consUi.jobs[key] = jobs;
        } catch (e) { jobs = null; }
    }
    if (consUi.openId !== c.id || consUi.pane !== 'jobs' || !document.getElementById('cons-jobs-list')) return;
    if (jobs) jobs = filterWorkModel(jobs, f.work);
    const list = document.getElementById('cons-jobs-list');
    list.classList.remove('cons-loading');
    if (!jobs) { list.innerHTML = '<div class="cons-empty">Could not load jobs. Try again.</div>'; return; }
    document.getElementById('cons-jobs-count').textContent = `${jobs.length} job${jobs.length === 1 ? '' : 's'} · ${country} · best skills match first`;
    if (!jobs.length) {
        list.innerHTML = `<div class="cons-empty">No jobs match these filters. Try <b>Posted within: Last week</b>, fewer words in Role / skills, or <b>🔄 Find new jobs from portals</b> above.</div>`;
        return;
    }
    renderJobResults(list, jobs, c, 'candidates');
}

const JOB_EXP_OPTIONS = [['', 'Any'], ['0', 'Under 1 yr'], ...Array.from({ length: 15 }, (_, i) => [String(i + 1), `${i + 1} yr${i ? 's' : ''}`])];

// One job card and one result list: the Jobs page and a consultant's Matched jobs show the same thing.
function jobCardHtml(j, m, c) {
    const company = (j.source || '').toLowerCase().startsWith('company site');
    const salary = j.salary && !/^Rate on Discussion/i.test(j.salary) ? j.salary : '';
    const type = j.type_label || j.job_type;
    const ago = j.scraped_at ? jobAgo(j.scraped_at) : '';
    const a = j.application;
    const done = jobAlreadyOn(j);
    const when = a && a.date ? new Date(a.date + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
    return `
        <div class="cons-job${done ? ' is-applied' : ''}" data-id="${j.id}">
            <div class="cons-job-main">
                ${a ? `<div class="cons-job-status${done ? '' : ' saved'}" title="Already in this consultant's Applications">${done ? '✓' : '🔖'} ${escapeHtml(a.stage === 'Applied' && a.method ? a.method : a.label)}${when ? ' · ' + escapeHtml(when) : ''}</div>` : ''}
                <button type="button" class="cons-job-title cons-job-open">${escapeHtml(j.title || 'Untitled requirement')}</button>
                <div class="cons-job-meta">${[j.company, j.location, j.source].filter(Boolean).map(escapeHtml).join(' · ')}${ago ? ` · ${company ? 'posted' : 'found'} ${escapeHtml(ago)}` : ''}</div>
                <div class="cons-tags">
                    ${type ? `<span class="cons-tag">${escapeHtml(type)}</span>` : ''}
                    ${j.experience && j.experience.label && j.experience.source ? `<span class="cons-tag">${escapeHtml(j.experience.label)}</span>` : ''}
                    ${salary ? `<span class="cons-tag">${escapeHtml(salary)}</span>` : ''}
                    ${j.recruiter_email ? '<span class="cons-tag blue">Recruiter email found</span>' : ''}
                    ${j.vendor ? `<span class="cons-tag green" title="Your vendor contacts at ${escapeHtml(j.vendor.company)}">🤝 Known vendor · ${j.vendor.count}</span>` : ''}
                    ${m && m.hit.length ? `<span class="cons-tag green" title="Asked for in this job, and shown by the consultant's skills or resume">✓ ${escapeHtml(m.hit.slice(0, 4).join(', '))}${m.hit.length > 4 ? ` +${m.hit.length - 4}` : ''}</span>` : ''}
                    ${m && m.missing.length && !m.no_profile ? `<span class="cons-tag amber" title="Asked for in this job, not in the consultant's skills or resume">✗ ${escapeHtml(m.missing.slice(0, 3).join(', '))}${m.missing.length > 3 ? ` +${m.missing.length - 3}` : ''}</span>` : ''}
                </div>
                <div class="cons-job-acts">
                    <button type="button" class="btn btn-primary btn-sm cons-job-open">Open job</button>
                    <button type="button" class="btn btn-secondary btn-sm cons-job-save" title="Add to the consultant's Applications as Saved">🔖 Save</button>
                    <button type="button" class="btn btn-sm cons-job-tailor" style="background:#f5f3ff; color:#6d28d9; border:1px solid #c4b5fd;">⚡ Tailor resume</button>
                    ${j.recruiter_email ? `<button type="button" class="btn btn-primary btn-sm cons-job-draft">✉️ Email recruiter</button>` : ''}
                    <button type="button" class="btn btn-sm cons-job-super sa-btn" title="Find the hiring team at this company (Apollo) and email them the resume">⭐ Super Apply</button>
                    ${j.url ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(j.url)}" target="_blank" rel="noopener" data-jh-apply="1" data-job-id="${j.id}" data-cand-id="${c ? c.id : ''}" title="Opens the job with the Job Hunt Autofill panel beside it (when the extension is installed)">Apply on site ↗</a>` : ''}
                </div>
            </div>
            ${jobMatchRing(m)}
        </div>`;
}

// Already worked on (draft created, applied, interview...). A job only saved for later is not.
function jobAlreadyOn(j) {
    return !!(j.application && j.application.stage !== 'Saved');
}

function jobHideApplied() {
    try { return localStorage.getItem('jh-hide-applied') === '1'; } catch (e) { return false; }
}

function renderJobResults(box, jobs, c, backTab) {
    const LIMIT = 200;
    const appliedCount = c ? jobs.filter(jobAlreadyOn).length : 0;
    const hide = appliedCount > 0 && jobHideApplied();
    const scored = jobs.filter(j => !(hide && jobAlreadyOn(j))).map(j => ({ j, m: c ? (j.skill_match || null) : null }));
    // jobs not yet applied first (best skills match first); the ones already applied go to the bottom
    if (c) scored.sort((a, b) => jobAlreadyOn(a.j) - jobAlreadyOn(b.j) || jobMatchRank(b.m) - jobMatchRank(a.m) || (b.m ? b.m.hit.length : 0) - (a.m ? a.m.hit.length : 0));
    const bar = appliedCount ? `<div class="cons-applied-bar"><span>✓ Already applied to <b>${appliedCount}</b> of these${hide ? ' - hidden' : ' - shown at the bottom'}</span>
        <button type="button" class="link-btn cons-applied-toggle">${hide ? 'Show them' : 'Hide them'}</button></div>` : '';
    box.innerHTML = bar + scored.slice(0, LIMIT).map(({ j, m }) => jobCardHtml(j, m, c)).join('')
        + (!scored.length ? '<div class="cons-empty">Every job here is already applied to. Press <b>Show them</b>, or widen the search.</div>' : '')
        + (scored.length > LIMIT ? `<div class="cons-empty small">Showing the first ${LIMIT} of ${scored.length}. Narrow the search to see the rest.</div>` : '');
    box.querySelector('.cons-applied-toggle')?.addEventListener('click', () => {
        try { localStorage.setItem('jh-hide-applied', hide ? '0' : '1'); } catch (e) { /* stays as is */ }
        renderJobResults(box, jobs, c, backTab);
    });
    const jobOf = el => jobs.find(x => x.id === parseInt(el.closest('.cons-job').dataset.id));
    const each = (cls, fn) => box.querySelectorAll(cls).forEach(btn => btn.addEventListener('click', () => {
        if (!c) { showToast('Pick a consultant first.', 'warning'); return; }
        fn(btn, jobOf(btn));
    }));
    box.querySelectorAll('.cons-job-open').forEach(btn => btn.addEventListener('click', () => openJobPage(jobOf(btn), c ? c.id : state.activeConsultantId, backTab)));
    each('.cons-job-draft', (btn, j) => createJobDraft(j.id, c.id, j.recruiter_email || '', btn));
    each('.cons-job-super', (btn, j) => openSuperApply(j, c.id));
    each('.cons-job-tailor', (btn, j) => {
        if (!(state.jobs || []).some(x => x.id === j.id)) state.jobs = [...(state.jobs || []), j];     // the optimizer looks the job up in state.jobs
        jobOptimizeOpen(j.id, c.id, null);
    });
    each('.cons-job-save', async (btn, j) => {
        const res = await fetch(`/api/jobs/${j.id}/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ candidate_id: c.id }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { showToast(d.error || 'Could not save.', 'error'); return; }
        btn.textContent = '✓ Saved';
        btn.disabled = true;
        if (!j.application) j.application = { stage: 'Saved', label: 'Saved', method: '', date: '' };
    });
}

// "Find new jobs from portals" on the consultant's page: a live portal search for these filters. Paid portals
// (Apify: Indeed, Naukri, Foundit, recruiter posts) say what it costs and ask first; company career sites are
// read by the free background reader instead.
async function consFindLiveJobs(c, f, country, body) {
    const btn = document.getElementById('cons-jobs-live');
    const src = f.source || 'All';
    if (src === 'Email') { showToast('Requirement emails come from the consultant\'s Gmail - use Requirements & replies.', 'info', 6000); return; }
    if (src === 'Company site') {
        await fetch('/api/career-boards/sync', { method: 'POST' });
        showToast('Reading every company\'s career site in the background (free). New jobs show here in a few minutes - press Search then.', 'success', 8000);
        return;
    }
    const keyword = f.query || (f.roles || [])[0] || consCoreTitle(c.title);
    if (!keyword) { showToast('Type a role or skill (or pick a role) first.', 'warning'); return; }
    const india = country === 'India';
    const cost = PORTAL_COST[src] || (india ? 'Naukri, Foundit and Indeed India are read through Apify: about $0.001 per job found plus about $0.004 per Indeed search (Apify credit).'
        : country === 'Canada' ? 'LinkedIn is free; Indeed Canada is about $0.004 per search (Apify credit).'
        : 'LinkedIn and Dice are free; Indeed is about $0.004 per search (Apify credit).');
    // ZipRecruiter / Monster are never in "All": only when picked (the cost line above names them)
    if (!confirm(`Search the job portals now for "${keyword}" in ${country}${src !== 'All' ? ' (' + src + ')' : ''}?\n\n${cost}\n\nIt can take 1-2 minutes.`)) return;
    btn.disabled = true;
    btn.textContent = 'Searching the portals…';
    try {
        const res = await fetch('/api/jobs/search', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: keyword, location: f.location || country, source: src, country, is_24h_only: true, live_scrape: true,
                no_scrape: false, type_filter: f.type, my_experience: f.exp === '' ? null : parseInt(f.exp), include_unstated: true }) });
        const d = await res.json().catch(() => ({}));
        const parts = Object.entries(d.scrape_sources || {}).map(([name, v]) => v.error ? `${name}: ${v.error}` : `${name}: ${v.count} found`);
        const failed = d.error || ([502, 503, 504].includes(res.status)
            ? 'The portal search took too long and the server stopped it - pick one portal in Source and search again.'
            : `The portal search failed (server answered ${res.status}).`);
        showToast(res.ok ? `Portal search done${parts.length ? ' - ' + parts.join(' · ') : ''}.` : failed, res.ok ? 'success' : 'error', 9000);
    } catch (e) {
        showToast('The portal search didn\'t finish - try again.', 'error');
    } finally {
        Object.keys(consUi.jobs).filter(k => k.startsWith(`${c.id}|`)).forEach(k => delete consUi.jobs[k]);    // show the new jobs
        if (consUi.openId === c.id && consUi.pane === 'jobs') consPaneJobs(c, body);
    }
}

// ---- Applications as a board
const CONS_BOARD = [
    ['Draft created', ['Drafted', 'Saved']], ['Applied', ['Applied']], ['Responded', ['Responded', 'Screening', 'Submitted']],
    ['Interview', ['Interviewing', 'Offer', 'Hired']], ['Closed', ['Rejected', 'No response', 'On hold', 'Withdrawn']],
];

async function consPaneApps(c, body) {
    body.innerHTML = `<div class="cons-pane-bar"><span>Every application for ${escapeHtml(c.name)}</span>
        <button type="button" class="btn btn-secondary btn-sm" id="cons-apps-full">Open full tracker (edit, follow-ups, export)</button></div>
        <div id="cons-board" class="cons-loading">Loading applications…</div>`;
    document.getElementById('cons-apps-full').addEventListener('click', () => openTracker(c.id, 'apps'));
    let apps = [];
    try {
        const res = await fetch(`/api/applications?candidate_id=${c.id}`);
        const d = await res.json().catch(() => ({}));
        apps = d.applications || [];
    } catch (e) { /* shown empty */ }
    if (consUi.openId !== c.id || consUi.pane !== 'apps') return;
    const board = document.getElementById('cons-board');
    board.classList.remove('cons-loading');
    board.innerHTML = CONS_BOARD.map(([label, stages]) => {
        const items = apps.filter(a => stages.includes(a.stage));
        return `<div class="cons-col"><h4>${label} <i>${items.length}</i></h4>` + (items.map(a => `
            <div class="cons-bc" data-app="${a.id}" title="Open in the tracker">
                <b>${escapeHtml(a.job_title || '')}</b>
                <span>${escapeHtml(a.client_company || a.job_company || '')}</span>
                <small>${escapeHtml(a.status_label || a.stage)}${a.method_label ? ' · ' + escapeHtml(a.method_label) : ''}${(a.applied_date || a.updated_at) ? ' · ' + escapeHtml((a.applied_date || a.updated_at).slice(0, 10)) : ''}</small>
                ${a.reply_count ? `<small class="hot">↩ ${a.reply_count} repl${a.reply_count === 1 ? 'y' : 'ies'}</small>` : ''}
            </div>`).join('') || '<div class="cons-col-empty">—</div>') + '</div>';
    }).join('');
    board.querySelectorAll('.cons-bc').forEach(el => el.addEventListener('click', () => openTracker(c.id, 'apps', parseInt(el.dataset.app))));
}

// ---- Requirements (from the consultant's Gmail) and recruiter replies
async function consPaneReqs(c, body) {
    body.innerHTML = `<div class="cons-two">
        <div class="cons-panel"><div class="cons-panel-h"><h3>Recruiter replies waiting</h3><button type="button" class="btn btn-secondary btn-sm" id="cons-open-replies">Open replies</button></div><div id="cons-replies" class="cons-loading">Loading…</div></div>
        <div class="cons-panel"><div class="cons-panel-h"><h3>Requirements from ${escapeHtml(c.name)}'s Gmail</h3><button type="button" class="btn btn-secondary btn-sm" id="cons-open-reqs">Open requirements</button></div><div id="cons-reqs" class="cons-loading">Loading…</div></div>
    </div>`;
    document.getElementById('cons-open-replies').addEventListener('click', () => openReplies(c.id));
    document.getElementById('cons-open-reqs').addEventListener('click', () => openRequirements(c.id));
    const [rep, req] = await Promise.all([
        fetch(`/api/replies?candidate_id=${c.id}&open=1`).then(r => r.json()).catch(() => ({})),
        fetch(`/api/requirements?candidate_id=${c.id}`).then(r => r.json()).catch(() => ({})),
    ]);
    if (consUi.openId !== c.id || consUi.pane !== 'reqs') return;
    const replies = rep.replies || [], reqs = (req.requirements || []).slice(0, 25);
    const rBox = document.getElementById('cons-replies'), qBox = document.getElementById('cons-reqs');
    rBox.classList.remove('cons-loading'); qBox.classList.remove('cons-loading');
    rBox.innerHTML = replies.length ? replies.map(r => `<div class="cons-li" data-app="${r.application_id || ''}">
            <b>${escapeHtml(r.from_name || r.from_email || 'Recruiter')}</b><span>${escapeHtml(r.subject || '')}</span>
            <small>${escapeHtml(r.category_label || '')}${r.received_at ? ' · ' + escapeHtml(String(r.received_at).slice(0, 16)) : ''}</small></div>`).join('')
        : '<div class="cons-empty small">No replies waiting.</div>';
    rBox.querySelectorAll('.cons-li').forEach(el => el.addEventListener('click', () => openReplies(c.id, parseInt(el.dataset.app) || undefined)));
    qBox.innerHTML = reqs.length ? reqs.map(r => `<div class="cons-li">
            <b>${escapeHtml(r.job_title || r.subject || 'Requirement')}</b><span>${escapeHtml(r.from_name || r.from_email || '')}</span>
            <small>${escapeHtml(r.status_label || r.status || '')}${r.match_pct != null ? ' · ' + r.match_pct + '% match' : ''}${r.received_at ? ' · ' + escapeHtml(String(r.received_at).slice(0, 16)) : ''}</small></div>`).join('')
        : '<div class="cons-empty small">No requirements found yet. Open requirements to scan the Gmail.</div>';
    qBox.querySelectorAll('.cons-li').forEach(el => el.addEventListener('click', () => openRequirements(c.id)));
}

// ---- Profile & resume
function consPaneProfile(c, body) {
    let a = c.autofill_answers || {};
    if (typeof a === 'string') { try { a = JSON.parse(a || '{}'); } catch (e) { a = {}; } }
    const kv = (k, v) => `<div class="cons-kv"><span>${k}</span><b>${v ? escapeHtml(String(v)) : '—'}</b></div>`;
    const hasResume = Boolean(c.resume_filename || c.resume_path);
    const answered = AF_FIELDS.filter(([k]) => a[k]);
    body.innerHTML = `<div class="cons-two">
        <div class="cons-panel"><div class="cons-panel-h"><h3>Profile</h3><button type="button" class="btn btn-secondary btn-sm" id="cons-prof-edit">✏️ Edit profile</button></div>
            ${kv('Email', c.email)}${kv('Phone', c.phone)}${kv('Title', c.title)}${kv('Skills', c.primary_skills)}${kv('Experience', c.experience_years ? c.experience_years + ' years' : '')}
            ${kv('Rate / salary', c.target_rate)}${kv('Visa / work authorization', c.visa_status)}${kv('Location', c.location)}${kv('Country', c.country)}${kv('Recruiter', c.recruiter_name)}
        </div>
        <div>
            <div class="cons-panel"><div class="cons-panel-h"><h3>Resume</h3></div>
                <div class="cons-muted">${hasResume ? '📄 ' + escapeHtml(c.resume_filename || 'Resume on file') : 'No resume on file - drafts and autofill need one.'}</div>
                <div class="cons-job-acts"><button type="button" class="btn btn-secondary btn-sm" id="cons-prof-upload">${hasResume ? 'Replace resume' : 'Upload resume'}</button></div>
            </div>
            <div class="cons-panel"><div class="cons-panel-h"><h3>Gmail</h3></div>
                <div class="cons-muted">${c.gmail_connected ? '● Connected: ' + escapeHtml(c.gmail_account || '') : 'Not connected - emails can\'t be drafted or sent yet.'}</div>
                <div class="cons-job-acts">${c.gmail_connected ? gmailManageButtons(c) : `<button type="button" class="btn btn-primary btn-sm" id="cons-prof-gmail">🔑 Connect with App Password</button>`}</div>
            </div>
            <div class="cons-panel"><div class="cons-panel-h"><h3>Application answers <small>(emails + Chrome extension)</small></h3><button type="button" class="btn btn-secondary btn-sm" id="cons-prof-af">Edit</button></div>
                ${answered.length ? answered.map(([k, label]) => kv(label, a[k])).join('') : '<div class="cons-muted">Not filled yet - notice period, CTC, F2F, visa and sponsorship questions will be left for you.</div>'}
            </div>
            ${(window.CURRENT_USER || {}).admin ? `<div class="cons-job-acts"><button type="button" class="btn-trigger-reassign btn btn-secondary btn-sm" data-id="${c.id}" data-name="${escapeHtml(c.name)}">Assign to another recruiter</button>
                <button type="button" class="btn btn-secondary btn-sm" id="cons-prof-delete" style="color:#ef4444;">🗑️ Delete consultant</button></div>`
                : `<div class="cons-job-acts"><button type="button" class="btn btn-secondary btn-sm" id="cons-prof-delete" style="color:#ef4444;">🗑️ Delete consultant</button></div>`}
        </div>
    </div>`;
    document.getElementById('cons-prof-edit').addEventListener('click', () => openConsultantModal(c));
    document.getElementById('cons-prof-af').addEventListener('click', () => { openConsultantModal(c); const d = document.getElementById('af-section'); if (d) d.open = true; });
    document.getElementById('cons-prof-upload').addEventListener('click', () => openUploadResumeModal(c.id, c.name));
    document.getElementById('cons-prof-gmail')?.addEventListener('click', () => openAppPasswordModal(c.id, c.name, c.email || ''));
    document.getElementById('cons-prof-delete').addEventListener('click', () => deleteConsultant(c.id, c.name));
}

(function initConsultantLayout() {
    document.querySelectorAll('.cons-view-btn').forEach(b => b.addEventListener('click', () => setConsView(b.dataset.view)));
    setConsView(consUi.view);
    document.getElementById('filter-consultants-search')?.addEventListener('input', () => renderConsultantCards());
})();

// =========================================================================
// Jobs as cards (like NextRaise): match ring for the selected consultant, Save / Email recruiter /
// Optimize resume / Apply; right panel with the consultant and the company career sites we read.
// The table view stays one click away.
// =========================================================================
const jobsUi = { view: 'cards', boards: null, open: new Set(), roles: [] };

function setJobsView(view) {
    jobsUi.view = view;
    const cards = document.getElementById('jobs-cards-wrap'), table = document.getElementById('jobs-table-view');
    if (cards) cards.hidden = view !== 'cards';
    if (table) table.hidden = view !== 'table';
}

function jobAgo(ts) {
    if (!ts) return '';
    const d = new Date(String(ts).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(ts)) ? '' : 'Z'));
    if (isNaN(d)) return '';
    const h = Math.max(0, (Date.now() - d.getTime()) / 3600000);
    if (h < 1) return 'just now';
    if (h < 24) return `${Math.floor(h)}h ago`;
    const days = Math.floor(h / 24);
    return days === 1 ? '1 day ago' : `${days} days ago`;
}

// The consultant sets the search: market, role and experience, exactly as on their Matched jobs.
function jobsApplyConsultant(c) {
    state.jobsFor = c ? c.id : null;
    state.jobsSearched = true;
    const query = document.getElementById('filter-query'), loc = document.getElementById('filter-location');
    if (query) query.value = c ? consCoreTitle(c.title) : '';
    if (loc) loc.value = '';
    jobsUi.roles = [];
    jobsMountRoles();
    setJobsExperience(c ? c.experience_years : null);
    const market = document.getElementById('filter-country');
    if (market && c && !market.disabled) market.value = consCountry(c);
    syncJobsMarketUi();
    jobsFillConsultants();
}

function jobsFillConsultants() {
    const sel = document.getElementById('jobs-side-consultant');
    const c = jobsActiveConsultant();
    if (sel) {
        sel.innerHTML = '<option value="">All consultants</option>' + (state.consultants || []).map(x => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join('');
        sel.value = c ? String(c.id) : '';
    }
    const wrap = document.getElementById('jobs-market-wrap');
    if (wrap) wrap.hidden = !!c;
    const who = document.getElementById('jobs-who');
    if (who) who.textContent = c ? [c.title, c.experience_years ? `${c.experience_years}+ yrs` : '', consMarket(c)].filter(Boolean).join(' · ') : '';
}

function jobsOnTabOpen() {
    const c = jobsActiveConsultant();
    jobsFillConsultants();
    if (state.jobsSearched && state.jobsFor === (c ? c.id : null)) return;
    jobsApplyConsultant(c);
    searchJobs(false);
}

// The consultants can arrive after the tab has opened: their search replaces the empty one, unless something was already typed.
function jobsConsultantsLoaded() {
    jobsFillConsultants();
    const c = jobsActiveConsultant();
    if (state.activeTab !== 'jobs' || !c || state.jobsFor || document.getElementById('filter-query')?.value.trim()) return;
    jobsApplyConsultant(c);
    searchJobs(false);
}

function jobsActiveConsultant() {
    if (state.jobsAll) return null;
    return (state.consultants || []).find(c => c.id === state.activeConsultantId) || null;
}

function renderJobCards(jobs) {
    const box = document.getElementById('jobs-cards');
    if (!box) return;
    renderJobsSide();
    jobsFillConsultants();
    const c = jobsActiveConsultant();
    const list = jobs || [];
    const countEl = document.getElementById('jobs-cards-count');
    const country = document.getElementById('filter-country')?.value || 'United States';
    if (countEl) countEl.textContent = `${list.length} job${list.length === 1 ? '' : 's'} · ${country}${c ? ' · best skills match first' : ''}`;
    if (!list.length) {
        const company = (document.getElementById('filter-source')?.value || '') === 'Company site';
        box.innerHTML = `<div class="cons-empty">No jobs match these filters.${company
            ? ' Company-site jobs show by posting date - try <b>Posted within: Last week</b>, or <b>Refresh company jobs</b> under Company career sites.'
            : ' Try <b>Posted within: Last week</b>, fewer words in Role / skills, or <b>🔄 Find new jobs from portals</b> above.'}</div>`;
        return;
    }
    renderJobResults(box, list, c, 'jobs');
}

async function loadCareerBoards(force) {
    if (jobsUi.boards && !force) return jobsUi.boards;
    try {
        const res = await fetch('/api/career-boards');
        jobsUi.boards = res.ok ? await res.json() : null;
    } catch (e) { jobsUi.boards = null; }
    return jobsUi.boards;
}

async function renderJobsSide() {
    const side = document.getElementById('jobs-side');
    if (!side) return;
    const b = await loadCareerBoards(false);
    side.innerHTML = `
        <div class="cons-panel">
            <div class="cons-panel-h"><h3>🏢 Company career sites</h3></div>
            <div class="cons-muted">${b ? `${b.active} companies read for free (${escapeHtml((b.portals || []).join(', '))}).` : 'Company list unavailable.'}
                ${b && b.syncing ? '<br><b>Reading their job lists now…</b>' : ''}</div>
            <div class="cons-job-acts">
                <button type="button" class="btn btn-secondary btn-sm" id="jobs-boards-show">Show only company jobs</button>
                <button type="button" class="btn btn-secondary btn-sm" id="jobs-boards-sync" ${b && b.syncing ? 'disabled' : ''}>Refresh company jobs</button>
            </div>
            <div style="margin-top:10px;">
                <input type="text" id="jobs-board-url" class="form-control" placeholder="Add a company: paste its careers link">
                <button type="button" class="btn btn-primary btn-sm" id="jobs-board-add" style="margin-top:6px; width:100%;">Add company</button>
                <div id="jobs-board-msg" class="cons-muted" style="margin-top:6px;"></div>
            </div>
            <details style="margin-top:8px;"><summary class="cons-muted" style="cursor:pointer;">See the companies</summary>
                <div class="jobs-board-list">${b ? b.boards.map(x => `<div class="cons-kv"><span>${escapeHtml(x.company || x.slug)} <small>(${escapeHtml(x.portal)})</small></span><b>${x.last_checked_at ? (x.last_error ? '<span style="color:#b45309" title="' + escapeHtml(x.last_error) + '">error</span>' : (x.last_job_count || 0) + ' jobs') : 'not read yet'}</b></div>`).join('') : ''}</div>
            </details>
        </div>`;
    document.getElementById('jobs-boards-show').addEventListener('click', () => {
        const src = document.getElementById('filter-source');
        if (src) { src.value = 'Company site'; src.dispatchEvent(new Event('change')); }
    });
    document.getElementById('jobs-boards-sync').addEventListener('click', async () => {
        await fetch('/api/career-boards/sync', { method: 'POST' });
        showToast('Reading every company\'s career site in the background (free). New jobs appear in a few minutes.', 'success', 6000);
        await loadCareerBoards(true);
        renderJobsSide();
    });
    document.getElementById('jobs-board-add').addEventListener('click', async () => {
        const url = document.getElementById('jobs-board-url').value.trim();
        const msg = document.getElementById('jobs-board-msg');
        if (!url) return;
        msg.textContent = 'Checking that careers site…';
        const res = await fetch('/api/career-boards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { msg.textContent = d.error || 'Could not add it.'; msg.style.color = '#b91c1c'; return; }
        msg.style.color = '';
        msg.textContent = d.status === 'exists' ? `${d.company} is already on the list.`
            : `Added ${d.company}${d.sync ? ` - ${d.sync.new} new job${d.sync.new === 1 ? '' : 's'} from the last two weeks` : ''}.`;
        await loadCareerBoards(true);
        if (d.status === 'added') searchJobs(false);
    });
}

function jobsMountRoles() {
    rolePicker(document.getElementById('jobs-roles'), {
        get: () => jobsUi.roles,
        set: v => {
            jobsUi.roles = v;
            const q = document.getElementById('filter-query'), c = jobsActiveConsultant();     // picked roles replace the title keyword
            if (v.length && q && c && q.value.trim() === consCoreTitle(c.title)) q.value = '';
        },
        countsBody: () => ({
            country: document.getElementById('filter-country')?.value || 'United States',
            location: document.getElementById('filter-location')?.value?.trim() || '',
            source: document.getElementById('filter-source')?.value || 'All',
            type_filter: document.getElementById('filter-job-type')?.value || '',
            posted_within_hours: parseInt(document.getElementById('filter-posted')?.value) || 24,
        }),
        onChange: () => searchJobs(false),
    });
}

(function initJobCards() {
    setJobsView('cards');
    document.getElementById('filter-posted')?.addEventListener('change', () => searchJobs(false));
    document.getElementById('filter-work-model')?.addEventListener('change', () => searchJobs(false));
    document.getElementById('jobs-side-toggle')?.addEventListener('click', () => {
        const side = document.getElementById('jobs-side');
        if (side) side.hidden = !side.hidden;
    });
    document.getElementById('jobs-side-consultant')?.addEventListener('change', e => {
        const id = parseInt(e.target.value);
        if (id) setActiveConsultant(id); else state.jobsAll = true;
        jobsApplyConsultant(jobsActiveConsultant());
        searchJobs(false);
    });
    jobsMountRoles();
    // company career sites are mostly full-time: picking them shows all job types
    document.getElementById('filter-source')?.addEventListener('change', e => {
        if (e.target.value === 'Company site') {
            const t = document.getElementById('filter-job-type');
            if (t) t.value = '';
            const p = document.getElementById('filter-posted');
            if (p && p.value === '24') p.value = '168';
        }
    }, true);       // capture: runs before the listener that searches
})();

// =========================================================================
// Role picker (like NextRaise): search roles, picked roles as chips, categories with real job counts.
// opts: { get(): [labels], set(labels), countsBody(): filters for /api/jobs/role-counts, onChange() }
// =========================================================================
const rolePickerCache = {};

function rolePicker(host, opts) {
    if (!host) return;
    let draft = [...opts.get()];
    let open = false;
    const label = () => {
        const s = opts.get();
        return s.length === 0 ? 'All roles' : s.length === 1 ? s[0] : `${s[0]} +${s.length - 1}`;
    };
    host.classList.add('rp');
    host.innerHTML = `<button type="button" class="rp-btn form-control" title="Pick one or more roles">${escapeHtml(label())} <span class="rp-caret">▾</span></button>
        <div class="rp-panel" hidden>
            <input type="text" class="form-control rp-search" placeholder="Search roles…">
            <div class="rp-chips"></div>
            <div class="rp-cats"><div class="cons-muted" style="padding:10px;">Counting jobs…</div></div>
            <div class="rp-foot"><button type="button" class="btn btn-secondary btn-sm rp-clear">Clear</button>
                <button type="button" class="btn btn-primary btn-sm rp-done">Show jobs</button></div>
        </div>`;
    const btn = host.querySelector('.rp-btn'), panel = host.querySelector('.rp-panel');
    const chips = () => {
        host.querySelector('.rp-chips').innerHTML = draft.map(r => `<span class="rp-chip">${escapeHtml(r)} <button type="button" data-r="${escapeHtml(r)}" title="Remove">×</button></span>`).join('');
        host.querySelectorAll('.rp-chip button').forEach(b => b.addEventListener('click', () => {
            draft = draft.filter(x => x !== b.dataset.r);
            host.querySelectorAll('.rp-role input').forEach(i => { i.checked = draft.includes(i.value); });
            chips();
        }));
    };
    const renderCats = (data) => {
        const q = host.querySelector('.rp-search').value.trim().toLowerCase();
        const cats = (data.categories || []).map(c => {
            const roles = c.roles.filter(r => !q || r.label.toLowerCase().includes(q) || c.name.toLowerCase().includes(q));
            if (!roles.length) return '';
            const expanded = q || roles.some(r => draft.includes(r.label));
            const picked = roles.filter(r => draft.includes(r.label)).length;
            return `<div class="rp-cat"><button type="button" class="rp-cat-h">${escapeHtml(c.name)}${picked ? ` <i>${picked}</i>` : ''}<span>${c.count}</span><b>${expanded ? '▾' : '▸'}</b></button>
                <div class="rp-roles" ${expanded ? '' : 'hidden'}>${roles.map(r => `<label class="rp-role"><input type="checkbox" value="${escapeHtml(r.label)}" ${draft.includes(r.label) ? 'checked' : ''}>
                    <span>${escapeHtml(r.label)}</span><em>${r.count}</em></label>`).join('')}</div></div>`;
        }).join('');
        const box = host.querySelector('.rp-cats');
        box.innerHTML = cats || '<div class="cons-muted" style="padding:10px;">No role matches that search.</div>';
        box.querySelectorAll('.rp-cat-h').forEach(h => h.addEventListener('click', () => {
            const list = h.nextElementSibling;
            list.hidden = !list.hidden;
            h.querySelector('b').textContent = list.hidden ? '▸' : '▾';
        }));
        box.querySelectorAll('.rp-role input').forEach(i => i.addEventListener('change', () => {
            draft = i.checked ? [...new Set([...draft, i.value])] : draft.filter(x => x !== i.value);
            chips();
        }));
    };
    const load = async () => {
        const body = opts.countsBody();
        const key = JSON.stringify(body);
        if (!rolePickerCache[key]) {
            try {
                const res = await fetch('/api/jobs/role-counts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                rolePickerCache[key] = res.ok ? await res.json() : { categories: [] };
            } catch (e) { rolePickerCache[key] = { categories: [] }; }
        }
        if (open) renderCats(rolePickerCache[key]);
        host._rpData = rolePickerCache[key];
    };
    const close = (apply) => {
        if (!open) return;
        open = false;
        panel.hidden = true;
        document.removeEventListener('mousedown', outside, true);
        const changed = JSON.stringify([...draft].sort()) !== JSON.stringify([...opts.get()].sort());
        if (apply && changed) {
            opts.set([...draft]);
            btn.firstChild.textContent = label() + ' ';
            opts.onChange();
        } else {
            draft = [...opts.get()];
        }
    };
    const outside = (e) => { if (!host.contains(e.target)) close(true); };
    btn.addEventListener('click', () => {
        if (open) { close(true); return; }
        open = true;
        draft = [...opts.get()];
        panel.hidden = false;
        chips();
        host.querySelector('.rp-search').value = '';
        host.querySelector('.rp-cats').innerHTML = '<div class="cons-muted" style="padding:10px;">Counting jobs…</div>';
        document.addEventListener('mousedown', outside, true);
        load();
        host.querySelector('.rp-search').focus();
    });
    host.querySelector('.rp-search').addEventListener('input', () => { if (host._rpData) renderCats(host._rpData); });
    host.querySelector('.rp-clear').addEventListener('click', () => {
        draft = [];
        chips();
        if (host._rpData) renderCats(host._rpData);
    });
    host.querySelector('.rp-done').addEventListener('click', () => close(true));
    host.addEventListener('keydown', e => { if (e.key === 'Escape') close(false); });
}

// The Word-resume preview libraries (170 KB) load the first time a resume preview opens, not with every page.
let docxPreviewLoading = null;
function loadDocxPreview() {
    if (window.docx && window.docx.renderAsync) return Promise.resolve();
    if (!docxPreviewLoading) {
        const add = src => new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
        });
        docxPreviewLoading = add('/static/vendor/jszip.min.js?v=3').then(() => add('/static/vendor/docx-preview.min.js?v=3'))
            .catch(() => { docxPreviewLoading = null; });          // the text preview is shown instead; the next try loads again
    }
    return docxPreviewLoading;
}

// =========================================================================
// Super Apply: the hiring team at the job's company (Apollo). Searching is free; each email is 1 credit and
// only a VERIFIED email is used; the email itself is the normal draft (plan -> write -> check, resume attached).
// =========================================================================
const superApply = { job: null, candId: null };

async function openSuperApply(job, candId) {
    if (!job) return;
    if (!candId) { showToast('Pick the consultant first.', 'warning'); return; }
    superApply.job = job;
    superApply.candId = candId;
    const cand = (state.consultants || []).find(c => c.id === candId);
    const $ = id => document.getElementById(id);
    $('sa-job').innerHTML = `<b>${escapeHtml(job.title || '')}</b> · ${escapeHtml(job.company || '')}${job.location ? ' · ' + escapeHtml(job.location) : ''}
        <div class="cons-muted">For ${escapeHtml(cand ? cand.name : 'the consultant')}</div>`;
    $('sa-people').innerHTML = '';
    $('sa-status').innerHTML = '<span class="cons-muted">Looking up the hiring team at ' + escapeHtml(job.company || 'this company') + ' (free)…</span>';
    $('modal-super-apply').style.display = 'flex';
    try {
        const res = await fetch('/api/super-apply/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job_id: job.id }) });
        const d = await res.json().catch(() => ({}));
        if (superApply.job !== job) return;
        if (!res.ok) {
            $('sa-status').innerHTML = `<span class="sa-err">${escapeHtml(d.error || 'Apollo search failed.')}</span>`;
            if (d.plan_blocked) superApplyManual(job);
            return;
        }
        if (!(d.people || []).length) {
            $('sa-status').innerHTML = `<span class="cons-muted">Apollo found no recruiters or HR at <b>${escapeHtml(d.company)}</b> in this country. No credits used.</span>`;
            return;
        }
        $('sa-status').innerHTML = d.worldwide
            ? `<span class="cons-muted">Nobody at ${escapeHtml(d.company)} in ${escapeHtml(d.country)} on Apollo - ${d.people.length} people in other countries. Check the location before using a credit.</span>`
            : `<span class="cons-muted">${d.people.length} people at ${escapeHtml(d.company)} - recruiters first. Pick 1-2 and get their email.</span>`;
        $('sa-people').innerHTML = d.people.map(p => `
            <div class="sa-person" data-id="${escapeHtml(p.id)}">
                <div class="sa-p-main"><b>${escapeHtml(p.name)}</b><span>${escapeHtml(p.title)}${p.location ? ' · ' + escapeHtml(p.location) : ''}</span>
                    ${p.linkedin_url ? `<a href="${escapeHtml(p.linkedin_url)}" target="_blank" rel="noopener">LinkedIn ↗</a>` : ''}</div>
                <div class="sa-p-act">
                    ${p.saved && p.verified && p.email ? `<div class="sa-email">✓ ${escapeHtml(p.email)} <span class="cons-muted">(saved)</span></div>
                        <button type="button" class="btn btn-primary btn-sm sa-draft-saved" data-email="${escapeHtml(p.email)}">✉️ Create Gmail draft with resume</button>`
                        : p.saved ? '<span class="sa-warn">No verified email (checked before - no credit again)</span>'
                        : p.has_email === false ? '<span class="cons-muted" title="Apollo has no email for this person">no email in Apollo</span>'
                        : '<button type="button" class="btn btn-secondary btn-sm sa-reveal">Get verified email · 1 credit</button>'}
                </div>
            </div>`).join('');
        $('sa-people').querySelectorAll('.sa-reveal').forEach(btn => btn.addEventListener('click', () => superApplyReveal(btn)));
        $('sa-people').querySelectorAll('.sa-draft-saved').forEach(btn => btn.addEventListener('click', () => {
            if (!(state.jobs || []).some(x => x.id === job.id)) state.jobs = [...(state.jobs || []), job];
            createJobDraft(job.id, superApply.candId, btn.dataset.email, btn);
        }));
    } catch (e) {
        $('sa-status').innerHTML = '<span class="sa-err">Could not reach Job Hunt. Try again.</span>';
    }
}

// Apollo's Free plan has no API: the recruiter finds the person in Apollo / LinkedIn themselves (Apollo's own site
// still reveals emails with the plan's credits) and pastes the email - nothing is guessed here.
function superApplyManual(job) {
    const co = job.company || '';
    const apollo = 'https://app.apollo.io/#/people?qKeywords=' + encodeURIComponent(co);
    const linkedin = 'https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent(`recruiter ${co}`);
    const box = document.getElementById('sa-people');
    box.innerHTML = `<div class="sa-manual">
        <b>Free way</b>
        <ol>
            <li>Find a recruiter or HR person at <b>${escapeHtml(co || 'the company')}</b>:
                <a href="${apollo}" target="_blank" rel="noopener">Search in Apollo ↗</a> (the Apollo website shows their verified email for 1 credit)
                or <a href="${linkedin}" target="_blank" rel="noopener">Recruiters on LinkedIn ↗</a></li>
            <li>Paste their work email here - only one you verified, never a guessed one:</li>
        </ol>
        <div class="sa-manual-row">
            <input type="email" id="sa-manual-email" class="form-control" placeholder="name@company.com">
            <button type="button" class="btn btn-primary btn-sm" id="sa-manual-draft">✉️ Create Gmail draft with resume</button>
        </div>
        <div id="sa-manual-msg" class="sa-warn"></div>
    </div>`;
    document.getElementById('sa-manual-draft').addEventListener('click', e => {
        const email = document.getElementById('sa-manual-email').value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) {
            document.getElementById('sa-manual-msg').textContent = 'Enter a full email address, like name@company.com.';
            return;
        }
        document.getElementById('sa-manual-msg').textContent = '';
        if (!(state.jobs || []).some(x => x.id === job.id)) state.jobs = [...(state.jobs || []), job];
        createJobDraft(job.id, superApply.candId, email, e.currentTarget);
    });
}

async function superApplyReveal(btn) {
    const row = btn.closest('.sa-person');
    const name = row.querySelector('b').textContent;
    if (!confirm(`Get ${name}'s email from Apollo?\n\nThis uses 1 Apollo credit (none if Apollo can't match the person). Only a verified email is used.`)) return;
    btn.disabled = true;
    btn.textContent = 'Getting email…';
    const job = superApply.job;
    try {
        const res = await fetch('/api/super-apply/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ job_id: job.id, person_id: row.dataset.id }) });
        const d = await res.json().catch(() => ({}));
        const act = row.querySelector('.sa-p-act');
        if (!res.ok) { act.innerHTML = `<span class="sa-err">${escapeHtml(d.error || 'Apollo error')}</span>`; return; }
        if (!d.verified) { act.innerHTML = `<span class="sa-warn">${escapeHtml(d.note || 'No verified email.')}</span>`; return; }
        if (d.saved_on_job) job.recruiter_email = d.email;
        if (d.name) row.querySelector('b').textContent = d.name;          // the full name, unmasked by the match
        act.innerHTML = `<div class="sa-email">✓ ${escapeHtml(d.email)}</div>
            <button type="button" class="btn btn-primary btn-sm sa-draft">✉️ Create Gmail draft with resume</button>`;
        act.querySelector('.sa-draft').addEventListener('click', e => {
            if (!(state.jobs || []).some(x => x.id === job.id)) state.jobs = [...(state.jobs || []), job];
            createJobDraft(job.id, superApply.candId, d.email, e.currentTarget);
        });
    } catch (e) {
        btn.disabled = false;
        btn.textContent = 'Get verified email · 1 credit';
    }
}

(function initSuperApply() {
    document.getElementById('btn-close-super-apply')?.addEventListener('click', () => {
        document.getElementById('modal-super-apply').style.display = 'none';
        superApply.job = null;
    });
})();

// =========================================================================
// Job page: one job, opened from a job card - Overview (match, tailor, hiring team, description + the 4-step
// checklist and the resume used), Company (its other jobs) and Hiring team (Apollo search is free; each new email
// is 1 credit; people revealed before - by anyone, for any job at the company - are saved and never paid twice).
// =========================================================================
const jp = { job: null, candId: null, back: 'jobs', data: null, pane: 'overview', team: null, teamError: null, filter: 'all', ticked: new Set(), resume: '', seq: 0 };

function jpCand() {
    return (state.consultants || []).find(c => c.id === jp.candId) || null;
}

async function openJobPage(job, candId, backTab) {
    if (!job) return;
    jp.job = job;
    jp.candId = candId || state.activeConsultantId || null;
    jp.back = backTab || state.activeTab || 'jobs';
    jp.pane = 'overview';
    jp.team = null;
    jp.teamWorldwide = '';
    jp.teamError = null;
    jp.filter = 'all';
    jp.ticked = new Set();
    jp.resume = '';
    jp.data = null;
    if (!(state.jobs || []).some(x => x.id === job.id)) state.jobs = [...(state.jobs || []), job];   // Tailor / drafts look it up there
    switchTab('jobpage');
    document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active',
        (tabAliasMap[el.getAttribute('data-tab')] || el.getAttribute('data-tab')) === (tabAliasMap[jp.back] || jp.back)));
    window.scrollTo(0, 0);
    jpRender();
    await jpLoad();
}

async function jpLoad() {
    const seq = ++jp.seq;
    try {
        const res = await fetch(`/api/jobs/${jp.job.id}/page${jp.candId ? `?candidate_id=${jp.candId}` : ''}`);
        const d = await res.json().catch(() => ({}));
        if (seq !== jp.seq) return;
        if (!res.ok) { showToast(d.error || 'Could not open the job.', 'error'); return; }
        jp.data = d;
        jp.job = { ...jp.job, ...d.job };
        const forJob = (d.versions || []).find(v => v.for_job || v.job_id === jp.job.id);
        if (!jp.resume) jp.resume = forJob ? String(forJob.id) : 'original';
    } catch (e) {
        if (seq === jp.seq) showToast('Could not reach Job Hunt.', 'error');
    }
    jpRender();
}

function jpSteps() {
    const d = jp.data || {};
    const app = d.application || {};
    const tailored = (d.versions || []).some(v => v.for_job || v.job_id === jp.job.id);
    return {
        resume: !!(d.resume && d.resume.on_file),
        tailored,
        emailed: !!app.drafted_at || ['email', 'both'].includes(app.apply_method),
        applied: ['portal', 'both'].includes(app.apply_method),
    };
}

function jpRender() {
    const box = document.getElementById('jobpage-root');
    if (!box || !jp.job) return;
    const j = jp.job;
    const saved = (jp.data && jp.data.contacts) || [];
    const opts = (state.consultants || []).map(c => `<option value="${c.id}" ${c.id === jp.candId ? 'selected' : ''}>${escapeHtml(c.name)}${c.title ? ' - ' + escapeHtml(c.title) : ''}</option>`).join('');
    const teamCount = jp.team ? jp.team.length : null;
    const badge = teamCount != null ? `${teamCount}${saved.length ? ` · ${saved.length} saved` : ''}` : (saved.length ? `${saved.length} saved` : '');
    box.innerHTML = `
        <div class="jp-top">
            <button type="button" class="jp-back" id="jp-back">← Back</button>
            <div class="jp-top-right">
                <label for="jp-cons">For</label>
                <select id="jp-cons" class="form-control">${opts ? '<option value="">Choose the consultant</option>' + opts : '<option value="">No consultants yet</option>'}</select>
                <button type="button" class="btn btn-secondary btn-sm" id="jp-save">Save</button>
                ${j.url ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(j.url)}" target="_blank" rel="noopener" data-jh-apply="1" data-job-id="${j.id}" data-cand-id="${jp.candId || ''}">Original job post ↗</a>` : ''}
            </div>
        </div>
        <div class="jp-tabs" role="tablist">
            <button type="button" role="tab" class="jp-tab ${jp.pane === 'overview' ? 'active' : ''}" data-pane="overview" aria-selected="${jp.pane === 'overview'}">Overview</button>
            <button type="button" role="tab" class="jp-tab ${jp.pane === 'company' ? 'active' : ''}" data-pane="company" aria-selected="${jp.pane === 'company'}">Company</button>
            <button type="button" role="tab" class="jp-tab ${jp.pane === 'team' ? 'active' : ''}" data-pane="team" aria-selected="${jp.pane === 'team'}">Hiring team${badge ? ` <span class="jp-badge">${badge}</span>` : ''}</button>
        </div>
        <div id="jp-pane"></div>`;
    document.getElementById('jp-back').addEventListener('click', () => switchTab(jp.back));
    document.getElementById('jp-cons').addEventListener('change', e => {
        jp.candId = parseInt(e.target.value) || null;
        jp.resume = '';
        jpLoad();
    });
    document.getElementById('jp-save').addEventListener('click', async e => {
        if (!jp.candId) { showToast('Choose the consultant first.', 'warning'); return; }
        const res = await fetch(`/api/jobs/${j.id}/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ candidate_id: jp.candId }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { showToast(d.error || 'Could not save.', 'error'); return; }
        e.target.textContent = '✓ Saved';
        e.target.disabled = true;
    });
    box.querySelectorAll('.jp-tab').forEach(t => t.addEventListener('click', () => { jp.pane = t.dataset.pane; jpRender(); }));
    const pane = document.getElementById('jp-pane');
    if (jp.pane === 'company') jpCompany(pane);
    else if (jp.pane === 'team') jpTeam(pane);
    else jpOverview(pane);
}

// ------------------------------------------------------------- Overview
function jpOverview(pane) {
    const j = jp.job, c = jpCand(), d = jp.data || {};
    const m = c ? (d.skill_match || null) : null;
    const steps = jpSteps();
    const done = [steps.resume, steps.tailored, steps.emailed, steps.applied].filter(Boolean).length;
    const company = (j.source || '').toLowerCase().startsWith('company site');
    const forJob = (d.versions || []).filter(v => v.for_job || v.job_id === j.id);
    const desc = (j.full_description || j.description || '').trim();
    const saved = (d.contacts || []);
    const step = (n, ok, title, sub, action) => `
        <div class="jp-step ${ok ? 'done' : ''}">
            <span class="jp-step-n" aria-hidden="true">${ok ? '✓' : n}</span>
            <div><b>${title}</b><div class="jp-muted">${sub}</div>${action || ''}</div>
        </div>`;
    const versionOpts = [`<option value="original" ${jp.resume === 'original' ? 'selected' : ''}>${escapeHtml((d.resume && d.resume.filename) || 'Original resume')} (original)</option>`]
        .concat((d.versions || []).map(v => `<option value="${v.id}" ${String(v.id) === jp.resume ? 'selected' : ''}>${escapeHtml(v.filename)}${v.job_id === j.id ? ' (tailored for this job)' : ''}</option>`)).join('');
    const contactRow = p => p.verified
        ? `<div class="jp-person saved"><div class="jp-avatar">${consInitials(p.name)}</div>
            <div class="jp-grow"><b>${escapeHtml(p.name)}</b> <span class="jp-pill">SAVED</span><div class="jp-muted">${escapeHtml(p.title || '')} · ${escapeHtml(p.email)}</div></div>
            ${jpLinkedIn(p)}<button type="button" class="btn btn-primary btn-sm jp-draft-one" data-email="${escapeHtml(p.email)}">Gmail draft with resume</button></div>`
        : `<div class="jp-person"><div class="jp-avatar">${consInitials(p.name)}</div>
            <div class="jp-grow"><b>${escapeHtml(p.name)}</b><div class="jp-muted">${escapeHtml(p.title || '')} · no verified email</div></div>${jpLinkedIn(p)}</div>`;
    pane.innerHTML = `
    <div class="jp-grid">
        <div class="jp-main">
            <section class="jp-card jp-head">
                <div class="jp-head-info">
                    <div class="jp-head-row">
                        <div class="jc-logo">${consInitials(j.company || j.title)}</div>
                        <div>
                            <div class="jp-muted"><b class="jp-ink">${escapeHtml(j.company || 'Company not shown')}</b>${j.scraped_at ? ` · ${company ? 'posted' : 'found'} ${escapeHtml(jobAgo(j.scraped_at))}` : ''}</div>
                            <h2 class="jp-title">${escapeHtml(j.title || 'Untitled requirement')}</h2>
                        </div>
                    </div>
                    <div class="jp-facts">
                        ${j.location ? `<div>📍 ${escapeHtml(j.location)}</div>` : ''}
                        ${j.type_label || j.job_type ? `<div>${escapeHtml(j.type_label || j.job_type)}</div>` : ''}
                        ${j.experience && j.experience.label && j.experience.source ? `<div>${escapeHtml(j.experience.label)}</div>` : ''}
                        ${j.salary && !/^Rate on Discussion/i.test(j.salary) ? `<div>${escapeHtml(j.salary)}</div>` : ''}
                        <div>Source: ${escapeHtml(j.source || 'Portal')}</div>
                    </div>
                </div>
                <div class="jp-match">
                    <div class="jp-label">${c ? `MATCH FOR ${escapeHtml(c.name.toUpperCase())}` : 'MATCH'}</div>
                    ${!c ? '<div class="jp-muted">Choose the consultant above to see the match.</div>'
                        : !m ? '<div class="jp-muted">Loading the match…</div>'
                        : m.no_profile ? '<div class="jp-muted">This consultant has no skills or resume on file. Add them to see the match.</div>'
                        : !m.asked ? '<div class="jp-muted">This posting names no skills we recognise.</div>'
                        : `${m.pct != null ? `<div class="jp-pct"><span>${m.pct}%</span><em>${escapeHtml(jobMatchWord(m))}</em></div>` : '<div class="jp-muted">Too few skills named for a percentage.</div>'}
                           <div class="jp-bar-row"><span>Skills this job asks for</span><b>${m.hit.length} of ${m.asked}</b></div>
                           <div class="jp-bar"><div style="width:${Math.round(100 * m.hit.length / m.asked)}%"></div></div>
                           <div class="jp-chips">${m.hit.map(s => `<span class="jp-chip ok">✓ ${escapeHtml(s)}</span>`).join('')}${m.missing.map(s => `<span class="jp-chip no">✗ ${escapeHtml(s)}</span>`).join('')}</div>`}
                </div>
            </section>

            <section class="jp-card">
                <h3>Tailor the resume</h3>
                ${forJob.length
                    ? `<div class="jp-row"><div class="jp-grow">✓ Tailored for this job: <b>${escapeHtml(forJob[0].filename)}</b><div class="jp-muted">Saved ${escapeHtml(String(forJob[0].created_at || '').slice(0, 10))}. Super Apply and email drafts attach it when it is chosen under "Resume used to apply".</div></div>
                        <button type="button" class="btn btn-secondary btn-sm jp-preview" data-v="${forJob[0].id}">Preview</button>
                        <button type="button" class="btn btn-secondary btn-sm jp-tailor">Tailor again</button></div>`
                    : `<div class="jp-row"><div class="jp-grow jp-muted">Match check, choose the changes, review the Word file. The saved file is named after this job.</div>
                        <button type="button" class="btn btn-primary jp-tailor">Tailor resume</button></div>`}
            </section>

            <section class="jp-card">
                <div class="jp-row"><h3 class="jp-grow">Hiring team${j.company ? ` at ${escapeHtml(j.company)}` : ''}</h3><button type="button" class="link-btn jp-open-team">${saved.length ? 'See all →' : 'Find the hiring team →'}</button></div>
                ${j.recruiter_email ? `<div class="jp-person"><div class="jp-avatar">✉</div><div class="jp-grow"><b>${escapeHtml(j.recruiter_name || 'Recruiter on the posting')}</b><div class="jp-muted">${escapeHtml(j.recruiter_email)} · from the job posting</div></div>
                    <button type="button" class="btn btn-primary btn-sm jp-draft-one" data-email="${escapeHtml(j.recruiter_email)}">Gmail draft with resume</button></div>` : ''}
                ${saved.slice(0, 3).map(contactRow).join('')}
                ${!saved.length && !j.recruiter_email ? `<div class="jp-muted">Nobody saved at this company yet. Searching the hiring team is free; each new email is 1 Apollo credit.</div>` : ''}
                <div class="jp-email-row"><label for="jp-rec-email" class="jp-muted">Recruiter email you have</label>
                    <input type="email" id="jp-rec-email" class="form-control form-control-sm" value="${escapeHtml(j.recruiter_email || '')}" placeholder="name@company.com (saves when you leave the box)"></div>
            </section>

            <section class="jp-card">
                <h3>Job description</h3>
                <div class="jp-desc">${desc ? escapeHtml(desc) : '<span class="jp-muted">No description was saved with this job - open the original post.</span>'}</div>
            </section>
        </div>

        <aside class="jp-side">
            <section class="jp-card">
                <div class="jp-row"><h3 class="jp-grow">Checklist for this job</h3><span class="jp-badge">${done} of 4 done</span></div>
                ${step(1, steps.resume, 'Resume on file', steps.resume ? escapeHtml((d.resume && d.resume.filename) || 'On file') : (c ? 'Upload it on the consultant\'s profile' : 'Choose the consultant'))}
                ${step(2, steps.tailored, 'Tailor the resume', steps.tailored ? 'Done - saved for this job' : 'Recommended for this job', steps.tailored ? '' : '<button type="button" class="btn btn-secondary btn-sm jp-tailor">Tailor resume</button>')}
                ${step(3, steps.emailed, 'Email the hiring team', steps.emailed ? 'Draft created' : (saved.some(p => p.verified) ? `${saved.filter(p => p.verified).length} saved - no credit needed` : 'Find recruiters and HR (Apollo)'),
                    '<button type="button" class="btn btn-primary btn-sm jp-open-team">Super Apply</button>')}
                ${step(4, steps.applied, 'Apply on the company site', steps.applied ? 'Applied' : 'The Chrome extension fills the form',
                    (j.url ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(j.url)}" target="_blank" rel="noopener">Apply with Autofill ↗</a>` : '') +
                    (steps.applied ? '' : ' <button type="button" class="link-btn jp-applied">I applied</button>'))}
            </section>
            <section class="jp-card">
                <div class="jp-label">RESUME USED TO APPLY</div>
                <label for="jp-resume" class="sr-only">Resume used to apply</label>
                <select id="jp-resume" class="form-control" ${c ? '' : 'disabled'}>${versionOpts}</select>
                <div class="jp-row" style="margin-top:10px">
                    <button type="button" class="btn btn-secondary btn-sm jp-grow jp-preview">Preview</button>
                    <button type="button" class="btn btn-secondary btn-sm jp-grow" id="jp-download">Download</button>
                    <button type="button" class="btn btn-secondary btn-sm jp-grow" id="jp-export-pdf" hidden>Download PDF</button>
                </div>
                <div class="jp-muted" style="margin-top:8px">Super Apply and the email drafts attach this file.</div>
            </section>
        </aside>
    </div>`;
    pane.querySelectorAll('.jp-tailor').forEach(b => b.addEventListener('click', () => {
        if (!jp.candId) { showToast('Choose the consultant first.', 'warning'); return; }
        jobOptimizeOpen(j.id, jp.candId, null);
    }));
    pane.querySelectorAll('.jp-open-team').forEach(b => b.addEventListener('click', () => { jp.pane = 'team'; jpRender(); }));
    pane.querySelectorAll('.jp-draft-one').forEach(b => b.addEventListener('click', () => jpDraft([b.dataset.email], b)));
    pane.querySelectorAll('.jp-preview').forEach(b => b.addEventListener('click', () => jpPreview(b.dataset.v || jp.resume)));
    document.getElementById('jp-download').addEventListener('click', () => jpDownload(jp.resume));
    const refreshDownload = () => {
        const choice = (jp.data?.versions || []).find(v => String(v.id) === String(jp.resume));
        const pdf = /\.pdf$/i.test(choice?.filename || jp.data?.resume?.filename || '');
        document.getElementById('jp-download').textContent = pdf ? 'Download PDF' : 'Download';
        document.getElementById('jp-export-pdf').hidden = !(choice && !pdf && /\.pdf$/i.test(jp.data?.resume?.filename || ''));
    };
    document.getElementById('jp-export-pdf').addEventListener('click', async () => {
        const choice = (jp.data.versions || []).find(v => String(v.id) === String(jp.resume));
        if (!choice) return;
        try {
            const res = await requestResumePdf('/api/resume-bot/download-pdf', { candidateId: jp.candId }, { review_version_id: choice.id });
            saveResumeBlob(await res.blob(), choice.filename.replace(/\.docx$/i, '.pdf'));
        } catch (e) { showToast(e.message, 'warning'); }
    });
    document.getElementById('jp-resume').addEventListener('change', e => { jp.resume = e.target.value; refreshDownload(); });
    refreshDownload();
    document.getElementById('jp-rec-email').addEventListener('change', e => {
        const v = e.target.value.trim();
        if (v) { saveRecruiterEmail(j.id, v); j.recruiter_email = v; }
    });
    pane.querySelector('.jp-applied')?.addEventListener('click', async () => {
        if (!jp.candId) { showToast('Choose the consultant first.', 'warning'); return; }
        const status = jpSteps().emailed ? 'both' : 'portal';
        const res = await fetch(`/api/jobs/${j.id}/apply-status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, candidate_id: jp.candId }) });
        if (!res.ok) { showToast('Could not mark it applied.', 'error'); return; }
        showToast('Marked as Applied in the consultant\'s Applications.', 'success');
        if (typeof consUi !== 'undefined') consUi.jobs = {};       // Matched jobs shows it as applied when you go back
        jpLoad();
    });
}

function jpLinkedIn(p) {
    if (p.linkedin_url) return `<a class="jp-li" href="${escapeHtml(p.linkedin_url)}" target="_blank" rel="noopener">LinkedIn ↗</a>`;
    const first = String(p.name || '').split(/\s+/)[0].replace(/\*/g, '');
    const q = `${first} ${p.company || jp.job.company || ''}`.trim();
    return `<a class="jp-li" href="https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(q)}" target="_blank" rel="noopener" title="A LinkedIn people search - free">Find on LinkedIn ↗</a>`;
}

// the chosen resume version, or null for the original
function jpVersionId() {
    return jp.resume && jp.resume !== 'original' ? parseInt(jp.resume) : null;
}

async function jpResumeBlob(choice) {
    if (choice && choice !== 'original') {
        const res = await fetch(`/api/optimized-resumes/${choice}/download`);
        if (!res.ok) throw new Error('Could not load the saved resume.');
        const v = (jp.data.versions || []).find(x => String(x.id) === String(choice));
        return { blob: await res.blob(), filename: v ? v.filename : 'resume.docx' };
    }
    const filename = jp.data.resume?.filename;
    const res = await fetch(`/api/consultants/${jp.candId}/resume/download`);
    if (!res.ok) throw new Error((await res.json()).error || 'Could not load the original resume.');
    return { blob: await res.blob(), filename: filename || 'Resume' };
}

function saveResumeBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function jpDownload(choice) {
    if (!jp.candId) { showToast('Choose the consultant first.', 'warning'); return; }
    if (!jp.data) { showToast('Still loading the job - try again in a moment.', 'info'); return; }
    try {
        const { blob, filename } = await jpResumeBlob(choice);
        saveResumeBlob(blob, filename);
    } catch (e) { showToast(e.message, 'error'); }
}

async function jpPreview(choice) {
    if (!jp.candId) { showToast('Choose the consultant first.', 'warning'); return; }
    if (!jp.data) { showToast('Still loading the job - try again in a moment.', 'info'); return; }
    const modal = document.getElementById('modal-jp-preview');
    const body = document.getElementById('jp-preview-body');
    body.innerHTML = '<div class="jp-muted">Opening the resume…</div>';
    modal.style.display = 'flex';
    try {
        const { blob, filename } = await jpResumeBlob(choice);
        document.getElementById('jp-preview-title').textContent = filename;
        if (blob.type === 'application/pdf') {
            const frame = document.createElement('iframe');
            frame.title = filename;
            frame.src = URL.createObjectURL(blob);
            frame.style.cssText = 'width:100%;height:65vh;border:0';
            body.replaceChildren(frame);
            return;
        }
        await loadDocxPreview();
        if (!(window.docx && window.docx.renderAsync)) throw new Error('The preview could not load - use Download.');
        body.innerHTML = '';
        await window.docx.renderAsync(blob, body, null, { inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: true });
    } catch (e) {
        body.innerHTML = `<div class="sa-err">${escapeHtml(e.message)}</div>`;
    }
}

// one Gmail draft per address, each with the chosen resume
async function jpDraft(emails, btn) {
    if (!jp.candId) { showToast('Choose the consultant first.', 'warning'); return; }
    const list = emails.filter(Boolean);
    if (!list.length) return;
    const label = btn ? btn.textContent : '';
    if (btn) btn.disabled = true;
    for (let i = 0; i < list.length; i++) {
        if (btn) btn.textContent = list.length > 1 ? `Creating ${i + 1} of ${list.length}…` : 'Creating draft…';
        await createJobDraft(jp.job.id, jp.candId, list[i], null, jpVersionId());
    }
    if (btn) { btn.disabled = false; btn.textContent = label; }
    jpLoad();
}

// ------------------------------------------------------------- Company
function jpCompany(pane) {
    const j = jp.job, d = jp.data || {};
    const jobs = d.company_jobs || [];
    const saved = d.contacts || [];
    pane.innerHTML = `
    <div class="jp-grid">
        <div class="jp-main">
            <section class="jp-card">
                <div class="jp-head-row"><div class="jc-logo">${consInitials(j.company || j.title)}</div><div><h2 class="jp-title">${escapeHtml(j.company || 'Company not shown')}</h2>
                    <div class="jp-muted">${saved.length} saved contact${saved.length === 1 ? '' : 's'} · ${jobs.length} other job${jobs.length === 1 ? '' : 's'} in Job Hunt</div></div></div>
            </section>
            <section class="jp-card">
                <h3>Other jobs at ${escapeHtml(j.company || 'this company')}</h3>
                ${jobs.length ? jobs.map(x => `<button type="button" class="jp-joblink" data-id="${x.id}"><b>${escapeHtml(x.title || '')}</b><span class="jp-muted">${escapeHtml([x.location, x.source].filter(Boolean).join(' · '))}</span></button>`).join('')
                    : '<div class="jp-muted">No other jobs from this company in Job Hunt.</div>'}
            </section>
        </div>
        <aside class="jp-side">
            <section class="jp-card">
                <h3>Saved hiring contacts</h3>
                ${saved.length ? saved.map(p => `<div class="jp-mini"><b>${escapeHtml(p.name)}</b><div class="jp-muted">${escapeHtml(p.title || '')}${p.verified ? ' · ' + escapeHtml(p.email) : ' · no verified email'}</div></div>`).join('')
                    : '<div class="jp-muted">Nobody saved yet.</div>'}
                <button type="button" class="btn btn-primary btn-sm jp-open-team" style="margin-top:10px">Hiring team</button>
            </section>
        </aside>
    </div>`;
    pane.querySelectorAll('.jp-open-team').forEach(b => b.addEventListener('click', () => { jp.pane = 'team'; jpRender(); }));
    pane.querySelectorAll('.jp-joblink').forEach(b => b.addEventListener('click', async () => {
        const id = parseInt(b.dataset.id);
        const known = (state.jobs || []).find(x => x.id === id);
        openJobPage(known || { id, title: b.querySelector('b').textContent }, jp.candId, jp.back);
    }));
}

// ------------------------------------------------------------- Hiring team
const JP_RECRUITER = /recruit|talent/i;
const JP_HR = /\bhr\b|human|people/i;

async function jpTeam(pane) {
    if (jp.team === null && !jp.teamError) {
        pane.innerHTML = `<div class="jp-card jp-muted">Looking up the hiring team at ${escapeHtml(jp.job.company || 'this company')} (free)…</div>`;
        const job = jp.job;
        try {
            const res = await fetch('/api/super-apply/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job_id: job.id }) });
            const d = await res.json().catch(() => ({}));
            if (jp.job !== job) return;
            if (res.ok) { jp.team = d.people || []; jp.teamWorldwide = d.worldwide ? (d.country || 'this country') : ''; }
            else {
                jp.teamError = d;
                jp.team = (d.saved || []).map(s => ({ ...s, id: s.apollo_id, saved: true, has_email: !!s.email }));
            }
        } catch (e) {
            jp.teamError = { error: 'Could not reach Job Hunt. Try again.' };
            jp.team = [];
        }
        jpRender();
        return;
    }
    const all = jp.team || [];
    const groups = { all: all, ta: all.filter(p => JP_RECRUITER.test(p.title || '')), hr: all.filter(p => !JP_RECRUITER.test(p.title || '') && JP_HR.test(p.title || '')), saved: all.filter(p => p.saved) };
    const shown = groups[jp.filter] || all;
    const ticked = all.filter(p => p.verified && p.email && jp.ticked.has(p.id));
    const verName = jpVersionId() ? ((jp.data && jp.data.versions || []).find(v => v.id === jpVersionId()) || {}).filename : ((jp.data && jp.data.resume && jp.data.resume.filename) || 'Original resume');
    const filterBtn = (key, label) => `<button type="button" class="jp-filter ${jp.filter === key ? 'active' : ''}" data-f="${key}" aria-pressed="${jp.filter === key}">${label} ${groups[key].length}</button>`;
    const err = jp.teamError;
    const row = p => {
        const saved = p.saved, ok = saved && p.verified && p.email;
        const when = saved && p.revealed_at ? `Revealed ${escapeHtml(String(p.revealed_at).slice(0, 10))}${p.revealed_by_name ? ' by ' + escapeHtml(p.revealed_by_name) : ''}${p.emailed_count ? ` · emailed ${p.emailed_count}×` : ''}` : '';
        return `
        <div class="jp-trow ${ok ? 'saved' : ''}" data-id="${escapeHtml(p.id || '')}">
            <input type="checkbox" class="jp-tick" aria-label="Email ${escapeHtml(p.name)}" ${ok ? '' : 'disabled'} ${ok && jp.ticked.has(p.id) ? 'checked' : ''}>
            <div><b class="jp-name">${escapeHtml(p.name)}</b>${saved ? ' <span class="jp-pill">SAVED</span>' : ''}<div class="jp-muted">${escapeHtml(p.title || '')}${p.location ? ' · ' + escapeHtml(p.location) : ''}</div>${when ? `<div class="jp-muted small">${when}</div>` : ''}</div>
            <div class="jp-tcol">
                ${ok ? `<div class="jp-email">✓ ${escapeHtml(p.email)} <button type="button" class="jp-copy" data-email="${escapeHtml(p.email)}">Copy</button></div>`
                    : saved ? `<div class="sa-warn">No verified email${p.email_status ? ` (Apollo: ${escapeHtml(p.email_status)})` : ''} - not used</div>` : ''}
                ${jpLinkedIn(p)}
            </div>
            <div class="jp-tact">
                ${ok ? `<button type="button" class="btn btn-primary btn-sm jp-draft-one" data-email="${escapeHtml(p.email)}">Gmail draft with resume</button>`
                    : saved ? '<span class="jp-muted small">Credit already used - message on LinkedIn instead</span>'
                    : p.has_email === false ? '<span class="jp-muted small">No email in Apollo</span>'
                    : '<button type="button" class="btn btn-secondary btn-sm jp-reveal">Get verified email · 1 credit</button>'}
            </div>
        </div>`;
    };
    pane.innerHTML = `
    <div class="jp-grid">
        <section class="jp-card jp-main jp-team">
            <div class="jp-row jp-team-head">
                <div class="jp-grow"><h3>${all.length} ${all.length === 1 ? 'person' : 'people'} at ${escapeHtml(jp.job.company || 'this company')}</h3>
                    <div class="jp-muted">Found by Apollo · searching is free · each new email is 1 credit · saved people are free</div></div>
                <div class="jp-filters">${filterBtn('all', 'All')}${filterBtn('ta', 'Recruiters / TA')}${filterBtn('hr', 'HR')}${filterBtn('saved', 'Saved')}</div>
            </div>
            ${err ? `<div class="sa-err jp-pad">${escapeHtml(err.error || 'Apollo search failed.')}</div>${err.plan_blocked ? '<div id="jp-manual" class="jp-pad"></div>' : ''}` : ''}
            ${jp.teamWorldwide ? `<div class="jp-note jp-pad" id="jp-team-worldwide">Apollo lists nobody at ${escapeHtml(jp.job.company || 'this company')} in ${escapeHtml(jp.teamWorldwide)} - showing their hiring team in other countries. Check each person's location before using a credit.</div>` : ''}
            ${shown.length ? `<div class="jp-thead"><span></span><span>PERSON</span><span>EMAIL &amp; LINKEDIN</span><span>ACTION</span></div>${shown.map(row).join('')}`
                : `<div class="jp-muted jp-pad">${err ? '' : `Apollo found no recruiters or HR at ${escapeHtml(jp.job.company || 'this company')} in this country. No credits used.`}</div>`}
        </section>
        <aside class="jp-side">
            <section class="jp-card">
                <h3>Email with resume</h3>
                <div class="jp-label">TO (TICKED)</div>
                <div class="jp-to">${ticked.length ? ticked.map(p => escapeHtml(p.name)).join(', ') : '<span class="jp-muted">Tick saved people with a verified email</span>'}</div>
                <div class="jp-label" style="margin-top:12px">RESUME</div>
                <div class="jp-to">${escapeHtml(verName || '')}${jpVersionId() && ((jp.data.versions || []).find(v => v.id === jpVersionId()) || {}).job_id === jp.job.id ? '<div class="jp-ok small">Tailored for this job</div>' : ''}</div>
                <button type="button" class="link-btn" id="jp-change-resume">Change on Overview</button>
                <button type="button" class="btn btn-primary jp-wide" id="jp-draft-ticked" ${ticked.length ? '' : 'disabled'}>Create ${ticked.length || ''} Gmail draft${ticked.length === 1 ? '' : 's'}</button>
                <div class="jp-muted small" style="margin-top:8px">One draft per person, in the consultant's Gmail. You read and send it.</div>
            </section>
        </aside>
    </div>`;
    if (err && err.plan_blocked) jpManual(document.getElementById('jp-manual'));
    pane.querySelectorAll('.jp-filter').forEach(b => b.addEventListener('click', () => { jp.filter = b.dataset.f; jpRender(); }));
    pane.querySelectorAll('.jp-tick').forEach(t => t.addEventListener('change', () => {
        const id = t.closest('.jp-trow').dataset.id;
        if (t.checked) jp.ticked.add(id); else jp.ticked.delete(id);
        jpRender();
    }));
    pane.querySelectorAll('.jp-copy').forEach(b => b.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(b.dataset.email); b.textContent = 'Copied'; } catch (e) { showToast('Copy failed - select the email instead.', 'warning'); }
    }));
    pane.querySelectorAll('.jp-draft-one').forEach(b => b.addEventListener('click', () => jpDraft([b.dataset.email], b)));
    pane.querySelectorAll('.jp-reveal').forEach(b => b.addEventListener('click', () => jpReveal(b)));
    document.getElementById('jp-draft-ticked').addEventListener('click', e => jpDraft(ticked.map(p => p.email), e.currentTarget));
    document.getElementById('jp-change-resume').addEventListener('click', () => { jp.pane = 'overview'; jpRender(); });
}

async function jpReveal(btn) {
    const rowEl = btn.closest('.jp-trow');
    const p = (jp.team || []).find(x => String(x.id) === rowEl.dataset.id);
    if (!p) return;
    if (!confirm(`Get ${p.name}'s email from Apollo?\n\nThis uses 1 Apollo credit (none if Apollo can't match the person). Only a verified email is used.`)) return;
    btn.disabled = true;
    btn.textContent = 'Getting email…';
    const job = jp.job;
    try {
        const res = await fetch('/api/super-apply/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ job_id: job.id, person_id: p.id, title: p.title || '', location: p.location || '' }) });
        const d = await res.json().catch(() => ({}));
        if (jp.job !== job) return;
        if (!res.ok) { showToast(d.error || 'Apollo error', 'error'); btn.disabled = false; btn.textContent = 'Get verified email · 1 credit'; return; }
        if (!d.matched) { showToast(d.note || 'Apollo couldn\'t match this person.', 'warning'); btn.textContent = 'Not matched'; return; }
        Object.assign(p, { saved: true, verified: !!d.verified, email: d.email || '', email_status: d.email_status || '', name: d.name || p.name,
            linkedin_url: d.linkedin_url || p.linkedin_url, revealed_at: new Date().toISOString(), revealed_by_name: d.revealed_by_name || '' });
        if (d.verified) jp.ticked.add(p.id);
        else showToast(d.note || 'No verified email for this person.', 'warning', 6000);
        if (d.saved_on_job) job.recruiter_email = d.email;
        if (jp.data) {
            const c = jp.data.contacts || [];
            if (!c.some(x => x.apollo_id === p.id)) jp.data.contacts = [{ ...p, apollo_id: p.id }, ...c];
        }
        jpRender();
    } catch (e) {
        btn.disabled = false;
        btn.textContent = 'Get verified email · 1 credit';
    }
}

// Apollo Free plan: the same free way as the Super Apply window
function jpManual(box) {
    const co = jp.job.company || '';
    box.innerHTML = `<div class="sa-manual"><b>Free way</b><ol>
        <li>Find a recruiter or HR person at <b>${escapeHtml(co || 'the company')}</b>:
            <a href="https://app.apollo.io/#/people?qKeywords=${encodeURIComponent(co)}" target="_blank" rel="noopener">Search in Apollo ↗</a> or
            <a href="https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent('recruiter ' + co)}" target="_blank" rel="noopener">Recruiters on LinkedIn ↗</a></li>
        <li>Paste their work email here - only one you verified:</li></ol>
        <div class="sa-manual-row"><input type="email" id="jp-manual-email" class="form-control" placeholder="name@company.com">
        <button type="button" class="btn btn-primary btn-sm" id="jp-manual-draft">Create Gmail draft with resume</button></div></div>`;
    document.getElementById('jp-manual-draft').addEventListener('click', e => {
        const email = document.getElementById('jp-manual-email').value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) { showToast('Enter a full email address, like name@company.com.', 'warning'); return; }
        jpDraft([email], e.currentTarget);
    });
}

(function initJobPage() {
    document.getElementById('btn-close-jp-preview')?.addEventListener('click', () => {
        document.getElementById('modal-jp-preview').style.display = 'none';
        const frame = document.querySelector('#jp-preview-body iframe');
        if (frame) { URL.revokeObjectURL(frame.src); frame.remove(); }
    });
    // after the Tailor window closes, the checklist and the resume list show the new version
    document.getElementById('btn-close-draft-optimize')?.addEventListener('click', () => {
        if (jp.job && document.getElementById('tab-jobpage')?.classList.contains('active')) { jp.resume = ''; jpLoad(); }
    });
})();

// =========================================================================
// Contacts: every saved hiring contact (shared by the team). Excel export: admins.
// =========================================================================
const contactsUi = { q: '', company: '', timer: null };

async function loadContacts() {
    const box = document.getElementById('contacts-table');
    if (!box) return;
    const params = new URLSearchParams({ q: contactsUi.q, company: contactsUi.company });
    let d;
    try {
        const res = await fetch(`/api/contacts?${params}`);
        d = await res.json();
        if (!res.ok) throw new Error(d.error || 'Could not load contacts.');
    } catch (e) {
        box.innerHTML = `<div class="cons-empty">${escapeHtml(e.message)}</div>`;
        return;
    }
    const sel = document.getElementById('contacts-company');
    if (sel && sel.options.length <= 1) sel.innerHTML = '<option value="">All companies</option>' + d.companies.map(c => `<option>${escapeHtml(c)}</option>`).join('');
    document.getElementById('contacts-export').style.display = d.can_export ? '' : 'none';
    document.getElementById('contacts-count').textContent = `${d.contacts.length} contact${d.contacts.length === 1 ? '' : 's'}`;
    if (!d.contacts.length) {
        box.innerHTML = `<div class="cons-empty">${contactsUi.q || contactsUi.company ? 'No contacts match.' : 'No saved contacts yet. Open a job, go to <b>Hiring team</b> and get a verified email - it is saved here for the whole team.'}</div>`;
        return;
    }
    box.innerHTML = `<div class="ct-head"><span>PERSON</span><span>COMPANY</span><span>EMAIL &amp; LINKEDIN</span><span>REVEALED</span><span>EMAILED</span></div>` +
        d.contacts.map(p => `
        <div class="ct-row">
            <div><b>${escapeHtml(p.name)}</b><div class="jp-muted">${escapeHtml(p.title || '')}</div></div>
            <div>${escapeHtml(p.company || '')}${p.location ? `<div class="jp-muted">${escapeHtml(p.location)}</div>` : ''}</div>
            <div>${p.verified && p.email ? `<div class="jp-email">✓ ${escapeHtml(p.email)} <button type="button" class="jp-copy" data-email="${escapeHtml(p.email)}">Copy</button></div>` : '<div class="sa-warn">No verified email</div>'}
                ${p.linkedin_url ? `<a class="jp-li" href="${escapeHtml(p.linkedin_url)}" target="_blank" rel="noopener">LinkedIn ↗</a>` : ''}</div>
            <div class="jp-muted">${escapeHtml(String(p.revealed_at || '').slice(0, 10))}${p.revealed_by_name ? ' · ' + escapeHtml(p.revealed_by_name) : ''}</div>
            <div>${p.emailed_count ? `<b>${p.emailed_count} draft${p.emailed_count === 1 ? '' : 's'}</b><div class="jp-muted">last ${escapeHtml(String(p.last_emailed_at || '').slice(0, 10))}</div>` : '<span class="jp-muted">-</span>'}</div>
        </div>`).join('');
    box.querySelectorAll('.jp-copy').forEach(b => b.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(b.dataset.email); b.textContent = 'Copied'; } catch (e) { showToast('Copy failed - select the email instead.', 'warning'); }
    }));
}

(function initContacts() {
    document.getElementById('contacts-q')?.addEventListener('input', e => {
        clearTimeout(contactsUi.timer);
        contactsUi.timer = setTimeout(() => { contactsUi.q = e.target.value.trim(); loadContacts(); }, 300);
    });
    document.getElementById('contacts-company')?.addEventListener('change', e => { contactsUi.company = e.target.value; loadContacts(); });
    document.getElementById('contacts-export')?.addEventListener('click', () => {
        window.location.href = `/api/contacts/export.xlsx?${new URLSearchParams({ q: contactsUi.q, company: contactsUi.company })}`;
    });
})();

// =========================================================================
// Individual plan (individuals.py): one login markets one profile - their own. Approved job sources, a daily
// limit on live portal searches, My profile, My applications.
// =========================================================================
function indivTrimSources(sel, country) {
    const keep = window.INDIVIDUAL_SOURCES[country] || ['LinkedIn'];
    [...sel.options].forEach(o => { if (!keep.includes(o.value)) o.remove(); });
    sel.value = keep[0];
    const all = [...sel.options].find(o => o.value === 'All');
    if (all) all.textContent = 'All free portals (Dice, LinkedIn)';
}

function indivShowUsage(u) {
    const el = document.getElementById('indiv-usage');
    if (!el || !u) return;
    el.textContent = `Live searches today: ${u.searches_today} of ${u.daily_limit}` + (u.paid ? ` · paid: ${u.paid_today || 0} of ${u.paid_limit}` : '');
    el.classList.toggle('full', u.searches_today >= u.daily_limit);
}

function indivAfterSearch(data) {
    if (data && data.usage) { window.INDIVIDUAL_USAGE = data.usage; indivShowUsage(data.usage); }
    if (data && data.limit_reached) showToast("You've used today's live searches - showing jobs already found. More tomorrow.", 'info', 6000);
}

function indivAnswers(c) {
    try { return typeof c.autofill_answers === 'string' ? JSON.parse(c.autofill_answers || '{}') : (c.autofill_answers || {}); } catch (e) { return {}; }
}

async function indivLoadProfile() {
    if (!window.MY_PROFILE_ID) return;
    const msg = document.getElementById('mp-msg');
    const res = await fetch(`/api/consultants/${window.MY_PROFILE_ID}`);
    if (!res.ok) { if (msg) msg.textContent = 'Could not load your profile.'; return; }
    const c = await res.json();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v == null ? '' : v; };
    set('mp-name', c.name); set('mp-title', c.title); set('mp-email', c.email); set('mp-phone', c.phone);
    set('mp-country', c.country); set('mp-location', c.location); set('mp-visa', c.visa_status);
    set('mp-exp', c.experience_years); set('mp-skills', c.primary_skills); set('mp-summary', c.resume_summary);
    const ans = indivAnswers(c);
    const wa = document.getElementById('mp-workauth');
    if (wa) wa.innerHTML = workAuthTable(ans, c.country || 'United States', (k) => `data-key="${k}"`, 'mp-answer');
    document.querySelectorAll('.mp-answer').forEach(el => { if (el.tagName !== 'SELECT') el.value = ans[el.dataset.key] || ''; });
    const rn = document.getElementById('mp-resume-name');
    if (rn) rn.textContent = c.resume_filename || 'No resume yet';
    const download = document.getElementById('mp-resume-download');
    download.hidden = !c.resume_filename;
    download.href = `/api/consultants/${window.MY_PROFILE_ID}/resume/download`;
    download.textContent = /\.pdf$/i.test(c.resume_filename || '') ? 'Download original PDF' : 'Download original';
}

async function indivSaveProfile() {
    const v = id => (document.getElementById(id)?.value || '').trim();
    const msg = document.getElementById('mp-msg');
    if (!v('mp-name')) { showToast('Your name is required.', 'error'); return; }
    const answers = {};
    document.querySelectorAll('.mp-answer').forEach(el => { if (el.value.trim()) answers[el.dataset.key] = el.value.trim(); });
    const exp = v('mp-exp');
    const body = { name: v('mp-name'), title: v('mp-title'), email: v('mp-email'), phone: v('mp-phone'), location: v('mp-location'),
                   visa_status: v('mp-visa'), experience_years: exp === '' ? null : parseInt(exp), primary_skills: v('mp-skills'),
                   resume_summary: v('mp-summary'), autofill_answers: answers };
    const res = await fetch(`/api/consultants/${window.MY_PROFILE_ID}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || 'Could not save your profile.', 'error'); return; }
    if (msg) msg.textContent = 'Saved.';
    showToast('Profile saved.', 'success');
    state.jobsSearched = false;           // the next Jobs visit searches with the new title
    if (typeof fetchConsultants === 'function') await fetchConsultants();
}

async function indivUploadResume(file) {
    const fd = new FormData();
    fd.append('resume_file', file);
    const res = await fetch(`/api/consultants/${window.MY_PROFILE_ID}/upload-resume`, { method: 'POST', body: fd });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || 'Could not upload the resume.', 'error'); return; }
    showToast('Resume uploaded.', 'success');
    indivLoadProfile();
}

function onRecRoleChange() {
    const indiv = (document.getElementById('rec-role')?.value || '') === 'Individual';
    const f = document.getElementById('rec-indiv-fields'), t = document.getElementById('rec-teams-group');
    if (f) f.hidden = !indiv;
    if (t) t.hidden = indiv;
}
window.onRecRoleChange = onRecRoleChange;

async function onIndividualSettings(uid, change) {
    const res = await fetch(`/api/admin/individuals/${uid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || 'Could not update.', 'error'); return; }
    showToast(d.disabled ? 'Account disabled - they can no longer log in.'
        : `Active · ${d.daily_limit} searches a day` + (d.paid ? ` · paid portals on (${d.paid_limit} a day)` : ' · free portals only'), 'success');
    loadRecruiters();
}
window.onIndividualSettings = onIndividualSettings;

(function initIndividualPlan() {
    if (!window.IS_INDIVIDUAL) return;
    indivShowUsage(window.INDIVIDUAL_USAGE);
    document.getElementById('mp-save')?.addEventListener('click', indivSaveProfile);
    document.getElementById('mp-resume-file')?.addEventListener('change', e => { if (e.target.files[0]) indivUploadResume(e.target.files[0]); e.target.value = ''; });
    document.getElementById('nav-my-applications')?.addEventListener('click', e => {
        e.preventDefault();
        if (window.MY_PROFILE_ID) openTracker(window.MY_PROFILE_ID, 'apps');
    });
})();

// Individual plan: the Optimize window saves the tailored resume (no Gmail draft) - download it from the job page / extension.
async function indivSaveTailored() {
    const btn = document.getElementById('btn-do-save');
    btn.disabled = true;
    try {
        await optimizeEnsureSaved();
        document.getElementById('modal-draft-optimize').style.display = 'none';
        showToast('Tailored resume saved. Download it from the job page, or the extension attaches it.', 'success', 6000);
        if (state.activeTab === 'jobpage' && typeof jpRender === 'function') jpRender();
    } catch (err) {
        showToast(err.message, 'error', 6000);
    } finally { btn.disabled = false; }
}

// the consultant form's Country decides the "Home" row of the work-authorization table
document.addEventListener('change', (e) => {
    if (!e.target || e.target.id !== 'c-country' || !document.getElementById('af-fields')) return;
    const kept = Object.assign(JSON.parse(document.getElementById('af-fields').dataset.answers || '{}'), readAutofillFields());
    renderAutofillFields(kept);
});
