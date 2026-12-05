// Public pages: show/hide password, and the "Resend the email" countdown (the server enforces the real limit).
document.querySelectorAll('.pw-toggle').forEach(function (btn) {
    btn.addEventListener('click', function () {
        var input = document.getElementById(btn.getAttribute('data-pw'));
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
        btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
});
(function () {
    var btn = document.getElementById('resend');
    if (!btn) return;
    var left = parseInt(btn.getAttribute('data-wait'), 10) || 0;
    var label = btn.textContent;
    function tick() {
        if (left <= 0) { btn.disabled = false; btn.textContent = label; return; }
        btn.disabled = true;
        btn.textContent = label + ' (' + left + 's)';
        left -= 1;
        setTimeout(tick, 1000);
    }
    tick();
})();
