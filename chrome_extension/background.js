// Clicking the toolbar icon opens the Job Hunt side panel.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  registerSite();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  registerSite();
});

// The Job Hunt website the extension is connected to gets jh_site.js ("Apply on site" opens the panel) - only that
// site, registered when the extension connects (the address is the user's own server).
async function registerSite() {
  const { server } = await chrome.storage.local.get('server');
  try { await chrome.scripting.unregisterContentScripts({ ids: ['jh-site'] }); } catch (e) { /* none yet */ }
  if (!server) return;
  let pattern;
  try { const u = new URL(server); pattern = `${u.protocol}//${u.hostname}/*`; } catch (e) { return; }
  try {
    await chrome.scripting.registerContentScripts([{ id: 'jh-site', matches: [pattern], js: ['jh_site.js'], runAt: 'document_idle' }]);
    // Job Hunt tabs already open get it now (no reload needed)
    for (const tab of await chrome.tabs.query({ url: pattern })) {
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['jh_site.js'] }).catch(() => {});
    }
  } catch (e) { /* an address Chrome can't match - Apply on site just opens the job */ }
}
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.server) registerSite(); });

// LinkedIn message helper. Job Hunt's "Message on LinkedIn" opens the candidate's profile with #jh-li=<draft>;
// the draft is kept for that tab (this browser session only) and linkedin.js shows the Job Hunt box on the page.
const LI_PROFILE = /^https:\/\/([a-z]+\.)?linkedin\.com\/in\//;
const LI_ANY = /^https:\/\/([a-z]+\.)?linkedin\.com\//;
const liKey = (tabId) => 'jhLi' + tabId;

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  const url = info.url || '';
  const at = url.indexOf('#jh-li=');
  if (at >= 0 && LI_PROFILE.test(url)) {
    let d = null;
    try { d = JSON.parse(decodeURIComponent(url.slice(at + 7))); } catch (e) { d = null; }
    const p = d && parseInt(d.p, 10);
    const c = d && parseInt(d.c, 10);           // a job poster: the consultant (c) and the job (j) instead of a sourced profile (p)
    if ((p > 0 || c > 0) && typeof d.m === 'string' && d.m.trim()) {
      const j = c > 0 && d.j && typeof d.j === 'object'
        ? { title: String(d.j.title || '').slice(0, 200), company: String(d.j.company || '').slice(0, 200), url: String(d.j.url || '').slice(0, 1000) } : null;
      chrome.storage.session.set({ [liKey(tabId)]: { p: p > 0 ? p : null, c: c > 0 ? c : null, j, k: d.k === 'message' ? 'message' : 'note',
                                                     w: ['poster', 'recruiter', 'referral'].includes(d.w) ? d.w : 'poster',
                                                     m: d.m.slice(0, 2000), n: String(d.n || '').slice(0, 120) } });
    }
  }
  if (info.status === 'complete' && LI_ANY.test(tab.url || '')) {
    chrome.storage.session.get(liKey(tabId)).then((got) => {
      if (got[liKey(tabId)]) chrome.scripting.executeScript({ target: { tabId }, files: ['linkedin.js'] }).catch(() => {});
    });
  }
});
chrome.tabs.onRemoved.addListener((tabId) => { chrome.storage.session.remove(liKey(tabId)); });

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab && sender.tab.id;
  if (!msg || tabId == null) return false;
  if (msg.type === 'jh-apply-open') {
    // Apply on site was clicked: the panel opens now (Chrome allows it only during that click, so before any await),
    // and learns which consultant and Job Hunt job the new tab is for.
    chrome.sidePanel.open({ windowId: sender.tab.windowId }).catch(() => {});
    chrome.storage.session.set({ jhPending: { cid: parseInt(msg.candidate_id, 10) || null, job_id: parseInt(msg.job_id, 10) || null,
                                              url: String(msg.url || '').slice(0, 1000), at: Date.now() } });
    reply(true);
    return false;
  }
  if (msg.type === 'jh-li-get') {
    chrome.storage.session.get(liKey(tabId)).then((got) => reply(got[liKey(tabId)] || null));
    return true;
  }
  if (msg.type === 'jh-li-done') {
    chrome.storage.session.remove(liKey(tabId)).then(() => reply(true));
    return true;
  }
  if (msg.type === 'jh-li-sent') {
    (async () => {
      const p = parseInt(msg.p, 10);
      const c = parseInt(msg.c, 10);
      const { server, key } = await chrome.storage.local.get(['server', 'key']);
      if (!server || !key) return reply({ error: 'Open the Job Hunt extension and connect it to Job Hunt first.' });
      if (!(p > 0) && !(c > 0)) return reply({ error: 'Unknown candidate.' });
      const mode = msg.k === 'message' ? 'message' : 'note';
      // a job poster -> the consultant's application for that job; a sourced candidate -> the Sourcing card
      const [path, body] = c > 0
        ? ['/api/ext/linkedin-messaged', { candidate_id: c, job: msg.j || {}, person: { name: msg.n || '', url: msg.u || '' }, mode, purpose: msg.w || 'poster' }]
        : [`/api/ext/sourcing/${p}/linkedin-sent`, { mode }];
      try {
        const res = await fetch(`${server}${path}`, {
          method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        reply(res.ok ? { ok: true } : { error: data.error || `Job Hunt error ${res.status}` });
      } catch (e) {
        reply({ error: 'Could not reach Job Hunt - check your internet and try again.' });
      }
    })();
    return true;
  }
  return false;
});
