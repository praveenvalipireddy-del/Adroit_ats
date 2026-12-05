// Individual plans: the Individual's "Plan & billing" page (Trial / Pro via Razorpay / Advanced), the trial banner,
// the upgrade prompt on a 402, and the admin's "Individuals & billing" section in Admin & Settings.
// Server: plans.py, billing.py, /api/plan/*, /api/billing/*, /api/admin/plans/*. Loaded after app.js.
(function () {
    'use strict';
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const rupees = (paise) => '₹' + (Number(paise || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    const toast = (m, t, d) => (typeof showToast === 'function' ? showToast(m, t || 'info', d) : alert(m));
    const fmtDate = (iso) => {
        if (!iso) return '';
        const d = new Date(String(iso).replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1') + (/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? '' : 'Z'));
        return isNaN(d) ? String(iso) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    };
    const fmtTime = (iso) => {
        if (!iso) return '';
        const d = new Date(String(iso).replace(/(\.\d{3})\d+/, '$1') + 'Z');
        return isNaN(d) ? String(iso) : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    };
    const FEATURE_ORDER = ['job_search', 'paid_search', 'resume_tailor', 'match_check', 'ai_answers', 'contact_reveal', 'jd_read', 'application'];
    const PLAN_ORDER = ['trial', 'pro', 'advanced'];
    const PLAN_NAMES = { trial: 'Free trial', pro: 'Pro', advanced: 'Advanced' };
    let FEATURES = {};

    async function api(url, opts) {
        const o = Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {});
        if (o.body && typeof o.body !== 'string') o.body = JSON.stringify(o.body);
        const res = await fetch(url, o);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
        return data;
    }

    function limitText(lim, used, feature) {
        if (feature === 'application') return `${used.period} this period`;
        if (lim.period === 0) return 'Not included';
        const p = lim.period == null ? `${used.period} used · Unlimited` : `${used.period} of ${lim.period}`;
        return lim.daily != null ? `${p} · today ${used.today} of ${lim.daily}` : p;
    }

    function limitPct(lim, used, feature) {
        if (feature === 'application' || lim.period == null || lim.period === 0) return null;
        return Math.min(100, Math.round(100 * used.period / Math.max(1, lim.period)));
    }

    // ---------------------------------------------------------------------------------------------------------
    // Individual: Plan & billing page
    // ---------------------------------------------------------------------------------------------------------
    const Plan = { data: null };

    function bannerFor(e) {
        if (!e) return '';
        if (e.status === 'expired') {
            return e.plan === 'trial' ? 'Your free trial has ended. Upgrade to Pro to keep searching, tailoring and applying.'
                : `Your ${e.plan_label} plan has ended. Renew to keep using Job Hunt's tools.`;
        }
        if (e.status === 'active' && e.days_left != null && e.days_left <= 2 && !e.queued_until) {
            const when = e.days_left <= 0 ? 'today' : (e.days_left === 1 ? 'in 1 day' : `in ${e.days_left} days`);
            return e.plan === 'trial' ? `Your free trial ends ${when}.` : `Your ${e.plan_label} plan ends ${when}.`;
        }
        return '';
    }

    function showBanner(message) {
        const el = document.getElementById('plan-banner');
        if (!el) return;
        if (!message) { el.hidden = true; return; }
        el.innerHTML = `<span>${esc(message)}</span><button type="button" class="btn btn-primary btn-sm" id="plan-banner-go">See plans</button>`;
        el.hidden = false;
        document.getElementById('plan-banner-go').onclick = () => switchTab('plan');
    }

    async function loadPlan() {
        try {
            Plan.data = await api('/api/plan/me', { method: 'GET' });
            FEATURES = Plan.data.features || FEATURES;
            showBanner(bannerFor(Plan.data.entitlement));
            renderPlan();
        } catch (err) {
            const root = document.getElementById('plan-root');
            if (root) root.innerHTML = `<p class="bp-muted">Could not load your plan: ${esc(err.message)}</p>`;
        }
    }

    const lowerLabel = (t) => (/^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

    function featureList(limits) {
        return FEATURE_ORDER.filter(f => f !== 'application').map(f => {
            const l = limits[f] || {};
            const txt = l.period === 0 ? null : (l.period == null ? 'Unlimited' : `${l.period}`);
            return txt ? `<li><b>${esc(txt)}</b> ${esc(lowerLabel(FEATURES[f] || f))}${l.daily != null ? ` <span class="bp-muted">(up to ${l.daily}/day)</span>` : ''}</li>` : '';
        }).join('');
    }

    function renderPlan() {
        const root = document.getElementById('plan-root');
        if (!root || !Plan.data) return;
        const d = Plan.data, e = d.entitlement;
        const statusBadge = e.status === 'active' ? '<span class="bp-badge bp-ok">Active</span>'
            : e.status === 'expired' ? '<span class="bp-badge bp-bad">Ended</span>' : '<span class="bp-badge bp-bad">Disabled</span>';
        const ends = e.period && e.period.ends_at ? (e.status === 'active' ? `Ends ${fmtDate(e.period.ends_at)}` : `Ended ${fmtDate(e.period.ends_at)}`) : (e.status === 'active' ? 'No end date' : '');
        const left = e.status === 'active' && e.days_left != null ? ` · ${e.days_left} day${e.days_left === 1 ? '' : 's'} left` : '';
        const queued = e.queued_until ? `<div class="bp-muted">Paid through ${fmtDate(e.queued_until)}</div>` : '';
        const usage = FEATURE_ORDER.map(f => {
            const lim = e.limits[f] || {}, used = e.used[f] || { period: 0, today: 0 }, pct = limitPct(lim, used, f);
            const full = pct != null && pct >= 100;
            return `<div class="bp-usage-row"><div class="bp-usage-top"><span>${esc(FEATURES[f] || f)}</span><span class="${full ? 'bp-bad-text' : 'bp-muted'}">${esc(limitText(lim, used, f))}</span></div>
                ${pct != null ? `<div class="bp-bar"><div class="bp-bar-fill${full ? ' full' : ''}" style="width:${pct}%"></div></div>` : ''}</div>`;
        }).join('');

        const isPro = e.plan === 'pro' && e.status === 'active';
        const isAdv = e.plan === 'advanced' && e.status === 'active';
        const price = rupees(d.pro.price_paise);
        const payLabel = isPro ? `Renew - add ${d.pro.period_days} days` : `Pay ${price}`;
        const payBtn = !d.can_buy_pro
            ? `<div class="bp-note">Your ${esc(e.plan_label)} plan already covers everything here - no payment needed.</div>`
            : d.razorpay_ready
            ? `<button type="button" class="btn btn-primary btn-block" id="plan-pay">${esc(payLabel)}</button>`
            : `<button type="button" class="btn btn-secondary btn-block" disabled>Online payment is coming soon</button><div class="bp-muted bp-center">Contact us to upgrade today.</div>`;
        const req = d.advanced.requested;
        const advAction = isAdv ? '<div class="bp-badge bp-ok">Your plan</div>'
            : (req && req.status !== 'closed'
                ? `<div class="bp-note">We got your request on ${fmtDate(req.created_at)} - our team will call you.</div>`
                : `<button type="button" class="btn btn-outline-primary btn-block" id="plan-adv-open">Request a call back</button>
                   <div class="bp-muted bp-center">Or contact us - we'll reach out to you.</div>`);
        const payments = (d.payments || []).length ? `<h3 class="bp-h3">Payments</h3><table class="bp-table"><thead><tr><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>
            ${d.payments.map(p => `<tr><td>${fmtDate(p.paid_at || p.created_at)}</td><td>${rupees(p.amount_paise)}</td><td>${esc(p.status === 'paid' ? 'Paid' : 'Refunded')}</td></tr>`).join('')}</tbody></table>` : '';

        root.innerHTML = `
        <div class="section-header"><div><h2>Plan & billing</h2><p>Your plan, what you've used, and upgrades.</p></div></div>
        <div class="bp-grid2">
          <div class="bp-card">
            <div class="bp-row"><div><div class="bp-label">Current plan</div><div class="bp-plan-name">${esc(e.plan_label)} ${statusBadge}</div></div></div>
            <div class="bp-muted">${esc(ends)}${esc(left)}</div>${queued}
          </div>
          <div class="bp-card"><div class="bp-label">Usage this period</div>${usage}</div>
        </div>
        <div class="bp-plans">
          <div class="bp-plan${e.plan === 'trial' ? ' current' : ''}">
            <div class="bp-plan-title">Free trial</div>
            <div class="bp-price">Free <span>for ${esc(d.trial.days)} days</span></div>
            <ul>${featureList(d.trial.limits)}</ul>
            <div class="bp-muted bp-center">${e.plan === 'trial' ? (e.status === 'active' ? 'Your current plan' : 'Your trial has ended') : 'Included when you join'}</div>
          </div>
          <div class="bp-plan featured${isPro ? ' current' : ''}">
            <div class="bp-plan-title">Pro <span class="bp-badge bp-ok">Most popular</span></div>
            <div class="bp-price">${esc(price)} <span>/ ${esc(d.pro.period_days)} days</span></div>
            <ul>${featureList(d.pro.limits)}<li>Autofill extension and application tracking</li></ul>
            ${payBtn}
            <div class="bp-muted bp-center">One-time payment by UPI, card or net banking. No auto-debit.</div>
          </div>
          <div class="bp-plan${isAdv ? ' current' : ''}">
            <div class="bp-plan-title">Advanced</div>
            <div class="bp-price"><span>Your own career partner</span></div>
            <ul><li>A Stepss career partner runs your applications for you, end to end</li><li>Jobs picked and applied to on your behalf</li>
                <li>Resume tailored for every application</li><li>Outreach to hiring teams and regular updates</li></ul>
            ${advAction}
          </div>
        </div>
        ${payments}`;
        const pay = document.getElementById('plan-pay');
        if (pay) pay.onclick = () => startPayment(pay);
        const adv = document.getElementById('plan-adv-open');
        if (adv) adv.onclick = openAdvancedForm;
    }

    function loadCheckout() {
        if (window.Razorpay) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://checkout.razorpay.com/v1/checkout.js';
            s.onload = () => resolve();
            s.onerror = () => reject(new Error('Could not load the payment window. Check your connection and try again.'));
            document.head.appendChild(s);
        });
    }

    async function startPayment(btn) {
        btn.disabled = true;
        try {
            const order = await api('/api/billing/order', { method: 'POST', body: {} });
            await loadCheckout();
            const rzp = new window.Razorpay({
                key: order.key_id, amount: order.amount, currency: order.currency, order_id: order.order_id,
                name: 'Job Hunt', description: `Pro plan - ${order.period_days} days`,
                prefill: { name: order.name, email: order.email }, theme: { color: '#2563eb' },
                handler: async (resp) => {
                    try {
                        Plan.data = await api('/api/billing/verify', { method: 'POST', body: resp });
                        showBanner(bannerFor(Plan.data.entitlement));
                        renderPlan();
                        toast('Payment received - Pro is active. Thank you!', 'success', 6000);
                    } catch (err) {
                        toast(err.message, 'error', 8000);
                        loadPlan();
                    }
                },
                modal: { ondismiss: () => { btn.disabled = false; } },
            });
            rzp.on && rzp.on('payment.failed', (r) => toast((r && r.error && r.error.description) || 'The payment failed. No money was taken.', 'error', 6000));
            rzp.open();
        } catch (err) {
            toast(err.message, 'error', 6000);
        } finally {
            setTimeout(() => { btn.disabled = false; }, 1500);
        }
    }

    function modal(title, bodyHtml, footHtml) {
        const wrap = document.createElement('div');
        wrap.className = 'modal-overlay bp-modal';
        wrap.innerHTML = `<div class="modal-dialog"><div class="modal-header"><h3>${esc(title)}</h3><button type="button" class="modal-close" aria-label="Close">&times;</button></div>
            <div class="modal-body">${bodyHtml}</div>${footHtml ? `<div class="modal-footer">${footHtml}</div>` : ''}</div>`;
        document.body.appendChild(wrap);
        const close = () => wrap.remove();
        wrap.querySelector('.modal-close').onclick = close;
        wrap.addEventListener('click', ev => { if (ev.target === wrap) close(); });
        return { el: wrap, close };
    }

    function openAdvancedForm() {
        const m = modal('Advanced plan - request a call back', `
            <p class="bp-muted">A Stepss career partner will call you to understand your goals and take over your applications.</p>
            <div class="form-group"><label>Phone number</label><input id="adv-phone" class="form-control" placeholder="+91 98765 43210" value="${esc(Plan.data && Plan.data.phone || '')}"></div>
            <div class="form-group"><label>Best time to call</label><input id="adv-time" class="form-control" placeholder="e.g. weekdays after 6 pm"></div>
            <div class="form-group"><label>Anything we should know? (optional)</label><textarea id="adv-msg" class="form-control" rows="3" maxlength="1000"></textarea></div>`,
            '<button type="button" class="btn btn-secondary" data-x>Cancel</button><button type="button" class="btn btn-primary" id="adv-send">Request a call back</button>');
        m.el.querySelector('[data-x]').onclick = m.close;
        m.el.querySelector('#adv-send').onclick = async (ev) => {
            ev.target.disabled = true;
            try {
                const r = await api('/api/plan/request', { method: 'POST', body: {
                    phone: m.el.querySelector('#adv-phone').value, preferred_time: m.el.querySelector('#adv-time').value,
                    message: m.el.querySelector('#adv-msg').value } });
                m.close();
                toast(r.message || 'Thanks! We will call you.', 'success', 6000);
                loadPlan();
            } catch (err) {
                toast(err.message, 'error');
                ev.target.disabled = false;
            }
        };
    }

    // Any metered request refused with 402 {upgrade: true}: put the reason in the banner with "See plans".
    if (window.IS_INDIVIDUAL && window.fetch) {
        const origFetch = window.fetch.bind(window);
        window.fetch = async function (...args) {
            const res = await origFetch(...args);
            if (res.status === 402) {
                res.clone().json().then(d => { if (d && d.upgrade) { showBanner(d.error); loadPlan(); } }).catch(() => {});
            }
            return res;
        };
    }

    // ---------------------------------------------------------------------------------------------------------
    // Admin: Individuals & billing
    // ---------------------------------------------------------------------------------------------------------
    const Admin = { view: 'individuals', rows: [], recruiters: [], settings: null };

    function planBadge(r) {
        const cls = r.status === 'active' ? (r.plan === 'trial' ? 'bp-trial' : 'bp-ok') : 'bp-bad';
        const st = r.status === 'active' ? '' : ` · ${r.status === 'expired' ? 'ended' : 'disabled'}`;
        return `<span class="bp-badge ${cls}">${esc(PLAN_NAMES[r.plan] || r.plan)}${esc(st)}</span>`;
    }

    function usageSummary(r) {
        const pick = ['resume_tailor', 'job_search', 'match_check', 'application'];
        return pick.map(f => {
            const l = r.limits[f] || {}, u = r.used[f] || { period: 0 };
            const lim = f === 'application' ? '' : (l.period === 0 ? '/0' : (l.period == null ? '/∞' : `/${l.period}`));
            const short = { resume_tailor: 'Tailored', job_search: 'Searches', match_check: 'Match', application: 'Applied' }[f];
            return `<span class="bp-chip" title="${esc(FEATURES[f] || f)}">${short} ${u.period}${lim}</span>`;
        }).join(' ');
    }

    function adminShell() {
        const root = document.getElementById('billing-admin');
        if (!root) return null;
        if (!root.dataset.ready) {
            root.dataset.ready = '1';
            root.innerHTML = `<div class="bp-admin">
              <div class="bp-row"><div><h3 class="bp-h3" style="margin:0">Individuals & billing</h3>
                <div class="bp-muted">Plans, limits, usage and payments for Individual accounts.</div></div>
                <div class="bp-seg" role="tablist">
                  <button type="button" data-v="individuals">Individuals</button><button type="button" data-v="payments">Payments</button>
                  <button type="button" data-v="requests">Advanced requests <span id="bp-req-count"></span></button><button type="button" data-v="settings">Plan settings</button>
                </div></div>
              <div id="bp-admin-body"></div></div>`;
            root.querySelectorAll('.bp-seg button').forEach(b => { b.onclick = () => { Admin.view = b.dataset.v; loadAdmin(); }; });
        }
        root.querySelectorAll('.bp-seg button').forEach(b => b.classList.toggle('active', b.dataset.v === Admin.view));
        return document.getElementById('bp-admin-body');
    }

    async function loadAdmin() {
        const body = adminShell();
        if (!body) return;
        try {
            if (!Object.keys(FEATURES).length || !Admin.settings) {
                Admin.settings = await api('/api/admin/plans/settings', { method: 'GET' });
                FEATURES = Admin.settings.features || {};
            }
            const reqs = await api('/api/admin/plans/requests', { method: 'GET' });
            const fresh = reqs.filter(r => r.status === 'new').length;
            const rc = document.getElementById('bp-req-count');
            if (rc) rc.innerHTML = fresh ? `<span class="bp-count">${fresh}</span>` : '';
            if (Admin.view === 'individuals') await renderIndividuals(body);
            else if (Admin.view === 'payments') await renderPayments(body);
            else if (Admin.view === 'requests') renderRequests(body, reqs);
            else renderSettings(body);
        } catch (err) {
            body.innerHTML = `<p class="bp-muted">Could not load: ${esc(err.message)}</p>`;
        }
    }

    async function renderIndividuals(body) {
        Admin.rows = await api('/api/admin/plans/individuals', { method: 'GET' });
        if (!Admin.rows.length) { body.innerHTML = '<p class="bp-muted">No Individual accounts yet. Use Add User and choose "Individual" - their free trial starts right away.</p>'; return; }
        body.innerHTML = `<div class="bp-scroll"><table class="bp-table"><thead><tr><th>Person</th><th>Plan</th><th>Ends</th><th>Usage this period</th><th>Last payment</th><th></th></tr></thead><tbody>
          ${Admin.rows.map(r => `<tr><td><b>${esc(r.name)}</b><div class="bp-muted">${esc(r.email)}</div></td>
            <td>${planBadge(r)}</td>
            <td>${r.period && r.period.ends_at ? esc(fmtDate(r.period.ends_at)) + (r.status === 'active' && r.days_left != null ? `<div class="bp-muted">${r.days_left} days left</div>` : '') : (r.status === 'active' ? 'No end' : '')}
                ${r.queued_until ? `<div class="bp-muted">paid to ${esc(fmtDate(r.queued_until))}</div>` : ''}</td>
            <td>${usageSummary(r)}</td>
            <td>${r.last_payment ? `${rupees(r.last_payment.amount_paise)} <span class="bp-muted">${esc(r.last_payment.status)} · ${esc(fmtDate(r.last_payment.created_at))}</span>` : '<span class="bp-muted">-</span>'}</td>
            <td class="bp-actions"><button type="button" class="btn btn-secondary btn-xs" data-manage="${r.id}">Manage</button>
                <button type="button" class="btn btn-secondary btn-xs" data-usage="${r.id}">Usage</button></td></tr>`).join('')}
        </tbody></table></div>`;
        body.querySelectorAll('[data-manage]').forEach(b => { b.onclick = () => openManage(+b.dataset.manage); });
        body.querySelectorAll('[data-usage]').forEach(b => { b.onclick = () => openUsage(+b.dataset.usage); });
    }

    async function openManage(uid) {
        const r = Admin.rows.find(x => x.id === uid);
        if (!r) return;
        if (!Admin.recruiters.length) {
            try { Admin.recruiters = (await api('/api/admin/recruiters', { method: 'GET' })).filter(u => u.role !== 'Individual'); } catch (e) { Admin.recruiters = []; }
        }
        const defaults = (Admin.settings.limits || {})[r.plan] || {};
        const limRows = FEATURE_ORDER.filter(f => f !== 'application').map(f => {
            const ov = r.overrides[f] || {}, df = defaults[f] || {};
            const val = (k) => (k in ov ? (ov[k] == null ? '' : ov[k]) : '');
            const ph = (k) => (k in ov && ov[k] == null ? 'Unlimited' : `Plan: ${df[k] == null ? 'unlimited' : df[k]}`);
            return `<tr><td>${esc(FEATURES[f] || f)}</td>
              <td><input class="form-control bp-num" data-f="${f}" data-k="period" value="${esc(val('period'))}" placeholder="${esc(ph('period'))}" ${'period' in ov && ov.period == null ? 'data-unl="1"' : ''}></td>
              <td><input class="form-control bp-num" data-f="${f}" data-k="daily" value="${esc(val('daily'))}" placeholder="${esc(ph('daily'))}" ${'daily' in ov && ov.daily == null ? 'data-unl="1"' : ''}></td></tr>`;
        }).join('');
        const recOpts = ['<option value="">- none -</option>'].concat(Admin.recruiters.map(u => `<option value="${u.id}" ${u.id === r.assigned_recruiter_id ? 'selected' : ''}>${esc(u.name)}</option>`)).join('');
        const m = modal(`Manage ${r.name}`, `
          <div class="bp-muted" style="margin-bottom:12px">${planBadge(r)} ${r.period && r.period.ends_at ? 'until ' + esc(fmtDate(r.period.ends_at)) : ''}</div>
          <h4 class="bp-h4">Change plan</h4>
          <div class="bp-inline"><select id="mg-plan" class="form-control">${PLAN_ORDER.map(p => `<option value="${p}" ${p === r.plan ? 'selected' : ''}>${PLAN_NAMES[p]}</option>`).join('')}</select>
            <input id="mg-end" type="date" class="form-control" title="Last day (leave empty for no end date)">
            <button type="button" class="btn btn-primary btn-sm" id="mg-plan-save">Change plan</button></div>
          <div class="bp-muted">Starts now. Leave the date empty for no end date. For a payment made outside the app, use Record payment below instead.</div>
          <h4 class="bp-h4">Extend current plan</h4>
          <div class="bp-inline"><input id="mg-ext" type="number" min="1" max="366" class="form-control bp-num" placeholder="Days">
            <button type="button" class="btn btn-secondary btn-sm" id="mg-ext-save">Extend</button></div>
          <h4 class="bp-h4">Recruiter (Advanced)</h4>
          <div class="bp-inline"><select id="mg-rec" class="form-control">${recOpts}</select><button type="button" class="btn btn-secondary btn-sm" id="mg-rec-save">Save</button></div>
          <h4 class="bp-h4">Limits for this person</h4>
          <div class="bp-muted">Empty = the plan's default. Type 0 to switch a feature off. Tick "Unlimited" by typing <b>u</b>.</div>
          <table class="bp-table"><thead><tr><th>Feature</th><th>Per period</th><th>Per day</th></tr></thead><tbody>${limRows}</tbody></table>
          <div class="bp-inline" style="justify-content:flex-end"><button type="button" class="btn btn-secondary btn-sm" id="mg-lim-reset">Use plan defaults</button>
            <button type="button" class="btn btn-primary btn-sm" id="mg-lim-save">Save limits</button></div>
          <h4 class="bp-h4">Record a payment made outside the app</h4>
          <div class="bp-inline"><input id="mg-amt" type="number" min="0" step="1" class="form-control bp-num" placeholder="₹ amount">
            <input id="mg-days" type="number" min="1" max="366" class="form-control bp-num" placeholder="Days" value="${esc(Admin.settings.pro_period_days)}">
            <input id="mg-note" class="form-control" placeholder="Note, e.g. UPI ref"><button type="button" class="btn btn-secondary btn-sm" id="mg-pay-save">Record payment</button></div>
          <h4 class="bp-h4">Access</h4>
          <button type="button" class="btn ${r.status === 'disabled' ? 'btn-success' : 'btn-danger'} btn-sm" id="mg-dis">${r.status === 'disabled' ? 'Enable account' : 'Disable account'}</button>`);
        const q = (s) => m.el.querySelector(s);
        const after = async (msg) => { toast(msg, 'success'); m.close(); await loadAdmin(); };
        const post = (body) => api(`/api/admin/plans/individuals/${uid}`, { method: 'POST', body });
        const guard = (fn) => async (ev) => { ev.target.disabled = true; try { await fn(); } catch (err) { toast(err.message, 'error', 6000); } finally { ev.target.disabled = false; } };
        q('#mg-plan-save').onclick = guard(async () => { await post({ plan: q('#mg-plan').value, ends_at: q('#mg-end').value || null }); await after('Plan changed.'); });
        q('#mg-ext-save').onclick = guard(async () => { await post({ extend_days: parseInt(q('#mg-ext').value, 10) || 0 }); await after('Plan extended.'); });
        q('#mg-rec-save').onclick = guard(async () => { await post({ assigned_recruiter_id: q('#mg-rec').value ? +q('#mg-rec').value : null }); await after('Recruiter saved.'); });
        q('#mg-lim-reset').onclick = guard(async () => { await post({ overrides: {} }); await after('Back to plan defaults.'); });
        q('#mg-lim-save').onclick = guard(async () => {
            const ov = {};
            m.el.querySelectorAll('input[data-f]').forEach(inp => {
                const v = inp.value.trim().toLowerCase();
                if (v === '') { if (inp.dataset.unl) (ov[inp.dataset.f] = ov[inp.dataset.f] || {})[inp.dataset.k] = null; return; }
                (ov[inp.dataset.f] = ov[inp.dataset.f] || {})[inp.dataset.k] = (v === 'u' || v === 'unlimited') ? null : v;
            });
            await post({ overrides: ov });
            await after('Limits saved.');
        });
        q('#mg-pay-save').onclick = guard(async () => {
            await api('/api/admin/plans/payments/manual', { method: 'POST', body: { user_id: uid, amount_rupees: q('#mg-amt').value, days: q('#mg-days').value, note: q('#mg-note').value } });
            await after('Payment recorded - Pro added.');
        });
        q('#mg-dis').onclick = guard(async () => { await post({ disabled: r.status !== 'disabled' }); await after(r.status === 'disabled' ? 'Account enabled.' : 'Account disabled.'); });
    }

    async function openUsage(uid) {
        const r = Admin.rows.find(x => x.id === uid);
        const d = await api(`/api/admin/plans/individuals/${uid}/usage`, { method: 'GET' }).catch(err => { toast(err.message, 'error'); return null; });
        if (!d) return;
        const e = d.entitlement;
        const summary = FEATURE_ORDER.map(f => `<tr><td>${esc(FEATURES[f] || f)}</td><td>${esc(limitText(e.limits[f] || {}, e.used[f] || { period: 0, today: 0 }, f))}</td></tr>`).join('');
        const events = d.events.length ? d.events.map(ev => `<tr><td>${esc(fmtTime(ev.created_at))}</td><td>${esc(FEATURES[ev.feature] || ev.feature)}</td>
            <td>${esc(ev.source === 'extension' ? 'Extension' : 'Website')}</td><td class="bp-muted bp-ref">${esc(ev.ref || '')}</td></tr>`).join('')
            : '<tr><td colspan="4" class="bp-muted">Nothing used yet.</td></tr>';
        modal(`Usage - ${r ? r.name : ''}`, `
          <div class="bp-muted" style="margin-bottom:8px">${esc(e.plan_label)} · ${e.period ? 'since ' + esc(fmtDate(e.period.starts_at)) : ''}</div>
          <table class="bp-table"><thead><tr><th>Feature</th><th>This period</th></tr></thead><tbody>${summary}</tbody></table>
          <h4 class="bp-h4">History (latest 300)</h4>
          <div class="bp-scroll" style="max-height:320px"><table class="bp-table"><thead><tr><th>When</th><th>What</th><th>Where</th><th>Detail</th></tr></thead><tbody>${events}</tbody></table></div>`);
    }

    async function renderPayments(body) {
        const pays = await api('/api/admin/plans/payments', { method: 'GET' });
        const total = pays.filter(p => p.status === 'paid').reduce((a, p) => a + p.amount_paise, 0);
        body.innerHTML = `<div class="bp-muted" style="margin:8px 0">${pays.filter(p => p.status === 'paid').length} paid · ${rupees(total)} received (excluding refunds)</div>
          ${pays.length ? `<div class="bp-scroll"><table class="bp-table"><thead><tr><th>Date</th><th>Person</th><th>Amount</th><th>How</th><th>Status</th><th>Reference</th><th></th></tr></thead><tbody>
          ${pays.map(p => `<tr><td>${esc(fmtDate(p.paid_at || p.created_at))}</td><td>${esc(p.user_name || '')}<div class="bp-muted">${esc(p.user_email || '')}</div></td>
            <td>${rupees(p.amount_paise)}<div class="bp-muted">${esc(p.period_days)} days</div></td><td>${esc(p.provider === 'manual' ? 'Recorded by admin' : 'Razorpay')}</td>
            <td><span class="bp-badge ${p.status === 'paid' ? 'bp-ok' : (p.status === 'created' ? 'bp-trial' : 'bp-bad')}">${esc(p.status === 'created' ? 'not completed' : p.status)}</span></td>
            <td class="bp-ref">${esc(p.razorpay_payment_id || p.razorpay_order_id || p.note || '')}</td>
            <td>${p.status === 'paid' ? `<button type="button" class="btn btn-secondary btn-xs" data-refund="${p.id}">Mark refunded</button>` : ''}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="bp-muted">No payments yet.</p>'}`;
        body.querySelectorAll('[data-refund]').forEach(b => {
            b.onclick = async () => {
                if (!confirm('Refund the money in the Razorpay dashboard first. Mark this payment refunded and remove its Pro time?')) return;
                try { await api(`/api/admin/plans/payments/${b.dataset.refund}/refund`, { method: 'POST', body: {} }); toast('Marked refunded.', 'success'); loadAdmin(); }
                catch (err) { toast(err.message, 'error'); }
            };
        });
    }

    function renderRequests(body, reqs) {
        body.innerHTML = reqs.length ? `<div class="bp-scroll"><table class="bp-table"><thead><tr><th>Date</th><th>Person</th><th>Phone</th><th>Best time</th><th>Message</th><th>Status</th></tr></thead><tbody>
          ${reqs.map(r => `<tr><td>${esc(fmtDate(r.created_at))}</td><td>${esc(r.user_name || '')}<div class="bp-muted">${esc(r.user_email || '')}</div></td>
            <td><a href="tel:${esc(r.phone)}">${esc(r.phone)}</a></td><td>${esc(r.preferred_time || '')}</td><td class="bp-ref">${esc(r.message || '')}</td>
            <td><select class="form-control" data-req="${r.id}">${['new', 'contacted', 'converted', 'closed'].map(s => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td></tr>`).join('')}
          </tbody></table></div><div class="bp-muted">To start their Advanced plan: Individuals → Manage → Change plan → Advanced, and choose the recruiter.</div>`
            : '<p class="bp-muted">No Advanced requests yet.</p>';
        body.querySelectorAll('[data-req]').forEach(sel => {
            sel.onchange = async () => {
                try { await api(`/api/admin/plans/requests/${sel.dataset.req}`, { method: 'POST', body: { status: sel.value } }); toast('Status saved.', 'success'); loadAdmin(); }
                catch (err) { toast(err.message, 'error'); }
            };
        });
    }

    function renderSettings(body) {
        const s = Admin.settings;
        const cell = (p, f, k) => { const v = s.limits[p][f][k]; return `<input class="form-control bp-num" data-p="${p}" data-f="${f}" data-k="${k}" value="${v == null ? '' : v}" placeholder="∞">`; };
        body.innerHTML = `<div class="bp-inline" style="margin:10px 0">
            <label>Trial days <input id="ps-trial" type="number" min="1" max="90" class="form-control bp-num" value="${esc(s.trial_days)}"></label>
            <label>Pro price (₹) <input id="ps-price" type="number" min="1" step="1" class="form-control bp-num" value="${esc(s.pro_price_paise / 100)}"></label>
            <label>Pro days per payment <input id="ps-days" type="number" min="1" max="366" class="form-control bp-num" value="${esc(s.pro_period_days)}"></label></div>
          <div class="bp-muted">Default limits per plan. Empty = unlimited, 0 = not included. "Per day" caps a single day. Applications are counted, never blocked. Changes apply to everyone on that plan right away, except people with their own limits.</div>
          <div class="bp-scroll"><table class="bp-table"><thead><tr><th>Feature</th>${PLAN_ORDER.map(p => `<th colspan="2">${PLAN_NAMES[p]}</th>`).join('')}</tr>
            <tr><th></th>${PLAN_ORDER.map(() => '<th>Period</th><th>Day</th>').join('')}</tr></thead><tbody>
            ${FEATURE_ORDER.filter(f => f !== 'application').map(f => `<tr><td>${esc(FEATURES[f] || f)}</td>${PLAN_ORDER.map(p => `<td>${cell(p, f, 'period')}</td><td>${cell(p, f, 'daily')}</td>`).join('')}</tr>`).join('')}
          </tbody></table></div>
          <div class="bp-inline" style="justify-content:flex-end"><button type="button" class="btn btn-primary btn-sm" id="ps-save">Save settings</button></div>`;
        body.querySelector('#ps-save').onclick = async (ev) => {
            ev.target.disabled = true;
            const next = JSON.parse(JSON.stringify(s));
            delete next.features;
            next.trial_days = body.querySelector('#ps-trial').value;
            next.pro_price_paise = Math.round(parseFloat(body.querySelector('#ps-price').value || '0') * 100);
            next.pro_period_days = body.querySelector('#ps-days').value;
            body.querySelectorAll('input[data-p]').forEach(inp => { const v = inp.value.trim(); next.limits[inp.dataset.p][inp.dataset.f][inp.dataset.k] = v === '' ? null : v; });
            try {
                const saved = await api('/api/admin/plans/settings', { method: 'PUT', body: next });
                Admin.settings = Object.assign(saved, { features: FEATURES });
                toast('Plan settings saved.', 'success');
                renderSettings(body);
            } catch (err) { toast(err.message, 'error', 6000); ev.target.disabled = false; }
        };
    }

    // ---------------------------------------------------------------------------------------------------------
    // wiring into app.js's tabs
    // ---------------------------------------------------------------------------------------------------------
    if (window.IS_INDIVIDUAL && typeof INDIVIDUAL_TABS !== 'undefined' && !INDIVIDUAL_TABS.includes('plan')) INDIVIDUAL_TABS.push('plan');
    if (typeof window.switchTab === 'function') {
        const orig = window.switchTab;
        window.switchTab = function (tab) {
            const out = orig.apply(this, arguments);
            if (tab === 'plan' && window.IS_INDIVIDUAL) loadPlan();
            if ((tab === 'settings' || tab === 'team') && window.CURRENT_USER && window.CURRENT_USER.admin) loadAdmin();
            return out;
        };
    }
    const start = () => {
        if (window.IS_INDIVIDUAL) {
            loadPlan();
            if (location.hash === '#plan') switchTab('plan');
        }
        if (window.CURRENT_USER && window.CURRENT_USER.admin && document.getElementById('tab-team') && document.getElementById('tab-team').classList.contains('active')) loadAdmin();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
    window.JobHuntBilling = { loadPlan, loadAdmin };
})();
