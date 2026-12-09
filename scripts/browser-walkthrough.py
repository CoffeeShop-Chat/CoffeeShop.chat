"""
Headless browser walkthrough of GeoWhisper (local dev).
Drives the real React UI as a seeded, logged-in user and screenshots the main
journeys, then logs into the admin panel. Render-checks each page (no white
screen / no JS crash overlay). Screenshots land in /tmp/geowhisper-shots/.

Env:
  BASE        default http://localhost:5001
  SEED_TOKEN  a valid seeded session token (sessionToken cookie)
  USER_JSON   the user object (from /api/users/me) for localStorage['user']
  ADMIN_EMAIL / ADMIN_PASS   admin panel creds
  ADMIN_TOTP_SECRET          the admin's second-step key, once it is set up (an admin
                             without one is set up here and the key printed once)
"""
import os, json, sys, hmac, hashlib, struct, time, base64
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://localhost:5001")
SEED_TOKEN = os.environ["SEED_TOKEN"]
USER_JSON = os.environ["USER_JSON"]
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@coffeeshop.test")
ADMIN_PANEL_PATH = os.environ.get("ADMIN_PANEL_PATH", "/admin")  # the server's setting
ADMIN_PASS = os.environ.get("ADMIN_PASS", "DevTest1234!")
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
    except Exception as e:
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
    apage.goto(BASE + ADMIN_PANEL_PATH + "/login", wait_until="networkidle")
    apage.wait_for_timeout(1500)
    apage.screenshot(path=f"{OUT}/05-admin-login.png", full_page=True)
    check("admin login page", apage)

    # Fill + submit the login form (best-effort selectors).
    try:
        apage.fill("input[type=email], input[name=email]", ADMIN_EMAIL)
        apage.fill("input[type=password], input[name=password]", ADMIN_PASS)
        apage.click("button[type=submit], button:has-text('Login'), button:has-text('Sign in')")
        apage.wait_for_timeout(3000)
        # The second sign-in step: set it up (reading the key off the page), or type a code.
        if apage.locator("[data-testid=text-two-step-key]").count():
            apage.wait_for_function("document.querySelector('[data-testid=text-two-step-key]').textContent.trim().length > 20")
            secret = apage.inner_text("[data-testid=text-two-step-key]").replace(" ", "")
            apage.screenshot(path=f"{OUT}/05b-admin-two-step-setup.png", full_page=True)
            apage.click("[data-testid=button-added-it]")
            apage.keyboard.type(totp(secret))
            apage.wait_for_selector("[data-testid=list-backup-codes]")
            apage.screenshot(path=f"{OUT}/05c-admin-backup-codes.png", full_page=True)
            apage.click("[data-testid=checkbox-codes-saved]")
            apage.click("[data-testid=button-finish-setup]")
            print(f"   set up two-step sign-in; next runs need ADMIN_TOTP_SECRET={secret}")
        elif apage.locator("[data-testid=button-verify-code]").count():
            secret = os.environ.get("ADMIN_TOTP_SECRET")
            if not secret:
                raise RuntimeError("the admin needs ADMIN_TOTP_SECRET for the second sign-in step")
            apage.keyboard.type(totp(secret))
        apage.wait_for_timeout(3000)
        apage.screenshot(path=f"{OUT}/06-admin-panel.png", full_page=True)
        url_ok = "/login" not in apage.url
        check("admin panel (post-login)", apage, extra_ok=url_ok)
        print(f"   admin post-login url: {apage.url}")
    except Exception as e:
        results.append(("admin panel (post-login)", False, 0))
        print(f"[FAIL] admin panel (post-login) — {e}")

    actx.close()
    browser.close()

passed = sum(1 for _, ok, _ in results if ok)
print(f"\nBROWSER WALKTHROUGH: {passed}/{len(results)} pages rendered OK")
print(f"Screenshots in {OUT}/")
sys.exit(0 if passed == len(results) else 1)
