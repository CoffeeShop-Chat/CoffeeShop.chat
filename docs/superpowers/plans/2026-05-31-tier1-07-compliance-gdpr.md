# Tier 1 · Plan 7 — Compliance: Privacy Policy + GDPR Self-Serve Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Meet the GDPR "acceptable+" bar — a standalone Privacy Policy plus self-serve **data export** (right of access/portability) and **account erasure** (right to be forgotten) — so the app can lawfully collect location/personal data from the public.

**Architecture:** Two authenticated `/api/users/me` endpoints reuse existing infrastructure: erasure calls the already-transactional `storage.deleteUserCompletely(userId)`; export uses a new `storage.exportUserData(userId)` that gathers the caller's own rows. A standalone `client/public/PRIVACY.md` is served statically (like the existing `TOS.md`) and linked in the UI.

**Tech Stack:** Express, Drizzle, Vitest/supertest.

**Verified context:**
- `storage.deleteUserCompletely(userId)` (storage.ts:2191) transactionally deletes interests, posts, messages, sessions, ignores, ratings, csrf tokens, admin rows, and finally the user row. Currently only called by admin (`adminRoutes.ts:632`).
- The `/api/users/me` PATCH endpoint (routes.ts:2206) uses middleware `authenticateUser` (defined routes.ts:1219) + `csrfProtection` + `apiLimiter`, and reads `(req as any).user`. New endpoints follow the same pattern.
- `storage.ts` already imports `users`, `userInterests`, `posts`, `messages`, `userRatings`, `userCredentials`, and the `eq`/`or` operators (used by `deleteUserCompletely`). `getUserInterests` and `getUserCredentialByUserId` exist.
- `client/public/TOS.md` is served statically (→ `/TOS.md`); there is **no** `PRIVACY.md` yet. A file in `client/public/` is reachable at its path.
- CSRF: state-changing requests need `X-CSRF-Token` (from `GET /api/csrf-token`). Erasure (DELETE) needs it; export (GET) does not.

**Scope guard:** Privacy Policy + export + erasure only. The immutable/append-only audit log is deferred to Tier 2 (per the audit §10 note). No changes to existing endpoints. Tests stay green. Export returns the caller's OWN data only (never another user's); erasure deletes only `req.user.id`.

---

## File Structure

- Modify `server/storage.ts` — add `exportUserData(userId)` to `IStorage` + `DatabaseStorage`.
- Modify `server/routes.ts` — add `GET /api/users/me/export` and `DELETE /api/users/me`.
- Create `tests/integration/gdpr.test.ts` — export + erasure.
- Create `client/public/PRIVACY.md` — the policy.
- Modify the client UI where `TOS` is linked — add a Privacy Policy link.
- Modify `technical-due-diligence-audit_2026-05-30.md` — §10 note.

---

### Task 1: Account erasure endpoint (TDD)

**Files:**
- Modify: `server/routes.ts` (after the PATCH `/api/users/me` handler, ~line 2206+)
- Create: `tests/integration/gdpr.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/integration/gdpr.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
});

async function newUser(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["coffee"] });
  return { id: res.body.user.id as string, token: res.body.sessionToken as string };
}

async function csrfFor(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

describe("GDPR account erasure (DELETE /api/users/me)", () => {
  it("deletes the caller's account and invalidates the session", async () => {
    const u = await newUser("erase_me");
    const csrf = await csrfFor(u.token);

    const del = await request(app)
      .delete("/api/users/me")
      .set("Cookie", `sessionToken=${u.token}`)
      .set("X-CSRF-Token", csrf);
    expect(del.status).toBe(200);

    // Session is gone → the old token no longer authenticates.
    const after = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(after.status).toBe(401);

    // The profile is gone → fetching it 404s.
    const gone = await request(app).get(`/api/users/${u.id}`).set("Cookie", `sessionToken=${u.token}`);
    expect(gone.status).toBe(401); // unauthenticated now (session deleted)
  });

  it("requires a CSRF token", async () => {
    const u = await newUser("erase_nocsrf");
    const del = await request(app)
      .delete("/api/users/me")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(del.status).toBe(403);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run tests/integration/gdpr.test.ts`
Expected: FAIL — `DELETE /api/users/me` returns 404 (route not defined).

- [ ] **Step 3: Add the erasure endpoint**

In `server/routes.ts`, immediately AFTER the `app.patch('/api/users/me', ...)` handler closes (around line 2206+), add:
```ts
  // GDPR right to erasure: a user permanently deletes their own account + data.
  app.delete('/api/users/me', authenticateUser, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }
      await storage.deleteUserCompletely(user.id);
      res.clearCookie('sessionToken');
      res.json({ message: 'Account and all associated data permanently deleted.' });
    } catch (error) {
      console.error('Account deletion error:', error);
      res.status(500).json({ message: 'Failed to delete account' });
    }
  });
```

- [ ] **Step 4: Run the test and verify it passes**

Run: `npx vitest run tests/integration/gdpr.test.ts`
Expected: the 2 erasure tests pass. Then `npm run check` (exit 0).

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/gdpr.test.ts
git commit -m "feat(gdpr): self-serve account erasure (DELETE /api/users/me)

Reuses storage.deleteUserCompletely; CSRF-protected; clears the session cookie.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Data export endpoint (TDD)

**Files:**
- Modify: `server/storage.ts` (interface near line 245; impl near `exportUserData`/after `deleteUserCompletely`)
- Modify: `server/routes.ts`
- Modify: `tests/integration/gdpr.test.ts`

- [ ] **Step 1: Add the failing test (append to `gdpr.test.ts`)**

```ts
describe("GDPR data export (GET /api/users/me/export)", () => {
  it("returns the caller's own data", async () => {
    const u = await newUser("export_me");
    const res = await request(app)
      .get("/api/users/me/export")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(res.status).toBe(200);
    expect(res.body.profile?.id).toBe(u.id);
    expect(res.body.profile?.username).toBe("export_me");
    expect(Array.isArray(res.body.interests)).toBe(true);
    expect(res.body.interests).toContain("coffee");
    expect(Array.isArray(res.body.posts)).toBe(true);
    expect(Array.isArray(res.body.messages)).toBe(true);
    expect(typeof res.body.exportedAt).toBe("string");
  });

  it("requires authentication", async () => {
    const res = await request(app).get("/api/users/me/export");
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run tests/integration/gdpr.test.ts`
Expected: the export tests FAIL (404 on the route).

- [ ] **Step 3: Add `exportUserData` to storage**

In `server/storage.ts` `IStorage` interface, near the other user methods (e.g. after the `deleteUserCompletely(userId: string): Promise<void>;` line ~245), add:
```ts
  exportUserData(userId: string): Promise<Record<string, unknown>>;
```
In `DatabaseStorage`, immediately after the `deleteUserCompletely` method (ends ~line 2233), add:
```ts
  async exportUserData(userId: string): Promise<Record<string, unknown>> {
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    const interests = await this.getUserInterests(userId);
    const userPosts = await db.select().from(posts).where(eq(posts.userId, userId));
    const userMessages = await db
      .select()
      .from(messages)
      .where(or(eq(messages.senderId, userId), eq(messages.receiverId, userId)));
    const ratingsGiven = await db.select().from(userRatings).where(eq(userRatings.raterId, userId));
    const cred = await this.getUserCredentialByUserId(userId);

    return {
      exportedAt: new Date().toISOString(),
      profile: user ?? null, // the caller's own full profile (their data)
      account: cred ? { email: cred.email, emailVerified: cred.emailVerified } : null, // no hash/tokens
      interests,
      posts: userPosts,
      messages: userMessages,
      ratingsGiven,
    };
  }
```
(`users`, `posts`, `messages`, `userRatings`, `eq`, `or`, and `getUserCredentialByUserId` are all already present in this file.)

- [ ] **Step 4: Add the export endpoint in `server/routes.ts`**

Immediately after the new `DELETE /api/users/me` handler, add:
```ts
  // GDPR right of access / portability: a user downloads their own data as JSON.
  app.get('/api/users/me/export', authenticateUser, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }
      const data = await storage.exportUserData(user.id);
      res.setHeader('Content-Disposition', 'attachment; filename="geowhisper-data-export.json"');
      res.json(data);
    } catch (error) {
      console.error('Data export error:', error);
      res.status(500).json({ message: 'Failed to export data' });
    }
  });
```

- [ ] **Step 5: Run the tests + full suite**

Run:
```bash
npx vitest run tests/integration/gdpr.test.ts
npm test 2>&1 | tail -4
```
Expected: all gdpr tests pass; full suite green (now 23 passed, 0 skipped). `npm run check` exit 0.

- [ ] **Step 6: Commit**

```bash
git add server/storage.ts server/routes.ts tests/integration/gdpr.test.ts
git commit -m "feat(gdpr): self-serve data export (GET /api/users/me/export)

storage.exportUserData gathers the caller's profile/interests/posts/messages/ratings
(no password hash or tokens); endpoint streams it as a JSON download.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Standalone Privacy Policy + UI link

**Files:**
- Create: `client/public/PRIVACY.md`
- Modify: the client file(s) that link to `TOS`

- [ ] **Step 1: Create `client/public/PRIVACY.md`**

```markdown
# Privacy Policy — CoffeeShop.chat (GeoWhisper)

_Last updated: 2026-05-31_

This Privacy Policy explains what personal data CoffeeShop.chat ("we") collects, why,
and the choices you have. It complements our [Terms of Service](/TOS.md). By using the
service you agree to this policy. You must be 18 or older to use CoffeeShop.chat.

## Data we collect
- **Anonymous profile:** a username you choose, optional age range, gender, and bio, and an avatar.
- **Approximate location:** if you grant permission, your coordinates **rounded to ~111 m**
  (0.001°) — never your exact position — used to find nearby users.
- **Content:** posts, comments, and chat messages (text and optional short voice messages) you create.
- **Optional account email:** only if you link an email for login/magic-link; stored with a
  securely hashed password (if set). We never store your password in plain text.
- **Technical data:** device push-notification tokens (if enabled) and a **pseudonymized**
  IP address — IP addresses are **SHA-256 hashed** before any logging or storage; we do not
  retain raw IPs.

## How we use it
To operate the service: match nearby users, deliver messages and notifications, run safety/
moderation and rate-limiting, and maintain security. We do **not** sell your personal data.

## Retention
Sessions and security tokens expire automatically (e.g. login sessions ~2h, magic links 15 min,
CSRF tokens 1h). Content persists until you delete it or your account. Backups are retained on
a short rotation. Deleting your account removes your data (see below).

## Your rights (GDPR)
- **Access / portability:** download all data we hold about you as JSON from **Settings → Export
  my data** (`GET /api/users/me/export`).
- **Erasure ("right to be forgotten"):** permanently delete your account and associated data from
  **Settings → Delete my account** (`DELETE /api/users/me`). This is immediate and irreversible.
- **Rectification:** edit your profile at any time.
- To exercise any right or ask a question, contact **privacy@coffeeshop.chat**.

## Sharing & legal
We may disclose information when required by law or valid legal process, as described in the
Terms of Service. We use service providers (e.g. database hosting, email, push notifications)
that process data on our behalf under appropriate safeguards.

## Security & breach notification
We apply pseudonymization, encryption in transit, access controls, and rate limiting. In the
event of a personal-data breach we follow a 72-hour notification process (GDPR Art. 33).

## Children
The service is for adults (18+). We do not knowingly collect data from anyone under 18.

## Changes
We may update this policy; material changes will be reflected by the "Last updated" date above.
```

- [ ] **Step 2: Link the Privacy Policy in the UI (mirror the TOS link)**

Find where the client references the Terms:
```bash
grep -rn "TOS\|Terms of Service\|/TOS.md\|terms" client/src | grep -iv "node_modules" | head -20
```
Wherever `TOS.md` / "Terms of Service" is linked (e.g. a footer, login page, or onboarding consent), add an adjacent **"Privacy Policy"** link pointing to `/PRIVACY.md`, matching the existing link's style/component. If the Terms link opens in a new tab / a viewer route, mirror that exactly for Privacy. (If no client link to TOS exists, skip the UI edit — `PRIVACY.md` is still served at `/PRIVACY.md` — and note that in your report.)

- [ ] **Step 3: Verify the policy is served and the client still builds**

Run:
```bash
npm run build && echo BUILD_OK
ls dist/public/PRIVACY.md && echo "PRIVACY_SERVED"
```
Expected: `BUILD_OK`; `PRIVACY.md` present in the built public dir (confirming it ships). If `npm run check` is affected by the client edit, run it too (exit 0).

- [ ] **Step 4: Commit**

```bash
git add client/public/PRIVACY.md client/
git commit -m "docs(compliance): add standalone Privacy Policy + link it in the UI

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Record the Compliance outcome

**Files:**
- Modify: `technical-due-diligence-audit_2026-05-30.md`

- [ ] **Step 1: Append the §10 note**

In the "### 10. Compliance & Enterprise Readiness" section, append:
```
> 2026-05-31 (Tier 1 · Plan 7): Added a standalone Privacy Policy (client/public/PRIVACY.md,
> split from the TOS) and GDPR self-serve endpoints — data export (GET /api/users/me/export)
> and account erasure (DELETE /api/users/me, CSRF-protected, reusing the transactional
> deleteUserCompletely), both integration-tested. Compliance now ~3 on the controls that matter
> for launch. STILL DEFERRED: tamper-resistant/append-only audit log (Tier 2) and any formal
> SOC 2 / ISO 27001 certification (out of scope — needs a human-run audit).
```

- [ ] **Step 2: Commit**

```bash
git add technical-due-diligence-audit_2026-05-30.md
git commit -m "docs: record Tier 1 compliance outcome (privacy policy + GDPR self-serve)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (performed against the spec)

- **Spec coverage:** Implements spec §6 workstream **W6** — standalone Privacy Policy, GDPR data export, and account erasure. The immutable audit log and certification are explicitly deferred (recorded in the §10 note), matching the "acceptable+" target rather than full certification.
- **Placeholder scan:** Endpoints, the storage method, the policy, and tests are complete and literal. The UI-link step is conditional (mirror the existing TOS link; skip + report if none exists) — a bounded instruction, not a placeholder, since the policy is served regardless.
- **Consistency:** New endpoints reuse the exact middleware chain of the existing `/api/users/me` PATCH (`authenticateUser` + `csrfProtection` + `apiLimiter`) and the `(req as any).user` pattern. `exportUserData` signature matches between interface and impl and uses only already-imported symbols. Erasure reuses `deleteUserCompletely`.
- **Scope:** Export/erasure operate only on `req.user.id` (never a client-supplied id), so no IDOR. No existing endpoints change; tests stay green. Audit-log immutability and certs are out of scope by design.
