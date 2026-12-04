// Job Hunt - LinkedIn message helper. Injected by background.js into a LinkedIn tab that Job Hunt opened with a draft
// ("Message on LinkedIn" on a Sourcing card). It types the draft into LinkedIn's message / connection-note box.
// It opens Message, or Connect -> "Add a note" (those only open boxes), and types. It NEVER clicks Send (or "Send
// without a note"): the person checks the text and clicks Send themselves.
(() => {
  if (window.__jhLiLoaded) return;
  window.__jhLiLoaded = true;

  const MSG_BOX = ['div.msg-form__contenteditable[contenteditable="true"]', '.msg-form div[role="textbox"][contenteditable="true"]',
    'div[role="textbox"][contenteditable="true"]', '.msg-form textarea', '.msg-overlay-conversation-bubble textarea',
    '.msg-overlay-conversation-bubble [contenteditable="true"]', '.artdeco-modal [contenteditable="true"]', 'textarea[name="body"]'];
  const NOTE_BOX = ['textarea[name="message"]', 'textarea#custom-message', 'div[role="dialog"] textarea'];

  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  // LinkedIn now draws its invitation and message windows inside a shadow root (#interop-outlet): search there too
  function deepAll(sel, root = document, out = []) {
    root.querySelectorAll(sel).forEach((e) => out.push(e));
    root.querySelectorAll('*').forEach((n) => { if (n.shadowRoot && n !== host) deepAll(sel, n.shadowRoot, out); });
    return out;
  }
  const find = (sels) => { for (const s of sels) { const el = deepAll(s).find(visible); if (el) return el; } return null; };
  const labelOf = (el) => ((el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '')).trim().replace(/\s+/g, ' ');

  // The profile's own buttons (top card), never the messaging bar's or a "People also viewed" card's.
  function profileButton(re) {
    const main = document.querySelector('main') || document.body;
    return [...main.querySelectorAll('button, a[role="button"], a[href*="/messaging/compose"]')]
      .filter(visible).find((b) => re.test(labelOf(b)) && !b.closest('aside, .pv-browsemap-section, section[data-view-name*="browsemap"]')) || null;
  }

  function typeInto(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set;
      setter.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value === text;
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
    if (!ok || !el.textContent.trim()) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
    return el.textContent.trim().length > 0;
  }

  const boxText = (el) => (el.tagName === 'TEXTAREA' ? el.value : el.textContent).trim();

  // ------------------------------------------------------------------ the floating Job Hunt box
  const host = document.createElement('div');
  host.id = 'jobhunt-li-helper';
  host.style.cssText = 'position:fixed; right:16px; bottom:16px; z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    .box{width:320px; max-width:calc(100vw - 32px); background:#fff; border:1px solid #cbd5e1; border-radius:14px; box-shadow:0 20px 25px -5px rgba(0,0,0,.18);
      font:14px/1.45 Inter,-apple-system,"Segoe UI",Roboto,sans-serif; color:#334155; overflow:hidden}
    .hd{display:flex; align-items:center; gap:8px; padding:12px 14px; background:#0f172a; color:#f8fafc}
    .logo{width:24px; height:24px; border-radius:7px; background:linear-gradient(135deg,#2563eb,#38bdf8); display:flex; align-items:center; justify-content:center; font-size:10px; font-weight:800}
    .ttl{font-weight:800; letter-spacing:.06em; font-size:13px; flex:1}
    .x{border:0; background:none; color:#94a3b8; font-size:20px; cursor:pointer; line-height:1}
    .bd{padding:12px 14px; display:flex; flex-direction:column; gap:10px}
    .lab{font-size:11px; font-weight:700; letter-spacing:.06em; color:#64748b}
    .name{font-weight:700; color:#0f172a}
    ul{margin:0; padding:0; list-style:none; display:flex; flex-direction:column; gap:6px; font-size:13px}
    li.ok::before{content:"✓ "; color:#047857; font-weight:700}
    li.todo{color:#b45309; font-weight:600}
    li.todo::before{content:"→ "}
    li.err{color:#b91c1c; font-weight:600}
    textarea{width:100%; box-sizing:border-box; min-height:84px; border:1px solid #cbd5e1; border-radius:8px; padding:8px; font:13px/1.45 inherit; font-family:inherit; resize:vertical}
    .row{display:flex; gap:8px}
    button.b{height:36px; border-radius:10px; border:1px solid #cbd5e1; background:#fff; color:#334155; font:600 13px inherit; font-family:inherit; cursor:pointer; width:100%}
    .row .b{flex:1}
    button.go{background:#059669; border-color:#059669; color:#fff; height:40px; font-weight:700}
    .note{font-size:12px; color:#64748b; margin:0}
    .box.mini textarea, .box.mini .row, .box.mini .note, .box.mini .lab{display:none}
    .ttl{cursor:pointer}
  </style>
  <section class="box" role="dialog" aria-label="Job Hunt LinkedIn message">
    <div class="hd"><div class="logo">JH</div><div class="ttl">JOB HUNT</div><button class="x" id="x" aria-label="Close">×</button></div>
    <div class="bd">
      <div class="lab">LINKEDIN MESSAGE</div>
      <div class="name" id="who"></div>
      <ul id="steps"></ul>
      <textarea id="txt" aria-label="Your message"></textarea>
      <div class="row"><button class="b" id="again">Type it again</button><button class="b" id="copy">Copy</button></div>
      <button class="b go" id="sent">I sent it - mark in Job Hunt</button>
      <button class="b" id="nosend">Didn't send</button>
      <p class="note">Job Hunt never clicks Send. You check the text and send it on LinkedIn.</p>
    </div>
  </section>`;
  const $ = (id) => root.getElementById(id);
  const steps = [];
  function step(text, kind = 'ok') {
    steps.push({ text, kind });
    $('steps').innerHTML = '';
    steps.forEach((s) => { const li = document.createElement('li'); li.className = s.kind; li.textContent = s.text; $('steps').appendChild(li); });
  }
  function replaceLast(text, kind = 'ok') { steps.pop(); step(text, kind); }

  let draft = null;
  let sentAs = 'note';
  let observer = null;
  const stop = () => { if (observer) observer.disconnect(); observer = null; };
  const close = () => { stop(); chrome.runtime.sendMessage({ type: 'jh-li-done' }); host.remove(); window.__jhLiLoaded = false; };

  function fill(box, label) {
    const text = $('txt').value.trim();
    const max = parseInt(box.getAttribute('maxlength'), 10);
    if (max && text.length > max) {
      replaceLast(`LinkedIn allows ${max} characters here - your text has ${text.length}. Shorten it above, then Type it again.`, 'err');
      return false;
    }
    const current = boxText(box);
    if (current && current !== text) { replaceLast(`The ${label} already has text - left as it is.`, 'err'); return false; }
    if (!typeInto(box, text)) { replaceLast(`Couldn't type into the ${label} - use Copy and paste it.`, 'err'); return false; }
    replaceLast(`Typed your ${label}`);
    step('Check it and click Send on LinkedIn', 'todo');
    shrink(true);
    return true;
  }

  function waitFor(sels, ms) {
    return new Promise((resolve) => {
      const now = find(sels);
      if (now) return resolve(now);
      const t0 = Date.now();
      const iv = setInterval(() => {
        const el = find(sels);
        if (el || Date.now() - t0 > ms) { clearInterval(iv); resolve(el || null); }
      }, 250);
    });
  }

  // Connection note: Connect (on the profile, or under More) and then "Add a note" are clicked - they only open
  // LinkedIn's note box; the moment it shows, the text goes in. Send is left to the person.
  const SENDS = /^send\b|send without a note|send now/i;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  function dialogButton(re) {
    return deepAll('[role="dialog"] button, .artdeco-modal button, [role="alertdialog"] button')
      .filter(visible).find((b) => re.test(labelOf(b)) && !SENDS.test(labelOf(b))) || null;
  }

  async function waitForNoteBox(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const box = find(NOTE_BOX);
      if (box) return box;
      const add = dialogButton(/^add a (free )?note\b/i);
      if (add) add.click();                           // opens the note box - it sends nothing
      await pause(400);
    }
    return null;
  }

  async function connectButton() {
    let connect = profileButton(/^(connect\b|invite .* to connect)/i);
    if (connect) return connect;
    const more = profileButton(/^(more\b|more actions)/i);
    if (!more) return null;
    more.click();                                     // opens the "More" menu - it sends nothing
    await pause(600);
    // the most specific element saying Connect: a click on it reaches the item's handler (a click on the row around
    // it does not reach the item)
    const cands = deepAll('[role="menuitem"], .artdeco-dropdown__item, .artdeco-dropdown__content [role="button"], [aria-label^="Invite"], ' +
                          '[role="menu"] [aria-label], [role="menu"] div, [role="menu"] span, [role="menu"] p, .artdeco-dropdown__content span, .artdeco-dropdown__content div')
      .filter(visible).filter((el) => /^(invite .* to connect|connect)\b/i.test(labelOf(el)) && !/^(send|disconnect|remove)/i.test(labelOf(el)));
    cands.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length || a.querySelectorAll('*').length - b.querySelectorAll('*').length);
    return cands[0] || null;
  }

  async function watchForNote() {
    sentAs = 'note';
    stop();
    observer = new MutationObserver(() => {
      const box = find(NOTE_BOX);
      if (box && !boxText(box)) { stop(); fill(box, 'note'); }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const connect = await connectButton();
    if (!connect) {
      step('No Connect button on this profile - you may be connected already (use Message) or LinkedIn hides it under More.', 'err');
      return;
    }
    if (SENDS.test(labelOf(connect))) return;        // never a Send
    connect.click();                                  // opens LinkedIn's invite dialog - it sends nothing
    step('Opened Connect…', 'todo');
    // the note box inside LinkedIn's shadow layer is not seen by the page observer: look for it (clicking "Add a
    // note" when it shows) - 6 seconds, then up to 2 minutes while the person clicks Connect / Add a note themselves
    let box = await waitForNoteBox(6000);
    if (!box) {
      replaceLast('Click Connect, then "Add a note" - Job Hunt types the note as soon as the box opens.', 'todo');
      box = await waitForNoteBox(120000);
    }
    if (box) {
      stop();
      if (!boxText(box)) fill(box, 'note');
    } else {
      replaceLast('The note box did not open - click "Add a note", then Type it again (or Copy and paste).', 'err');
    }
  }

  // LinkedIn's compose page / InMail (Premium): "Subject (optional)" gets the role when it is empty
  const SUBJECT = ['input[name="subject"]', 'input[placeholder*="Subject" i]', 'input[aria-label*="subject" i]'];
  function fillSubject() {
    const j = draft.j || {};
    const subject = j.title && !/^recruiter post$/i.test(j.title) ? `${j.title}${j.company ? ' at ' + j.company : ''}`.slice(0, 200) : '';
    const box = find(SUBJECT);
    if (box && subject && !box.value.trim() && typeInto(box, subject)) step(`Subject: ${subject}`);
  }

  async function run() {
    steps.length = 0;
    // a message box already open: LinkedIn's compose page (Message from a profile with Premium / InMail) or the message
    // window - type straight into it
    const onCompose = /^\/messaging\//.test(location.pathname);
    step(onCompose ? 'Opened the message' : 'Opened the profile');
    if (onCompose || (draft.k === 'message' && find(MSG_BOX))) {
      sentAs = 'message';
      const box = await waitFor(MSG_BOX, 10000);
      if (box) { fillSubject(); fill(box, 'message'); return; }
      if (onCompose) { replaceLast('The message box did not show - click "Write a message", then Type it again.', 'err'); return; }
    }
    if (draft.k === 'message') {
      // the profile's Message button, or LinkedIn's newer Message link that opens the compose page
      const msgBtn = profileButton(/^message\b/i)
        || [...document.querySelectorAll('main a[href*="/messaging/compose"], a[href*="/messaging/compose/?profileUrn"]')]
          .filter(visible).find((a) => !a.closest('aside, header, nav, .msg-overlay-list-bubble')) || null;
      if (msgBtn) {
        sentAs = 'message';
        msgBtn.click();   // opens LinkedIn's message box (or its compose page) - it sends nothing
        step('Opening the message box…', 'todo');
        const box = await waitFor(MSG_BOX, 10000);
        if (box) { fillSubject(); fill(box, 'message'); return; }
        if (msgBtn.tagName === 'A') return;          // the compose page is loading - the helper types there
        replaceLast('The message box did not open - click Message, then Type it again.', 'err');
        return;
      }
      step('No Message button here (not connected) - send a connection note instead', 'err');
      if ($('txt').value.trim().length > 300) step('A note allows 300 characters at most - shorten it above first.', 'err');
    }
    watchForNote();
  }

  // small and on the left once the text is in, so LinkedIn's own Send button stays visible; JOB HUNT toggles it back
  function shrink(on) {
    root.querySelector('.box').classList.toggle('mini', on);
    host.style.left = on ? '16px' : '';
    host.style.right = on ? 'auto' : '16px';
  }
  root.querySelector('.ttl').addEventListener('click', () => shrink(!root.querySelector('.box').classList.contains('mini')));
  $('x').addEventListener('click', close);
  $('nosend').addEventListener('click', close);
  $('copy').addEventListener('click', () => navigator.clipboard.writeText($('txt').value).then(() => step('Copied - paste it into LinkedIn\'s box')));
  $('again').addEventListener('click', () => {
    const box = find(sentAs === 'message' ? MSG_BOX : NOTE_BOX);
    if (box) { if (boxText(box) && boxText(box) !== $('txt').value.trim()) typeInto(box, ''); step('Typing again…', 'todo'); fill(box, sentAs === 'message' ? 'message' : 'note'); }
    else run();
  });
  let logged = false;
  function markSent(auto) {
    if (logged) return;
    logged = true;
    $('sent').disabled = true;
    chrome.runtime.sendMessage({ type: 'jh-li-sent', p: draft.p, c: draft.c, j: draft.j, n: draft.n, w: draft.w, u: location.origin + location.pathname, k: sentAs }, (res) => {
      $('sent').disabled = false;
      if (res && res.ok) {
        stop();
        const what = draft.c ? 'the consultant\'s application shows "Messaged on LinkedIn"' : 'the team sees "Messaged on LinkedIn"';
        step(auto ? `You clicked Send - Saved in Job Hunt: ${what}` : `Saved in Job Hunt - ${what}`);
        chrome.runtime.sendMessage({ type: 'jh-li-done' });
        setTimeout(() => { host.remove(); window.__jhLiLoaded = false; }, 2500);
      } else {
        logged = false;
        step((res && res.error) || 'Could not reach Job Hunt.', 'err');
      }
    });
  }
  $('sent').addEventListener('click', () => markSent(false));

  // LinkedIn's own Send, clicked by the person, after Job Hunt typed the text: logged without "I sent it" (people
  // forget it). Job Hunt still never clicks Send itself.
  document.addEventListener('click', (e) => {
    // the real target, also inside LinkedIn's shadow layer (e.target there is only the layer's host)
    const b = (e.composedPath ? e.composedPath() : [e.target]).find((n) => n && n.tagName === 'BUTTON') || null;
    if (!b || !draft || logged || host.contains(b) || !/^send\b/i.test(labelOf(b))) return;
    const box = find(sentAs === 'message' ? MSG_BOX : NOTE_BOX);
    if (box && !boxText(box) && !/without a note/i.test(labelOf(b))) return;   // an empty box - nothing of Job Hunt's sent (edits are fine)
    setTimeout(() => markSent(true), 600);
  }, true);

  chrome.runtime.sendMessage({ type: 'jh-li-get' }, (d) => {
    if (!d || !(d.p || d.c) || !d.m) { window.__jhLiLoaded = false; return; }
    draft = d;
    $('who').textContent = d.n || 'Candidate';
    $('txt').value = d.m;
    document.documentElement.appendChild(host);
    run();
  });
})();
