// Job Hunt site helper - runs only on the Job Hunt website the extension is connected to (registered by background.js).
// "Apply on site" opens the Job Hunt side panel beside the job, set to that consultant and linked to that Job Hunt job.
// It reads only the clicked button's job / consultant numbers; it changes nothing on the page.
(() => {
  if (window.__jhSiteLoaded) return;
  window.__jhSiteLoaded = true;
  document.documentElement.setAttribute('data-jh-extension', '1');     // lets the page say "the panel opens with it"
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[data-jh-apply]') : null;
    if (!a) return;
    try {
      chrome.runtime.sendMessage({
        type: 'jh-apply-open',
        job_id: parseInt(a.getAttribute('data-job-id'), 10) || null,
        candidate_id: parseInt(a.getAttribute('data-cand-id'), 10) || null,
        url: a.href,
      });
    } catch (err) { /* the extension was reloaded - the link still opens */ }
  }, true);
})();
