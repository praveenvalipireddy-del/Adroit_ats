"""Small request limits for sign-in, sign-up and the email links (accounts.py, app.py /login).

Counts live in this process's memory: the app runs as ONE gunicorn worker (Dockerfile), so every request sees the
same counts. A restart clears them, which only ever lets a few more tries through. If the app is ever run as
several workers, move these counts to the database.
"""
import threading
import time
from collections import defaultdict, deque

_lock = threading.Lock()
_hits = defaultdict(deque)
_MAX_KEYS = 50_000


def _prune(q, now, window):
    while q and q[0] <= now - window:
        q.popleft()


def allow(key: str, limit: int, window_seconds: int, now: float = None) -> bool:
    """Count one try for `key`; False when it already has `limit` tries inside the window."""
    now = time.time() if now is None else now
    with _lock:
        if len(_hits) > _MAX_KEYS:                      # a flood of made-up keys: drop the empty / old ones
            for k in [k for k, q in _hits.items() if not q or q[-1] <= now - 86400]:
                del _hits[k]
        q = _hits[key]
        _prune(q, now, window_seconds)
        if len(q) >= limit:
            return False
        q.append(now)
        return True


def retry_after(key: str, window_seconds: int, now: float = None) -> int:
    """Seconds until the oldest counted try for `key` leaves the window (0 when nothing is counted)."""
    now = time.time() if now is None else now
    with _lock:
        q = _hits.get(key)
        if not q:
            return 0
        _prune(q, now, window_seconds)
        return max(0, int(q[0] + window_seconds - now) + 1) if q else 0


def forget(key: str) -> None:
    with _lock:
        _hits.pop(key, None)


def reset_all() -> None:
    """Tests only."""
    with _lock:
        _hits.clear()


def client_ip(request, behind_proxy: bool) -> str:
    """The caller's address. Behind our own proxy (Caddy) it is the LAST entry of X-Forwarded-For - the one Caddy
    wrote; anything before it came from the caller and is not trusted."""
    if behind_proxy:
        parts = [p.strip() for p in (request.headers.get("X-Forwarded-For") or "").split(",") if p.strip()]
        if parts:
            return parts[-1]
    return request.remote_addr or "unknown"
