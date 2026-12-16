#!/usr/bin/env node
// CoffeeShop.chat multi-user test: 5 users at once, each in its own browser
// context (own cookies, own location, phone-sized screen), then every
// cross-user feature is exercised and checked from the other users' side.
//
// Local (default):  node run.mjs                      -> http://localhost:5050
// Live (opt-in):    TARGET=live CODES=AAAA-1111,... HEADLESS=false node run.mjs
//
// On the live target the script never creates an account by itself: it types
// each invite code, then waits for YOU to finish that window's sign-up
// (I agree, location, profile, 18+). See README.md.

// BROWSER=off runs the same multi-user checks over HTTP + WebSocket from Node,
// with one cookie jar per user, for machines that can't run Chromium. Checks
// that need a screen (UI posting, on-screen text, screenshots, layout) are skipped.
const UI = (process.env.BROWSER ?? "on") !== "off";
const { chromium, devices } = UI ? await import("playwright") : {};
const WS = UI ? null : (await import("ws")).default;
import { mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

// ---------- configuration ----------
const TARGET = (process.env.TARGET || "local").toLowerCase();
if (!["local", "live"].includes(TARGET)) throw new Error(`TARGET must be local or live, got ${TARGET}`);
const BASE = (process.env.BASE_URL || (TARGET === "live" ? "https://coffeeshop.chat" : "http://localhost:5050")).replace(/\/$/, "");
const HEADLESS = (process.env.HEADLESS ?? (TARGET === "live" ? "false" : "true")) !== "false";
const CODES = (process.env.CODES || "").split(",").map((c) => c.trim()).filter(Boolean);
const USERS = Number(process.env.USERS || 5);
const SIGNUP_WAIT_MS = Number(process.env.SIGNUP_WAIT_MIN || 15) * 60_000;
// Report/ignore create moderation-queue rows. On by default locally, off on live
// unless asked for, so a live run doesn't fill the real queue.
const MODERATION = (process.env.MODERATION ?? (TARGET === "live" ? "off" : "on")) === "on";
// All users stand within a few hundred metres of this point (default: Gulshan, Dhaka).
const LAT = Number(process.env.LAT || 23.7808);
const LNG = Number(process.env.LNG || 90.4142);
const RUN = randomBytes(2).toString("hex");
const OUT = new URL(`./out/${new Date().toISOString().replace(/[:.]/g, "-")}/`, import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

if (TARGET === "live") {
  if (!UI) throw new Error("Live run needs the browser (BROWSER=on): you finish each sign-up yourself.");
  if (CODES.length < USERS) throw new Error(`Live run needs ${USERS} invite codes in CODES (got ${CODES.length}).`);
  if (HEADLESS) throw new Error("Live run must be headed (HEADLESS=false): you finish each sign-up yourself.");
}

// ---------- results ----------
const results = [];
function record(area, check, status, detail = "") {
  results.push({ area, check, status, detail });
  const mark = { PASS: "✓", FAIL: "✗", WARN: "!", INFO: "·" }[status] || "?";
  console.log(`${mark} [${area}] ${check}${detail ? " — " + detail : ""}`);
}
const pass = (a, c, d) => record(a, c, "PASS", d);
const fail = (a, c, d) => record(a, c, "FAIL", d);
const warn = (a, c, d) => record(a, c, "WARN", d);
const info = (a, c, d) => record(a, c, "INFO", d);
async function step(area, name, fn) {
  try { await fn(); } catch (e) { fail(area, name, `threw: ${e.message.split("\n")[0]}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, everyMs = 250) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(everyMs);
  }
}

// ---------- one test user = one isolated browser context ----------
const INTEREST_SETS = [
  ["Technology", "Science", "Music"],
  ["Technology", "Movies", "Food"],
  ["Sports", "Science", "Travel"],
  ["Science", "Technology", "Gaming"],
  ["Music", "Food", "Literature"],
];

class TestUser {
  constructor(browser, i) {
    this.i = i;
    this.label = `U${i + 1}`;
    this.browser = browser;
    this.lat = LAT + 0.002 * i; // ~220 m apart
    this.lng = LNG + 0.0015 * i;
    this.wantedName = `e2e${RUN}_u${i + 1}`; // 10 chars, within the 3-15 rule
    this.interests = INTEREST_SETS[i % INTEREST_SETS.length];
    this.code = CODES[i];
  }

  async open() {
    this.consoleErrors = [];
    if (!UI) { this.jar = {}; this._events = []; return; }
    this.ctx = await this.browser.newContext({
      ...devices["Pixel 7"],
      geolocation: { latitude: this.lat, longitude: this.lng },
      permissions: ["geolocation"],
      locale: "en-US",
    });
    this.page = await this.ctx.newPage();
    this.consoleErrors = [];
    this.page.on("console", (m) => { if (m.type() === "error") this.consoleErrors.push(m.text().slice(0, 300)); });
    this.page.on("pageerror", (e) => this.consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`));
    await this.page.goto(BASE, { waitUntil: "domcontentloaded" });
  }

  // Same-origin fetch from inside the page, so the request carries exactly what
  // the real web client sends: the httpOnly cookie and the page's Origin.
  async api(method, path, body) {
    if (!UI) {
      const headers = { "Content-Type": "application/json", Origin: BASE, Referer: `${BASE}/`, "User-Agent": `e2e-multiuser/${this.label}` };
      const cookie = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join("; ");
      if (cookie) headers.Cookie = cookie;
      if (method !== "GET" && this.csrf) headers["X-CSRF-Token"] = this.csrf;
      const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const c of res.headers.getSetCookie?.() || []) {
        const [kv] = c.split(";"); const i = kv.indexOf("=");
        if (i > 0) this.jar[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
      }
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { status: res.status, json, text: text.slice(0, 500) };
    }
    return this.page.evaluate(async ({ method, path, body, csrf }) => {
      const headers = { "Content-Type": "application/json" };
      if (method !== "GET" && csrf) headers["X-CSRF-Token"] = csrf;
      const res = await fetch(path, { method, headers, credentials: "include", body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { status: res.status, json, text: text.slice(0, 500) };
    }, { method, path, body, csrf: this.csrf });
  }

  async loadIdentity() {
    const me = await this.api("GET", "/api/users/me");
    if (me.status !== 200) throw new Error(`${this.label}: /api/users/me returned ${me.status} ${me.text}`);
    this.id = me.json.id ?? me.json.user?.id;
    this.username = me.json.username ?? me.json.user?.username;
    this.isRegistered = me.json.isRegistered ?? me.json.user?.isRegistered;
    const t = await this.api("GET", "/api/csrf-token");
    if (t.status !== 200) throw new Error(`${this.label}: CSRF token ${t.status}`);
    this.csrf = t.json.csrfToken;
  }

  // Local: create the account through the same endpoint the sign-up screen calls.
  async signupByApi() {
    const body = {
      username: this.wantedName,
      interests: this.interests,
      latitude: this.lat,
      longitude: this.lng,
      ageAttested: true,
      ...(this.code ? { inviteCode: this.code } : {}),
    };
    const r = await this.api("POST", "/api/users/anonymous", body);
    if (r.status !== 200 && r.status !== 201) throw new Error(`${this.label}: sign-up returned ${r.status} ${r.text}`);
    if (UI) await this.page.reload({ waitUntil: "domcontentloaded" });
  }

  // Live: type the code, then wait for the person to finish the sign-up screens.
  async signupByHand() {
    const box = this.page.getByPlaceholder("ABCD-1234");
    await box.waitFor({ timeout: 30_000 });
    await box.fill(this.code);
    await this.page.getByRole("button", { name: /continue/i }).click();
    console.log(`\n>>> ${this.label}: in browser window ${this.i + 1}, finish the sign-up yourself (I agree, location, profile, 18+). Suggested name: ${this.wantedName}. Waiting up to ${SIGNUP_WAIT_MS / 60000} min...\n`);
    const resp = await this.page.waitForResponse(
      (r) => r.url().endsWith("/api/users/anonymous") && r.request().method() === "POST" && r.status() < 300,
      { timeout: SIGNUP_WAIT_MS },
    );
    void resp;
    await this.page.waitForLoadState("domcontentloaded");
  }

  // A second WebSocket per user that records every server event, so the test can
  // check real-time delivery without depending on the chat screen's markup.
  async listen() {
    if (!UI) {
      const cookie = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join("; ");
      await new Promise((resolve, reject) => {
        const ws = new WS(BASE.replace(/^http/, "ws") + "/ws", { headers: { Cookie: cookie, Origin: BASE } });
        this.ws = ws;
        ws.on("message", (d) => { try { this._events.push(JSON.parse(String(d))); } catch {} });
        ws.on("open", () => setTimeout(resolve, 300));
        ws.on("error", (e) => reject(new Error(`WebSocket error ${e.message}`)));
        ws.on("close", (code, reason) => this._events.push({ type: "__closed", code, reason: String(reason) }));
      });
      return;
    }
    await this.page.evaluate(() => new Promise((resolve, reject) => {
      window.__e2e = [];
      const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
      window.__e2eWs = ws;
      ws.onmessage = (ev) => { try { window.__e2e.push(JSON.parse(ev.data)); } catch {} };
      ws.onopen = () => setTimeout(resolve, 300);
      ws.onerror = () => reject(new Error("WebSocket error"));
      ws.onclose = (ev) => window.__e2e.push({ type: "__closed", code: ev.code, reason: ev.reason });
    }));
  }
  async events() { return UI ? this.page.evaluate(() => window.__e2e || []) : this._events; }
  async wsSend(obj) { return UI ? this.page.evaluate((o) => window.__e2eWs.send(JSON.stringify(o)), obj) : this.ws.send(JSON.stringify(obj)); }
  async waitEvent(pred, timeoutMs = 10_000) {
    return waitFor(async () => (await this.events()).find(pred), timeoutMs);
  }
  async wsClosedEvent() { return (await this.events()).find((e) => e.type === "__closed"); }

  async shot(name) {
    if (!UI) return;
    await this.page.screenshot({ path: `${OUT}${this.label}-${name}.png`, fullPage: true }).catch(() => {});
  }
  async goTab(tab) {
    if (!UI) return;
    await this.page.goto(`${BASE}/#${tab}`, { waitUntil: "domcontentloaded" });
    await this.page.getByTestId(`tab-${tab}`).click({ timeout: 10_000 }).catch(() => {});
    await sleep(1200);
  }
}

// ---------- the run ----------
const browser = UI ? await chromium.launch({ headless: HEADLESS }) : null;
const users = Array.from({ length: USERS }, (_, i) => new TestUser(browser, i));
const [U1, U2, U3, U4, U5] = users;

console.log(`CoffeeShop multi-user test  target=${TARGET}  base=${BASE}  run=${RUN}  users=${USERS}`);
console.log(`Output: ${OUT}\n`);

try {
  // 1. Sign-up, all contexts in parallel
  await Promise.all(users.map((u) => u.open()));
  const policy = await U1.api("GET", "/api/join/policy");
  info("Join", "joining rule", JSON.stringify(policy.json));
  if (TARGET === "local" && policy.json?.rule && policy.json.rule !== "open" && CODES.length < USERS) {
    throw new Error(`Local server's joining rule is "${policy.json.rule}"; pass ${USERS} codes in CODES or set it to open.`);
  }

  if (TARGET === "live") {
    // One window at a time so the prompts don't interleave.
    for (const u of users) {
      try { await u.signupByHand(); pass("Join", `${u.label} signed up with an invite code`); }
      catch (e) { fail("Join", `${u.label} sign-up`, e.message); }
    }
  } else {
    // Sequential, so a 429 from the per-IP signup limit is attributed to the right user.
    for (const u of users) {
      try { await u.signupByApi(); pass("Join", `${u.label} account created`); }
      catch (e) { fail("Join", `${u.label} sign-up`, e.message); }
    }
  }
  for (const u of users) await u.loadIdentity();
  info("Join", "users", users.map((u) => `${u.label}=${u.username}${u.isRegistered ? " (registered)" : " (anonymous)"}`).join(", "));
  await Promise.all(users.map((u) => u.listen()));
  for (const u of users) {
    const authed = await u.waitEvent((e) => e.type === "authenticated", 5_000);
    const closed = await u.wsClosedEvent();
    if (authed) pass("Realtime", `${u.label} WebSocket authenticated`);
    else fail("Realtime", `${u.label} WebSocket authenticated`, closed ? `closed ${closed.code} ${closed.reason}` : "no 'authenticated' event in 5 s");
  }
  await Promise.all(users.map((u) => u.goTab("local").then(() => u.shot("01-after-signup"))));

  // 2. Discovery: does everyone see everyone nearby?
  await step("Discovery", "active users", async () => {
    for (const u of users) {
      const r = await u.api("GET", "/api/users/active?limit=50");
      const ids = new Set((r.json?.users || []).map((x) => x.id));
      const missing = users.filter((o) => o !== u && !ids.has(o.id)).map((o) => o.label);
      if (r.status !== 200) fail("Discovery", `${u.label} active list`, `status ${r.status}`);
      else if (missing.length) fail("Discovery", `${u.label} sees the other 4 as active`, `missing ${missing.join(", ")}`);
      else pass("Discovery", `${u.label} sees the other 4 as active`);
      const bots = (r.json?.users || []).filter((x) => /bot$/i.test(x.username || "")).map((x) => x.username);
      if (u === U1) info("Discovery", "bots in active list", bots.join(", ") || "none");
      const over = (r.json?.users || []).filter((x) => typeof x.matchPercentage === "number" && (x.matchPercentage < 0 || x.matchPercentage > 100));
      if (over.length) fail("Discovery", `${u.label} match % within 0-100`, over.map((x) => `${x.username}:${x.matchPercentage}`).join(", "));
    }
  });

  // 3. Feed: U1 posts through the real UI; others see it; comment and like
  let postId;
  const postText = `e2e ${RUN} hello from U1 at ${new Date().toISOString().slice(11, 19)}`;
  await step("Feed", "U1 posts from the Local tab", async () => {
    if (!UI) {
      const c = await U1.api("POST", "/api/posts", { content: postText });
      if (c.status >= 300) throw new Error(`POST /api/posts ${c.status} ${c.text}`);
    } else {
    await U1.goTab("local");
    const input = U1.page.getByTestId("input-new-post");
    if (!(await input.isVisible().catch(() => false))) {
      // The composer may sit behind a "new post" button.
      await U1.page.getByRole("button", { name: /post|write|share|new/i }).first().click({ timeout: 3000 }).catch(() => {});
    }
    await input.fill(postText, { timeout: 8000 });
    await U1.page.getByTestId("button-submit-post").click();
    }
    const found = await waitFor(async () => {
      const r = await U1.api("GET", "/api/posts/local");
      return (Array.isArray(r.json) ? r.json : []).find((p) => p.content === postText);
    }, 10_000);
    if (!found) throw new Error("post not in U1's own local feed after 10 s");
    postId = found.id;
    pass("Feed", "U1 posts from the Local tab");
    if ("latitude" in found || "longitude" in found) fail("Privacy", "post payload has no coordinates", "latitude/longitude present");
  });
  if (postId) {
    for (const u of [U2, U3, U4, U5]) {
      await step("Feed", `${u.label} sees U1's post`, async () => {
        const r = await u.api("GET", "/api/posts/local");
        const p = (Array.isArray(r.json) ? r.json : []).find((x) => x.id === postId);
        if (!p) return fail("Feed", `${u.label} sees U1's post (API)`, `status ${r.status}, ${Array.isArray(r.json) ? r.json.length : "?"} posts`);
        pass("Feed", `${u.label} sees U1's post (API)`, typeof p.distance === "number" ? `distance ${p.distance}` : "");
        if (!UI) return;
        await u.goTab("local");
        const visible = await u.page.getByText(postText).first().isVisible().catch(() => false);
        (visible ? pass : fail)("Feed", `${u.label} sees U1's post on screen`);
      });
    }
    const commentText = `e2e ${RUN} reply from U3`;
    await step("Feed", "comment", async () => {
      const c = await U3.api("POST", `/api/posts/${postId}/comments`, { content: commentText });
      if (c.status >= 300) return fail("Feed", "U3 comments on U1's post", `status ${c.status} ${c.text}`);
      pass("Feed", "U3 comments on U1's post");
      for (const u of [U1, U2]) {
        const r = await u.api("GET", `/api/posts/${postId}/comments`);
        const ok = (Array.isArray(r.json) ? r.json : []).some((x) => x.content === commentText);
        (ok ? pass : fail)("Feed", `${u.label} sees U3's comment`, ok ? "" : `status ${r.status}`);
      }
      const feed = await U2.api("GET", "/api/posts/local");
      const p = (feed.json || []).find((x) => x.id === postId);
      (p?.commentCount === 1 ? pass : warn)("Feed", "comment count updated in feed", `commentCount=${p?.commentCount}`);
    });
    await step("Feed", "like", async () => {
      const l = await U4.api("POST", `/api/posts/${postId}/like`);
      if (l.status >= 300) return fail("Feed", "U4 likes U1's post", `status ${l.status} ${l.text}`);
      const again = await U4.api("POST", `/api/posts/${postId}/like`);
      (again.json?.likeCount === 1 ? pass : fail)("Feed", "liking twice counts once", `likeCount=${again.json?.likeCount}`);
      const seenBy1 = (await U1.api("GET", "/api/posts/local")).json?.find?.((x) => x.id === postId);
      const seenBy4 = (await U4.api("GET", "/api/posts/local")).json?.find?.((x) => x.id === postId);
      (seenBy1?.likeCount === 1 && seenBy1?.likedByMe === false ? pass : fail)("Feed", "U1 sees 1 like, not liked by U1", JSON.stringify({ likeCount: seenBy1?.likeCount, likedByMe: seenBy1?.likedByMe }));
      (seenBy4?.likedByMe === true ? pass : fail)("Feed", "U4 sees likedByMe=true");
    });
  }

  // 4. Direct messages in real time, both directions
  const dm = `e2e ${RUN} DM U1 to U2`;
  await step("Chat", "U1 -> U2 real time", async () => {
    await U1.wsSend({ type: "sendMessage", receiverId: U2.id, content: dm });
    const sent = await U1.waitEvent((e) => e.type === "messageSent" && e.message?.content === dm, 8000);
    (sent ? pass : fail)("Chat", "U1 gets 'messageSent' confirmation");
    const got = await U2.waitEvent((e) => e.type === "newMessage" && e.message?.content === dm, 8000);
    (got ? pass : fail)("Chat", "U2 receives U1's message live", got ? "" : JSON.stringify((await U2.events()).filter((e) => e.type === "error").slice(-2)));
    const unread = await U2.api("GET", "/api/messages/unread/count");
    info("Chat", "U2 unread count", JSON.stringify(unread.json));
    if (!UI) return;
    await U2.goTab("chat");
    const onScreen = await U2.page.getByText(U1.username).first().isVisible().catch(() => false);
    (onScreen ? pass : fail)("Chat", "U2's Chat tab lists the conversation with U1");
    await U2.shot("02-chat-list");
  });
  const reply = `e2e ${RUN} DM U2 to U1`;
  await step("Chat", "U2 -> U1 reply", async () => {
    await U2.wsSend({ type: "sendMessage", receiverId: U1.id, content: reply });
    const got = await U1.waitEvent((e) => e.type === "newMessage" && e.message?.content === reply, 8000);
    (got ? pass : fail)("Chat", "U1 receives U2's reply live");
    const hist = await U1.api("GET", `/api/messages/${U2.id}`);
    const contents = (Array.isArray(hist.json) ? hist.json : hist.json?.messages || []).map((m) => m.content);
    (contents.includes(dm) && contents.includes(reply) ? pass : fail)("Chat", "history holds both messages for U1", `status ${hist.status}, ${contents.length} messages`);
  });
  await step("Chat", "burst: 4 users message U1 at the same moment", async () => {
    const texts = [U2, U3, U4, U5].map((u) => `e2e ${RUN} burst from ${u.label}`);
    await Promise.all([U2, U3, U4, U5].map((u, k) => u.wsSend({ type: "sendMessage", receiverId: U1.id, content: texts[k] })));
    const all = await waitFor(async () => {
      const ev = await U1.events();
      return texts.every((t) => ev.some((e) => e.type === "newMessage" && e.message?.content === t));
    }, 10_000);
    (all ? pass : fail)("Chat", "U1 receives all 4 simultaneous messages");
    const conv = await U1.api("GET", "/api/conversations");
    const n = Array.isArray(conv.json) ? conv.json.length : conv.json?.conversations?.length;
    (n >= 4 ? pass : fail)("Chat", "U1's conversation list shows 4 partners", `count=${n}`);
    await U1.goTab("chat");
    await U1.shot("03-chat-after-burst");
  });

  // 5. Ratings (needs a prior conversation). Rating dedup is per IP, so from one
  //    machine only the first rater of a person can succeed.
  await step("Ratings", "rate after chatting", async () => {
    const can = await U2.api("GET", `/api/ratings/can-rate/${U1.id}`);
    info("Ratings", "U2 can rate U1", JSON.stringify(can.json));
    const r = await U2.api("POST", "/api/ratings", { ratedUserId: U1.id, conversationPartnerId: U1.id, rating: 5 });
    (r.status < 300 ? pass : fail)("Ratings", "U2 rates U1 5 stars", `status ${r.status} ${r.status >= 300 ? r.text : ""}`);
    const avg = await U3.api("GET", `/api/users/${U1.id}/rating`);
    info("Ratings", "U1's rating as U3 sees it", JSON.stringify(avg.json));
    const r3 = await U3.api("POST", "/api/ratings", { ratedUserId: U1.id, conversationPartnerId: U1.id, rating: 4 });
    if (r3.status < 300) pass("Ratings", "U3 (same IP) also rates U1");
    else warn("Ratings", "U3 (same IP) also rates U1", `status ${r3.status}. Expected from one machine: ratings are unique per IP + rated user. Run one user on another network to test this for real.`);
    const self = await U1.api("POST", "/api/ratings", { ratedUserId: U1.id, conversationPartnerId: U1.id, rating: 5 });
    (self.status >= 400 ? pass : fail)("Ratings", "self-rating is refused", `status ${self.status}`);
  });

  // 6. Friends (registered-only on both ends)
  await step("Friends", "request and accept", async () => {
    const r = await U1.api("POST", "/api/friends/requests", { addresseeId: U2.id });
    if (r.status === 403 && /register/i.test(r.text)) {
      warn("Friends", "U1 sends U2 a friend request", `refused: "${r.json?.message}". Invite-code accounts are anonymous, so friends can't be tested until both link an email (Profile > link email).`);
      return;
    }
    if (r.status >= 300) return fail("Friends", "U1 sends U2 a friend request", `status ${r.status} ${r.text}`);
    pass("Friends", "U1 sends U2 a friend request", JSON.stringify(r.json));
    const inbox = await U2.api("GET", "/api/friends/requests");
    const has = (inbox.json?.requests || []).some((x) => x.id === U1.id);
    (has ? pass : fail)("Friends", "U2 sees the incoming request");
    const acc = await U2.api("POST", `/api/friends/requests/${U1.id}/accept`);
    (acc.status < 300 ? pass : fail)("Friends", "U2 accepts", `status ${acc.status}`);
    const list = await U1.api("GET", "/api/friends");
    ((list.json?.friends || []).some((x) => x.id === U2.id) ? pass : fail)("Friends", "U1's friend list shows U2");
    const st = await U2.api("GET", `/api/friends/status/${U1.id}`);
    (st.json?.status === "friends" ? pass : fail)("Friends", "status is 'friends' both ways", JSON.stringify(st.json));
  });

  // 7. Duels: U3 challenges U4 directly; both play; both see the same result
  async function playRun(u, duelId) {
    let answered = 0;
    for (let guard = 0; guard < 20; guard++) {
      const n = await u.api("GET", `/api/duels/${duelId}/next`);
      if (n.status >= 300) throw new Error(`${u.label} next: ${n.status} ${n.text}`);
      const q = n.json?.question;
      if (!q) break;
      await sleep(400 + Math.random() * 600); // human-ish pace
      const pick = q.options?.[Math.floor(Math.random() * q.options.length)] ?? "";
      const a = await u.api("POST", `/api/duels/${duelId}/answer`, { questionId: q.questionId, selectedAnswer: pick });
      if (a.status >= 300 || a.json?.accepted === false) throw new Error(`${u.label} answer: ${a.status} ${a.text}`);
      answered++;
      if (a.json?.runComplete) break;
    }
    return answered;
  }
  await step("Duels", "U3 vs U4 direct challenge", async () => {
    const c = await U3.api("POST", "/api/duels", { opponentId: U4.id, allowBot: false });
    if (c.status >= 300) return fail("Duels", "U3 challenges U4", `status ${c.status} ${c.text}`);
    const duelId = c.json?.duel?.id;
    pass("Duels", "U3 challenges U4", `duel ${duelId}`);
    const pushed = await U4.waitEvent((e) => e.type === "duelChallenge" && (e.duelId === duelId || e.duel?.id === duelId), 8000);
    (pushed ? pass : fail)("Duels", "U4 gets the challenge live");
    await U4.goTab("duels");
    await U4.shot("04-duels-challenged");
    const [n3, n4] = await Promise.all([playRun(U3, duelId), playRun(U4, duelId)]);
    info("Duels", "questions answered", `U3=${n3}, U4=${n4}`);
    const done3 = await U3.waitEvent((e) => e.type === "duelComplete" && (e.duelId === duelId || e.duel?.id === duelId), 10_000);
    const done4 = await U4.waitEvent((e) => e.type === "duelComplete" && (e.duelId === duelId || e.duel?.id === duelId), 10_000);
    (done3 && done4 ? pass : fail)("Duels", "both get 'duelComplete' live", `U3=${!!done3} U4=${!!done4}`);
    const r3 = (await U3.api("GET", `/api/duels/${duelId}/result`)).json?.result;
    const r4 = (await U4.api("GET", `/api/duels/${duelId}/result`)).json?.result;
    const consistent = r3 && r4 && r3.yourScore === r4.opponentScore && r4.yourScore === r3.opponentScore;
    (consistent ? pass : fail)("Duels", "both sides agree on the score", JSON.stringify({ U3: r3 && [r3.outcome, r3.yourScore, r3.opponentScore], U4: r4 && [r4.outcome, r4.yourScore, r4.opponentScore] }));
    const rated = r3?.yourRatingAfter != null && r3.yourRatingAfter !== r3.yourRatingBefore;
    (rated ? pass : warn)("Duels", "rating changes after a human duel", `U3 ${r3?.yourRatingBefore} -> ${r3?.yourRatingAfter}`);
    await U3.goTab("duels");
    await U3.shot("05-duels-result");
    const rm = await U4.api("POST", `/api/duels/${duelId}/rematch`);
    (rm.status < 300 ? pass : fail)("Duels", "U4 can ask for a rematch", `status ${rm.status}`);
  });
  await step("Duels", "matchmaking with no named opponent", async () => {
    const m = await U5.api("POST", "/api/duels", { allowBot: true });
    if (m.status >= 300) return fail("Duels", "U5 asks for any opponent", `status ${m.status} ${m.text}`);
    const d = m.json?.duel;
    const opp = users.find((u) => u.id && JSON.stringify(d).includes(u.id) && u !== U5);
    info("Duels", "U5 matched with", opp ? opp.label : "a bot or nobody (see duel JSON in report)");
    if (opp) {
      const pushed = await opp.waitEvent((e) => e.type === "duelChallenge" && (e.duelId === d.id || e.duel?.id === d.id), 8000);
      (pushed ? pass : warn)("Duels", `${opp.label} hears about U5's matchmade duel`);
    }
    const n = await playRun(U5, d.id);
    (n > 0 ? pass : fail)("Duels", "U5 plays the matchmade duel", `${n} answers`);
  });
  await step("Duels", "practice vs DuelBot", async () => {
    const b = await U2.api("POST", "/api/duels", { vsBot: true });
    if (b.status >= 300) return fail("Duels", "U2 starts a bot duel", `status ${b.status} ${b.text}`);
    const n = await playRun(U2, b.json.duel.id);
    const res = await waitFor(async () => {
      const r = (await U2.api("GET", `/api/duels/${b.json.duel.id}/result`)).json?.result;
      return r && ["won", "lost", "draw"].includes(r.outcome) ? r : null;
    }, 30_000, 1000);
    (res ? pass : fail)("Duels", "bot duel finishes with a result", res ? `${res.outcome} ${res.yourScore}-${res.opponentScore} after ${n} answers` : "no final result in 30 s");
  });
  const stats = await Promise.all([U3, U4].map((u) => u.api("GET", "/api/me/stats")));
  info("Duels", "stats", stats.map((s, k) => `${[U3, U4][k].label}: ${JSON.stringify(s.json)}`).join(" | "));

  // 8. TriviaBot and SupportBot (chat-native)
  await step("Trivia", "TriviaBot round", async () => {
    const list = await U5.api("GET", "/api/users/active?limit=50");
    const bot = (list.json?.users || []).find((x) => x.username === "TriviaBot");
    if (!bot) return fail("Trivia", "TriviaBot is listed for U5");
    const before = (await U5.events()).length;
    await U5.wsSend({ type: "sendMessage", receiverId: bot.id, content: "play" });
    const q = await waitFor(async () => (await U5.events()).slice(before).find((e) => e.type === "newMessage" && e.message?.senderId === bot.id), 10_000);
    if (!q) return fail("Trivia", "TriviaBot answers 'play' with a question");
    pass("Trivia", "TriviaBot answers 'play' with a question", q.message.content.slice(0, 80).replace(/\n/g, " "));
    const mid = (await U5.events()).length;
    await U5.wsSend({ type: "sendMessage", receiverId: bot.id, content: "1" });
    const fb = await waitFor(async () => (await U5.events()).slice(mid).find((e) => e.type === "newMessage" && e.message?.senderId === bot.id), 10_000);
    (fb ? pass : fail)("Trivia", "TriviaBot scores an answer", fb ? fb.message.content.slice(0, 80).replace(/\n/g, " ") : "");
    await U5.wsSend({ type: "sendMessage", receiverId: bot.id, content: "stop" });
    await U5.goTab("chat");
    await U5.shot("06-trivia");
  });
  await step("Support", "SupportBot help", async () => {
    const list = await U4.api("GET", "/api/users/active?limit=50");
    const bot = (list.json?.users || []).find((x) => x.username === "SupportBot");
    if (!bot) return fail("Support", "SupportBot is listed");
    const before = (await U4.events()).length;
    await U4.wsSend({ type: "sendMessage", receiverId: bot.id, content: "help" });
    const r = await waitFor(async () => (await U4.events()).slice(before).find((e) => e.type === "newMessage" && e.message?.senderId === bot.id), 10_000);
    (r ? pass : fail)("Support", "SupportBot replies to 'help'");
  });

  // 9. Ignore (mutual) and reports
  if (MODERATION) {
    await step("Safety", "ignore hides both ways", async () => {
      const ig = await U5.api("POST", `/api/users/${U1.id}/ignore`);
      if (ig.status >= 300) return fail("Safety", "U5 ignores U1", `status ${ig.status} ${ig.text}`);
      pass("Safety", "U5 ignores U1");
      if (postId) {
        const f5 = await U5.api("GET", "/api/posts/local");
        ((f5.json || []).some?.((p) => p.id === postId) ? fail : pass)("Safety", "U1's post hidden from U5");
        const p5 = await U5.api("GET", `/api/posts/${postId}`);
        (p5.status === 404 ? pass : fail)("Safety", "U1's post opens as 404 for U5", `status ${p5.status}`);
      }
      const a1 = await U1.api("GET", "/api/users/active?limit=50");
      ((a1.json?.users || []).some((x) => x.id === U5.id) ? fail : pass)("Safety", "U5 hidden from U1's active list (mutual)");
      const before = (await U5.events()).length;
      await U1.wsSend({ type: "sendMessage", receiverId: U5.id, content: `e2e ${RUN} should be blocked` });
      await sleep(2000);
      const leaked = (await U5.events()).slice(before).some((e) => e.type === "newMessage" && e.message?.senderId === U1.id);
      (leaked ? fail : pass)("Safety", "U1 can't message U5 after U5 ignores U1");
      const un = await U5.api("DELETE", `/api/users/${U1.id}/ignore`);
      (un.status < 300 ? pass : fail)("Safety", "U5 un-ignores U1", `status ${un.status}`);
    });
    await step("Safety", "reports", async () => {
      if (postId) {
        const pr = await U5.api("POST", `/api/posts/${postId}/report`, { reasons: ["Spam or unwanted advertising"], customReason: `e2e ${RUN} automated test, please dismiss` });
        (pr.status < 300 ? pass : fail)("Safety", "U5 reports U1's post", `status ${pr.status} ${pr.status >= 300 ? pr.text : ""}`);
        const dup = await U5.api("POST", `/api/posts/${postId}/report`, { reasons: ["Spam or unwanted advertising"] });
        (dup.status >= 400 ? pass : warn)("Safety", "a second report of the same post is refused", `status ${dup.status}`);
      }
      const ur = await U4.api("POST", "/api/users/report", { reportedUserId: U1.id, reasons: ["spam"], customReason: `e2e ${RUN} automated test, please dismiss`, contextType: "conversation" });
      (ur.status < 300 ? pass : fail)("Safety", "U4 reports U1 from a conversation", `status ${ur.status} ${ur.status >= 300 ? ur.text : ""}`);
    });
  } else {
    info("Safety", "ignore and report checks skipped", "set MODERATION=on to run them (they add rows to the moderation queue)");
  }

  // 10. Phone screenshots of every tab for every user
  if (!UI) info("Layout", "screen checks skipped", "BROWSER=off: no screenshots, on-screen or layout checks");
  for (const u of UI ? users : []) {
    for (const tab of ["local", "active", "chat", "duels", "profile"]) {
      await u.goTab(tab);
      await u.shot(`10-tab-${tab}`);
      const overflow = await u.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => 0);
      if (overflow > 2) warn("Layout", `${u.label} ${tab} tab scrolls sideways on a phone`, `${overflow}px wider than the screen`);
    }
  }
  for (const u of users) {
    const unique = [...new Set(u.consoleErrors)];
    if (unique.length) warn("Console", `${u.label} browser console errors`, `${unique.length}: ${unique.slice(0, 3).join(" | ")}`);
  }
} catch (e) {
  fail("Run", "aborted", e.message);
} finally {
  const counts = results.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {});
  const lines = [
    `# CoffeeShop multi-user test`,
    ``,
    `- Target: ${TARGET} (${BASE})${UI ? "" : ", no browser (BROWSER=off)"}`,
    `- Run: ${RUN}, ${new Date().toISOString()}`,
    `- Users: ${users.map((u) => `${u.label}=${u.username || "?"}`).join(", ")}`,
    `- Result: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}`,
    ``,
    `| Area | Check | Result | Detail |`,
    `|---|---|---|---|`,
    ...results.map((r) => `| ${r.area} | ${r.check} | ${r.status} | ${String(r.detail).replace(/\|/g, "\\|").replace(/\n/g, " ")} |`),
    ``,
    `Screenshots (phone size) are in this folder.`,
  ];
  writeFileSync(`${OUT}report.md`, lines.join("\n"));
  writeFileSync(`${OUT}results.json`, JSON.stringify({ target: TARGET, base: BASE, run: RUN, results }, null, 2));
  console.log(`\n${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}\nReport: ${OUT}report.md`);
  if (TARGET === "live" && !HEADLESS) {
    console.log("Windows stay open for 2 minutes so you can look around. Ctrl+C to close sooner.");
    await sleep(120_000);
  }
  await browser?.close();
  for (const u of users) u.ws?.close();
  process.exitCode = results.some((r) => r.status === "FAIL") ? 1 : 0;
}
