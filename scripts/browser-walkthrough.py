"""
Headless browser walkthrough of GeoWhisper (local dev).
Drives the real React UI as a seeded, logged-in user and screenshots the main
user journeys, then checks the admin panel without screenshots. Render-checks each page (no white
screen / no JS crash overlay). Screenshots land in /tmp/geowhisper-shots/.

Env:
  BASE        default http://localhost:5001
  SEED_TOKEN  a valid seeded session token (sessionToken cookie)
  USER_JSON   the user object (from /api/users/me) for localStorage['user']
  ADMIN_EMAIL / ADMIN_PASS   admin panel creds
  ADMIN_TOTP_SECRET          second-step key of a pre-enrolled test admin.
                             Complete enrollment and save recovery codes in the UI first.
"""
import os, sys, hmac, hashlib, struct, time, base64
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://localhost:5001")
SEED_TOKEN = os.environ["SEED_TOKEN"]
USER_JSON = os.environ["USER_JSON"]
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL")
ADMIN_PANEL_PATH = os.environ.get("ADMIN_PANEL_PATH", "/admin")  # the server's setting
ADMIN_PASS = os.environ.get("ADMIN_PASS")
OUT = "/tmp/geowhisper-shots"
os.makedirs(OUT, exist_ok=True)

host = BASE.split("//", 1)[1].split(":")[0]
port = int(BASE.rsplit(":", 1)[1]) if ":" in BASE.split("//", 1)[1] else 80

def totp(secret):
    # RFC 6238, as the admin panel's second sign-in step expects.
    key = base64.b32decode(secret.replace(" ", "").upper() + "=" * (-len(secret.replace(" ", "")) % 8))
    digest = hmac.new(key, struct.pack(">Q", int(time.time()) // 30), hashlib.sha1).digest()
    offset = digest[-1] & 15
    return "%06d" % ((struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 1000000)

results = []
def check(name, page, extra_ok=True):
    # Heuristic render check: body has non-trivial text and no obvious crash overlay.
    try:
        text = page.inner_text("body", timeout=4000)
    except Exception:
        text = ""
    low = text.lower()
    crashed = ("application error" in low) or ("unexpected error" in low and "boundary" in low)
    ok = bool(text.strip()) and not crashed and extra_ok
    results.append((name, ok, len(text.strip())))
    tag = "PASS" if ok else "FAIL"
    print(f"[{tag}] {name}  (chars={len(text.strip())})")

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)

    # ---- Logged-in seeded user ----
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    ctx.add_cookies([{
        "name": "sessionToken", "value": SEED_TOKEN,
        "domain": host, "path": "/",
    }])
    page = ctx.new_page()
    # First hit the origin so we can write localStorage, then reload as logged-in.
    page.goto(BASE, wait_until="domcontentloaded")
    page.evaluate("(u) => localStorage.setItem('user', u)", USER_JSON)
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_timeout(2500)
    page.screenshot(path=f"{OUT}/01-home.png", full_page=True)
    check("home / discovery", page)

    for route, shot in [("/duels", "02-duels"), ("/friends", "03-friends")]:
        page.goto(BASE + route, wait_until="networkidle")
        page.wait_for_timeout(2000)
        page.screenshot(path=f"{OUT}/{shot}.png", full_page=True)
        check(f"route {route}", page)

    ctx.close()

    # ---- Admin panel ----
    actx = browser.new_context(viewport={"width": 1280, "height": 900})
    apage = actx.new_page()
    # No admin screenshots, URLs, raw exceptions or setup material in test output.
    # A delayed redirect can leave a credential screen visible even after submit.
    failure = "Admin sign-in did not complete."
    try:
        secret = os.environ.get("ADMIN_TOTP_SECRET")
        if not (ADMIN_EMAIL and ADMIN_PASS and secret):
            failure = "Set ADMIN_EMAIL, ADMIN_PASS and ADMIN_TOTP_SECRET for the enrolled test admin."
            raise RuntimeError()
        apage.goto(BASE + ADMIN_PANEL_PATH + "/login", wait_until="networkidle")
        check("admin login page", apage)
        apage.fill("input[type=email], input[name=email]", ADMIN_EMAIL)
        apage.fill("input[type=password], input[name=password]", ADMIN_PASS)
        apage.click("button[type=submit], button:has-text('Login'), button:has-text('Sign in')")
        apage.wait_for_selector("[data-testid=button-verify-code], [data-testid=text-two-step-key]")
        if apage.locator("[data-testid=text-two-step-key]").count():
            failure = "Enroll the test admin in the admin UI and save its recovery codes before running."
            raise RuntimeError()
        apage.keyboard.type(totp(secret))
        apage.wait_for_selector("[data-testid=button-security]")
        check("admin panel (post-login)", apage)
    except Exception:
        results.append(("admin panel (post-login)", False, 0))
        print(f"[FAIL] admin panel (post-login) — {failure}")

    actx.close()
    browser.close()

passed = sum(1 for _, ok, _ in results if ok)
print(f"\nBROWSER WALKTHROUGH: {passed}/{len(results)} pages rendered OK")
print(f"Screenshots in {OUT}/")
sys.exit(0 if passed == len(results) else 1)
