# Tier 1 · Plan 3 — Security Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the genuinely-open security gaps confirmed by code inspection — invalidate all sessions on password reset (real HIGH), lightly harden `sanitizeText` (defense-in-depth), and convert the staged IDOR test into a real "no sensitive-field leak" regression test — and record the corrected findings + deferrals in the audit report.

**Architecture:** All changes are server-side and fully testable against the Plan 2 Vitest+supertest harness. No client changes, no schema migration, no dependency additions.

**Tech Stack:** Express, Drizzle, Vitest + supertest, local Postgres `geowhisper_test`.

**Context — why this plan is smaller than the original audit implied (verified by code inspection):**
- **IDOR on `GET /api/users/:id` is a FALSE POSITIVE.** Cross-user profile viewing is a core feature (`client/src/.../ChatWindow.tsx` fetches a chat partner's profile via `GET /api/users/${userId}`), and `sanitizeUserData()` already strips `email`, `firstName`, `lastName`, `profileImageUrl`, exact `latitude`/`longitude`. A self-only 403 would break chat. The real security property is "only sanitized fields are returned" — which we lock in with a regression test.
- **`userRatings.ipAddress` is ALREADY hashed** at write time (`routes.ts:3300`, `hashIpAddress()` → SHA-256). No change.
- **`dangerouslySetInnerHTML` in `chart.tsx`** injects CSS vars from developer-controlled chart config, already run through `sanitizeCSSValue`/`sanitizeCSSIdentifier`. No change.
- **CSP `unsafe-inline`** is real but production-only (dev needs it for Vite HMR; prod already nonce-injects). It needs a real-browser smoke on a production build to verify safely → **DEFERRED to host-selection** (pre-launch checklist) per decision on 2026-05-30.
- **`DISABLE_HTTPS_REDIRECT` / dev-CORS-allow-all** only affect their respective modes (HTTPS block is prod-guarded; dev CORS is dev-only). Left as-is; noted in the pre-launch checklist.
- **Password reset does NOT invalidate sessions** (`routes.ts:2155-2198`) — confirmed real HIGH; this plan fixes it.

**Verified code facts:**
- Reset handler: `POST /api/auth/password-reset/:token` (`routes.ts:2155`), middleware `apiLimiter` only (no auth/CSRF). Body `{ newPassword }`. After updating the credential it calls `storage.updateUserCredential(...)` then `storage.resetFailedLoginAttempts(...)` (lines 2184-2191) — no session deletion.
- `IStorage` session methods declared at `storage.ts:131-134`; `deleteAnonymousSession` impl at `storage.ts:643-645`; `deleteExpiredAnonymousSessions` at `647-649`. `anonymousSessions` is imported in `storage.ts` and has a `userId` column.
- `sanitizeText` at `security.ts:124-131` strips only `[<>]`, truncates, trims.
- Password strength rule (enforced by `validatePasswordStrength`): ≥12 chars with upper, lower, number, special.
- Anonymous session tokens are `randomUUID()`; `userCredentials` (`shared/schema.ts`) requires `userId` (unique) and `email` (notNull, unique); `passwordHash` is nullable; `passwordResetToken`/`passwordResetTokenExpiresAt` exist.

**Scope guard:** No CSP change, no client edits, no schema migration, no new deps. Do not add a 403 to `/api/users/:id`.

---

## File Structure

- Create `tests/integration/password-reset.test.ts` — proves sessions die on reset.
- Modify `server/storage.ts` — add `deleteUserSessions(userId)` to `IStorage` + `DatabaseStorage`.
- Modify `server/routes.ts` — call `deleteUserSessions` in the reset handler.
- Modify `server/security.ts` — light `sanitizeText` hardening.
- Modify `tests/unit/sanitizeText.test.ts` — cover the new stripping.
- Modify `tests/integration/authz-idor.test.ts` — convert skip → active sanitization regression test.
- Modify `technical-due-diligence-audit_2026-05-30.md` — record corrected findings + deferrals.

---

### Task 1: Invalidate all sessions on password reset (TDD)

**Files:**
- Create: `tests/integration/password-reset.test.ts`
- Modify: `server/storage.ts` (interface `131-134`; impl after `649`)
- Modify: `server/routes.ts` (`2191`)

- [ ] **Step 1: Write the failing test**

Create `tests/integration/password-reset.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { userCredentials } from "@shared/schema";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
});

describe("password reset invalidates existing sessions", () => {
  it("a session token issued before reset is rejected (401) after reset", async () => {
    // 1. Create an anonymous user (also issues a session token).
    const created = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "reset_user", interests: ["coffee"] });
    const userId = created.body.user.id as string;
    const oldToken = created.body.sessionToken as string;

    // Sanity: the old token works before reset.
    const before = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${oldToken}`);
    expect(before.status).toBe(200);

    // 2. Give the user a credential row with a valid reset token.
    const resetToken = "resettoken_" + "a".repeat(40);
    await db.insert(userCredentials).values({
      userId,
      email: "reset_user@example.com",
      passwordResetToken: resetToken,
      passwordResetTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
    });

    // 3. Complete the password reset.
    const reset = await request(app)
      .post(`/api/auth/password-reset/${resetToken}`)
      .send({ newPassword: "Str0ng!Passw0rd9" });
    expect(reset.status).toBe(200);

    // 4. The OLD session token must now be rejected.
    const after = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${oldToken}`);
    expect(after.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run it and confirm it FAILS for the right reason**

Run: `npx vitest run tests/integration/password-reset.test.ts`
Expected: FAIL at the last assertion — `after.status` is `200`, expected `401` (sessions are not invalidated yet). If the reset call itself fails (not 200), inspect `reset.body`: a 400 "Invalid or expired reset token" means the credential insert columns are wrong — reconcile against `userCredentials` in `shared/schema.ts`; a 400 password error means the password doesn't meet the ≥12-char/upper/lower/number/special rule.

- [ ] **Step 3: Add `deleteUserSessions` to storage**

In `server/storage.ts`, in the `IStorage` interface immediately after line 134 (`deleteExpiredAnonymousSessions(): Promise<void>;`), add:
```ts
  deleteUserSessions(userId: string): Promise<void>;
```
Then in the `DatabaseStorage` class, immediately after the `deleteExpiredAnonymousSessions` method (ends line 649), add:
```ts
  async deleteUserSessions(userId: string): Promise<void> {
    await db.delete(anonymousSessions).where(eq(anonymousSessions.userId, userId));
  }
```
(`eq` and `anonymousSessions` are already imported in this file.)

- [ ] **Step 4: Call it from the reset handler**

In `server/routes.ts`, in the password-reset handler, immediately after the `await storage.resetFailedLoginAttempts(credential.userId);` line (2191) and before `res.json({ message: 'Password reset successfully' });`, add:
```ts
      // Invalidate all existing sessions so a pre-reset token can't be reused.
      await storage.deleteUserSessions(credential.userId);
```

- [ ] **Step 5: Run the test and verify it PASSES**

Run: `npx vitest run tests/integration/password-reset.test.ts`
Expected: 1 passed. Then run `npm run check` (exit 0).

- [ ] **Step 6: Commit**

```bash
git add server/storage.ts server/routes.ts tests/integration/password-reset.test.ts
git commit -m "fix(security): invalidate all sessions on password reset

Adds storage.deleteUserSessions(userId), called after a successful reset so a
session token captured before the reset can no longer be used. TDD: red→green.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Light `sanitizeText` hardening (defense-in-depth, no new deps)

**Files:**
- Modify: `server/security.ts` (`124-131`)
- Modify: `tests/unit/sanitizeText.test.ts`

Note: user content is currently rendered as plain text on the client (no `dangerouslySetInnerHTML`/markdown on user content), so this is a backstop — not patching an active hole. We strip control/zero-width characters (null-byte tricks, zero-width homoglyph abuse) while preserving tab/newline/CR. No `jsdom`/DOMPurify (would be heavy for plain-text fields).

- [ ] **Step 1: Add failing unit tests**

In `tests/unit/sanitizeText.test.ts`, add these cases inside the existing `describe("sanitizeText", ...)` block:
```ts
  it("strips control characters but preserves tab/newline", () => {
    expect(sanitizeText("a\u0007bc")).toBe("abc"); // bell char removed
    expect(sanitizeText("line1\nline2\tend")).toBe("line1\nline2\tend");
  });

  it("strips zero-width characters", () => {
    expect(sanitizeText("he\u200Bll\uFEFFo")).toBe("hello"); // ZWSP + BOM removed
  });
```

- [ ] **Step 2: Run and confirm the new cases FAIL**

Run: `npx vitest run tests/unit/sanitizeText.test.ts`
Expected: the two new tests fail (control/zero-width chars are not stripped yet); the original two still pass.

- [ ] **Step 3: Harden `sanitizeText`**

Replace the body of `sanitizeText` in `server/security.ts` (lines 124-131) with:
```ts
export function sanitizeText(text: string, maxLength: number = 1000): string {
  // Defense-in-depth for stored plain-text fields (messages, posts, bios). The
  // primary XSS protection is that the client renders this content as plain text
  // (no dangerouslySetInnerHTML / raw-HTML markdown). We additionally strip:
  //  - angle brackets, to prevent HTML injection if rendering ever changes
  //  - control characters (keeping tab/newline/CR) and zero-width characters,
  //    to block null-byte tricks and zero-width homoglyph abuse.
  return text
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g, "")
    .substring(0, maxLength)
    .trim();
}
```

- [ ] **Step 4: Run unit tests and verify all pass**

Run: `npx vitest run tests/unit/sanitizeText.test.ts`
Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add server/security.ts tests/unit/sanitizeText.test.ts
git commit -m "fix(security): harden sanitizeText to strip control/zero-width chars

Defense-in-depth for stored plain-text fields; no new dependency. Primary XSS
protection remains plain-text client rendering.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Convert the IDOR test to a sanitization regression test + record findings

**Files:**
- Modify: `tests/integration/authz-idor.test.ts`
- Modify: `technical-due-diligence-audit_2026-05-30.md`

- [ ] **Step 1: Rewrite the test as an active sanitization-regression test**

Replace the entire contents of `tests/integration/authz-idor.test.ts` with:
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

// Cross-user profile viewing is an intended feature (chat header shows the partner's
// profile). The security property is that GET /api/users/:id returns ONLY sanitized
// fields — never email, real names, or exact coordinates.
describe("GET /api/users/:id returns only sanitized fields for other users", () => {
  it("lets an authenticated user view another user's sanitized profile", async () => {
    const a = await newUser("viewer_user");
    const b = await newUser("viewed_user");
    const res = await request(app)
      .get(`/api/users/${b.id}`)
      .set("Cookie", `sessionToken=${a.token}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(b.id);
    expect(res.body.username).toBe("viewed_user");

    // Must NOT leak sensitive fields.
    expect(res.body.email).toBeUndefined();
    expect(res.body.firstName).toBeUndefined();
    expect(res.body.lastName).toBeUndefined();
    expect(res.body.profileImageUrl).toBeUndefined();
    expect(res.body.latitude).toBeUndefined();
    expect(res.body.longitude).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it and the full suite**

Run: `npm test`
Expected: all tests pass (no skipped block anymore). The new test passes against current code because `sanitizeUserData()` already strips those fields — this locks that in against regressions. If any sensitive field IS present, that is a real leak: STOP and report it (do not delete the assertion).

- [ ] **Step 3: Record corrected findings + deferrals in the audit report**

Edit `technical-due-diligence-audit_2026-05-30.md`. In the "### 5. Security Engineering" section, append:
```
> 2026-05-30 (Tier 1 · Plan 3): Re-verified against code. REAL fix applied: password
> reset now invalidates all sessions (storage.deleteUserSessions). sanitizeText hardened
> (control/zero-width strip; defense-in-depth — content is rendered as plain text).
> Re-classified as NOT issues: the `/api/users/:id` "IDOR" (cross-user profile viewing is
> intended; sanitizeUserData already strips email/real-names/exact-coords — now covered by
> a regression test), userRatings.ipAddress (already SHA-256 hashed at write), chart.tsx
> dangerouslySetInnerHTML (developer-controlled CSS, sanitized). DEFERRED to host-selection
> (pre-launch checklist): drop CSP scriptSrc 'unsafe-inline' in production (nonce-gated;
> needs a prod-build browser smoke), and review DISABLE_HTTPS_REDIRECT / dev-CORS for prod.
> Security is now ~3 (real authz/session decisions tested; one prod-only CSP item flagged).
```
Also update the "### 4. Testing" section by appending:
```
> 2026-05-30 (Tier 1 · Plan 3): IDOR test is now active (asserts sanitization, not 403);
> added a password-reset session-invalidation integration test.
```

- [ ] **Step 4: Commit**

```bash
git add tests/integration/authz-idor.test.ts technical-due-diligence-audit_2026-05-30.md
git commit -m "test(security): assert /api/users/:id sanitization; record corrected findings + CSP deferral

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (performed against the spec)

- **Spec coverage:** Implements the *verifiable-now* subset of spec §6 workstream **W2 (Security code fixes)**: password-reset session invalidation (a fix the spec listed), `sanitizeText` hardening, and the IDOR handling. Investigation re-scoped the rest: the IDOR is a false positive (so the fix is a sanitization regression test, matching the real property), `userRatings` hashing and `chart.tsx` were already safe, and CSP `unsafe-inline` + the HTTPS/CORS review are **deferred to host-selection** per the 2026-05-30 decision (CSP is prod-only and needs prod-build browser verification). This deliberate de-scope is recorded in the audit report.
- **Placeholder scan:** Every step has concrete code and exact line targets. The two fallback notes (Task 1 Step 2 credential-insert / password-rule troubleshooting) are bounded diagnostics, not placeholders.
- **Consistency:** `deleteUserSessions(userId)` signature matches between the `IStorage` declaration and the `DatabaseStorage` impl and the call site. Test helpers (`createApp`, `resetDb`, `db`) reuse Plan 2's harness unchanged. Cookie/header names match the codebase.
- **Scope:** Standalone and fully testable now (`npm test` green). No CSP, schema, client, or dependency changes. The previously-staged IDOR test is converted (skip removed), so the suite has no skipped blocks after this plan.
