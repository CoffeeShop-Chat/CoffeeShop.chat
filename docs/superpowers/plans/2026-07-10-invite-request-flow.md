# Invite Request Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public "Request an invitation" form + admin review queue; approving a request mints an invite code and auto-emails it to the requester.

**Architecture:** New `invite_requests` table (Drizzle, `shared/schema.ts`) + a `server/inviteRequests.ts` module (create/list/approve/deny/delete, the only place that knows the table) + one public endpoint (`POST /api/invite/request`, rate-limited, anti-enumeration) + four admin endpoints + a new email template + two small UI additions (web invite step, admin tab).

**Tech Stack:** Express 4, Drizzle ORM (node-postgres in dev/test), Zod, Resend, Vitest + supertest, React + shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-07-10-invite-request-flow-design.md`

## Global Constraints

- Tests need the `geowhisper_test` DB. After the Task 1 schema change, run `bash scripts/setup-test-db.sh` once — every later task's tests assume the table exists.
- Public endpoint anti-enumeration: `POST /api/invite/request` returns the **identical** `200 { message: "Thanks — if your request is approved you'll receive an invitation by email." }` whether or not a row was written. No email is ever sent at submission time.
- Requester emails are PII: **never** log a raw email — use `maskEmail` (`server/emailService.ts`) in any log line.
- Statuses are exactly `'pending' | 'approved' | 'denied'`. Code label on approval-minted codes is exactly `invite-request` (no PII in labels).
- API error shape everywhere: `res.status(4xx).json({ message: '...' })`.
- Run `npm run check` (tsc) and `npm run lint` before each commit; run targeted tests with `npx vitest run <file>`.
- Commit after every task (small, task-scoped commits).

---

### Task 1: `invite_requests` table + `requestInviteSchema` (shared/schema.ts)

**Files:**
- Modify: `shared/schema.ts` (table after the existing `inviteCodes` block ~line 44; Zod schema near `sendFriendRequestSchema` ~line 154)
- Test: `tests/unit/requestInviteSchema.test.ts`

**Interfaces:**
- Produces: `inviteRequests` pgTable, `InviteRequest` type, `requestInviteSchema` Zod object `{ email: string (trimmed, lowercased, valid, ≤255), message?: string (≤500), ageAttested: literal true }`. Later tasks import all three from `@shared/schema`.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/requestInviteSchema.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { requestInviteSchema } from "@shared/schema";

describe("requestInviteSchema", () => {
  it("accepts a valid request and normalizes the email", () => {
    const r = requestInviteSchema.parse({ email: "  Person@Example.COM ", message: "hi", ageAttested: true });
    expect(r.email).toBe("person@example.com");
  });
  it("accepts a missing message", () => {
    expect(requestInviteSchema.safeParse({ email: "a@b.co", ageAttested: true }).success).toBe(true);
  });
  it("rejects a bad email", () => {
    expect(requestInviteSchema.safeParse({ email: "not-an-email", ageAttested: true }).success).toBe(false);
  });
  it("rejects ageAttested false or missing", () => {
    expect(requestInviteSchema.safeParse({ email: "a@b.co", ageAttested: false }).success).toBe(false);
    expect(requestInviteSchema.safeParse({ email: "a@b.co" }).success).toBe(false);
  });
  it("rejects a message over 500 chars", () => {
    expect(requestInviteSchema.safeParse({ email: "a@b.co", message: "x".repeat(501), ageAttested: true }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/requestInviteSchema.test.ts`
Expected: FAIL — `requestInviteSchema` is not exported.

- [ ] **Step 3: Add the table and schema**

In `shared/schema.ts`, directly after the `export type InviteCode = ...` line:

```ts
export const inviteRequests = pgTable("invite_requests", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email", { length: 255 }).notNull().unique(), // stored lowercased/trimmed
  message: text("message"),                                    // requester note, sanitized, ≤500 chars
  status: varchar("status", { length: 16 }).notNull().default("pending"), // 'pending' | 'approved' | 'denied'
  inviteCodeId: uuid("invite_code_id").references(() => inviteCodes.id, { onDelete: "set null" }),
  emailSent: boolean("email_sent").notNull().default(false),   // approval email actually went out
  createdAt: timestamp("created_at").notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at"),
});

export type InviteRequest = typeof inviteRequests.$inferSelect;
```

Near the other request Zod schemas (e.g. next to `sendFriendRequestSchema`):

```ts
export const requestInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  message: z.string().max(500).optional(),
  ageAttested: z.literal(true),
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/requestInviteSchema.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Push schema to dev and test DBs**

Run: `npm run db:push` — the table is new + empty, so creating it (incl. the email unique) is prompt-free. Ignore the known phantom re-emits of `user_ratings_*_uq` / `bean_tx_idem_uq` / `trivia_questions.tags` (see CLAUDE.md gotcha).
Then: `bash scripts/setup-test-db.sh`
Expected: both complete; `geowhisper_test` now has `invite_requests`.

- [ ] **Step 6: Commit**

```bash
git add shared/schema.ts tests/unit/requestInviteSchema.test.ts
git commit -m "feat(invites): invite_requests table + requestInviteSchema"
```

---

### Task 2: `server/inviteRequests.ts` module

**Files:**
- Create: `server/inviteRequests.ts`
- Test: `tests/integration/inviteRequests.test.ts`

**Interfaces:**
- Consumes: `inviteRequests`, `inviteCodes` from `@shared/schema`; `generateCode`, `formatCode`, `isCodeValid` from `./inviteCodes`; `sanitizeText` from `./security`; `db` from `./db`.
- Produces (all exported from `server/inviteRequests.ts`):
  - `type InviteRequestStatus = "pending" | "approved" | "denied"`
  - `createInviteRequest(email: string, message?: string): Promise<"created" | "duplicate">`
  - `listInviteRequests(status: InviteRequestStatus): Promise<Array<{ id: string; email: string; message: string | null; status: string; emailSent: boolean; createdAt: Date; reviewedAt: Date | null; code: string | null }>>` (code in `XXXX-XXXX` display form)
  - `approveInviteRequest(id: string): Promise<{ outcome: "approved"; email: string; code: string } | { outcome: "not_found" } | { outcome: "conflict" }>` (code normalized, no hyphen)
  - `denyInviteRequest(id: string): Promise<"denied" | "not_found" | "conflict">`
  - `deleteInviteRequest(id: string): Promise<boolean>`
  - `markInviteEmailSent(id: string): Promise<void>`

Note: the spec references `mintCodes(1, label)`, but `mintCodes` uses the module-level `db` and can't join a transaction. Approval therefore inserts the code row directly (via `generateCode()`) inside its transaction — same semantics, atomic.

- [ ] **Step 1: Write the failing tests**

Create `tests/integration/inviteRequests.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { inviteRequests } from "@shared/schema";
import { isCodeValid } from "../../server/inviteCodes";
import {
  createInviteRequest, listInviteRequests, approveInviteRequest,
  denyInviteRequest, deleteInviteRequest, markInviteEmailSent,
} from "../../server/inviteRequests";

beforeEach(async () => { await resetDb(); });

describe("createInviteRequest", () => {
  it("writes a pending row with normalized email", async () => {
    expect(await createInviteRequest("  Person@Example.COM ", "hello")).toBe("created");
    const [row] = await db.select().from(inviteRequests);
    expect(row.email).toBe("person@example.com");
    expect(row.status).toBe("pending");
    expect(row.message).toBe("hello");
  });
  it("duplicate email is a no-op regardless of status", async () => {
    await createInviteRequest("a@b.co");
    expect(await createInviteRequest("a@b.co", "again")).toBe("duplicate");
    expect((await db.select().from(inviteRequests)).length).toBe(1);
  });
  it("sanitizes the message (bidi controls stripped)", async () => {
    await createInviteRequest("a@b.co", "hi‮there");
    const [row] = await db.select().from(inviteRequests);
    expect(row.message).toBe("hithere");
  });
});

describe("approveInviteRequest", () => {
  it("mints a claimable code, links it, sets status", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    const result = await approveInviteRequest(id);
    if (result.outcome !== "approved") throw new Error("expected approved");
    expect(result.email).toBe("a@b.co");
    expect(await isCodeValid(result.code)).toBe(true);
    const [row] = await db.select().from(inviteRequests);
    expect(row.status).toBe("approved");
    expect(row.inviteCodeId).toBeTruthy();
    expect(row.reviewedAt).toBeTruthy();
    expect(row.emailSent).toBe(false);
  });
  it("second approve -> conflict; unknown id -> not_found", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    await approveInviteRequest(id);
    expect((await approveInviteRequest(id)).outcome).toBe("conflict");
    expect((await approveInviteRequest("00000000-0000-0000-0000-000000000000")).outcome).toBe("not_found");
  });
});

describe("deny / delete / markEmailSent / list", () => {
  it("deny sets status + reviewedAt; deny again -> conflict", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    expect(await denyInviteRequest(id)).toBe("denied");
    expect(await denyInviteRequest(id)).toBe("conflict");
    expect(await denyInviteRequest("00000000-0000-0000-0000-000000000000")).toBe("not_found");
  });
  it("delete frees the email for re-application", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    expect(await deleteInviteRequest(id)).toBe(true);
    expect(await deleteInviteRequest(id)).toBe(false);
    expect(await createInviteRequest("a@b.co")).toBe("created");
  });
  it("markInviteEmailSent flips the flag; list joins the display code", async () => {
    await createInviteRequest("a@b.co");
    const [{ id }] = await db.select().from(inviteRequests);
    const result = await approveInviteRequest(id);
    if (result.outcome !== "approved") throw new Error("expected approved");
    await markInviteEmailSent(id);
    const approved = await listInviteRequests("approved");
    expect(approved.length).toBe(1);
    expect(approved[0].emailSent).toBe(true);
    expect(approved[0].code).toBe(`${result.code.slice(0, 4)}-${result.code.slice(4)}`);
    expect(await listInviteRequests("pending")).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/integration/inviteRequests.test.ts`
Expected: FAIL — cannot resolve `../../server/inviteRequests`.

- [ ] **Step 3: Implement the module**

Create `server/inviteRequests.ts`:

```ts
import { and, desc, eq } from "drizzle-orm";
import { db } from "./db";
import { inviteRequests, inviteCodes } from "../shared/schema";
import { generateCode, formatCode } from "./inviteCodes";
import { sanitizeText } from "./security";

export type InviteRequestStatus = "pending" | "approved" | "denied";

/** Insert a pending request; duplicate email (any status) is a silent no-op. */
export async function createInviteRequest(email: string, message?: string): Promise<"created" | "duplicate"> {
  const inserted = await db
    .insert(inviteRequests)
    .values({
      email: email.trim().toLowerCase(),
      message: message ? sanitizeText(message, 500) || null : null,
    })
    .onConflictDoNothing({ target: inviteRequests.email })
    .returning({ id: inviteRequests.id });
  return inserted.length > 0 ? "created" : "duplicate";
}

/** Queue view for the admin panel; code in XXXX-XXXX display form where minted. */
export async function listInviteRequests(status: InviteRequestStatus) {
  const rows = await db
    .select({
      id: inviteRequests.id,
      email: inviteRequests.email,
      message: inviteRequests.message,
      status: inviteRequests.status,
      emailSent: inviteRequests.emailSent,
      createdAt: inviteRequests.createdAt,
      reviewedAt: inviteRequests.reviewedAt,
      code: inviteCodes.code,
    })
    .from(inviteRequests)
    .leftJoin(inviteCodes, eq(inviteCodes.id, inviteRequests.inviteCodeId))
    .where(eq(inviteRequests.status, status))
    .orderBy(desc(inviteRequests.createdAt));
  return rows.map((r) => ({ ...r, code: r.code ? formatCode(r.code) : null }));
}

/**
 * Approve a pending request: mint + link a single-use code atomically.
 * The approval email is the CALLER's job (fail-soft, after commit) — see markInviteEmailSent.
 */
export async function approveInviteRequest(
  id: string,
): Promise<{ outcome: "approved"; email: string; code: string } | { outcome: "not_found" } | { outcome: "conflict" }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(inviteRequests).where(eq(inviteRequests.id, id)).for("update");
    if (!row) return { outcome: "not_found" as const };
    if (row.status !== "pending") return { outcome: "conflict" as const };
    // mintCodes() can't join a tx (module-level db), so insert directly — same semantics.
    const code = generateCode();
    const [codeRow] = await tx.insert(inviteCodes).values({ code, label: "invite-request" }).returning({ id: inviteCodes.id });
    await tx
      .update(inviteRequests)
      .set({ status: "approved", inviteCodeId: codeRow.id, reviewedAt: new Date() })
      .where(eq(inviteRequests.id, id));
    return { outcome: "approved" as const, email: row.email, code };
  });
}

export async function denyInviteRequest(id: string): Promise<"denied" | "not_found" | "conflict"> {
  const updated = await db
    .update(inviteRequests)
    .set({ status: "denied", reviewedAt: new Date() })
    .where(and(eq(inviteRequests.id, id), eq(inviteRequests.status, "pending")))
    .returning({ id: inviteRequests.id });
  if (updated.length > 0) return "denied";
  const [exists] = await db.select({ id: inviteRequests.id }).from(inviteRequests).where(eq(inviteRequests.id, id)).limit(1);
  return exists ? "conflict" : "not_found";
}

/** Erase the row (GDPR / allow re-application). Does NOT revoke an already-minted code. */
export async function deleteInviteRequest(id: string): Promise<boolean> {
  const deleted = await db.delete(inviteRequests).where(eq(inviteRequests.id, id)).returning({ id: inviteRequests.id });
  return deleted.length > 0;
}

export async function markInviteEmailSent(id: string): Promise<void> {
  await db.update(inviteRequests).set({ emailSent: true }).where(eq(inviteRequests.id, id));
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/integration/inviteRequests.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add server/inviteRequests.ts tests/integration/inviteRequests.test.ts
git commit -m "feat(invites): inviteRequests module (create/list/approve/deny/delete)"
```

---

### Task 3: Public endpoint `POST /api/invite/request` + rate limiter

**Files:**
- Modify: `server/security.ts` (new limiter after `inviteValidateLimiter`, ~line 121)
- Modify: `server/routes.ts` (new route directly after `POST /api/invite/validate`, ~line 3981; add imports)
- Test: `tests/integration/inviteRequestEndpoint.test.ts`

**Interfaces:**
- Consumes: `createInviteRequest` (Task 2), `requestInviteSchema` (Task 1).
- Produces: `inviteRequestLimiter` export in `server/security.ts`; the public HTTP endpoint.

- [ ] **Step 1: Write the failing tests**

Create `tests/integration/inviteRequestEndpoint.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { inviteRequests } from "@shared/schema";
import { inviteRequestLimiter } from "../../server/security";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  // In-memory limiter state survives resetDb; clear the loopback keys (same pattern as inviteGate.test.ts).
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) {
    await (inviteRequestLimiter as any).resetKey(ip);
  }
});

const GENERIC = "Thanks — if your request is approved you'll receive an invitation by email.";
const submit = (body: any) => request(app).post("/api/invite/request").send(body);

describe("POST /api/invite/request", () => {
  it("valid request -> generic 200 + pending row", async () => {
    const r = await submit({ email: "Person@Example.com", message: "hi", ageAttested: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: GENERIC });
    const rows = await db.select().from(inviteRequests);
    expect(rows.length).toBe(1);
    expect(rows[0].email).toBe("person@example.com");
  });
  it("duplicate email -> IDENTICAL generic 200, no second row (anti-enumeration)", async () => {
    await submit({ email: "a@b.co", ageAttested: true });
    const r = await submit({ email: "a@b.co", ageAttested: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: GENERIC });
    expect((await db.select().from(inviteRequests)).length).toBe(1);
  });
  it("bad email / missing attestation / long message -> 400, nothing written", async () => {
    expect((await submit({ email: "nope", ageAttested: true })).status).toBe(400);
    expect((await submit({ email: "a@b.co" })).status).toBe(400);
    expect((await submit({ email: "a@b.co", ageAttested: false })).status).toBe(400);
    expect((await submit({ email: "a@b.co", message: "x".repeat(501), ageAttested: true })).status).toBe(400);
    expect((await db.select().from(inviteRequests)).length).toBe(0);
  });
  it("4th request in the window -> 429", async () => {
    for (let i = 1; i <= 3; i++) {
      expect((await submit({ email: `u${i}@b.co`, ageAttested: true })).status).toBe(200);
    }
    expect((await submit({ email: "u4@b.co", ageAttested: true })).status).toBe(429);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/integration/inviteRequestEndpoint.test.ts`
Expected: FAIL — `inviteRequestLimiter` not exported / route 404.

- [ ] **Step 3: Implement limiter + route**

In `server/security.ts`, after `inviteValidateLimiter`:

```ts
// Rate limiter for public invite requests (unauthenticated, writes a row — keep tight)
export const inviteRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again later." },
});
```

In `server/routes.ts`, directly after the `POST /api/invite/validate` handler:

```ts
  // Self-serve invite request. Anti-enumeration: identical generic 200 whether or
  // not a row was written (duplicate email = silent no-op). No email is sent here —
  // only operator approval triggers one, so this can't spam third parties.
  app.post('/api/invite/request', inviteRequestLimiter, async (req, res) => {
    try {
      const parsed = requestInviteSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: 'A valid email and 18+ confirmation are required' });
      }
      await createInviteRequest(parsed.data.email, parsed.data.message);
      res.json({ message: "Thanks — if your request is approved you'll receive an invitation by email." });
    } catch (error) {
      console.error('Invite request error:', error); // no email in this log line (PII)
      res.status(500).json({ message: 'Failed to submit request' });
    }
  });
```

Add to the existing imports in `routes.ts`: `inviteRequestLimiter` (from `./security`), `createInviteRequest` (from `./inviteRequests`), `requestInviteSchema` (from the existing `@shared/schema` import).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/integration/inviteRequestEndpoint.test.ts`
Expected: PASS (4 tests). Also run `npx vitest run tests/integration/inviteGate.test.ts` — still PASS (no regression).

- [ ] **Step 5: Commit**

```bash
git add server/security.ts server/routes.ts tests/integration/inviteRequestEndpoint.test.ts
git commit -m "feat(invites): public POST /api/invite/request (rate-limited, anti-enumeration)"
```

---

### Task 4: `sendInviteCodeEmail` template

**Files:**
- Modify: `server/emailService.ts` (new function after `sendWelcomeEmail`)
- Test: `tests/unit/sendInviteCodeEmail.test.ts`

**Interfaces:**
- Consumes: module-internal `isEmailConfigured`, `getResendClient`, `FROM_EMAIL`, `APP_URL`, `maskEmail`.
- Produces: `sendInviteCodeEmail(to: string, code: string): Promise<boolean>` — `code` is the normalized 8-char form; the function displays it hyphenated. Returns `false` (never throws) when unconfigured or on send failure.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/sendInviteCodeEmail.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { sendInviteCodeEmail } from "../../server/emailService";

describe("sendInviteCodeEmail", () => {
  it("returns false (does not throw) when email is not configured", async () => {
    // Test env has no RESEND_API_KEY -> fail-soft path.
    expect(await sendInviteCodeEmail("someone@example.com", "ABCD2345")).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/sendInviteCodeEmail.test.ts`
Expected: FAIL — `sendInviteCodeEmail` is not exported.

- [ ] **Step 3: Implement the template**

In `server/emailService.ts`, after `sendWelcomeEmail` (match its structure exactly — same Resend call/error shape, same coffee-brown inline styles; note it logs `maskEmail(to)`, not the raw address):

```ts
export async function sendInviteCodeEmail(
  to: string,
  code: string
): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.error('❌ Cannot send invite code email: Resend not configured');
    return false;
  }

  const displayCode = `${code.slice(0, 4)}-${code.slice(4)}`;

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Coffee Shop invitation</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f5f3ef;">
  <div style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); border-radius: 16px; padding: 40px 30px; margin: 20px 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <h1 style="color: #fff; margin-top: 0; font-size: 32px; font-weight: 600;">You're invited! ☕</h1>

    <div style="background-color: #fff; border-radius: 12px; padding: 30px; margin: 20px 0;">
      <p style="font-size: 16px; margin: 0 0 20px 0;">Your request to join Coffee Shop has been approved. Here is your personal invitation code:</p>

      <div style="background-color: #f8f5ef; border-left: 4px solid #8B4513; padding: 20px; margin: 25px 0; border-radius: 6px; text-align: center;">
        <span style="font-family: 'SF Mono', Menlo, Consolas, monospace; font-size: 28px; letter-spacing: 4px; font-weight: 700; color: #6B3410;">${displayCode}</span>
      </div>

      <p style="font-size: 16px; margin: 0 0 20px 0;">Enter it on the invite screen to create your account. The code is single-use and personal to you — please don't share it.</p>

      <p style="font-size: 14px; color: #777; margin: 0;">Reminder: Coffee Shop is for adults (18+) only.</p>
    </div>

    <p style="color: rgba(255,255,255,0.9); font-size: 14px; margin: 20px 0 0 0;">Get started: <a href="${APP_URL}" style="color: #fff;">${APP_URL}</a></p>
  </div>
</body>
</html>
  `;

  const textContent = `
You're invited to Coffee Shop!

Your request has been approved. Your personal invitation code:

    ${displayCode}

Enter it on the invite screen to create your account. The code is single-use
and personal to you — please don't share it.

Reminder: Coffee Shop is for adults (18+) only.

Get started: ${APP_URL}

This email was sent by Coffee Shop.
  `;

  try {
    const client = getResendClient();
    const { data, error } = await client.emails.send({
      from: `Coffee Shop <${FROM_EMAIL}>`,
      to,
      subject: 'Your Coffee Shop invitation ☕',
      html: htmlContent,
      text: textContent,
    });

    if (error) {
      console.error(`❌ Error sending invite code email to ${maskEmail(to)}:`, error);
      return false;
    }

    console.log(`✅ Invite code email sent to ${maskEmail(to)}. Message ID: ${data?.id}`);
    return true;
  } catch (error) {
    console.error(`❌ Error sending invite code email to ${maskEmail(to)}:`, error);
    return false;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/sendInviteCodeEmail.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/emailService.ts tests/unit/sendInviteCodeEmail.test.ts
git commit -m "feat(invites): sendInviteCodeEmail template (masked logging, fail-soft)"
```

---

### Task 5: Admin endpoints (list / approve / deny / delete)

**Files:**
- Modify: `server/adminRoutes.ts` (four endpoints after the `DELETE /api/admin/users/:id/pro` block, ~line 710; add imports)
- Test: `tests/integration/adminInviteRequests.test.ts`

**Interfaces:**
- Consumes: Task 2 module functions; `sendInviteCodeEmail`, `isEmailConfigured` (Task 4 / existing); `formatCode` from `./inviteCodes`; existing middleware `requireAdmin`, `csrfProtection`, `apiLimiter`; test helpers `seedAdminSession` (`tests/helpers/admin.ts`) and `storage.generateCsrfToken`.
- Produces: the four `/api/admin/invite-requests*` endpoints. Approve responds `{ status: 'approved', code: 'XXXX-XXXX', emailSent: boolean }`.

- [ ] **Step 1: Write the failing tests**

Create `tests/integration/adminInviteRequests.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { storage } from "../../server/storage";
import { inviteRequests } from "@shared/schema";
import { createInviteRequest } from "../../server/inviteRequests";
import { isCodeValid, normalizeCode } from "../../server/inviteCodes";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });

let adminCookie: string;
let csrf: string;
beforeEach(async () => {
  await resetDb();
  const seeded = await seedAdminSession();
  adminCookie = seeded.adminCookie;
  csrf = await storage.generateCsrfToken(seeded.admin.userId);
});

async function seedPending(email = "a@b.co") {
  await createInviteRequest(email, "hi");
  const [row] = await db.select().from(inviteRequests);
  return row.id;
}

describe("authz", () => {
  it("rejects without an admin session", async () => {
    expect((await request(app).get("/api/admin/invite-requests")).status).toBe(401);
    expect((await request(app).post("/api/admin/invite-requests/x/approve")).status).toBe(401);
  });
});

describe("GET /api/admin/invite-requests", () => {
  it("defaults to pending; filters by status", async () => {
    await seedPending();
    const r = await request(app).get("/api/admin/invite-requests").set("Cookie", adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.length).toBe(1);
    expect(r.body[0].email).toBe("a@b.co");
    const approved = await request(app).get("/api/admin/invite-requests?status=approved").set("Cookie", adminCookie);
    expect(approved.body).toEqual([]);
  });
});

describe("POST /api/admin/invite-requests/:id/approve", () => {
  it("approves: mints a claimable code; emailSent false when unconfigured", async () => {
    const id = await seedPending();
    const r = await request(app)
      .post(`/api/admin/invite-requests/${id}/approve`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("approved");
    expect(r.body.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(r.body.emailSent).toBe(false); // no RESEND_API_KEY in tests -> manual delivery path
    expect(await isCodeValid(normalizeCode(r.body.code))).toBe(true);
  });
  it("approve twice -> 409; unknown/malformed id -> 404", async () => {
    const id = await seedPending();
    await request(app).post(`/api/admin/invite-requests/${id}/approve`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    const again = await request(app).post(`/api/admin/invite-requests/${id}/approve`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(again.status).toBe(409);
    const missing = await request(app)
      .post(`/api/admin/invite-requests/00000000-0000-0000-0000-000000000000/approve`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(missing.status).toBe(404);
    const malformed = await request(app)
      .post(`/api/admin/invite-requests/not-a-uuid/approve`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(malformed.status).toBe(404);
  });
});

describe("deny + delete", () => {
  it("deny sets status; deny again 409", async () => {
    const id = await seedPending();
    const r = await request(app).post(`/api/admin/invite-requests/${id}/deny`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(r.status).toBe(200);
    const again = await request(app).post(`/api/admin/invite-requests/${id}/deny`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(again.status).toBe(409);
  });
  it("delete erases and frees the email; unknown id 404", async () => {
    const id = await seedPending();
    const r = await request(app).delete(`/api/admin/invite-requests/${id}`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(r.status).toBe(200);
    expect(await createInviteRequest("a@b.co")).toBe("created");
    const again = await request(app).delete(`/api/admin/invite-requests/${id}`).set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(again.status).toBe(404);
  });
});

describe("end-to-end with the gate", () => {
  it("an approved request's code claims at signup when the gate is on", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    try {
      const id = await seedPending();
      const approve = await request(app)
        .post(`/api/admin/invite-requests/${id}/approve`)
        .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
      const signup = await request(app).post("/api/users/anonymous")
        .send({ username: "invited_user", interests: [], ageAttested: true, inviteCode: approve.body.code });
      expect(signup.status).toBe(200);
    } finally {
      delete process.env.INVITE_GATE_ENABLED;
    }
  });
});
```

Note: if the signup test hits the `createUserLimiter`, add the same `resetKey` loop used in `tests/integration/inviteGate.test.ts` to its `beforeEach`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/integration/adminInviteRequests.test.ts`
Expected: FAIL — admin routes return 404 (not registered).

- [ ] **Step 3: Implement the endpoints**

In `server/adminRoutes.ts`, after the Pro grant/revoke block. Add imports at the top: `listInviteRequests, approveInviteRequest, denyInviteRequest, deleteInviteRequest, markInviteEmailSent, type InviteRequestStatus` from `./inviteRequests`; `formatCode` from `./inviteCodes`; `sendInviteCodeEmail, isEmailConfigured` from `./emailService` (extend the existing import if one exists); `z` from `zod` if not already imported.

```ts
  const inviteRequestId = z.string().uuid();

  // Invite request review queue (closed beta).
  app.get('/api/admin/invite-requests', requireAdmin, apiLimiter, async (req, res) => {
    try {
      const raw = String(req.query.status ?? 'pending');
      const status: InviteRequestStatus =
        raw === 'approved' || raw === 'denied' ? raw : 'pending';
      res.json(await listInviteRequests(status));
    } catch (error) {
      console.error('List invite requests error:', error);
      res.status(500).json({ message: 'Failed to load invite requests' });
    }
  });

  app.post('/api/admin/invite-requests/:id/approve', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      if (!inviteRequestId.safeParse(req.params.id).success) return res.status(404).json({ message: 'Request not found' });
      const result = await approveInviteRequest(req.params.id);
      if (result.outcome === 'not_found') return res.status(404).json({ message: 'Request not found' });
      if (result.outcome === 'conflict') return res.status(409).json({ message: 'Request already reviewed' });
      // Email AFTER the committed approval — a send failure must not roll it back;
      // emailSent=false surfaces the manual-delivery path in the queue UI.
      let emailSent = false;
      if (isEmailConfigured()) {
        emailSent = await sendInviteCodeEmail(result.email, result.code);
        if (emailSent) await markInviteEmailSent(req.params.id);
      }
      res.json({ status: 'approved', code: formatCode(result.code), emailSent });
    } catch (error) {
      console.error('Approve invite request error:', error);
      res.status(500).json({ message: 'Failed to approve request' });
    }
  });

  app.post('/api/admin/invite-requests/:id/deny', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      if (!inviteRequestId.safeParse(req.params.id).success) return res.status(404).json({ message: 'Request not found' });
      const outcome = await denyInviteRequest(req.params.id);
      if (outcome === 'not_found') return res.status(404).json({ message: 'Request not found' });
      if (outcome === 'conflict') return res.status(409).json({ message: 'Request already reviewed' });
      res.json({ status: 'denied' });
    } catch (error) {
      console.error('Deny invite request error:', error);
      res.status(500).json({ message: 'Failed to deny request' });
    }
  });

  app.delete('/api/admin/invite-requests/:id', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      if (!inviteRequestId.safeParse(req.params.id).success) return res.status(404).json({ message: 'Request not found' });
      if (!(await deleteInviteRequest(req.params.id))) return res.status(404).json({ message: 'Request not found' });
      res.json({ status: 'deleted' });
    } catch (error) {
      console.error('Delete invite request error:', error);
      res.status(500).json({ message: 'Failed to delete request' });
    }
  });
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/integration/adminInviteRequests.test.ts`
Expected: PASS (7 tests). Then the full suite: `npm test` — no regressions.

- [ ] **Step 5: Commit**

```bash
git add server/adminRoutes.ts tests/integration/adminInviteRequests.test.ts
git commit -m "feat(invites): admin review queue endpoints (list/approve/deny/delete)"
```

---

### Task 6: Web request form on the invite step

**Files:**
- Modify: `client/src/components/onboarding/InviteStep.tsx`

**Interfaces:**
- Consumes: `POST /api/invite/request` (Task 3). No new props — the request form is internal state of `InviteStep`.

There is no client-side component test infrastructure in this repo; verification is `npm run check` + `npm run lint` + a manual walkthrough.

- [ ] **Step 1: Implement the form**

Replace the body of `client/src/components/onboarding/InviteStep.tsx` with (keeps the existing code-entry behavior; adds a toggleable request form below it):

```tsx
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowRight, Loader2 } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

export function InviteStep({ onValid }: { onValid: (code: string) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  // "Request an invitation" branch
  const [requesting, setRequesting] = useState(false);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [ageAttested, setAgeAttested] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestDone, setRequestDone] = useState(false);

  const submit = async () => {
    setError('');
    setChecking(true);
    try {
      const res = await fetch('/api/invite/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (data.valid) onValid(code.trim());
      else setError('That invite code is not valid. Check it and try again.');
    } catch {
      setError('Could not check the code. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  const submitRequest = async () => {
    setRequestError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/invite/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: email.trim(), message: message.trim() || undefined, ageAttested }),
      });
      if (res.ok) setRequestDone(true);
      else if (res.status === 429) setRequestError('Too many requests from your connection. Please try again later.');
      else setRequestError('Please enter a valid email address and confirm you are 18 or older.');
    } catch {
      setRequestError('Could not submit the request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex h-screen w-full max-w-md flex-col px-5 pb-8">
        <header className="flex items-center justify-between pt-5">
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">invite only</div>
          <ThemeToggle />
        </header>
        <div className="flex flex-1 flex-col justify-center gap-4">
          <h1 className="font-display text-2xl font-medium">You're invited</h1>
          <p className="text-sm text-muted-foreground">
            CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
          </p>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) submit(); }}
            placeholder="ABCD-1234"
            autoCapitalize="characters"
            className="text-center font-mono text-lg tracking-widest"
            data-testid="input-invite-code"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button onClick={submit} disabled={!code.trim() || checking} className="gap-2 rounded-md py-4 text-base">
            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Continue <ArrowRight className="h-4 w-4" /></>}
          </Button>

          {requestDone ? (
            <p className="mt-2 text-sm text-muted-foreground" data-testid="text-request-confirmation">
              Thanks — if your request is approved you'll receive an invitation by email.
            </p>
          ) : requesting ? (
            <div className="mt-2 flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
              <p className="text-sm font-medium">Request an invitation</p>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                data-testid="input-request-email"
              />
              <Textarea
                value={message}
                onChange={(e) => setMessage(e.target.value.slice(0, 500))}
                placeholder="How did you hear about us? (optional)"
                rows={2}
                data-testid="input-request-message"
              />
              <label className="flex items-start gap-2 text-sm text-muted-foreground">
                <Checkbox
                  checked={ageAttested}
                  onCheckedChange={(v) => setAgeAttested(v === true)}
                  data-testid="checkbox-request-age"
                />
                <span>I confirm I am 18 or older.</span>
              </label>
              {requestError && <p className="text-sm text-destructive">{requestError}</p>}
              <Button
                onClick={submitRequest}
                disabled={!email.trim() || !ageAttested || submitting}
                variant="secondary"
                className="rounded-md"
                data-testid="button-submit-request"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send request'}
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setRequesting(true)}
              className="mt-2 text-sm text-primary underline underline-offset-4"
              data-testid="button-show-request-form"
            >
              Don't have a code? Request an invitation
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Typecheck + lint**

Run: `npm run check && npm run lint`
Expected: both clean. (If `@/components/ui/textarea` or `checkbox` don't exist, they do in this repo — `client/src/components/ui/textarea.tsx` / `checkbox.tsx`; verify with `ls client/src/components/ui/ | grep -E 'textarea|checkbox'`.)

- [ ] **Step 3: Manual walkthrough**

Run: `INVITE_GATE_ENABLED=true npm run dev`, open `http://localhost:5000` in a fresh/incognito session.
Expected: invite step shows; "Don't have a code?" reveals the form; submitting a valid email + 18+ box shows the confirmation line; a bad email shows the inline error; the code-entry path still works end-to-end.

- [ ] **Step 4: Commit**

```bash
git add client/src/components/onboarding/InviteStep.tsx
git commit -m "feat(invites): request-an-invitation form on the invite step"
```

---

### Task 7: Admin "Invite Requests" tab

**Files:**
- Create: `client/src/components/admin/InviteRequestsQueue.tsx`
- Modify: `client/src/pages/admin.tsx` (import, `TabsList` grid count, `TabsTrigger` + `TabsContent`)

**Interfaces:**
- Consumes: the four admin endpoints (Task 5); `apiRequest` from `@/lib/queryClient` (CSRF header is injected globally — admin.tsx wires `setCsrfTokenGetter`); shadcn `Tabs`/`Button`/`Badge`/`use-toast` components already in the repo.

- [ ] **Step 1: Create the queue component**

Create `client/src/components/admin/InviteRequestsQueue.tsx` (modeled on `BugReportsQueue.tsx` — plain fetch for reads, `apiRequest` for writes):

```tsx
import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { useToast } from '../ui/use-toast';
import { apiRequest } from '@/lib/queryClient';

interface InviteRequestRow {
  id: string;
  email: string;
  message: string | null;
  status: 'pending' | 'approved' | 'denied';
  emailSent: boolean;
  createdAt: string;
  reviewedAt: string | null;
  code: string | null;
}

const STATUSES = ['pending', 'approved', 'denied'] as const;

export default function InviteRequestsQueue() {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('pending');
  const [rows, setRows] = useState<InviteRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { toast } = useToast();

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/admin/invite-requests?status=${status}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load invite requests');
      setRows(await res.json());
    } catch {
      toast({ title: 'Error', description: 'Failed to load invite requests', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [status, toast]);

  useEffect(() => { load(); }, [load]);

  async function act(id: string, action: 'approve' | 'deny' | 'delete') {
    try {
      setBusyId(id);
      const res = action === 'delete'
        ? await apiRequest('DELETE', `/api/admin/invite-requests/${id}`)
        : await apiRequest('POST', `/api/admin/invite-requests/${id}/${action}`);
      if (!res.ok) throw new Error(String(res.status));
      if (action === 'approve') {
        const data = await res.json();
        toast({
          title: `Approved — code ${data.code}`,
          description: data.emailSent ? 'Invitation emailed.' : 'Email NOT sent — deliver this code manually.',
          variant: data.emailSent ? 'default' : 'destructive',
        });
      } else {
        toast({ title: action === 'deny' ? 'Request denied' : 'Request deleted' });
      }
      await load();
    } catch {
      toast({ title: 'Error', description: `Failed to ${action} the request`, variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {STATUSES.map((s) => (
          <Button key={s} size="sm" variant={s === status ? 'default' : 'outline'} onClick={() => setStatus(s)}>
            {s}
          </Button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No {status} requests.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{r.email}</p>
                  <p className="text-xs text-muted-foreground">
                    requested {new Date(r.createdAt).toLocaleString()}
                    {r.reviewedAt && ` · reviewed ${new Date(r.reviewedAt).toLocaleString()}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {r.status === 'pending' && (
                    <>
                      <Button size="sm" disabled={busyId === r.id} onClick={() => act(r.id, 'approve')}>Approve</Button>
                      <Button size="sm" variant="outline" disabled={busyId === r.id} onClick={() => act(r.id, 'deny')}>Deny</Button>
                    </>
                  )}
                  <Button size="sm" variant="ghost" disabled={busyId === r.id} onClick={() => act(r.id, 'delete')}>Delete</Button>
                </div>
              </div>
              {r.message && <p className="mt-2 text-sm text-muted-foreground">{r.message}</p>}
              {r.status === 'approved' && (
                <p className="mt-2 font-mono text-sm">
                  {r.code}{' '}
                  <span className={r.emailSent ? 'text-muted-foreground' : 'text-destructive'}>
                    {r.emailSent ? '· emailed' : '· NOT emailed — deliver manually'}
                  </span>
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Wire the tab into admin.tsx**

In `client/src/pages/admin.tsx`:
1. Import: `import InviteRequestsQueue from '../components/admin/InviteRequestsQueue';` (next to the other queue imports).
2. In the `TabsList` (~line 235) bump the grid count by one (currently `grid-cols-6` → `grid-cols-7`; if the file has changed, count the existing `TabsTrigger`s and set `grid-cols-<n+1>`).
3. Add a trigger alongside the others: `<TabsTrigger value="invites" className="flex items-center gap-2">Invites</TabsTrigger>` (add an icon matching the neighbors' pattern, e.g. `Mail` from `lucide-react`, if the other triggers use icons).
4. Add the content pane next to the other `TabsContent` blocks: `<TabsContent value="invites"><InviteRequestsQueue /></TabsContent>`.

- [ ] **Step 3: Typecheck + lint**

Run: `npm run check && npm run lint`
Expected: clean.

- [ ] **Step 4: Manual walkthrough**

With `npm run dev`: submit a request via the invite step (Task 6 flow), log into `/admin`, open the Invites tab.
Expected: the pending request shows; Approve shows the code with "NOT emailed — deliver manually" (no `RESEND_API_KEY` locally, unless configured); the row moves to the approved filter; Deny/Delete behave; deleting allows re-submitting the same email.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/admin/InviteRequestsQueue.tsx client/src/pages/admin.tsx
git commit -m "feat(admin): invite request review queue tab"
```

---

### Task 8: Documentation + policy wording

**Files:**
- Modify: `docs/01_development/06_api_and_websocket.md` (five new endpoints, near the existing `/api/invite/*` docs)
- Modify: `docs/01_development/02_repo_structure.md` (`server/inviteRequests.ts`, `client/src/components/admin/InviteRequestsQueue.tsx`)
- Modify: `docs/08_security/` — the file documenting the invite gate / public endpoints (locate with `grep -rl "invite" docs/08_security/`): add the request endpoint's anti-enumeration + rate-limit rationale; add a requester-email PII + manual-purge note to `docs/08_security/04_privacy_and_gdpr.md`
- Modify: `docs/05_operations/` — operator runbook (locate with `grep -rl "admin" docs/05_operations/`): reviewing the invite queue (approve/deny/delete, the NOT-emailed manual-delivery path, periodic purge of denied rows)
- Modify: `CLAUDE.md` (invite-codes section: mention the request flow + admin queue; no new env vars)
- Modify: `docs/00_overview/04_roadmap.md` if it tracks the invite gate/beta line
- **Founder-owned, propose only:** draft the TOS/child-safety wording change (invitations "issued at the Operator's sole discretion to applicants who attest to being 18+" replacing "personally known") against `client/public/TOS.md` and the child-safety page — present the diff to the user for approval, do NOT commit legal copy unilaterally.

- [ ] **Step 1: Update the KB docs**

Follow `docs/10_governance/02_documentation_update_process.md`. Keep edits surgical; match each file's existing style. Every claim must match the shipped behavior (endpoint paths, limiter numbers 3/hour/IP, generic-200 semantics, `invite-request` label, emailSent fallback).

- [ ] **Step 2: Update CLAUDE.md**

In the invite-codes bullet of the Environment Variables section (`INVITE_GATE_ENABLED`) and/or the Development Commands invite block: add one or two lines — self-serve requests via `POST /api/invite/request`, admin review queue in the panel, approval mints + emails the code (fail-soft to manual delivery).

- [ ] **Step 3: Draft the policy wording and STOP for founder review**

Produce the proposed diff for `client/public/TOS.md` (and the child-safety copy if it repeats the "personally known" phrasing — check with `grep -rn "personally" client/public/`). Show it to the user; commit only what they approve.

- [ ] **Step 4: Run the full suite one last time**

Run: `npm test && npm run check && npm run lint`
Expected: all green.

- [ ] **Step 5: Commit**

```bash
git add docs/ CLAUDE.md
git commit -m "docs: invite request flow (endpoints, ops runbook, privacy note)"
```
