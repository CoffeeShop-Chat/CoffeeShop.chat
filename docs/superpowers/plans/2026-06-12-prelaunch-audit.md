# Pre-Launch Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Execute the four-layer pre-launch audit (functionality, security, static, readiness) against the local dev stack and produce `prelaunch-audit_2026-06-12.md` with a go/no-go call.

**Architecture:** Read-only delta audit per `docs/superpowers/specs/2026-06-12-prelaunch-audit-design.md`. A shared probe harness + fixture set is built once (Task 0–1); L1 functional flows and L2 live probes run serialized against one dev-server instance (with its stdout captured for PII checks); L2 code review, L3 static, and L4 desk checks run as parallel read-only subagents; all findings funnel into one JSONL stream that Task 12 adversarially re-verifies and Task 13 assembles into the report.

**Tech Stack:** Node 20 (probe scripts, `node /tmp/...`), the running dev server (`npm run dev`), local Postgres (`localhost:5433/geowhisper` dev DB; `geowhisper_test` stays reserved for `npm test`), `psql` for DB-level verification, Playwright-python (best-effort browser flows), `npm audit`.

**Branch:** `chore/prelaunch-audit` (already created; spec committed). **No source/schema changes in this plan.** Only the final report (+ this plan/spec) are committed.

**Working directory for artifacts:** `/tmp/prelaunch-audit/` (NOT committed). Files: `fixtures.json`, `inventory.md`, `feature-checklist.md`, `findings.jsonl`, `matrix.md`, `server.log`, `coverage.md`.

---

## Conventions (used by every task)

**Findings format** — append one JSON line per finding to `/tmp/prelaunch-audit/findings.jsonl`:

```json
{"id":"L2-007","layer":"L2","area":"duels","severity":"High","title":"<one line>","evidence":"<exact request → response, or file:line>","recommendation":"<one line>","verified":false}
```

Severities: `Blocker` | `High` | `Medium` | `Low` | `Info`. IDs are `<layer>-<seq>` per layer.

**Matrix format** — append one row per feature area to `/tmp/prelaunch-audit/matrix.md`:

```markdown
| <area> | pass / fail / partial / not-testable-locally | <notes; if not-testable: the precise precondition> |
```

**Coverage notes** — anything skipped, assumed, or environment-dependent goes in `/tmp/prelaunch-audit/coverage.md` as a bullet. No silent skips.

**Server crash rule** — if any probe crashes the dev server: record it as a finding (severity at least High), restart the server (same command), and continue.

**Rate-limiter discipline** — functional flows (Tasks 2–5) run BEFORE limiter-tripping probes (Task 7). Limiter probes use dedicated throwaway users so tripped limits don't poison later checks.

---

## Task 0: Environment bring-up + probe harness + fixtures

**Files:**
- Create: `/tmp/prelaunch-audit/` (dir), `/tmp/prelaunch-audit/harness.mjs`, `/tmp/prelaunch-audit/fixtures.json`
- No repo changes.

- [ ] **Step 1: Record the audit SHA and create the workdir**

```bash
cd /path/to/GeoWhisper
mkdir -p /tmp/prelaunch-audit
git rev-parse HEAD | tee /tmp/prelaunch-audit/audit-sha.txt
git status --porcelain   # expect: empty (clean tree)
```

- [ ] **Step 2: Start the dev server with captured logs**

The orchestrator starts this in the background (logs are evidence for the PII check in Task 8):

```bash
cd /path/to/GeoWhisper
npm run dev > /tmp/prelaunch-audit/server.log 2>&1 &
```

Resolve the base URL — `PORT` is set in `.env`:

```bash
PORT=$(grep -E '^PORT=' .env | cut -d= -f2); BASE="http://localhost:${PORT:-5000}"
sleep 5; curl -s "$BASE/api/health" | head -c 300
```

Expected: JSON health payload (status ok + db reachable). If the server fails to boot or health fails → STOP, report BLOCKED (per spec §6 the audit cannot proceed).

- [ ] **Step 3: Seed mock users**

```bash
npx tsx scripts/seedMockUsers.ts
```

Expected: ~30 mock users + posts/comments/DM seeded (script refuses only in production). If users already exist from prior seeding, rerun output will say so — fine either way; record what happened in `coverage.md`.

- [ ] **Step 4: Write the probe harness**

Create `/tmp/prelaunch-audit/harness.mjs` (modeled on `scripts/smoke-test.mjs`):

```js
// Probe harness: authenticated/unauthenticated requests + CSRF + finding/matrix writers.
import { appendFileSync } from 'fs';
const PORT = process.env.PORT || '5000';
export const BASE = process.env.BASE || `http://localhost:${PORT}`;
const DIR = '/tmp/prelaunch-audit';

export async function req(method, path, { token, csrf, body, headers = {} } = {}) {
  const h = { ...headers };
  const cookies = [];
  if (token) cookies.push(`sessionToken=${token}`);
  if (cookies.length) h['Cookie'] = cookies.join('; ');
  if (csrf) h['x-csrf-token'] = csrf;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.clone().json(); } catch {}
  return { status: r.status, json, headers: r.headers };
}

export async function csrfFor(token) {
  const r = await req('GET', '/api/csrf-token', { token });
  return r.json?.csrfToken;
}

export async function newAnonUser() {
  const r = await req('POST', '/api/users/anonymous', { body: {} });
  if (!r.json?.user?.id) throw new Error(`anon create failed: ${r.status} ${JSON.stringify(r.json)}`);
  return { id: r.json.user.id, token: r.json.sessionToken, username: r.json.user.username };
}

export function finding(f) { appendFileSync(`${DIR}/findings.jsonl`, JSON.stringify({ verified: false, ...f }) + '\n'); }
export function matrixRow(area, verdict, notes) { appendFileSync(`${DIR}/matrix.md`, `| ${area} | ${verdict} | ${notes} |\n`); }
export function coverage(note) { appendFileSync(`${DIR}/coverage.md`, `- ${note}\n`); }
```

- [ ] **Step 5: Create fixtures**

Create and run `/tmp/prelaunch-audit/make-fixtures.mjs`:

```js
import { writeFileSync } from 'fs';
import { req, newAnonUser, csrfFor, BASE } from './harness.mjs';

// Two fresh anon users (attacker + victim for probes; also used by functional flows).
const userA = await newAnonUser();
const userB = await newAnonUser();
// Locate two seeded mock users by username via the DB-free route: active-users near Dhaka.
const csrfA = await csrfFor(userA.token);
await req('PATCH', '/api/users/me', { token: userA.token, csrf: csrfA, body: { latitude: 23.8103, longitude: 90.4125 } });
const active = await req('GET', '/api/users/active?latitude=23.8103&longitude=90.4125&radius=50', { token: userA.token });
const seeded = (active.json ?? []).slice(0, 3).map(u => ({ id: u.id, username: u.username }));

// Admin session (account from scripts/createAdmin.ts; smoke-test.mjs convention).
const adminLogin = await req('POST', '/api/admin/auth/login', { body: { email: 'admin@coffeeshop.test', password: process.env.QA_ADMIN_PASSWORD } });

writeFileSync('/tmp/prelaunch-audit/fixtures.json', JSON.stringify({
  base: BASE,
  userA, userB, seeded,
  adminOk: adminLogin.status === 200,
  adminNote: adminLogin.status === 200 ? 'admin session via cookie jar — re-login per task' : `admin login failed (${adminLogin.status}) — create via: npx tsx scripts/createAdmin.ts, or reset via: npx tsx scripts/resetAdminPassword.ts --email admin@coffeeshop.test --password "$QA_ADMIN_PASSWORD"`,
}, null, 2));
console.log('fixtures written; adminOk =', adminLogin.status === 200);
```

Run: `cd /tmp/prelaunch-audit && node make-fixtures.mjs`
Expected: `fixtures written; adminOk = true`. If `adminOk = false`, run the noted `resetAdminPassword.ts` (or `createAdmin.ts`) command — dev-DB-only mutation, allowed — and rerun.

- [ ] **Step 6: Initialize artifact files**

```bash
cd /tmp/prelaunch-audit
printf '| Area | Verdict | Notes |\n|---|---|---|\n' > matrix.md
: > findings.jsonl
printf -- "- Audit SHA: %s\n- Env: RESEND_API_KEY set (email paths live), SENTRY_DSN set, FREE_PRO_UNTIL unset (free-window OFF is the audited state)\n" "$(cat audit-sha.txt)" > coverage.md
```

Report DONE with: server health output, seed result, fixtures summary (ids only, no tokens in the report).

---

## Task 1: Inventory (endpoints, WS types, feature checklist)

**Files:**
- Create: `/tmp/prelaunch-audit/inventory.md`, `/tmp/prelaunch-audit/feature-checklist.md`

- [ ] **Step 1: Enumerate every HTTP route with its middleware**

```bash
cd /path/to/GeoWhisper
grep -nE "app\.(get|post|put|patch|delete)\(" server/routes.ts server/adminRoutes.ts server/duelRoutes.ts server/friendRoutes.ts server/iosAttestationRoutes.ts \
  > /tmp/prelaunch-audit/inventory.md
wc -l /tmp/prelaunch-audit/inventory.md   # expect ~110
```

Then, for each route line, annotate in `inventory.md` (the subagent edits the file): `AUTH?` (has `authenticateSession`/admin auth), `CSRF?` (has `csrfProtection`), `LIMITER?` (named limiter present), `OWNER?` (route reads/writes a resource owned by a specific user — i.e. IDOR-relevant). This annotation drives Task 6's matrix; missing middleware on a state-changing route is itself a candidate finding.

- [ ] **Step 2: Enumerate WS message types**

```bash
grep -nE "message\.type === |VOICE_NOTE_WS\.|startsWith\(\"duel\"|startsWith\(\"voiceNote\"" server/routes.ts server/duelWebSocket.ts server/voiceNoteWebSocket.ts | head -40 >> /tmp/prelaunch-audit/inventory.md
```

Expected types: `ping`, `sendMessage`, `duel*` (from duelWebSocket), `voiceNote*` (OFFER/ANSWER/REJECT/CANCEL/ICE/RESOLVE). List each in `inventory.md`.

- [ ] **Step 3: Build the feature checklist from the docs KB**

Read `docs/main.md` and the per-section docs it links (especially `docs/01_development/06_api_and_websocket.md`, `docs/07_business_process/`), and write `/tmp/prelaunch-audit/feature-checklist.md`: one line per user-facing feature area, grouped exactly as the spec's L1 inventory (~22 areas: onboarding; profile; registration/auth incl. magic link + password reset; discovery + ghost mode; chat WS + voice messages; P2P voice notes; posts/comments/likes/feeds; TriviaBot + vocab quiz; duels; friends; ratings; user+post reports; ignore; beans; free-Pro window; SSLCommerz fail-closed; admin panel; web push; GDPR export/erasure; support bot/bug reports/feature requests; in-app notifications). Each line gets a checkbox the L1 tasks tick.

If the docs reveal a feature area NOT in the spec list, ADD it to the checklist (the docs are the source of truth) and note the addition in `coverage.md`.

Report DONE with route count, WS type list, and the final feature-area count.

---

## Task 2: L1-A — Core social flows

**Files:** appends to `matrix.md` / `findings.jsonl` / `coverage.md`. Probe scripts under `/tmp/prelaunch-audit/l1a-*.mjs` (subagent-authored, using `harness.mjs`).

Flows to drive (each → one matrix row; failures → findings). Use `userA`/`userB` from `fixtures.json` plus fresh anon users where a flow mutates heavily:

- [ ] **Step 1: Onboarding** — `POST /api/users/anonymous` (new user + cookie present in `set-cookie`), `GET /api/users/me`, `GET /api/csrf-token`. Verify the anon user has a generated username + avatar URL.
- [ ] **Step 2: Profile** — PATCH bio/ageRange/gender/interests; set location (Dhaka coords); clear location; verify `GET /api/users/me` round-trips each change; verify interests appear in the public payload of another viewer (`GET /api/users/:id` as userB) and that the payload does NOT include exact lat/lng (precision check is Task 8's; here just presence/absence of fields).
- [ ] **Step 3: Discovery + ghost mode** — `GET /api/users/active?latitude=…&longitude=…&radius=…` as userB sees userA after userA sets a nearby location; distances present. Ghost mode: `POST /api/users/me/ghost-mode {enabled:true}` as a free user with `FREE_PRO_UNTIL` unset → expect `403` (correct gate); then grant Pro to userA via admin (`POST /api/admin/users/:id/pro {days:1}`), enable ghost mode → userA disappears from userB's discovery. Disable again.
- [ ] **Step 4: Chat over WS + voice message** — open two WS connections (`/ws`, cookie auth) as userA/userB using a small `ws`-less probe (Node 20 has `WebSocket` global). userA `sendMessage` → userB receives `newMessage`; userA receives `messageSent`. Send a `messageType:'audio'` message with a small base64 `audioData` + `audioDuration` → delivered. REST: `GET /api/messages/:otherId`, `GET /api/conversations`, unread count endpoint. Verify a sent-only conversation shows in the sender's list (the PR #48 fix).
- [ ] **Step 5: Posts + feeds + comments + likes** — create post with Dhaka coords as userA; userB (Dhaka) sees it in `GET /api/posts/local`; visible in global feed; comment on it; like/unlike it; delete own comment. A Chattogram-located fresh user does NOT see it in local feed (radius isolation).
- [ ] **Step 6: Ratings** — userB rates userA (thumbs up) after they have a conversation; verify the conversation-partner constraint (rating without any conversation → expected rejection); duplicate rating handled (update not dupe).
- [ ] **Step 7: Reports + ignore** — userB reports userA (user report) and reports userA's post (post report) → both land for admin (verified in Task 5). userB ignores userA → userA can no longer DM userB (WS error or REST 403); userB unignores.
- [ ] **Step 8: Write results** — matrix rows for: onboarding, profile, discovery, ghost-mode gate, chat WS, voice messages, posts/feeds, comments/likes, ratings, reports, ignore. Findings for anything broken. `coverage.md` notes for anything skipped.

Report DONE with the matrix rows produced and finding count.

---

## Task 3: L1-B — Games + economy

**Files:** appends to artifacts; probes `/tmp/prelaunch-audit/l1b-*.mjs`.

- [ ] **Step 1: TriviaBot + vocabulary quiz** — message the trivia bot / vocab bot through the chat flow (the bots are in-process; find their user ids via `GET /api/users/active` or the docs' bot usernames). Start a trivia round, answer a question (right + wrong), verify score message. Same for a vocabulary quiz round. If bot discovery is unclear from docs, check `server/initializeTriviabot.ts` for the trigger words.
- [ ] **Step 2: Duels vs bot** — `POST /api/duels {allowBot:true}` as userA → duel created with bot opponent; `GET /api/duels/:id/question` → answer all questions via `POST /api/duels/:id/answer`; duel completes; result shows score breakdown; **bot duel awards no Beans** (`GET /api/me/beans` unchanged) and is rating-neutral per design (check rating before/after).
- [ ] **Step 3: Duels vs human** — userA challenges userB directly (`POST /api/duels {opponentId}`); both play; result + winner correct; Glicko ratings move; leaderboard endpoint reflects it.
- [ ] **Step 4: Duel edge cases** — explicit thin `category` → `400` (strictness); spam cap: open `DUEL_MAX_OPEN_PER_OPPONENT`(=3, default) duels A→B then the 4th → `429`; answer a nonexistent/foreign duel → `403/404`.
- [ ] **Step 5: Beans fail-closed + redeem** — `GET /api/me/beans` works; complete a HUMAN duel WITHOUT attestation headers → **0 cb earned** (attestation unconfigured locally = fail-closed; verify balance unchanged); seed beans directly in the dev DB (`psql "postgresql://…@localhost:5433/geowhisper" -c "UPDATE users SET bean_balance=110000 WHERE id='<userA>'"` — allowed dev-DB write; also insert a matching ledger row note in coverage.md that balance was hand-seeded) → `POST /api/me/pro/redeem {plan:'day', idempotencyKey:'audit-1'}` as a REGISTERED user → tier flips to pro; same idempotencyKey again → no double charge; insufficient balance → `402`.
- [ ] **Step 6: Free-Pro window state** — with `FREE_PRO_UNTIL` unset (current): own payload `isPro:false` for a fresh user, ghost-mode 403 (already shown in Task 2). OPTIONAL (only if time allows; requires a server restart): restart dev server with `FREE_PRO_UNTIL=2027-01-01T00:00:00Z` prepended, verify own payload shows effective Pro + ghost mode allowed, then restart back. If skipped, note in `coverage.md` (unit tests cover the logic; live check is corroboration).
- [ ] **Step 7: SSLCommerz fail-closed** — `POST /api/me/beans/order` (registered user, CSRF) with `SSLCOMMERZ_*` unset → `503`. The public IPN `POST /api/payments/sslcommerz/ipn` with garbage → rejected without crash (status 4xx, server alive).
- [ ] **Step 8: Write results** — matrix rows: triviabot, vocab quiz, duels-bot, duels-human, duel-edges, beans-fail-closed, beans-redeem, free-pro-window, sslcommerz-fail-closed. Findings + coverage notes.

Report DONE with matrix rows + finding count + whether the optional free-window restart ran.

---

## Task 4: L1-C — Friends, GDPR, support, auth/email flows

**Files:** appends to artifacts; probes `/tmp/prelaunch-audit/l1c-*.mjs`.

- [ ] **Step 1: Friends lifecycle** — needs REGISTERED users on both ends (anon → `403 "Register to add friends"` — verify that too). Register userA + userB via the email-credential flow if local email permits, otherwise flip `is_registered` in the dev DB (`UPDATE users SET is_registered=true WHERE id IN (…)`; note in coverage.md). Then: A requests B → B sees it in `GET /api/friends/requests` → accept → both see friendship in `GET /api/friends`; decline tombstone (fresh pair: request, decline, re-request → silent no-op); cancel pending; unfriend; ignore-breaks-friendship (A ignores B → friendship row gone); friend payloads contain NO lat/lng/lastActive (assert absent keys).
- [ ] **Step 2: GDPR self-serve** — `GET` export endpoint as userA → JSON contains own data, no other users' PII; erasure endpoint on a THROWAWAY fresh user → account gone (subsequent `GET /api/users/me` with its token → 401), its messages/posts handled per policy (check docs' stated behavior and verify it matches).
- [ ] **Step 3: Support flows** — support bot conversation responds; `POST` bug report; feature request creation. Verify they land (admin sees bug reports in Task 5).
- [ ] **Step 4: Auth/email flows (config-live: RESEND_API_KEY is set locally)** — do NOT send to third parties. Use a founder-owned/test address pattern. Verify: magic-link REQUEST accepted (200) and a token row appears in the dev DB (`SELECT count(*) FROM magic_links` style check per actual table in `shared/schema.ts`); password-reset REQUEST same pattern; email-verification REQUEST same. Actual email delivery + link-click completion = `not-testable-locally` without inbox access → matrix `partial` with the precondition noted. Password LOGIN with a password-credentialed test user (set one up via the register/password endpoints if available locally) → works; wrong password → 401 + no enumeration leak (same message shape as unknown email).
- [ ] **Step 5: In-app notifications** — with userB's WS connected, a DM triggers the WS `newMessage` (already shown); verify the device-token register/unregister REST endpoints accept `web` platform and deactivate (re-run of the merged tests' behavior, live: `POST /api/notifications/register {fcmToken:'audit-tok', platform:'web'}` → 200; unregister → row inactive via psql).
- [ ] **Step 6: Write results** — matrix rows: friends, gdpr-export, gdpr-erasure, support, magic-link(partial), password-reset(partial), email-verify(partial), password-login, notifications-register. Findings + coverage notes.

Report DONE with matrix rows + finding count.

---

## Task 5: L1-D — Admin panel + browser best-effort (voice notes, web push)

**Files:** appends to artifacts; browser scripts `/tmp/prelaunch-audit/l1d-*.py` (Playwright, modeled on `scripts/browser-walkthrough.py`).

- [ ] **Step 1: Admin API surfaces** — login (`/api/admin/auth/login`, fixtures creds); reports queue shows Task 2's user report → action it (dismiss); post-reports shows the post report → action it; ban userX (throwaway) → banned user's session rejected on next request → unban; delete a throwaway post; trivia question list/review one `pending_review` question (approve), stats endpoint; bug-reports queue shows Task 4's bug report → patch status; Pro grant/revoke (used in Task 2 — verify revoke also clears ghost mode); admin change-password flow on a SECOND throwaway admin (create via `createAdmin.ts`) so the fixture admin keeps its password; admin logout invalidates the admin session.
- [ ] **Step 2: Admin panel browser smoke** — Playwright: login page renders at `/panel-m4g7r9k/login`, login succeeds, dashboard + reports + users + posts + trivia tabs render without console errors (capture screenshots to `/tmp/prelaunch-audit/shots/`).
- [ ] **Step 3: Voice notes P2P (best-effort)** — Playwright with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`: two contexts (userA, userB session cookies), open the same conversation, A records + sends, B accepts → expect playback start + an `accepted` marker bubble in-thread for both; B declines a second note → `declined` marker. If the fake-mic flow can't produce a sendable note (codec/timing), mark `partial` with exactly what worked (e.g., offer/banner appeared) and the precondition for the rest (real mic). Reference: `docs/01_development/06_api_and_websocket.md` voice-note protocol.
- [ ] **Step 4: Web push (best-effort)** — Playwright with permission pre-grant (`context.grant_permissions(['notifications'])`): enable the Settings toggle as userA → assert `POST /api/notifications/register` fired with `platform:'web'` (route it through page network capture) and a `device_tokens` row exists (psql). True background OS delivery = `not-testable-locally` (needs real FCM round-trip + OS notification surface) → matrix `partial`, precondition noted (the merged manual checklist in the API doc).
- [ ] **Step 5: Write results** — matrix rows: admin-api, admin-ui, voice-notes(p2p), web-push. Findings + coverage notes (screenshots listed).

Report DONE with matrix rows + finding count + which best-effort items degraded.

---

## Task 6: L2-A — IDOR + CSRF matrix

**Files:** appends to artifacts; probe `/tmp/prelaunch-audit/l2a-idor-csrf.mjs`.

- [ ] **Step 1: Build the probe list from `inventory.md`** — every route annotated `OWNER?` gets an IDOR probe; every route annotated CSRF-protected gets an omission probe. The probe script iterates a literal array the subagent writes out from the inventory (no dynamic discovery at runtime — explicit list = explicit coverage).
- [ ] **Step 2: IDOR probes** — as userB (attacker), against userA's resources created in Tasks 2–4: read another's conversation (`GET /api/messages/<userA-partner-id>` semantics — verify scoping is by session, not params), act on another's duel (`GET /api/duels/<A-duel>/question`, `POST …/answer`), accept a friend request not addressed to you, fetch another user's GDPR export, unregister another's known device token (expected by design: token is the secret — record as Info, matches documented model), admin endpoints with a USER session (every `/api/admin/*` route from inventory → expect 401/403), `DELETE /api/admin/users/:id` style destructive ones especially. Expected result per probe: 401/403/404 — anything 2xx = finding (severity High/Blocker by impact).
- [ ] **Step 3: CSRF probes** — for each state-changing user route: valid session, NO `x-csrf-token` → expect 403; wrong token → 403. Exemptions (the documented `csrfExemptEndpoints` in `client/src/lib/queryClient.ts` + public IPN) are expected to pass without — verify the exemption list is exactly the safe set (login/logout/anon-create/magic-link/password-reset-request + IPN); anything else exempt = finding.
- [ ] **Step 4: Write results** — one summary finding line per discovered hole (none expected); a `coverage.md` line stating N routes probed for IDOR, M for CSRF, and which routes were intentionally excluded (e.g., pure-public GETs).

Report DONE with probe counts + finding count.

---

## Task 7: L2-B — Sessions, rate limits, WS abuse

**Files:** appends to artifacts; probes `/tmp/prelaunch-audit/l2b-*.mjs`. Uses THROWAWAY users (limiters will trip).

- [ ] **Step 1: Sessions** — garbage token → 401; expired session (set `expires_at` in the past via psql on a throwaway session) → 401 + lazy cleanup behavior; cookie flags on `set-cookie` (httpOnly; Secure expected absent on plain-HTTP localhost — note, verify the code sets it in production via config review reference `server/routes.ts` cookie options); session rotation on login events (token differs).
- [ ] **Step 2: Rate limits** — for each limiter (from `server/security.ts` — login, anon-create, messages, posts, reports, ratings, password-reset, friend requests (30/h), duel creation, admin login): burst until 429 with a throwaway identity; record the observed threshold ballpark vs configured. WS limiter: blast >30 duel/voiceNote WS messages in a minute → server sends rate-limit error and stays alive.
- [ ] **Step 3: WS abuse** — connect `/ws` with no/invalid token → no `authenticated`, no message processing; send 2MB frame → rejected (1.5MB cap) without crash; malformed JSON → error, alive; `sendMessage` to a user who ignored you → blocked; duel WS injection as non-participant (re-verify merged fix live): `duelGetQuestion`/`duelAnswer` on someone else's duel → rejected; voiceNote injection as non-party (re-verify yesterday's hardening live): forged ANSWER/ICE with another pair's offerId → NOT relayed (victim's WS receives nothing); `voiceNoteResolve` with bogus outcome string → no marker row (psql check).
- [ ] **Step 4: Write results** — matrix has no rows here (security layer); findings + a coverage line listing every limiter probed and every WS abuse case run.

Report DONE with case counts + finding count. (If the server crashed at any point: that finding + restart note.)

---

## Task 8: L2-C — Location privacy, log PII, input handling, fail-closed

**Files:** appends to artifacts; probe `/tmp/prelaunch-audit/l2c-*.mjs`.

- [ ] **Step 1: Location privacy payload checks** — userA at known exact coords; userB queries discovery: returned distance/coords must be grid-snapped (~1.1 km granularity — assert the value quantizes to `GRID_CELL_DEG=0.01` steps per `server/locationPrivacy.ts`), never raw 5-decimal coords. Friend payloads + conversation payloads + post payloads: assert no `latitude`/`longitude`/`lastActive` leakage beyond documented rounding (posts legitimately carry rounded coords — verify 0.001° rounding). Ghost-mode user absent from discovery AND from any "nearby count" style endpoints.
- [ ] **Step 2: Log PII scan** — `grep -nE "[0-9]{2}\.[0-9]{4,}|latitude|longitude" /tmp/prelaunch-audit/server.log` plus username-near-coords patterns; IP addresses must appear only hashed (`grep -nE "([0-9]{1,3}\.){3}[0-9]{1,3}" server.log` → expect none beyond localhost startup lines). Any raw coord/IP/PII line tied to a user = finding (High; privacy is a launch gate for this app).
- [ ] **Step 3: Input handling** — through REAL endpoints (bio, username change, post content, comment, duel category, support message): `<script>alert(1)</script>`, `"><img src=x onerror=…>`, `{{7*7}}`, `'; DROP TABLE users;--`, a 100KB string, emoji/RTL. Verify: stored values neutralized or rejected per `sanitizeText` behavior; responses don't reflect unescaped; DB intact afterwards (`npm test` would catch schema damage later anyway, lighter: `SELECT count(*) FROM users` sanity). Re-verify the KNOWN `sanitizeText` weakness from the prior audit: read `server/security.ts` sanitize fn, attempt the documented bypass, report current status explicitly (fixed / still-open + exploitability in context, given React escapes on render).
- [ ] **Step 4: Fail-closed set (live)** — payments 503 (done in Task 3 — cross-reference), attestation earn-off (done in Task 3), email: temporarily? NO server restarts here — instead verify code-level: `isEmailConfigured()` gates (file:line) + the L1 observation that flows behaved with key present. CSP/headers live check: `curl -sI $BASE/` → record `content-security-policy`, `strict-transport-security`, `x-frame-options`, etc.; compare against helmet config in `server/index.ts`; the known CSP `unsafe-inline` deferral gets an explicit current-status finding (Info/Medium per what's found).
- [ ] **Step 5: Write results** — findings + coverage lines (payload checks run, log lines scanned count, payload corpus used).

Report DONE with finding count + the sanitizeText and CSP status statements.

---

## Task 9: L2-D — Delta code review (parallel read-only subagents)

**Files:** appends to `findings.jsonl` only. No probes — pure code reading.

The orchestrator dispatches FIVE parallel read-only review subagents, each scoped to post-2026-05-31 code, each returning findings in the JSONL shape (orchestrator appends them):

- [ ] **Step 1: Duels** — `server/duelEngine.ts`, `duelRoutes.ts`, `duelWebSocket.ts`, `duelConfig.ts`, duel parts of `storage.ts`. Focus: authz completeness (incl. the known no-engine-backstop on `revealNextQuestion` — confirm + record as the prior review's follow-up), money/rating integrity, TOCTOU notes.
- [ ] **Step 2: Friends + ratings + reports** — `server/friendRoutes.ts` + related storage. Focus: privacy of payloads, ignore-integration completeness, cap enforcement.
- [ ] **Step 3: Beans + purchase + attestation seams** — `server/beanLedger.ts`, `beanEarning.ts`, `attestation.ts`, `playIntegrityVerifier.ts`, `appAttestVerifier.ts`, `appleAppAttest.ts`, `iosAttestationRoutes.ts`, SSLCommerz routes. Focus: ledger idempotency, IPN verification chain, fail-closed defaults, replay resistance.
- [ ] **Step 4: Voice notes + web push** — `server/voiceNoteWebSocket.ts`, `voiceNoteIce.ts`, `shared/voiceNote.ts`, notification register/unregister, `client/src/lib/webPush.ts`, SW. Focus: anything the 2026-06-11 hardening missed; multi-instance registry note (known — record as Info for the single-VPS launch).
- [ ] **Step 5: Entitlements + free-window + admin moderation** — `server/entitlements.ts`, Pro routes, ghost-mode gate, `adminRoutes.ts` moderation surfaces. Focus: gate consistency (`hasProAccess` vs `isPro` usage everywhere), admin authz middleware on every route, audit logging of destructive actions.

Each subagent must cite `file:line` for every finding and explicitly list what it checked and found CLEAN (goes to `coverage.md`).

Report DONE with per-area finding counts.

---

## Task 10: L3 — Static checks

**Files:** appends to artifacts.

- [ ] **Step 1: Dependency audit** — `npm audit --omit=dev` and full `npm audit` at root; `cd mobile && npm audit` (network permitting). Findings for critical/high; Info for moderate noise. `npm outdated` majors of security-relevant packages noted.
- [ ] **Step 2: Secrets scan** — working tree: `git grep -nE "(sk_live|rk_live|AIza[0-9A-Za-z_-]{30,}|-----BEGIN (RSA |EC )?PRIVATE KEY|re_[A-Za-z0-9]{20,}|xox[bp]-)" -- ':(exclude)package-lock.json'`; history quick pass: `git log --all -p -G"BEGIN (RSA|EC)? ?PRIVATE KEY|re_[A-Za-z0-9]{20,}" --oneline -- . | head -50` (the prior audit established `.env` was never tracked — this is a delta confirmation, note it as such). Confirm `.env*` ignored and untracked NOW: `git check-ignore .env && git ls-files | grep -E "^\.env" || echo none-tracked`.
- [ ] **Step 3: Headers/build** — `npm run build` succeeds at the audit SHA; `ls -la dist/public/assets | head` bundle sizes (confirm ~1.6MB known issue → Info finding restating it); no `.map` files shipped (or if shipped, finding Low); `dist/public/robots.txt` + `sitemap.xml` present and correct; `firebase-messaging-sw.js` in dist carries no secrets (re-confirm).
- [ ] **Step 4: Quality gates at audit SHA** — `npm run check` (expect clean), `npm run lint` (expect 0 errors), `npm test` (expect 373+ pass; needs geowhisper_test DB). Record exact numbers.
- [ ] **Step 5: Prod compose structural check** — `docker compose -f docker-compose.prod.yml --env-file .env.production.example config -q` (expect exit 0; config-only, no deploy). `bash -n deploy/backup.sh`.
- [ ] **Step 6: Write results** — findings + coverage lines.

Report DONE with gate numbers + finding count.

---

## Task 11: L4 — Launch-readiness desk check (parallel with Task 10)

**Files:** appends to artifacts.

- [ ] **Step 1: Env-var matrix** — cross `.env.example` + `.env.production.example` + CLAUDE.md's env list into a table: var × (purpose, set locally?, REQUIRED at launch?, deliberately unset?). Flag explicitly: `FREE_PRO_UNTIL` MUST be set at launch (free-Pro plan); `IP_HASH_SECRET` must be a real value in prod; `ALLOWED_ORIGINS`/`CANONICAL_HOST` = coffeeshop.chat; `VITE_FIREBASE_*` needed in prod build env for web push; `RESEND_API_KEY`+`FROM_EMAIL`+`APP_URL` for auth emails; `SENTRY_DSN`; payment/attestation deliberately unset. The table goes INTO the report (Task 13 pulls it).
- [ ] **Step 2: Legal/public docs** — read `client/public/TOS.md` + `client/public/PRIVACY.md` (the LIVE copies — memory: root TOS.md is not the live one): do they cover voice notes (P2P/no-server-audio claim must match implementation), web push, beans/virtual currency, GDPR rights (export/erasure exist), anonymous accounts, location use, GA4/analytics disclosure? Each gap = finding (severity by legal exposure; missing-feature-disclosure = Medium).
- [ ] **Step 3: Ops gaps** — Sentry DSN set (yes locally — but verify it's a real project + would be set in prod env); uptime monitoring still absent → restate as a launch decision finding (Medium, known); deploy/rollback manual (Info, known); backups: current launchd job is tied to the local machine → explicit finding that production backups exist only as runbook steps until the deploy task runs (High as a *dependency note*, not a code bug).
- [ ] **Step 4: Pre-flight reconciliation (A1–A4)** — A1 free-Pro: shipped (PR #45) ✅; A2 web push: shipped (PR #54) ✅ pending prod env vars + manual delivery check; A3 moderation tooling: verify the admin surfaces (reports, post-reports, ban/unban, delete) cover the launch need — explicitly state whether anything is missing for launch-day moderation (e.g., bulk actions, content search); A4 seeded floor: run `npm run trivia:stats` → confirm no cell below floor; record numbers.
- [ ] **Step 5: Roadmap sweep** — list roadmap Planned/Proposed items that are launch-RELEVANT (uptime monitoring, bundle size, branch protection, bus-factor) as eyes-open Info findings; ignore the rest.
- [ ] **Step 6: Write results** — findings + the env matrix table file `/tmp/prelaunch-audit/env-matrix.md`.

Report DONE with finding count + A1–A4 statuses + trivia floor status.

---

## Task 12: Adversarial re-verification of Blocker/High findings

**Files:** updates `findings.jsonl` (sets `"verified":true|false` + appends `"verifyNote"`).

- [ ] **Step 1: Collect** — `grep -E '"severity":"(Blocker|High)"' /tmp/prelaunch-audit/findings.jsonl`.
- [ ] **Step 2: Dispatch one independent verifier subagent per Blocker/High** (parallel), prompt: "Try to REFUTE this finding. Reproduce the evidence yourself (request → response, or read the file:line). Default to refuted if you cannot reproduce." Each returns CONFIRMED (with its own repro) or REFUTED (why).
- [ ] **Step 3: Apply verdicts** — REFUTED findings are downgraded to Info with the refutation note (never silently dropped); CONFIRMED get `"verified":true` + the second repro. Medium/Low/Info pass through unverified (per spec).
- [ ] **Step 4:** Report DONE with confirmed/refuted counts.

---

## Task 13: Report assembly + commit + PR

**Files:**
- Create: `prelaunch-audit_2026-06-12.md` (repo root)
- Commit on `chore/prelaunch-audit`.

- [ ] **Step 1: Assemble** the report from the artifacts, in this exact structure:

```markdown
# Pre-Launch Audit — GeoWhisper / CoffeeShop.chat
**Date:** 2026-06-12 · **Audit SHA:** <audit-sha.txt> · **Scope:** local-only delta audit per docs/superpowers/specs/2026-06-12-prelaunch-audit-design.md

## 1. Executive Summary
<5-10 sentences: posture, headline findings, counts by severity>
**Recommendation: GO / NO-GO / GO-WITH-CONDITIONS** — <conditions list: every unresolved Blocker/High + the out-of-scope deploy dependency>

## 2. Feature Matrix (L1)
<matrix.md table>

## 3. Findings
<one table per severity tier, from findings.jsonl: ID · Layer · Area · Title · Evidence · Recommendation · Verified?>

## 4. Launch Env-Var Matrix
<env-matrix.md>

## 5. Coverage Appendix
<coverage.md: what ran, what didn't and why, assumptions, probe counts>

## 6. Standing Dependencies (out of audit scope, required before launch)
- Hetzner deploy + prod smoke (runbook docs/03_hosting/06_hetzner_deployment.md), incl. TLS-before-DNS (HSTS preload), prod backups + tested restore, prod env vars per §4.
```

- [ ] **Step 2: Sanity-check the report** — every findings.jsonl line appears exactly once; every feature-checklist area has a matrix row; every Blocker/High shows `Verified: yes` or was downgraded; the go/no-go conditions enumerate ALL open Blockers/Highs.
- [ ] **Step 3: Stop the dev server** (orchestrator kills the background process) and confirm the repo tree is clean except the report: `git status --porcelain` → only `?? prelaunch-audit_2026-06-12.md`.
- [ ] **Step 4: Commit + PR**

```bash
git add prelaunch-audit_2026-06-12.md
git commit -m "docs(audit): pre-launch audit report — <GO|NO-GO|GO-WITH-CONDITIONS>

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
git push -u origin chore/prelaunch-audit
gh pr create --base main --title "docs: pre-launch audit report (2026-06-12)" --body "<summary + severity counts + go/no-go + link to spec>"
```

Report DONE with the go/no-go call + severity counts + PR URL.

---

## Self-Review (completed during planning)

- **Spec coverage:** L1 inventory ~22 areas → Tasks 2–5 (each area named in a step); L2 probes → Tasks 6–8; delta code review + prior-findings re-verify → Task 9 + Task 8 Step 3/4 (sanitizeText, CSP); L3 → Task 10; L4 incl. A1–A4 + env matrix + legal → Task 11; evidence standard + adversarial re-verify → conventions + Task 12; no-silent-skips → coverage.md convention; report structure + go/no-go → Task 13; error handling (server crash/restart, degrade-not-false-pass) → conventions + best-effort steps. ✔
- **Placeholder scan:** no TBDs; every probe step names exact endpoints/expectations; harness/fixture code given in full; subagent-authored probe scripts are the deliverable of their step (not a placeholder — the expectations per probe are specified). ✔
- **Consistency:** `harness.mjs` exports (`req`, `csrfFor`, `newAnonUser`, `finding`, `matrixRow`, `coverage`, `BASE`) match usage in `make-fixtures.mjs` and the task instructions; artifact filenames consistent throughout; fixtures' admin creds match `scripts/smoke-test.mjs` convention with an explicit recovery path. ✔
- **Read-only discipline:** dev-DB writes are confined to mock/fixture data + two explicitly-allowed flag flips (`is_registered`, `bean_balance`) recorded in coverage.md; no source changes; only the report is committed. ✔
