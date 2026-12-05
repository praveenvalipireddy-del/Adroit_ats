// Welcome steps for a new Individual: resume -> a few questions -> review. Answers are saved by
// /api/onboarding/profile; nothing here is the source of truth.
(function () {
    var root = document.getElementById('welcome');
    if (!root) return;
    var state = JSON.parse(root.getAttribute('data-state'));
    var profile = state.profile || {};
    var fromResume = {};                       // field -> true when the value shown came from reading the resume
    var $ = function (id) { return document.getElementById(id); };
    var steps = [$('s1'), $('s2'), $('s3')];

    function show(n) {
        steps.forEach(function (s, i) { s.hidden = i !== n - 1; });
        $('p2').className = n >= 2 ? 'on' : '';
        $('p3').className = n >= 3 ? 'on' : '';
        var h = $('s' + n + '-t');
        if (h) h.focus();
        window.scrollTo(0, 0);
    }

    function setErr(el, msg) { el.textContent = msg || ''; el.hidden = !msg; }

    function markFrom() {
        document.querySelectorAll('[data-from]').forEach(function (tag) { tag.hidden = !fromResume[tag.getAttribute('data-from')]; });
    }

    function fill() {
        var sel = $('q-country');
        sel.innerHTML = '';
        state.countries.forEach(function (c) {
            var o = document.createElement('option');
            o.value = c; o.textContent = c; o.selected = c === state.country;
            sel.appendChild(o);
        });
        $('q-title').value = profile.title || '';
        $('q-location').value = profile.location || '';
        $('q-exp').value = profile.experience_years === '' || profile.experience_years == null ? '' : profile.experience_years;
        $('q-phone').value = profile.phone || '';
        $('q-visa').value = profile.visa_status || '';
        $('r-name').value = state.name || '';
        $('r-skills').value = profile.primary_skills || '';
        $('r-summary').value = profile.resume_summary || '';
        visa();
        markFrom();
    }

    function visa() { $('q-visa-wrap').hidden = $('q-country').value === 'India'; }

    function chips() {
        var box = $('r-chips');
        box.innerHTML = '';
        $('r-skills').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 30).forEach(function (s) {
            var c = document.createElement('span');
            c.className = 'chip'; c.textContent = s;
            box.appendChild(c);
        });
    }

    function answers() {
        return {
            name: $('r-name').value, country: $('q-country').value, title: $('q-title').value, location: $('q-location').value,
            experience_years: $('q-exp').value, phone: $('q-phone').value,
            visa_status: $('q-country').value === 'India' ? '' : $('q-visa').value,
            primary_skills: $('r-skills').value, resume_summary: $('r-summary').value
        };
    }

    function save(finish) {
        var body = answers();
        body.finish = !!finish;
        return fetch('/api/onboarding/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); });
    }

    function fieldErrors(fields) {
        document.querySelectorAll('[data-err]').forEach(function (el) { setErr(el, (fields || {})[el.getAttribute('data-err')]); });
    }

    // ---- step 1
    function upload(file) {
        if (!file) return;
        setErr($('s1-err'), '');
        if (file.size > 5 * 1024 * 1024) { setErr($('s1-err'), 'That file is over 5 MB. Choose a smaller resume.'); return; }
        $('s1-pick').hidden = true;
        $('s1-reading').hidden = false;
        $('reading-name').textContent = file.name;
        var form = new FormData();
        form.append('resume_file', file);
        fetch('/api/onboarding/resume', { method: 'POST', body: form })
            .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
            .then(function (res) {
                $('s1-reading').hidden = true;
                $('s1-pick').hidden = false;
                if (!res.ok) { setErr($('s1-err'), res.body.error || 'That did not work. Try again.'); return; }
                state.resume = res.body.filename;
                var f = res.body.fields || {};
                Object.keys(f).forEach(function (k) {
                    var v = f[k];
                    if (v !== '' && v != null && (profile[k] === '' || profile[k] == null)) { profile[k] = v; fromResume[k] = true; }
                });
                var note = $('s2-note');
                var msg = res.body.note || (res.body.by_ai ? '' : 'We saved your resume but could not read it automatically just now. Fill these in yourself.');
                note.textContent = msg; note.hidden = !msg;
                fill();
                show(2);
            })
            .catch(function () {
                $('s1-reading').hidden = true;
                $('s1-pick').hidden = false;
                setErr($('s1-err'), 'The upload did not go through. Check your connection and try again.');
            });
    }
    $('resume-file').addEventListener('change', function () { upload(this.files[0]); this.value = ''; });
    var drop = $('drop');
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { upload(e.dataTransfer.files[0]); });
    $('skip-resume').addEventListener('click', function () {
        var note = $('s2-note');
        note.textContent = 'No resume yet: you can search jobs now, and add your resume in My profile before tailoring it to a job.';
        note.hidden = !!state.resume;
        show(2);
    });

    // ---- step 2
    $('q-country').addEventListener('change', visa);
    $('back-1').addEventListener('click', function () { show(1); });
    $('f2').addEventListener('submit', function (e) {
        e.preventDefault();
        save(false).then(function (res) {
            fieldErrors(res.ok ? {} : res.body.fields);
            if (!res.ok) {
                var first = document.querySelector('#s2 [data-err]:not([hidden])');
                if (first) first.parentNode.querySelector('.input').focus();
                else { fieldErrors({}); review(); show(3); }   // only step-3 answers are missing
                return;
            }
            review();
            show(3);
        });
    });

    // ---- step 3
    function review() {
        $('r-looking').textContent = $('q-title').value + ' · ' + [$('q-location').value, $('q-country').value].filter(Boolean).join(', ');
        $('r-resume').textContent = state.resume || 'Not added yet';
        var days = state.trial_days_left;
        $('trial-line').textContent = state.plan === 'trial' && days != null
            ? 'Your free trial has ' + days + (days === 1 ? ' day' : ' days') + ' left. No card needed.' : '';
        chips();
        markFrom();
    }
    $('r-skills').addEventListener('input', chips);
    $('back-2').addEventListener('click', function () { show(2); });
    $('f3').addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = $('finish');
        btn.disabled = true;
        setErr($('s3-err'), '');
        save(true).then(function (res) {
            if (res.ok && res.body.redirect) { window.location.href = res.body.redirect; return; }
            btn.disabled = false;
            fieldErrors(res.body.fields);
            setErr($('s3-err'), res.body.error || 'That did not save. Try again.');
            if (res.body.fields && (res.body.fields.title || res.body.fields.country || res.body.fields.experience_years)) show(2);
        }).catch(function () { btn.disabled = false; setErr($('s3-err'), 'That did not save. Check your connection and try again.'); });
    });

    fill();
    if (state.resume) { review(); }
    show(1);
})();
