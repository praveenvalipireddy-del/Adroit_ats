import os
from dotenv import load_dotenv

import provider_settings

load_dotenv()  # reads variables from your .env file

ENV = os.getenv("ENV", "local")  # defaults to "local" if not set

# --- Microsoft 365 login settings (from your Azure app registration) ---
CLIENT_ID = os.getenv("CLIENT_ID", "")
CLIENT_SECRET = os.getenv("CLIENT_SECRET", "")
TENANT_ID = os.getenv("TENANT_ID", "")
AUTHORITY = f"https://login.microsoftonline.com/{TENANT_ID}" if TENANT_ID else ""
SCOPE = ["User.Read"]

# Check if Microsoft 365 OAuth is fully configured
HAS_AZURE_AUTH = bool(CLIENT_ID and CLIENT_SECRET and TENANT_ID)

# --- Redirect URI switches based on ENV ---
if ENV == "production":
    REDIRECT_URI = os.getenv("PROD_REDIRECT_URI", "https://ats.adroit-ai.com/auth/callback")
else:
    REDIRECT_URI = os.getenv("LOCAL_REDIRECT_URI", "http://localhost:5000/auth/callback")

# --- Flask session secret ---
# Sessions are signed with this key, so it MUST be a private random value in
# production. Both SECRET_KEY and FLASK_SECRET_KEY are accepted. The fallback
# below is published in this public repo, so anyone could forge a logged-in
# admin session with it - it exists only so local development still works.
_DEFAULT_DEV_SECRET_KEY = "adroit-ats-secret-key-2026-local-dev"
SECRET_KEY = os.getenv("SECRET_KEY") or os.getenv("FLASK_SECRET_KEY") or _DEFAULT_DEV_SECRET_KEY
USING_DEFAULT_SECRET_KEY = SECRET_KEY == _DEFAULT_DEV_SECRET_KEY

# --- Login hardening ---
# /dev-login logs in as the admin WITHOUT a password. It is disabled unless
# ALLOW_DEV_LOGIN=1 is set on the server (intended for local development only).
ALLOW_DEV_LOGIN = os.getenv("ALLOW_DEV_LOGIN", "").strip().lower() in ("1", "true", "yes")
# Set ADMIN_PASSWORD on the server to (re)set the admin account's password at
# startup instead of relying on the default that is visible in the source.
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "")

# --- Public product (sign-up, landing page, the product's own email) ---
PRODUCT_NAME = os.getenv("PRODUCT_NAME", "Stepss")
PRODUCT_TAGLINE = os.getenv("PRODUCT_TAGLINE", "Your whole job search, in one place.")
# The portal's public address. Every emailed link and the Google sign-in return address start with it.
APP_URL = (os.getenv("APP_URL") or ("https://jobhunt.stepss.in" if ENV == "production" else "http://localhost:5000")).rstrip("/")
# Hosts that only show the landing page (stepss.in): everything else on them is sent to APP_URL.
LANDING_HOSTS = tuple(h.strip().lower() for h in os.getenv("LANDING_HOSTS", "stepss.in,www.stepss.in").split(",") if h.strip())
CONTACT_EMAIL = os.getenv("CONTACT_EMAIL", "").strip().strip('"')
# Tests only: one http address on this machine that stands in for Google's sign-in endpoints. Ignored in production.
GOOGLE_TEST_BASE_URL = "" if ENV == "production" else os.getenv("GOOGLE_TEST_BASE_URL", "").strip()


def google_client():
    """(client id, client secret) for "Continue with Google", or ("", "") when it is not set up. Read from the AWS
    provider secret when it holds them, else from the server's .env."""
    cid = (provider_settings.get("GOOGLE_CLIENT_ID") or os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    secret = (provider_settings.get("GOOGLE_CLIENT_SECRET") or os.getenv("GOOGLE_CLIENT_SECRET") or "").strip()
    return (cid, secret) if cid and secret else ("", "")


# Existing callers access these as config.GEMINI_API_KEY, config.APIFY_API_TOKEN, etc.
# Resolve them on access so a long-running Gunicorn process can pick up a rotated key.
def __getattr__(name):
    if name in provider_settings.API_KEYS:
        return provider_settings.get(name)
    raise AttributeError(name)


# --- Database ---
BASE_DIR = os.path.abspath(os.path.dirname(__file__))
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)
DB_PATH = os.getenv("DB_PATH", os.path.join(BASE_DIR, "ats.db"))
