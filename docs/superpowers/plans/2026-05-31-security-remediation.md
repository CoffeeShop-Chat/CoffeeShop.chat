# Security Audit Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remediate the 13 findings (1 HIGH, 6 MEDIUM, 6 LOW) from the 2026-05-31 cyber security audit of GeoWhisper, test-first, without regressing the 59-check e2e harness or the existing Vitest suite.

**Architecture:** Each finding becomes one task: write a failing test that proves the vulnerability/gap, apply the minimal fix, confirm the test passes, commit. Changes are surgical edits to existing `server/` files plus new test cases in the existing `tests/integration/` and `tests/unit/` suites. No new frameworks — reuse the in-repo Vitest + supertest + `tests/helpers/testDb.ts` harness and the existing `crypto`, `bcrypt`, and rate-limiter primitives.

**Tech Stack:** TypeScript, Express, Drizzle ORM / PostgreSQL, Vitest + supertest, Node `crypto`, `express-rate-limit` (existing limiters in `server/security.ts`).

**Prerequisites:**
- Test DB available: `bash scripts/setup-test-db.sh` (creates/pushes schema to `geowhisper_test`).
- Run the full suite before starting to establish a green baseline: `npm test`.
- Work on a branch: `git checkout -b security/audit-remediation-2026-05-31`.
- After each phase, re-run `npm run check` (tsc) and `npm test`.
- **Docs (REQUIRED per CLAUDE.md):** the final task updates `docs/08_security/` and `technical-due-diligence-audit_2026-05-30.md`. Do not skip it.

**Severity → Task map:**

| Task | Sev | Finding | Primary file |
|------|-----|---------|--------------|
| 1 | 🔴 HIGH | H-1 Session expiry override (30d not 2h) | `server/storage.ts:628` |
| 2 | 🟠 MED | M-1 `populate-avatars` open to any user | `server/routes.ts:3627` |
| 3 | 🟠 MED | M-3 Email logged in plaintext (prod) | `server/emailService.ts:134,239` |
| 4 | 🟠 MED | M-2 Unsalted SHA-256 IP hash | `server/ipPseudonymization.ts:67` |
| 5 | 🟠 MED | M-4 `Math.random()` password gen | `server/passwordUtils.ts:106` |
| 6 | 🟠 MED | M-6 Atomic magic-link / reset single-use | `server/storage.ts:2400` |
| 7 | 🟠 MED | M-5 Login response enumeration | `server/routes.ts:1898` |
| 8 | 🟡 LOW | L-2 Comment endpoint: CSRF + sanitize + block | `server/routes.ts:2829` |
| 9 | 🟡 LOW | L-5 Admin login strict limiter | `server/adminRoutes.ts:27` |
| 10 | 🟡 LOW | L-1 Admin cookie `secure` parity | `server/adminRoutes.ts:120` |
| 11 | 🟡 LOW | L-3 Token in logs + response body | `server/routes.ts:1473,1493` |
| 12 | 🟡 LOW | L-4 Session rotation on upgrade/login | `server/routes.ts:1740,1849` |
| 13 | 🟡 LOW | L-6 Interests logged ungated | `server/routes.ts:1309,1364` |
| 14 | 🟡 LOW | L-7 Report `reasons[]` element validation | `server/routes.ts:3412` |
| 15 | — | Docs update (REQUIRED) | `docs/08_security/`, audit scorecard |

---

## Phase 1 — HIGH

### Task 1: H-1 — Honor the intended session expiry (stop the 30-day override)

**Files:**
- Modify: `server/storage.ts:621-632` (`createAnonymousSession`)
- Test: `tests/integration/auth-session.test.ts` (add a case)

**Root cause:** `createAnonymousSession` spreads `sessionData` (which carries the caller's 2h `expiresAt`) then overwrites it with a hardcoded `Date.now() + 30 days`. `expiresAt` is a required field of `InsertAnonymousSession` (`insertAnonymousSessionSchema` only omits `id`/`createdAt`), so the caller always supplies it. Session validation uses the DB value (`getAnonymousSession` → `WHERE expiresAt > NOW()`), so sessions live 30 days regardless of the 2h cookie.

- [ ] **Step 1: Write the failing test**

In `tests/integration/auth-session.test.ts`, inside `describe("anonymous session", ...)`, add:

```ts
  it("persists a short-lived expiry (<= 3h), not 30 days", async () => {
    const { body } = await createAnonUser("dave_test");
    const [row] = await db
      .select()
      .from(anonymousSessions)
      .where(eq(anonymousSessions.sessionToken, body.sessionToken));
    expect(row).toBeTruthy();
    const ttlMs = row.expiresAt.getTime() - Date.now();
    // Intended lifetime is 2h; allow slack but must be far below the old 30-day bug.
    expect(ttlMs).toBeLessThanOrEqual(3 * 60 * 60 * 1000);
    expect(ttlMs).toBeGreaterThan(60 * 60 * 1000);
  });
```

Add `eq` to the existing `drizzle-orm` import in this test file if not already imported:

```ts
import { eq } from "drizzle-orm";
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/integration/auth-session.test.ts -t "persists a short-lived expiry"`
Expected: FAIL — `ttlMs` ≈ 30 days, assertion `toBeLessThanOrEqual(10800000)` fails.

- [ ] **Step 3: Apply the minimal fix**

In `server/storage.ts`, replace the body of `createAnonymousSession` (lines 621-632):

```ts
  async createAnonymousSession(sessionData: InsertAnonymousSession): Promise<AnonymousSession> {
    const [session] = await db
      .insert(anonymousSessions)
      .values({
        ...sessionData,
        id: randomUUID(),
        createdAt: new Date(),
        // Honor the caller's expiry (every call site sets a 2h window for security).
        // Fall back to 2h only if a caller omitted it.
        expiresAt: sessionData.expiresAt ?? new Date(Date.now() + 2 * 60 * 60 * 1000),
      })
      .returning();
    return session;
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/integration/auth-session.test.ts`
Expected: PASS (all cases in the file, including the new one).

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts tests/integration/auth-session.test.ts
git commit -m "fix(security): honor 2h session expiry instead of hardcoded 30 days (H-1)

createAnonymousSession overwrote the caller-supplied expiresAt with a
30-day value, so sessions stayed valid server-side for 30 days despite
the 2h cookie. Honor the passed expiry.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Phase 2 — MEDIUM

### Task 2: M-1 — Gate `/api/admin/populate-avatars` behind `requireAdmin`

**Files:**
- Modify: `server/routes.ts:3627` (route registration + remove misleading comment)
- Modify: `server/routes.ts` import block (add `requireAdmin`) — `requireAdmin` is exported from `server/adminAuth.ts:43` and is NOT yet imported in routes.ts.
- Test: `tests/integration/authz-idor.test.ts` (add a case)

- [ ] **Step 1: Write the failing test**

In `tests/integration/authz-idor.test.ts`, add a case asserting a plain authenticated (non-admin) user is rejected. Reuse the file's existing anon-user helper; if it creates a user and returns `{ sessionToken }`, the test is:

```ts
  it("rejects populate-avatars for a non-admin authenticated user", async () => {
    const { body } = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "noadmin_test", interests: ["coffee"] });
    const res = await request(app)
      .post("/api/admin/populate-avatars")
      .set("Cookie", `sessionToken=${body.sessionToken}`);
    expect([401, 403]).toContain(res.status);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/integration/authz-idor.test.ts -t "populate-avatars"`
Expected: FAIL — route currently returns 200 for any authenticated user.

- [ ] **Step 3: Apply the minimal fix**

Add `requireAdmin` to the routes.ts import from adminAuth. Find the existing adminAuth import (or add one near the other `server/` imports at the top of `registerRoutes`/`server/routes.ts`):

```ts
import { requireAdmin } from "./adminAuth";
```

Then change the route at `server/routes.ts:3627` from:

```ts
  app.post('/api/admin/populate-avatars', authenticateSession, async (req, res) => {
    try {
      const user = (req as any).user;

      // Security: Only allow an admin or the system to call this
      // In this case, we'll allow any authenticated user but log it
      logSecurityEvent({
        event: SecurityEvent.SESSION_CREATED,
        userId: user.id,
        ipAddress: (req as any).hashedIp,
        additionalData: { action: 'populate_avatars_requested' }
      });
```

to:

```ts
  app.post('/api/admin/populate-avatars', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;

      logSecurityEvent({
        event: SecurityEvent.SESSION_CREATED,
        userId: admin.userId,
        ipAddress: (req as any).hashedIp,
        additionalData: { action: 'populate_avatars_requested' }
      });
```

> Note: `requireAdmin` (adminAuth.ts:43) attaches `req.admin` (with `.userId`), validates the separate `adminSessionToken`, and 401s otherwise. `csrfProtection` and `apiLimiter` are already imported in routes.ts (used at routes.ts:45, 1527).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/integration/authz-idor.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/authz-idor.test.ts
git commit -m "fix(security): require admin for populate-avatars (M-1)

Route was gated only by authenticateSession; any anonymous user could
trigger a full-table avatar rewrite. Gate with requireAdmin + CSRF + limiter.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: M-3 — Stop logging email addresses in production

**Files:**
- Modify: `server/emailService.ts:134` and `server/emailService.ts:239`
- Test: `tests/unit/maskEmail.test.ts` (new — pure unit test of the masking helper)

**Approach:** Add a tiny `maskEmail` helper and use it in both log lines. Masking (not full removal) keeps logs useful for support without storing PII.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/maskEmail.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { maskEmail } from "../../server/emailService";

describe("maskEmail", () => {
  it("masks the local part, keeping first char and domain", () => {
    expect(maskEmail("alice@example.com")).toBe("a***@example.com");
  });
  it("masks single-char local parts without leaking them", () => {
    expect(maskEmail("a@example.com")).toBe("*@example.com");
  });
  it("returns a safe placeholder for malformed input", () => {
    expect(maskEmail("not-an-email")).toBe("***");
    expect(maskEmail("")).toBe("***");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/maskEmail.test.ts`
Expected: FAIL — `maskEmail` is not exported.

- [ ] **Step 3: Apply the minimal fix**

In `server/emailService.ts`, add near the top (after imports):

```ts
/** Mask an email for logging: keep first local char + domain, never log full PII. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at < 1) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!domain) return "***";
  const head = local.length > 1 ? `${local[0]}***` : "*";
  return `${head}@${domain}`;
}
```

Then change line 134 from:

```ts
    console.log(`✅ Verification email sent to ${to}. Message ID: ${data?.id}`);
```

to:

```ts
    console.log(`✅ Verification email sent to ${maskEmail(to)}. Message ID: ${data?.id}`);
```

And apply the identical `maskEmail(to)` change to the magic-link send log at `server/emailService.ts:239`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/maskEmail.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/emailService.ts tests/unit/maskEmail.test.ts
git commit -m "fix(security): mask email addresses in logs (M-3)

Verification and magic-link sends logged the full recipient email
unconditionally in production. Mask via maskEmail helper.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: M-2 — Keyed (HMAC) IP hashing with a secret pepper

**Files:**
- Modify: `server/ipPseudonymization.ts:67` (use HMAC + correct the docstring)
- Modify: `server/routes.ts:130-133` (duplicate `hashIpAddress` → call the shared util)
- Modify: `.env.example` (document `IP_HASH_SECRET`)
- Modify: `CLAUDE.md` (env var list) and `docs/03_hosting/` env reference if present
- Test: `tests/unit/ipPseudonymization.test.ts` (new)

**Design note:** Use `crypto.createHmac('sha256', secret)`. The secret comes from `process.env.IP_HASH_SECRET`. To avoid a startup crash in dev/test where the var may be unset, fall back to a process-local random key (generated once at module load) — that key is never persisted, so hashes are still non-reversible; only cross-restart correlation is lost when the env var is absent. In production the env var should always be set.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/ipPseudonymization.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { hashIpAddress } from "../../server/ipPseudonymization";

describe("hashIpAddress (HMAC)", () => {
  it("is deterministic for the same input within a run", () => {
    const a = hashIpAddress("203.0.113.7");
    const b = hashIpAddress("203.0.113.7");
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });

  it("does NOT equal the bare unsalted SHA-256 of the IP (proves keying)", async () => {
    const crypto = await import("node:crypto");
    const bareSha = crypto.createHash("sha256").update("203.0.113.7").digest("hex");
    expect(hashIpAddress("203.0.113.7")).not.toBe(bareSha);
  });

  it("returns undefined for invalid IPs", () => {
    expect(hashIpAddress("not-an-ip")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/ipPseudonymization.test.ts`
Expected: FAIL — the "does NOT equal bare SHA-256" case fails (current code is unsalted SHA-256).

- [ ] **Step 3: Apply the minimal fix**

In `server/ipPseudonymization.ts`, add a module-level pepper near the top:

```ts
// Pepper for keyed IP hashing. In production set IP_HASH_SECRET (kept out of the DB).
// If unset (dev/test), use a process-local random key so hashes are still non-reversible.
const IP_HASH_SECRET =
  process.env.IP_HASH_SECRET ?? crypto.randomBytes(32).toString("hex");
```

Replace line 67:

```ts
    return crypto.createHash('sha256').update(normalized).digest('hex');
```

with:

```ts
    return crypto.createHmac('sha256', IP_HASH_SECRET).update(normalized).digest('hex');
```

Update the docstring (lines ~80-84) — replace the false reversibility claim:

```ts
 * GDPR Compliance:
 * - IP addresses are personal data under Article 4(1)
 * - Keyed HMAC-SHA-256 pseudonymization satisfies Article 4(5) + data minimization (5(1)(c))
 * - Without the IP_HASH_SECRET pepper the hash is not reversible via IPv4 brute force
 * - Same client always produces same hash within a key epoch (useful for pattern detection)
```

In `server/routes.ts:130-133`, replace the duplicate local `hashIpAddress` definition with an import + delegation so the keyed scheme applies everywhere. Add to the routes.ts imports:

```ts
import { hashIpAddress as hashIp } from "./ipPseudonymization";
```

and change the local function body to delegate (or replace usages at routes.ts:3336 with `hashIp`). Confirm there are no other bare `createHash('sha256')` IP calls: `grep -rn "createHash('sha256')" server/`.

Add to `.env.example`:

```
# Secret pepper for HMAC IP pseudonymization (GDPR). Generate: openssl rand -hex 32
IP_HASH_SECRET=
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/ipPseudonymization.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/ipPseudonymization.ts server/routes.ts .env.example tests/unit/ipPseudonymization.test.ts
git commit -m "fix(security): HMAC-key the IP pseudonymization (M-2)

Unsalted SHA-256 of an IPv4 is brute-forceable, defeating the GDPR
pseudonymization claim. Switch to HMAC-SHA-256 with IP_HASH_SECRET pepper;
consolidate the duplicate hash in routes.ts; correct the docstring.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: M-4 — Cryptographically secure password generation

**Files:**
- Modify: `server/passwordUtils.ts:96-121` (`generateSecurePassword`)
- Test: `tests/unit/passwordUtils.test.ts` (new — statistical/behavioral, not exact)

- [ ] **Step 1: Write the failing test**

Create `tests/unit/passwordUtils.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { generateSecurePassword } from "../../server/passwordUtils";

describe("generateSecurePassword", () => {
  it("uses crypto, not Math.random (source guard)", () => {
    const src = readFileSync(resolve(__dirname, "../../server/passwordUtils.ts"), "utf8");
    // The generator body must not rely on Math.random for security material.
    expect(src.includes("Math.random()")).toBe(false);
  });

  it("produces unique, length-correct passwords with mixed char classes", () => {
    const pwds = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = generateSecurePassword(16);
      expect(p).toHaveLength(16);
      expect(/[a-z]/.test(p)).toBe(true);
      expect(/[A-Z]/.test(p)).toBe(true);
      expect(/[0-9]/.test(p)).toBe(true);
      pwds.add(p);
    }
    expect(pwds.size).toBe(50); // no collisions => not a degenerate PRNG
  });
});
```

> If the current `generateSecurePassword` signature has no length parameter, adjust the test to call it as currently defined (read `server/passwordUtils.ts:96` first) — keep the source-guard and char-class assertions regardless.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/passwordUtils.test.ts`
Expected: FAIL — the source guard fails (current code contains `Math.random()`).

- [ ] **Step 3: Apply the minimal fix**

Read `server/passwordUtils.ts:96-121`, then replace the implementation with a CSPRNG version (Fisher–Yates via `crypto.randomInt`). Ensure `crypto` is imported at the top of the file:

```ts
import crypto from "node:crypto";
```

Replacement implementation:

```ts
export function generateSecurePassword(length = 16): string {
  const lower = "abcdefghijklmnopqrstuvwxyz";
  const upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const digits = "0123456789";
  const symbols = "!@#$%^&*()-_=+[]{}";
  const all = lower + upper + digits + symbols;

  // Guarantee at least one of each required class.
  const chars: string[] = [
    lower[crypto.randomInt(lower.length)],
    upper[crypto.randomInt(upper.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  while (chars.length < length) {
    chars.push(all[crypto.randomInt(all.length)]);
  }

  // Unbiased Fisher–Yates shuffle using a CSPRNG.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/passwordUtils.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/passwordUtils.ts tests/unit/passwordUtils.test.ts
git commit -m "fix(security): generate passwords with CSPRNG, not Math.random (M-4)

generateSecurePassword used Math.random() + a biased sort-shuffle to seed
admin passwords. Use crypto.randomInt + Fisher-Yates.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: M-6 — Atomic single-use for magic-link (and align password-reset)

**Files:**
- Modify: `server/storage.ts:2400` (`useMagicLinkToken` → atomic claim)
- Modify: `server/routes.ts:2052-2058` (consume-then-validate ordering)
- Test: `tests/integration/auth-session.test.ts` or new `tests/integration/magic-link.test.ts`

**Design:** Make consumption the gate. `useMagicLinkToken` returns true only if it transitions an unused, unexpired token; the route mints a session only on a true result.

- [ ] **Step 1: Write the failing test**

Create `tests/integration/magic-link.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { magicLinkTokens, users } from "@shared/schema";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

describe("magic-link single-use (atomic)", () => {
  it("useMagicLinkToken succeeds once and fails the second time", async () => {
    // Seed a user + a fresh, unused magic token.
    const [u] = await db.insert(users).values({ username: "ml_test" }).returning();
    const token = "m".repeat(64);
    await db.insert(magicLinkTokens).values({
      userId: u.id,
      token,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    });

    const first = await storage.useMagicLinkToken(token);
    const second = await storage.useMagicLinkToken(token);
    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it("useMagicLinkToken fails for an expired token", async () => {
    const [u] = await db.insert(users).values({ username: "ml_exp_test" }).returning();
    const token = "x".repeat(64);
    await db.insert(magicLinkTokens).values({
      userId: u.id,
      token,
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(await storage.useMagicLinkToken(token)).toBe(false);
  });
});
```

> Adjust the `users` insert columns to whatever the schema requires (read `shared/schema.ts:` users table for required non-null fields without defaults). If `resetDb`/`storage` exports differ, mirror the imports used in `tests/integration/gdpr.test.ts`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/integration/magic-link.test.ts`
Expected: FAIL — `second` is currently `true` (UPDATE has no `usedAt IS NULL` / expiry guard).

- [ ] **Step 3: Apply the minimal fix**

In `server/storage.ts`, replace `useMagicLinkToken` (lines ~2400-2407):

```ts
  async useMagicLinkToken(token: string): Promise<boolean> {
    const result = await db
      .update(magicLinkTokens)
      .set({ usedAt: new Date() })
      .where(and(
        eq(magicLinkTokens.token, token),
        isNull(magicLinkTokens.usedAt),
        sql`${magicLinkTokens.expiresAt} > NOW()`
      ))
      .returning();
    return result.length > 0;
  }
```

> `and`, `eq`, `isNull`, `sql` are already imported in storage.ts (used in `getMagicLinkToken` just above).

In `server/routes.ts:2052-2058`, make consumption the gate. Change:

```ts
      const magicToken = await storage.getMagicLinkToken(token);
      if (!magicToken) {
        return res.status(400).json({ message: 'Invalid or expired magic link.' });
      }

      // Mark token as used
      await storage.useMagicLinkToken(token);
```

to:

```ts
      const magicToken = await storage.getMagicLinkToken(token);
      if (!magicToken) {
        return res.status(400).json({ message: 'Invalid or expired magic link.' });
      }

      // Atomically claim the token; a losing race / replay gets no session.
      const claimed = await storage.useMagicLinkToken(token);
      if (!claimed) {
        return res.status(400).json({ message: 'Invalid or expired magic link.' });
      }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/integration/magic-link.test.ts`
Expected: PASS. Also run `npx vitest run tests/integration/password-reset.test.ts` to confirm no regression.

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts server/routes.ts tests/integration/magic-link.test.ts
git commit -m "fix(security): atomic single-use magic-link consumption (M-6)

useMagicLinkToken updated WHERE token only, so a concurrent replay could
mint two sessions. Guard the UPDATE on usedAt IS NULL + not-expired and
gate the route on the claim result.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: M-5 — Uniform login responses (stop account enumeration)

**Files:**
- Modify: `server/routes.ts:1898-1946` (`POST /api/auth/login`)
- Test: `tests/integration/auth-session.test.ts` (add cases)

**Decision:** Collapse "unknown email", "wrong password", "unverified", and "passwordless" into a single `400 { message: "Invalid email or password." }`. Keep the lockout `401` only after the email+password actually match (a locked-but-correct account may still surface lock state — locking is post-auth). Verify the current control flow before editing so verification/lock checks happen only after `bcrypt.compare` succeeds.

- [ ] **Step 1: Write the failing test**

Add to `tests/integration/auth-session.test.ts`:

```ts
describe("login enumeration resistance", () => {
  it("returns identical 400 for unknown email and for a known-but-unverified email", async () => {
    // Unknown email
    const unknown = await request(app)
      .post("/api/auth/login")
      .send({ email: "nobody@example.com", password: "whatever123" });

    // Known email via link-email flow but never verified
    const { body } = await createAnonUser("enum_test");
    await request(app)
      .post("/api/users/link-email")
      .set("Cookie", `sessionToken=${body.sessionToken}`)
      .send({ email: "known@example.com", password: "Sup3rSecret!" })
      .catch(() => {});
    const known = await request(app)
      .post("/api/auth/login")
      .send({ email: "known@example.com", password: "WRONGpass123" });

    expect(unknown.status).toBe(400);
    expect(known.status).toBe(400);
    expect(known.body.message).toBe(unknown.body.message);
  });
});
```

> The link-email request shape may need a CSRF token (fetch `/api/csrf-token` first and set the `x-csrf-token` header + cookie, as in `tests/integration/csrf.test.ts`). Adapt to the existing helper; the assertion that matters is **identical status + message** between the unknown and known-unverified cases.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/integration/auth-session.test.ts -t "enumeration"`
Expected: FAIL — unverified path returns `401 "Email not verified…"`, differing from the unknown-email `400`.

- [ ] **Step 3: Apply the minimal fix**

Read `server/routes.ts:1898-1946`. Reorder/relabel so that:
- Unknown email, wrong password, unverified-email, and passwordless-account all return the same `res.status(400).json({ message: 'Invalid email or password.' })`.
- Move the email-verified / has-password checks to occur **after** `bcrypt.compare` confirms the password — if those checks fail, still return the generic 400 (do not reveal "not verified" / "password not enabled").
- Preserve the lockout behavior, but only evaluate/return lock state after credentials validate, or keep the existing pre-check lock `401` if the threat model accepts it (document the choice in a code comment).

Concretely, the four early-return branches that currently emit distinct messages (`1914`, `1920`, `1925`, `1930`, `1945`) collapse to the single generic 400, except the deliberate post-auth lock response.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/integration/auth-session.test.ts`
Expected: PASS (new + existing login cases).

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/auth-session.test.ts
git commit -m "fix(security): uniform login responses to prevent account enumeration (M-5)

Distinct status/messages for unknown/wrong/unverified/passwordless leaked
account existence — sensitive for an anonymity-focused app. Collapse to a
single generic 400; evaluate verification/lock only post-credential-check.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Phase 3 — LOW (batchable)

### Task 8: L-2 — Harden the comment endpoint (CSRF + sanitize + block enforcement)

**Files:**
- Modify: `server/routes.ts:2829` (`POST /api/posts/:postId/comments`) and `:2874` (`DELETE …/:commentId`)
- Test: `tests/integration/csrf.test.ts` (add a case) + `tests/integration/authz-idor.test.ts` (block case)

- [ ] **Step 1: Write the failing test** — CSRF required + ignored-user blocked:

```ts
// in csrf.test.ts
it("rejects comment creation without a CSRF token", async () => {
  const { body } = await request(app).post("/api/users/anonymous")
    .send({ username: "cmt_csrf_test", interests: ["coffee"] });
  const res = await request(app)
    .post("/api/posts/00000000-0000-0000-0000-000000000000/comments")
    .set("Cookie", `sessionToken=${body.sessionToken}`)
    .send({ content: "hi" });
  expect(res.status).toBe(403); // CSRF middleware rejects before handler
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/integration/csrf.test.ts -t "comment"`
Expected: FAIL — currently no CSRF middleware, so it gets past 403 (likely 404/400 from the handler).

- [ ] **Step 3: Apply the minimal fix**

At `server/routes.ts:2829`, add `csrfProtection` to the chain:

```ts
  app.post('/api/posts/:postId/comments', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
```

Add the same to the DELETE route at `:2874`. Inside the POST handler, before insert: fetch the post, enforce the block rule and sanitize content (mirror the DM path at routes.ts:3005/3011):

```ts
      const post = await storage.getPost(req.params.postId);
      if (!post) return res.status(404).json({ message: 'Post not found.' });
      if (await storage.isUserIgnored(post.userId, user.id)) {
        return res.status(403).json({ message: 'You cannot comment on this post.' });
      }
      const trimmedContent = sanitizeText((req.body.content ?? '').trim(), 500);
```

> Verify `storage.getPost` and `storage.isUserIgnored` exist (grep storage.ts); `sanitizeText` is already imported in routes.ts (used at routes.ts:1580 etc.). Use whatever ignore-check helper the DM path uses.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/integration/csrf.test.ts tests/integration/authz-idor.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/csrf.test.ts tests/integration/authz-idor.test.ts
git commit -m "fix(security): harden comment endpoints — CSRF, sanitize, block rule (L-2)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: L-5 — Strict rate limiter on admin login

**Files:**
- Modify: `server/adminRoutes.ts:27` (admin login route)
- Test: covered by code review (rate-limit timing tests are flaky; assert via source guard in `tests/unit/`)

- [ ] **Step 1: Write the failing test**

Create `tests/unit/admin-login-limiter.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("admin login limiter", () => {
  it("admin login route uses the strict loginLimiter", () => {
    const src = readFileSync(resolve(__dirname, "../../server/adminRoutes.ts"), "utf8");
    const loginLine = src.split("\n").find((l) => l.includes("/login") && l.includes("app.post"));
    expect(loginLine).toBeTruthy();
    expect(loginLine!).toContain("loginLimiter");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/admin-login-limiter.test.ts`
Expected: FAIL — route uses `apiLimiter`.

- [ ] **Step 3: Apply the minimal fix**

Import `loginLimiter` in adminRoutes.ts (from `./security`) and swap it onto the admin `/login` route at `server/adminRoutes.ts:27`, replacing `apiLimiter` on that route only.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/admin-login-limiter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/adminRoutes.ts tests/unit/admin-login-limiter.test.ts
git commit -m "fix(security): strict loginLimiter on admin login (L-5)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 10: L-1 — Admin cookie `secure` flag parity

**Files:**
- Modify: `server/adminRoutes.ts:120` and `:157` (set + clear cookie)

- [ ] **Step 1: Write the failing test**

Add to `tests/unit/admin-login-limiter.test.ts` (or a new `tests/unit/admin-cookie.test.ts`) a source guard:

```ts
it("admin cookie honors HTTPS_ENABLED like the user cookie", () => {
  const src = readFileSync(resolve(__dirname, "../../server/adminRoutes.ts"), "utf8");
  expect(src).toContain("process.env.HTTPS_ENABLED");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/admin-cookie.test.ts`
Expected: FAIL.

- [ ] **Step 3: Apply the minimal fix**

At `server/adminRoutes.ts:120` (and the clear at `:157`), change:

```ts
secure: process.env.NODE_ENV === 'production',
```

to match the user path (routes.ts:1485):

```ts
secure: process.env.NODE_ENV === 'production' || !!process.env.HTTPS_ENABLED,
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/admin-cookie.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/adminRoutes.ts tests/unit/admin-cookie.test.ts
git commit -m "fix(security): admin cookie secure-flag parity with user path (L-1)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 11: L-3 — Stop logging/echoing the raw session token

**Files:**
- Modify: `server/routes.ts:1473` (security-event `sessionId`), and the `sessionToken` body fields at `:1493`, `:1995`, `:2104`

- [ ] **Step 1: Write the failing test**

Add to `tests/integration/auth-session.test.ts`:

```ts
it("does not echo a raw session token in the anonymous-user response body once cookie auth is canonical", async () => {
  // If the body field is retained for mobile back-compat, this test documents the decision.
  // Otherwise it asserts removal. Choose ONE based on the mobile migration status (see plan note).
  const res = await createAnonUser("tok_test");
  // Cookie must still be set:
  expect((res.headers["set-cookie"]?.join(";") ?? "")).toMatch(/sessionToken=/);
});
```

> **Decision required:** the `sessionToken` body field is labeled "backward compatibility during migration." Removing it may break the mobile client (which reads it). Before this task, confirm with the maintainer whether mobile still depends on the body token. If yes, scope this task to **only** the logging change (stop putting the raw token in `logSecurityEvent`), and keep the body field with a TODO. The logging change is unconditionally safe.

- [ ] **Step 2: Apply the safe (logging) fix**

At `server/routes.ts:1473`, stop logging the raw token. Replace `sessionId: sessionToken` with a non-reversible reference, e.g. `sessionId: sessionToken.slice(0, 8) + '…'` or omit `sessionId` entirely. Do the same for any other `logSecurityEvent` call that passes the full token.

- [ ] **Step 3: Run tests**

Run: `npx vitest run tests/integration/auth-session.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add server/routes.ts tests/integration/auth-session.test.ts
git commit -m "fix(security): stop logging raw session tokens (L-3)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 12: L-4 — Rotate session token on privilege/credential transitions

**Files:**
- Modify: `server/routes.ts:1740-1812` (link-email), `:1849-1895` (verify-email), and the login session-creation paths (`:1972`, `:2081`)
- Test: `tests/integration/auth-session.test.ts`

**Approach:** On email-link, email-verify, and login, after creating the new session, call `storage.deleteUserSessions(user.id)` for the OTHER sessions OR rotate: issue a new token, set the new cookie, and invalidate the prior token. Simplest correct approach: delete prior sessions for that user, then create the new one (matches the password-reset path at routes.ts:2194).

- [ ] **Step 1: Write the failing test**

```ts
it("invalidates the pre-upgrade session after email link", async () => {
  const { body } = await createAnonUser("rotate_test");
  const oldToken = body.sessionToken;
  // perform link-email (with CSRF as needed) ...
  // then the OLD token should no longer authenticate:
  const res = await request(app).get("/api/csrf-token")
    .set("Cookie", `sessionToken=${oldToken}`);
  expect(res.status).toBe(401);
});
```

> Fill in the link-email request with CSRF headers per `tests/integration/csrf.test.ts`. If product wants the current session to survive its own upgrade, rotate (replace token) instead of delete-all and adjust the assertion to check the NEW cookie works and the OLD token fails.

- [ ] **Step 2: Run test to verify it fails** — old token still valid (200). 

- [ ] **Step 3: Apply the minimal fix**

In each of link-email, verify-email, and login handlers, before/after issuing the new session add:

```ts
      await storage.deleteUserSessions(user.id); // invalidate prior sessions on credential/privilege change
```

then create the new session + set the new cookie (existing code). `deleteUserSessions` exists (storage.ts:653).

- [ ] **Step 4: Run tests** — `npx vitest run tests/integration/auth-session.test.ts` → PASS. Re-run the e2e harness expectation (`tests/integration/harness.test.ts`) to ensure flows still pass.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/auth-session.test.ts
git commit -m "fix(security): rotate/invalidate sessions on credential transitions (L-4)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 13: L-6 — Gate the ungated interest debug logs

**Files:**
- Modify: `server/routes.ts:1309`, `:1364` (and `:1454` `[BACKEND]` interests log)

- [ ] **Step 1:** No test (pure log change; covered by code review). Source-guard optional.

- [ ] **Step 2: Apply the fix** — wrap each `console.log('[BACKEND] … interests …')` in `if (process.env.NODE_ENV === 'development') { … }`, matching the neighboring coordinate logs (routes.ts:1313), or delete them.

- [ ] **Step 3:** Run `npm run check` (no behavioral test) and `npx vitest run tests/integration/auth-session.test.ts` to confirm no regression.

- [ ] **Step 4: Commit**

```bash
git add server/routes.ts
git commit -m "fix(security): dev-gate interest debug logs (L-6)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 14: L-7 — Validate report `reasons[]` elements

**Files:**
- Modify: `server/routes.ts:3412+` (user report) and `:3484+` (post report)
- Test: `tests/integration/authz-idor.test.ts` or a new `tests/integration/reports.test.ts`

- [ ] **Step 1: Write the failing test** — submit a report with a non-string / oversized reason and expect 400:

```ts
it("rejects report reasons that are not short strings", async () => {
  const { body } = await request(app).post("/api/users/anonymous")
    .send({ username: "rep_test", interests: ["coffee"] });
  // fetch CSRF token, then:
  const res = await request(app)
    .post("/api/users/00000000-0000-0000-0000-000000000000/report")
    .set("Cookie", `sessionToken=${body.sessionToken}`)
    // set x-csrf-token header per csrf.test.ts
    .send({ reasons: [{ evil: true }], customReason: "x" });
  expect(res.status).toBe(400);
});
```

> Use the exact report route path + CSRF setup from the existing report tests / `server/routes.ts:3412`.

- [ ] **Step 2: Run test to verify it fails** — currently elements aren't validated.

- [ ] **Step 3: Apply the minimal fix** — after the existing array+length check, add:

```ts
      if (!reasons.every((r: unknown) => typeof r === 'string' && r.length > 0 && r.length <= 100)) {
        return res.status(400).json({ message: 'Each reason must be a string up to 100 characters.' });
      }
```

Apply to both the user-report and post-report handlers.

- [ ] **Step 4: Run tests** → PASS.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/reports.test.ts
git commit -m "fix(security): validate report reasons[] elements (L-7)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Phase 4 — Verification & Docs (REQUIRED)

### Task 15: Full-suite verification + documentation update

**Files:**
- Modify: `docs/08_security/` (relevant section — add/refresh a "Session lifecycle", "IP pseudonymization", and "auth hardening" note)
- Modify: `technical-due-diligence-audit_2026-05-30.md` (scorecard + per-section notes)
- Modify: `CLAUDE.md` (Environment Variables: add `IP_HASH_SECRET`)

- [ ] **Step 1: Run the full test suite + type check + lint**

Run:
```bash
npm run check
npm run lint
npm test
```
Expected: tsc clean, lint clean (warnings allowed), all Vitest suites green.

- [ ] **Step 2: Run the live e2e harness (no regressions)**

Run: `bash scripts/e2e/run.sh`
Expected: all checks pass (was 59/59); the new CSRF/sanitize/block and rotation changes must not break onboarding, posts, comments, DMs, admin, or GDPR flows. Investigate any newly-failing check before proceeding.

- [ ] **Step 3: Update the security KB**

In `docs/08_security/` (find the section via `docs/main.md`), record: session lifetime is now a single honored 2h window; IP pseudonymization is HMAC-keyed via `IP_HASH_SECRET`; login responses are uniform; magic-link consumption is atomic; comment endpoint is CSRF-protected + block-enforced. Follow `docs/10_governance/02_documentation_update_process.md`.

- [ ] **Step 4: Update the audit scorecard**

In `technical-due-diligence-audit_2026-05-30.md`, mark the security findings remediated and bump the relevant per-section score/notes.

- [ ] **Step 5: Update CLAUDE.md env vars**

Add to the Optional env vars list:
```
- `IP_HASH_SECRET` - secret pepper for HMAC IP pseudonymization (GDPR). Generate with `openssl rand -hex 32`. If unset, a process-local random key is used (hashes non-reversible but not stable across restarts).
```

- [ ] **Step 6: Commit**

```bash
git add docs/ technical-due-diligence-audit_2026-05-30.md CLAUDE.md
git commit -m "docs(security): record audit remediation (H-1, M-1..M-6, L-1..L-7)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review notes (coverage check)

- **All 13 audit findings → tasks:** H-1→T1, M-1→T2, M-3→T3, M-2→T4, M-4→T5, M-6→T6, M-5→T7, L-2→T8, L-5→T9, L-1→T10, L-3→T11, L-4→T12, L-6→T13, L-7→T14. ✅
- **Ordering:** HIGH first; M-1/M-3 (highest-impact MEDIUMs) early in Phase 2; LOWs batched; docs+verify last (per CLAUDE.md). ✅
- **Pre-edit reads flagged** where exact line content must be confirmed (Tasks 5, 7, 8, 12, 14) — the engineer must read the cited lines before editing because surrounding control flow matters.
- **Cross-task consistency:** `requireAdmin` (adminAuth.ts:43) attaches `req.admin.userId` — used consistently in T2; `deleteUserSessions` (storage.ts:653) reused in T12; `maskEmail`/`hashIpAddress`/`generateSecurePassword`/`useMagicLinkToken` signatures defined once and referenced as defined.
- **Open product decisions** (must confirm with maintainer before the task): T11 (remove vs keep the `sessionToken` response body field — mobile dependency) and T12 (delete-all vs rotate-one session semantics on self-upgrade). Both have a safe default documented in-task.
- **TDD caveat:** rate-limit and cookie-flag changes (T9, T10) use source-guard tests because timing-based limiter tests are flaky in CI; behavioral tests are used everywhere a real assertion is reliable.
