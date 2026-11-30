"""
Browser test: a logged-in Dhaka user posts a reply through the real UI.
Confirms (a) item 3 — the Bangladesh local feed renders, and (b) item 2 — the
apiClient->apiRequest CSRF fix lets replies actually post. Screenshots to
/tmp/geowhisper-shots/.
"""
import os, json, sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:5001"
SEED_TOKEN = os.environ["SEED_TOKEN"]
USER_JSON = os.environ["USER_JSON"]
OUT = "/tmp/geowhisper-shots"
os.makedirs(OUT, exist_ok=True)
host = "localhost"
REPLY_TEXT = "Reply posted via UI smoke check 🟢"

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    ctx = browser.new_context(viewport={"width": 1280, "height": 1000})
    ctx.add_cookies([{"name": "sessionToken", "value": SEED_TOKEN, "domain": host, "path": "/"}])
    page = ctx.new_page()
    page.goto(BASE, wait_until="domcontentloaded")
    page.evaluate("(u) => localStorage.setItem('user', u)", USER_JSON)
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_timeout(2500)
    page.screenshot(path=f"{OUT}/10-dhaka-feed.png", full_page=True)

    # Find the first post item and derive its id from data-testid="post-item-<id>"
    first = page.locator('[data-testid^="post-item-"]').first
    first.wait_for(timeout=8000)
    tid = first.get_attribute("data-testid")
    post_id = tid.replace("post-item-", "")
    print(f"target post: {post_id}")

    toggle = page.locator(f'[data-testid="button-toggle-comments-{post_id}"]')
    before = toggle.inner_text().strip()
    print(f"reply button before: {before!r}")
    toggle.click()
    page.wait_for_timeout(1200)

    page.fill(f'[data-testid="textarea-comment-{post_id}"]', REPLY_TEXT)
    page.click(f'[data-testid="button-submit-comment-{post_id}"]')
    page.wait_for_timeout(2500)
    page.screenshot(path=f"{OUT}/11-after-reply.png", full_page=True)

    # Verify: our reply text is visible in the thread, and the counter increased.
    body = page.inner_text("body")
    after = toggle.inner_text().strip()
    print(f"reply button after:  {after!r}")
    text_present = REPLY_TEXT.split(" via")[0] in body  # match the leading words

    # Cross-check the API too (authoritative)
    api = page.evaluate("""async () => {
      const r = await fetch('/api/posts/%s/comments', {credentials:'include'});
      return await r.json();
    }""" % post_id)
    api_has = any(REPLY_TEXT.split(" via")[0] in (c.get('content','')) for c in (api if isinstance(api, list) else []))
    print(f"reply visible in thread DOM: {text_present}")
    print(f"reply present via API:       {api_has}  (thread size={len(api) if isinstance(api,list) else '?'})")

    ok = text_present and api_has and after != before
    print(f"\nREPLY FLOW: {'PASS' if ok else 'FAIL'}")
    ctx.close(); browser.close()
    sys.exit(0 if ok else 1)
