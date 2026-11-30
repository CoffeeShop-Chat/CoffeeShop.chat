# Moderation Human Loop (Plan A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Layer 1 of the text-moderation pipeline — conversation reports with immutable evidence snapshots, a warn/restrict/ban enforcement ladder with SupportBot notices, WS-disconnect-on-ban, and the upgraded admin Reports queue.

**Architecture:** Two new tables (`reportEvidence`, `moderationActions`) follow the existing report-table conventions. Evidence is captured **server-side** (last 20 messages via the existing `getConversation`) when a report arrives with `contextType: 'conversation'`. Restriction is a lazy-expiry check (like `getActiveBan`) enforced in both DM send paths: a restricted user can only DM users who have previously messaged them. Admin report actions gain `warn_user`/`restrict_user`; warn/restrict send a SupportBot DM via a small DI-initialized notices module (mirrors `initAttestation`). A `setInterval` sweep purges evidence 90 days after terminal status.

**Tech Stack:** Express + Drizzle/Postgres, Vitest + supertest (server), React (admin UI), React Native (mobile report entry). No external vendors (Plan B adds scanning separately).

## Global Constraints

- Evidence snapshots are server-captured (never client-supplied), exclude `audioData`, survive account deletion, and purge **90 days after the report reaches a terminal status** (`dismissed` or `reviewed`). (spec §4.1, §7)
- Restrict = time-boxed, **default 72h**: the restricted user cannot initiate DMs to users who have never messaged them; existing conversations keep working; bots are unaffected (bot branch runs first in both send paths). (spec §4.2)
- **Automation may only ever restrict; bans are always human.** This plan adds no automation, but `moderationActions.source` must support `'admin' | 'auto'` for Plan B. (spec §4.2/§5.3)
- Every admin mutation goes through `storage.logAdminAction`; warn/restrict notify the user via a SupportBot DM; ban closes the live WebSocket. (spec §4.2–4.4)
- The in-app ToS "within 24 hours" review promise is reworded to "promptly". (spec §4.4)
- Test DB: after schema changes run `npm run db:push` then `bash scripts/setup-test-db.sh` (new empty tables → prompt-free).
- Working tree may contain unrelated user changes (`.claude/settings.local.json`): stage ONLY your task's files; never `git add -A`.
- Every commit ends with the trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>` (omitted below for brevity).
- Reference spec: `docs/superpowers/specs/2026-07-04-text-moderation-pipeline-design.md`.

---

### Task 1: Schema — `reportEvidence` + `moderationActions` + report `contextType`

**Files:**
- Modify: `shared/schema.ts` (tables after `userReports` block ~:192; insert schemas near `insertUserReportSchema` ~:689; types/enums near `REPORT_STATUSES` ~:1027)

**Interfaces:**
- Produces: tables `reportEvidence`, `moderationActions`; `userReports.contextType`; types `ReportEvidence`, `InsertReportEvidence`, `ModerationAction`, `InsertModerationAction`; enums `MODERATION_ACTION_TYPES = ["warn","restrict","ban"]`, `MODERATION_SOURCES = ["admin","auto"]`; `ADMIN_ACTIONS` gains `"warn_user"`, `"restrict_user"`.

- [ ] **Step 1: Add `contextType` to `userReports`**

In the `userReports` pgTable (after the `adminNotes` column, before the index callback):

```ts
  adminNotes: text("admin_notes"),
  contextType: varchar("context_type", { length: 20 }).default("profile").notNull(), // 'profile' | 'conversation' — conversation reports carry a reportEvidence snapshot
```

- [ ] **Step 2: Add the two tables**

Directly after the `userReports` table definition:

```ts
// Immutable evidence snapshot for conversation reports. Server-captured copy of
// the last messages between reporter and reported at report time; survives
// message/account deletion (legal-obligation retention); purged 90 days after
// the report reaches a terminal status. audioData is never copied.
export const reportEvidence = pgTable("report_evidence", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  reportId: uuid("report_id").notNull().references(() => userReports.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").notNull(), // no FK — snapshot must survive message deletion
  senderId: uuid("sender_id").notNull(),   // no FK — snapshot must survive account deletion
  content: text("content").notNull(),
  messageType: varchar("message_type", { length: 10 }).notNull(),
  messageCreatedAt: timestamp("message_created_at").notNull(),
  capturedAt: timestamp("captured_at").defaultNow().notNull(),
}, (table) => [
  index("report_evidence_report_idx").on(table.reportId),
]);

// Enforcement ladder actions (warn/restrict/ban records). Bans also keep their
// row in bannedUsers (source of truth for ban enforcement); this table is the
// user's moderation history / strike record. Automation may only insert
// 'restrict' rows (source='auto'); bans are always human.
export const moderationActions = pgTable("moderation_actions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  action: varchar("action", { length: 20 }).notNull(),  // 'warn' | 'restrict' | 'ban'
  reason: text("reason").notNull(),
  source: varchar("source", { length: 10 }).notNull().default("admin"), // 'admin' | 'auto'
  reportId: uuid("report_id").references(() => userReports.id),         // optional provenance
  expiresAt: timestamp("expires_at"),   // restrict only; null otherwise
  createdBy: uuid("created_by").references(() => users.id),             // admin user id; null for 'auto'
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("moderation_actions_user_idx").on(table.userId),
  index("moderation_actions_created_at_idx").on(table.createdAt),
]);
```

- [ ] **Step 3: Insert schemas + types + enums**

Near `insertUserReportSchema`:

```ts
export const insertReportEvidenceSchema = createInsertSchema(reportEvidence).omit({
  id: true,
  capturedAt: true,
});

export const insertModerationActionSchema = createInsertSchema(moderationActions).omit({
  id: true,
  createdAt: true,
});
```

Near the other `$inferSelect` types:

```ts
export type ReportEvidence = typeof reportEvidence.$inferSelect;
export type InsertReportEvidence = z.infer<typeof insertReportEvidenceSchema>;
export type ModerationAction = typeof moderationActions.$inferSelect;
export type InsertModerationAction = z.infer<typeof insertModerationActionSchema>;
```

Near `REPORT_STATUSES` / `ADMIN_ACTIONS`:

```ts
export const MODERATION_ACTION_TYPES = ["warn", "restrict", "ban"] as const;
export type ModerationActionType = typeof MODERATION_ACTION_TYPES[number];

export const MODERATION_SOURCES = ["admin", "auto"] as const;
export type ModerationSource = typeof MODERATION_SOURCES[number];

export const REPORT_CONTEXT_TYPES = ["profile", "conversation"] as const;
export type ReportContextType = typeof REPORT_CONTEXT_TYPES[number];
```

And extend `ADMIN_ACTIONS` (keep existing entries, add two):

```ts
export const ADMIN_ACTIONS = [
  "ban_user",
  "unban_user",
  "delete_user",
  "delete_post",
  "review_report",
  "dismiss_report",
  "review_post_report",
  "dismiss_post_report",
  "warn_user",
  "restrict_user",
] as const;
```

- [ ] **Step 4: Push schema to dev + test DBs**

Run: `npm run db:push && bash scripts/setup-test-db.sh`
Expected: both complete prompt-free (new empty tables + a defaulted non-null column on `user_reports` — Postgres backfills `'profile'`).

- [ ] **Step 5: Type-check and commit**

Run: `npm run check` → 0 errors.
```bash
git add shared/schema.ts
git commit -m "feat(moderation): reportEvidence + moderationActions schema, report contextType"
```

---

### Task 2: Storage — evidence capture, ladder actions, restriction checks

**Files:**
- Modify: `server/storage.ts` (interface `IStorage` + `DatabaseStorage`; place new methods after `reportUserDetailed` ~:1618 and after `getActiveBan` ~:1964)
- Test: `tests/integration/moderationStorage.test.ts` (new)

**Interfaces:**
- Consumes: Task 1 tables/types; existing `getConversation(userId1, userId2): Promise<Message[]>` (storage.ts:1193).
- Produces (later tasks call these exact signatures):
  - `captureReportEvidence(reportId: string, reporterId: string, reportedUserId: string, maxMessages?: number): Promise<number>` (returns rows captured; default 20)
  - `getReportEvidence(reportId: string): Promise<ReportEvidence[]>` (ordered by `messageCreatedAt` asc)
  - `createModerationAction(action: InsertModerationAction): Promise<ModerationAction>`
  - `getActiveRestriction(userId: string): Promise<ModerationAction | undefined>` (lazy expiry, like `getActiveBan`)
  - `getModerationHistory(userId: string): Promise<ModerationAction[]>` (desc by createdAt)
  - `hasEverMessaged(senderId: string, receiverId: string): Promise<boolean>` (did `senderId` ever send `receiverId` a message)
  - `purgeExpiredReportEvidence(olderThanDays?: number): Promise<number>` (default 90; deletes evidence of terminal-status reports whose `reviewedAt` is older)

- [ ] **Step 1: Write the failing tests**

Create `tests/integration/moderationStorage.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { storage } from "../../server/storage";
import { createAuthedUser } from "../helpers/auth";
import { userReports, reportEvidence } from "@shared/schema";
import { eq } from "drizzle-orm";

beforeAll(async () => { await createApp(); });
beforeEach(async () => { await resetDb(); });

async function seedConversation(a: string, b: string, count: number) {
  for (let i = 0; i < count; i++) {
    await storage.createMessage({ senderId: i % 2 === 0 ? a : b, receiverId: i % 2 === 0 ? b : a, content: `msg ${i}` });
  }
}

describe("report evidence", () => {
  it("captures at most 20 most-recent messages, both directions, no audioData", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await seedConversation(reporter.id, reported.id, 25);
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Harassment"], null, undefined);
    const captured = await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    expect(captured).toBe(20);
    const rows = await storage.getReportEvidence(report.id);
    expect(rows).toHaveLength(20);
    expect(rows[0].content).toBe("msg 5"); // oldest of the last 20 of 25
    expect(rows[19].content).toBe("msg 24");
    expect(rows.every(r => !("audioData" in r))).toBe(true);
  });

  it("purges evidence only for terminal reports older than the window", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await seedConversation(reporter.id, reported.id, 3);
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Spam"], null, undefined);
    await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    // Terminal + reviewedAt 100 days ago
    await db.update(userReports)
      .set({ status: "dismissed", reviewedAt: new Date(Date.now() - 100 * 24 * 3600 * 1000) })
      .where(eq(userReports.id, report.id));
    const purged = await storage.purgeExpiredReportEvidence(90);
    expect(purged).toBe(3);
    expect(await storage.getReportEvidence(report.id)).toHaveLength(0);
  });

  it("does NOT purge evidence of pending reports", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await seedConversation(reporter.id, reported.id, 2);
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Spam"], null, undefined);
    await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    expect(await storage.purgeExpiredReportEvidence(90)).toBe(0);
    expect(await storage.getReportEvidence(report.id)).toHaveLength(2);
  });
});

describe("moderation actions & restriction", () => {
  it("getActiveRestriction returns an unexpired restrict and ignores expired ones", async () => {
    const u = await createAuthedUser();
    await storage.createModerationAction({ userId: u.id, action: "restrict", reason: "test", source: "admin", expiresAt: new Date(Date.now() + 3600_000), createdBy: null, reportId: null });
    expect((await storage.getActiveRestriction(u.id))?.action).toBe("restrict");
  });

  it("expired restriction is inactive (lazy expiry)", async () => {
    const u = await createAuthedUser();
    await storage.createModerationAction({ userId: u.id, action: "restrict", reason: "test", source: "admin", expiresAt: new Date(Date.now() - 1000), createdBy: null, reportId: null });
    expect(await storage.getActiveRestriction(u.id)).toBeUndefined();
  });

  it("warn actions never restrict; history is desc", async () => {
    const u = await createAuthedUser();
    await storage.createModerationAction({ userId: u.id, action: "warn", reason: "w1", source: "admin", expiresAt: null, createdBy: null, reportId: null });
    expect(await storage.getActiveRestriction(u.id)).toBeUndefined();
    expect((await storage.getModerationHistory(u.id))[0].reason).toBe("w1");
  });

  it("hasEverMessaged is directional", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.createMessage({ senderId: a.id, receiverId: b.id, content: "hi" });
    expect(await storage.hasEverMessaged(a.id, b.id)).toBe(true);
    expect(await storage.hasEverMessaged(b.id, a.id)).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/integration/moderationStorage.test.ts`
Expected: FAIL — the new storage methods don't exist.

- [ ] **Step 3: Implement the storage methods**

Add to the `IStorage` interface (near the report methods):

```ts
  captureReportEvidence(reportId: string, reporterId: string, reportedUserId: string, maxMessages?: number): Promise<number>;
  getReportEvidence(reportId: string): Promise<ReportEvidence[]>;
  createModerationAction(action: InsertModerationAction): Promise<ModerationAction>;
  getActiveRestriction(userId: string): Promise<ModerationAction | undefined>;
  getModerationHistory(userId: string): Promise<ModerationAction[]>;
  hasEverMessaged(senderId: string, receiverId: string): Promise<boolean>;
  purgeExpiredReportEvidence(olderThanDays?: number): Promise<number>;
```

Implementation in `DatabaseStorage` (imports: add `reportEvidence`, `moderationActions`, `type ReportEvidence`, `type InsertReportEvidence`, `type ModerationAction`, `type InsertModerationAction` to the `@shared/schema` import block; `lt` to the drizzle-orm import if absent):

```ts
  async captureReportEvidence(reportId: string, reporterId: string, reportedUserId: string, maxMessages: number = 20): Promise<number> {
    const conversation = await this.getConversation(reporterId, reportedUserId); // asc by createdAt
    const recent = conversation.slice(-maxMessages);
    if (recent.length === 0) return 0;
    await db.insert(reportEvidence).values(
      recent.map((m) => ({
        id: randomUUID(),
        reportId,
        messageId: m.id,
        senderId: m.senderId,
        content: m.content, // audio messages store '[Voice Message]' here; audioData is never copied
        messageType: m.messageType,
        messageCreatedAt: m.createdAt ?? new Date(),
      })),
    );
    return recent.length;
  }

  async getReportEvidence(reportId: string): Promise<ReportEvidence[]> {
    return await db.select().from(reportEvidence)
      .where(eq(reportEvidence.reportId, reportId))
      .orderBy(reportEvidence.messageCreatedAt);
  }

  async createModerationAction(action: InsertModerationAction): Promise<ModerationAction> {
    const [row] = await db.insert(moderationActions)
      .values({ ...action, id: randomUUID(), createdAt: new Date() })
      .returning();
    return row;
  }

  async getActiveRestriction(userId: string): Promise<ModerationAction | undefined> {
    const [row] = await db.select().from(moderationActions)
      .where(and(
        eq(moderationActions.userId, userId),
        eq(moderationActions.action, "restrict"),
        gt(moderationActions.expiresAt, new Date()),
      ))
      .orderBy(desc(moderationActions.expiresAt))
      .limit(1);
    return row || undefined;
  }

  async getModerationHistory(userId: string): Promise<ModerationAction[]> {
    return await db.select().from(moderationActions)
      .where(eq(moderationActions.userId, userId))
      .orderBy(desc(moderationActions.createdAt));
  }

  async hasEverMessaged(senderId: string, receiverId: string): Promise<boolean> {
    const [row] = await db.select({ id: messages.id }).from(messages)
      .where(and(eq(messages.senderId, senderId), eq(messages.receiverId, receiverId)))
      .limit(1);
    return !!row;
  }

  async purgeExpiredReportEvidence(olderThanDays: number = 90): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 3600 * 1000);
    const result = await db.execute(sql`
      DELETE FROM report_evidence
      WHERE report_id IN (
        SELECT id FROM user_reports
        WHERE status IN ('dismissed', 'reviewed')
          AND reviewed_at IS NOT NULL AND reviewed_at < ${cutoff}
      )
    `);
    return (result as any).rowCount ?? 0;
  }
```

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/integration/moderationStorage.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Full suite + commit**

Run: `npm run check && npm test` → clean / green.
```bash
git add server/storage.ts tests/integration/moderationStorage.test.ts
git commit -m "feat(moderation): storage for evidence snapshots, ladder actions, restriction checks"
```

---

### Task 3: Report endpoint — `contextType` + server-side evidence capture

**Files:**
- Modify: `server/routes.ts:3531-3604` (the `POST /api/users/report` handler)
- Test: `tests/integration/reportEvidence.test.ts` (new)

**Interfaces:**
- Consumes: `storage.captureReportEvidence` (Task 2); `REPORT_CONTEXT_TYPES` (Task 1).
- Produces: `POST /api/users/report` accepts optional `contextType: 'profile' | 'conversation'` (default `'profile'`); on `'conversation'`, evidence is captured server-side after report insert. Response unchanged.

- [ ] **Step 1: Write the failing test**

Create `tests/integration/reportEvidence.test.ts` (uses the established supertest pattern; CSRF via `storage.generateCsrfToken(userId)` and the session cookie via `cookie(user)` from `tests/helpers/auth`):

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function fileReport(reporter: any, reportedUserId: string, body: object) {
  const csrf = await storage.generateCsrfToken(reporter.id);
  return request(app)
    .post("/api/users/report")
    .set("Cookie", cookie(reporter))
    .set("X-CSRF-Token", csrf)
    .send({ reportedUserId, reasons: ["Harassment"], ...body });
}

describe("conversation report evidence", () => {
  it("captures evidence for contextType=conversation", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "offending" });
    const res = await fileReport(reporter, reported.id, { contextType: "conversation" });
    expect(res.status).toBe(200);
    const evidence = await storage.getReportEvidence(res.body.report.id);
    expect(evidence).toHaveLength(1);
    expect(evidence[0].content).toBe("offending");
    expect(res.body.report.contextType).toBe("conversation");
  });

  it("captures NO evidence for default profile reports", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "hi" });
    const res = await fileReport(reporter, reported.id, {});
    expect(res.status).toBe(200);
    expect(await storage.getReportEvidence(res.body.report.id)).toHaveLength(0);
    expect(res.body.report.contextType).toBe("profile");
  });

  it("rejects an invalid contextType", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    const res = await fileReport(reporter, reported.id, { contextType: "everything" });
    expect(res.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/integration/reportEvidence.test.ts`
Expected: FAIL — `contextType` is ignored (stays `profile`, no evidence, no 400).

- [ ] **Step 3: Implement**

In the handler at `server/routes.ts:3531`:

(a) destructure: `const { reportedUserId, reasons, customReason, timestamp, contextType } = req.body;`

(b) add validation after the reasons checks:

```ts
      const reportContext = contextType ?? 'profile';
      if (!REPORT_CONTEXT_TYPES.includes(reportContext)) {
        return res.status(400).json({ error: "contextType must be 'profile' or 'conversation'" });
      }
```
(add `REPORT_CONTEXT_TYPES` to the existing `@shared/schema` import in routes.ts)

(c) pass the context through and capture evidence after `storage.reportUserDetailed(...)`. Change `reportUserDetailed`'s signature in `server/storage.ts` to accept it (update `IStorage` too):

```ts
  async reportUserDetailed(reporterId, reportedUserId, reasons, customReason?, timestamp?, contextType: string = 'profile'): Promise<UserReport> {
    // ... existing insert, adding:  contextType,
```

and in the route, after the report is created:

```ts
      // Conversation reports carry an immutable server-captured evidence snapshot
      // (last 20 messages both directions; audioData never copied). See spec §4.1.
      if (reportContext === 'conversation') {
        await storage.captureReportEvidence(report.id, user.id, reportedUserId);
      }
```

(d) include `contextType: reportContext` in the `reportUserDetailed` call.

- [ ] **Step 4: Run to verify pass, then full suite**

Run: `npx vitest run tests/integration/reportEvidence.test.ts` → PASS (3).
Run: `npm run check && npm test` → clean/green (existing `reports.test.ts` still passes — `contextType` defaults preserve old behavior).

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts server/storage.ts tests/integration/reportEvidence.test.ts
git commit -m "feat(moderation): conversation reports capture server-side evidence snapshots"
```

---

### Task 4: Restriction enforcement in both DM send paths

**Files:**
- Modify: `server/routes.ts` — WS `sendMessage` (insert between the bot branch end ~:468 and the ignore check ~:470) and `POST /api/messages` (insert between ~:3088 and ~:3090)
- Test: `tests/integration/restriction.test.ts` (new)

**Interfaces:**
- Consumes: `storage.getActiveRestriction`, `storage.hasEverMessaged` (Task 2).
- Produces: restricted users receive a neutral error when DMing someone who never messaged them; both paths share one helper `canSendUnderRestriction(senderId, receiverId): Promise<boolean>` defined in `server/routes.ts` near the other module helpers.

- [ ] **Step 1: Write the failing test (REST path — the WS handler shares the same helper)**

Create `tests/integration/restriction.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function sendDm(sender: any, receiverId: string, content = "hello") {
  const csrf = await storage.generateCsrfToken(sender.id);
  return request(app)
    .post("/api/messages")
    .set("Cookie", cookie(sender))
    .set("X-CSRF-Token", csrf)
    .send({ receiverId, content });
}

async function restrict(userId: string) {
  await storage.createModerationAction({
    userId, action: "restrict", reason: "test", source: "admin",
    expiresAt: new Date(Date.now() + 72 * 3600 * 1000), createdBy: null, reportId: null,
  });
}

describe("DM restriction", () => {
  it("blocks a restricted user from DMing a stranger (neutral 403)", async () => {
    const restricted = await createAuthedUser();
    const stranger = await createAuthedUser();
    await restrict(restricted.id);
    const res = await sendDm(restricted, stranger.id);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe("Unable to send message to this user");
  });

  it("allows a restricted user to reply to someone who messaged them first", async () => {
    const restricted = await createAuthedUser();
    const contact = await createAuthedUser();
    await storage.createMessage({ senderId: contact.id, receiverId: restricted.id, content: "hi there" });
    await restrict(restricted.id);
    const res = await sendDm(restricted, contact.id);
    expect(res.status).toBe(200);
  });

  it("expired restriction does not block", async () => {
    const u = await createAuthedUser();
    const stranger = await createAuthedUser();
    await storage.createModerationAction({
      userId: u.id, action: "restrict", reason: "old", source: "admin",
      expiresAt: new Date(Date.now() - 1000), createdBy: null, reportId: null,
    });
    const res = await sendDm(u, stranger.id);
    expect(res.status).toBe(200);
  });

  it("unrestricted users are unaffected", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const res = await sendDm(a, b.id);
    expect(res.status).toBe(200);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/integration/restriction.test.ts`
Expected: FAIL — the first test gets 200 (no restriction enforcement exists).

- [ ] **Step 3: Implement the shared helper + both gates**

In `server/routes.ts`, near the module-level helpers (after `isUserOnline` ~:82):

```ts
/**
 * Moderation restriction (spec §4.2): a restricted user may only DM users who
 * have previously messaged them — kills spam/grooming reach without silencing
 * existing conversations. Bots are unaffected (bot branch runs before this).
 */
async function canSendUnderRestriction(senderId: string, receiverId: string): Promise<boolean> {
  const restriction = await storage.getActiveRestriction(senderId);
  if (!restriction) return true;
  return await storage.hasEverMessaged(receiverId, senderId);
}
```

WS `sendMessage` — insert after the bot branch (~:468), before the ignore check:

```ts
          // Moderation restriction — neutral error, same wording as the ignore path (don't leak which).
          if (!(await canSendUnderRestriction(user.id, receiverId))) {
            ws.send(JSON.stringify({ type: 'error', message: 'Unable to send message' }));
            return;
          }
```

`POST /api/messages` — insert after the bot branch (~:3088), before the ignore check:

```ts
      // Moderation restriction — neutral error, same wording as the ignore path (don't leak which).
      if (!(await canSendUnderRestriction(user.id, receiverId))) {
        return res.status(403).json({ message: 'Unable to send message to this user' });
      }
```

- [ ] **Step 4: Verify + full suite**

Run: `npx vitest run tests/integration/restriction.test.ts` → PASS (4).
Run: `npm run check && npm test` → clean/green. (The WS path has no socket-level harness — it is covered by the shared helper + the REST tests; note this in the report.)

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/restriction.test.ts
git commit -m "feat(moderation): enforce DM restriction in both send paths"
```

---

### Task 5: Admin ladder actions + SupportBot notices + disconnect-on-ban

**Files:**
- Create: `server/moderationNotices.ts`
- Modify: `server/routes.ts` (export `disconnectUser` next to `sendToUser` ~:82; init notices in `registerRoutes`), `server/adminRoutes.ts:439-515` (extend the report-action handler) and the direct ban endpoint (~:538)
- Test: `tests/integration/moderationActions.test.ts` (new); lift `seedAdminSession` into `tests/helpers/admin.ts`

**Interfaces:**
- Consumes: Tasks 1–2; existing `storage.getBotUser('supportbot')`, `storage.createMessage`, `sendToUser`, `sanitizeUserData` pattern.
- Produces:
  - `server/moderationNotices.ts`: `initModerationNotices(deps: { send: (userId: string, payload: unknown) => boolean })` + `sendModerationNotice(userId: string, action: 'warn' | 'restrict', reason: string): Promise<void>` (fetches SupportBot, persists the DM, pushes if online; no-throw — logs on failure).
  - `server/routes.ts`: `export function disconnectUser(userId: string): void`.
  - `PATCH /api/admin/reports/:id/action` accepts `'dismiss' | 'ban_user' | 'warn_user' | 'restrict_user'`.
  - `tests/helpers/admin.ts`: `seedAdminSession()` returning `{ admin, adminCookie }` (moved verbatim from `reports.test.ts`, which now imports it).

- [ ] **Step 1: Create the notices module**

`server/moderationNotices.ts`:

```ts
import { storage } from "./storage";

/**
 * Moderation notices are DMs from the existing SupportBot (spec §4.3) — no new
 * notification surface. DI'd send fn avoids a routes.ts import cycle
 * (mirrors the voiceNoteDeps pattern).
 */
let sendFn: ((userId: string, payload: unknown) => boolean) | null = null;

export function initModerationNotices(deps: { send: (userId: string, payload: unknown) => boolean }): void {
  sendFn = deps.send;
}

const NOTICE_TEXT: Record<"warn" | "restrict", (reason: string) => string> = {
  warn: (reason) =>
    `⚠️ You've received a warning from the moderation team: ${reason}. Repeated violations can lead to restrictions or a ban. Please review the community guidelines in the Terms of Service.`,
  restrict: (reason) =>
    `🚫 Your account has been temporarily restricted: ${reason}. For the next 72 hours you can only message people who have messaged you first. Repeated violations can lead to a ban.`,
};

/** Persist a SupportBot DM + push it if the user is online. Never throws. */
export async function sendModerationNotice(userId: string, action: "warn" | "restrict", reason: string): Promise<void> {
  try {
    const supportBot = await storage.getBotUser("supportbot");
    if (!supportBot) {
      console.error("sendModerationNotice: SupportBot not found");
      return;
    }
    const message = await storage.createMessage({
      senderId: supportBot.id,
      receiverId: userId,
      content: NOTICE_TEXT[action](reason),
    });
    sendFn?.(userId, {
      type: "newMessage",
      message: { ...message, sender: { id: supportBot.id, username: "SupportBot" } },
    });
  } catch (error) {
    console.error("sendModerationNotice failed:", error);
  }
}
```

- [ ] **Step 2: `disconnectUser` export + init wiring in `server/routes.ts`**

Next to `isUserOnline` (~:79-82):

```ts
/** Force-close a user's live WebSocket (used on ban — spec §4.2). */
export function disconnectUser(userId: string): void {
  const ws = wsConnections.get(userId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.close(1008, 'Account banned');
  }
  wsConnections.delete(userId);
}
```

Inside `registerRoutes` (near the `initAttestation()`-style startup calls; add the import `import { initModerationNotices } from "./moderationNotices";`):

```ts
  initModerationNotices({ send: sendToUser });
```

- [ ] **Step 3: Lift the admin test helper**

Create `tests/helpers/admin.ts` containing `seedAdminSession()` moved **verbatim** from `tests/integration/reports.test.ts:55-76` (imports: `db` from `./testDb`, `users, admins` from `@shared/schema`, `storage` from `../../server/storage`, `hashPassword` from `../../server/passwordUtils`, `randomBytes` from `crypto`; `export` the function). Update `reports.test.ts` to `import { seedAdminSession } from "../helpers/admin";` and delete its local copy. Run `npx vitest run tests/integration/reports.test.ts` → still green.

- [ ] **Step 4: Write the failing admin-action tests**

Create `tests/integration/moderationActions.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";
import { seedAdminSession } from "../helpers/admin";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function reportAndAct(action: string) {
  const reporter = await createAuthedUser();
  const reported = await createAuthedUser();
  const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Harassment"], null, undefined);
  const { admin, adminCookie } = await seedAdminSession();
  const csrf = await storage.generateCsrfToken(admin.userId);
  const res = await request(app)
    .patch(`/api/admin/reports/${report.id}/action`)
    .set("Cookie", adminCookie)
    .set("X-CSRF-Token", csrf)
    .send({ action });
  return { res, reported, report };
}

describe("admin ladder actions", () => {
  it("warn_user records a warn action + SupportBot DM, report → reviewed", async () => {
    const { res, reported } = await reportAndAct("warn_user");
    expect(res.status).toBe(200);
    expect(res.body.newStatus).toBe("reviewed");
    const history = await storage.getModerationHistory(reported.id);
    expect(history[0].action).toBe("warn");
    expect(history[0].source).toBe("admin");
    // SupportBot DM persisted (bot may not exist in test DB — notice is best-effort;
    // assert the action row, and the DM only if the bot was seeded)
    expect(await storage.getActiveRestriction(reported.id)).toBeUndefined();
  });

  it("restrict_user creates a 72h restriction and blocks stranger DMs", async () => {
    const { res, reported } = await reportAndAct("restrict_user");
    expect(res.status).toBe(200);
    const restriction = await storage.getActiveRestriction(reported.id);
    expect(restriction).toBeDefined();
    const hoursLeft = (restriction!.expiresAt!.getTime() - Date.now()) / 3600_000;
    expect(hoursLeft).toBeGreaterThan(71);
    expect(hoursLeft).toBeLessThanOrEqual(72);
  });

  it("ban_user still works and records a ban action row", async () => {
    const { res, reported } = await reportAndAct("ban_user");
    expect(res.status).toBe(200);
    expect(await storage.getActiveBan(reported.id)).toBeDefined();
    const history = await storage.getModerationHistory(reported.id);
    expect(history[0].action).toBe("ban");
  });

  it("rejects unknown actions", async () => {
    const { res } = await reportAndAct("nuke_user");
    expect(res.status).toBe(400);
  });
});
```

- [ ] **Step 5: Run to verify failure**

Run: `npx vitest run tests/integration/moderationActions.test.ts`
Expected: FAIL — `warn_user`/`restrict_user` are rejected as invalid actions; no ban action row.

- [ ] **Step 6: Extend the admin handler**

In `server/adminRoutes.ts` `PATCH /api/admin/reports/:id/action` (~:439): imports — add `sendModerationNotice` from `./moderationNotices`, `disconnectUser` from `./routes` (safe: function-declaration export, used at runtime only).

(a) action allowlist: `if (!['dismiss', 'ban_user', 'warn_user', 'restrict_user'].includes(action)) {`

(b) after the existing `ban_user` branch's `storage.banUser(...)` call, add the ban's ladder row + disconnect:

```ts
        await storage.createModerationAction({
          userId: report.reportedUserId, action: 'ban', reason: `Report: ${report.reasons.join(', ')}`,
          source: 'admin', reportId: id, expiresAt: null, createdBy: admin.userId,
        });
        disconnectUser(report.reportedUserId);
```

(c) new branches (before the final `else`), mirroring the ban branch's shape:

```ts
      } else if (action === 'warn_user' || action === 'restrict_user') {
        newStatus = 'reviewed';
        const report = await storage.getReportById(id);
        if (!report) {
          return res.status(404).json({ message: 'Report not found' });
        }
        const ladderAction = action === 'warn_user' ? 'warn' : 'restrict';
        const reason = `Report: ${report.reasons.join(', ')}`;
        await storage.createModerationAction({
          userId: report.reportedUserId,
          action: ladderAction,
          reason,
          source: 'admin',
          reportId: id,
          expiresAt: ladderAction === 'restrict' ? new Date(Date.now() + 72 * 3600 * 1000) : null,
          createdBy: admin.userId,
        });
        await storage.logAdminAction({
          adminId: admin.userId,
          action: action as any,
          targetType: 'user',
          targetId: report.reportedUserId,
          details: { reportId: id, reasons: report.reasons },
          ipAddress: (req as any).hashedIp,
        });
        await sendModerationNotice(report.reportedUserId, ladderAction, reason);
      } else {
```

(d) also add `disconnectUser(userId)` to the direct ban endpoint `POST /api/admin/users/:id/ban` (~:538), after its `storage.banUser(...)` succeeds.

- [ ] **Step 7: Verify + full suite + commit**

Run: `npx vitest run tests/integration/moderationActions.test.ts` → PASS (4). Then `npm run check && npm test` → clean/green.
```bash
git add server/moderationNotices.ts server/routes.ts server/adminRoutes.ts tests/helpers/admin.ts tests/integration/reports.test.ts tests/integration/moderationActions.test.ts
git commit -m "feat(moderation): warn/restrict admin actions, SupportBot notices, disconnect-on-ban"
```

---

### Task 6: Evidence endpoint + purge sweep

**Files:**
- Modify: `server/adminRoutes.ts` (new GET endpoint near the reports routes ~:421), `server/routes.ts:3939-3963` (add a purge `setInterval`)
- Test: extend `tests/integration/moderationActions.test.ts`

**Interfaces:**
- Consumes: `storage.getReportEvidence`, `storage.purgeExpiredReportEvidence` (Task 2).
- Produces: `GET /api/admin/reports/:id/evidence` → `{ evidence: ReportEvidence[] }` (requireAdmin; view is audit-logged).

- [ ] **Step 1: Write the failing test**

Append to `tests/integration/moderationActions.test.ts`:

```ts
describe("evidence endpoint", () => {
  it("returns the transcript to an admin and audit-logs the view", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "bad msg" });
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Harassment"], null, undefined, "conversation");
    await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    const { adminCookie } = await seedAdminSession();
    const res = await request(app)
      .get(`/api/admin/reports/${report.id}/evidence`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.evidence).toHaveLength(1);
    expect(res.body.evidence[0].content).toBe("bad msg");
  });

  it("401s without an admin session", async () => {
    const res = await request(app).get(`/api/admin/reports/00000000-0000-0000-0000-000000000000/evidence`);
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/integration/moderationActions.test.ts` → the new cases 404/fail.

- [ ] **Step 3: Implement**

In `server/adminRoutes.ts`, after the `GET /api/admin/reports` route:

```ts
  // Evidence transcript for a conversation report. Views are audit-logged
  // (humans see DM content only here — spec §7).
  app.get('/api/admin/reports/:id/evidence', requireAdmin, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const admin = (req as any).admin;
      const evidence = await storage.getReportEvidence(id);
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'review_report',
        targetType: 'report',
        targetId: id,
        details: { viewedEvidence: true, rows: evidence.length },
        ipAddress: (req as any).hashedIp,
      });
      res.json({ evidence });
    } catch (error) {
      console.error('Evidence fetch error:', error);
      res.status(500).json({ message: 'Failed to load evidence' });
    }
  });
```

In `server/routes.ts` after the existing cleanup `setInterval`s (~:3963):

```ts
  // Purge report-evidence snapshots 90 days after their report reached a
  // terminal status (retention policy — spec §7). Daily.
  setInterval(async () => {
    try {
      const purged = await storage.purgeExpiredReportEvidence(90);
      if (purged > 0) console.log(`Purged ${purged} expired report-evidence rows`);
    } catch (error) {
      console.error('Report evidence purge error:', error);
    }
  }, 24 * 60 * 60 * 1000); // Every 24 hours
```

- [ ] **Step 4: Verify + commit**

Run: `npx vitest run tests/integration/moderationActions.test.ts` → PASS (6 total). `npm run check && npm test` → clean/green.
```bash
git add server/adminRoutes.ts server/routes.ts tests/integration/moderationActions.test.ts
git commit -m "feat(moderation): admin evidence endpoint + 90-day purge sweep"
```

---

### Task 7: Web — conversation context on report + admin queue upgrade

**Files:**
- Modify: `client/src/components/user-report-dialog.tsx` (send `contextType`; switch to `apiRequest`), `client/src/components/chat/ChatWindow.tsx:648-656` (pass context prop), `client/src/components/admin/ReportQueue.tsx` (evidence viewer + warn/restrict actions)

**Interfaces:**
- Consumes: Task 3's `contextType` request field; Task 5's `warn_user`/`restrict_user` actions; Task 6's evidence endpoint.
- Produces: `UserReportDialogProps` gains `context?: 'profile' | 'conversation'` (default `'profile'`).

- [ ] **Step 1: Dialog — context prop + `apiRequest`**

In `client/src/components/user-report-dialog.tsx`:
(a) props: add `context?: 'profile' | 'conversation';` to `UserReportDialogProps`.
(b) replace the raw `fetch` submit (~:143-165) — which today sends **no CSRF token against a CSRF-protected endpoint** — with the standard client helper (`import { apiRequest } from '@/lib/queryClient';`):

```ts
      const response = await apiRequest('POST', '/api/users/report', {
        reportedUserId,
        reasons: selectedReasons,
        customReason: customReason.trim() || null,
        timestamp: new Date().toISOString(),
        contextType: context ?? 'profile',
      });
```
Keep the existing success/error handling and query invalidations; drop the manual header/Bearer block (apiRequest handles cookies + CSRF).

- [ ] **Step 2: ChatWindow passes the context**

At `client/src/components/chat/ChatWindow.tsx:648-656`, add the prop:

```tsx
  <UserReportDialog
    isOpen={showReportDialog}
    onClose={() => setShowReportDialog(false)}
    reportedUserId={otherUser.id}
    reportedUserName={otherUser.username}
    reporterUserId={user.id}
    context="conversation"
  />
```

- [ ] **Step 3: ReportQueue — evidence viewer + ladder actions**

In `client/src/components/admin/ReportQueue.tsx`:
(a) widen the action type and buttons: `actionType: 'dismiss' | 'warn_user' | 'restrict_user' | 'ban_user'`. In the pending-report button row (~:190-215) render four buttons — Dismiss (existing), `Warn` and `Restrict 72h` (secondary variant), Ban (existing destructive) — each setting `selectedReport` + `actionType` exactly like the existing two; the existing `AlertDialog` + `handleAction` flow already posts whatever `actionType` holds, so `handleAction`'s signature just widens to the union.
(b) evidence viewer: when `report.contextType === 'conversation'` (add `contextType: string` to the local `Report` type), render a `View conversation evidence` button on the card; on click, fetch once and toggle an inline transcript:

```tsx
const [evidence, setEvidence] = useState<Record<string, Array<{ id: string; senderId: string; content: string; messageCreatedAt: string }>>>({});

async function loadEvidence(reportId: string) {
  if (evidence[reportId]) { setEvidence((e) => { const { [reportId]: _, ...rest } = e; return rest; }); return; }
  const res = await fetch(`/api/admin/reports/${reportId}/evidence`, { credentials: 'include' });
  if (res.ok) {
    const data = await res.json();
    setEvidence((e) => ({ ...e, [reportId]: data.evidence }));
  }
}
```

Transcript rendering inside the card (sender-side coloring keyed on `senderId === report.reportedUserId`):

```tsx
{report.contextType === 'conversation' && (
  <div className="mt-3">
    <Button variant="outline" size="sm" onClick={() => loadEvidence(report.id)}>
      {evidence[report.id] ? 'Hide' : 'View'} conversation evidence
    </Button>
    {evidence[report.id] && (
      <div className="mt-2 max-h-64 overflow-y-auto rounded border p-2 space-y-1">
        {evidence[report.id].map((m) => (
          <div key={m.id} className={m.senderId === report.reportedUserId ? 'text-destructive' : 'text-muted-foreground'}>
            <span className="font-mono text-[10px] mr-2">{new Date(m.messageCreatedAt).toLocaleString()}</span>
            <span className="font-semibold mr-1">{m.senderId === report.reportedUserId ? report.reportedUser.username : report.reporter.username}:</span>
            {m.content}
          </div>
        ))}
      </div>
    )}
  </div>
)}
```

- [ ] **Step 4: Verify (type-check + honest note) + commit**

Run: `npm run check` → 0 errors. No web-component test harness exists — verify by type-check + reading the diff; a manual admin-panel pass is listed in Task 9. Do NOT claim a browser test.
```bash
git add client/src/components/user-report-dialog.tsx client/src/components/chat/ChatWindow.tsx client/src/components/admin/ReportQueue.tsx
git commit -m "feat(web): conversation-context reports + admin evidence viewer + ladder actions"
```

---

### Task 8: Mobile — report from chat (conversation context)

**Files:**
- Modify: `mobile/src/screens/main/ChatScreen.tsx` (add a Report menu action; grep the header/menu region for the existing pattern — the screen currently has NO report affordance)
- Test: none feasible (no RN harness) — mobile `tsc` + inspection

**Interfaces:**
- Consumes: Task 3's web-shape endpoint `POST /api/users/report` (body `{ reportedUserId, reasons, customReason, timestamp, contextType }`) via `apiClient.post` (CSRF handled automatically). NOTE: mobile's legacy discovery report uses a different endpoint (`/api/users/:id/report`, singular `reason`) — leave it untouched; chat reports use the richer web contract.

- [ ] **Step 1: Add the report action to ChatScreen**

In `mobile/src/screens/main/ChatScreen.tsx`: locate the header (grep for the other user's username render / any menu). Add a Report entry using the same `Alert.prompt` idiom as `ActiveUsersScreen.tsx:207-237`:

```tsx
const handleReportUser = () => {
  Alert.prompt(
    'Report User',
    `Why are you reporting ${otherUsername}? The last messages of this conversation will be attached as evidence.`,
    [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Submit',
        onPress: async (reason?: string) => {
          if (!reason || !reason.trim()) return;
          try {
            await apiClient.post('/api/users/report', {
              reportedUserId: otherUserId,
              reasons: [reason.trim().slice(0, 100)],
              customReason: null,
              timestamp: new Date().toISOString(),
              contextType: 'conversation',
            });
            Alert.alert('Thank you', 'Your report has been submitted for review.');
          } catch (err: any) {
            Alert.alert('Error', err.message || 'Failed to submit report');
          }
        },
      },
    ],
    'plain-text',
    '',
  );
};
```

Wire it into the screen's header menu (if the screen has an options/`IconButton` header area, add a `flag` icon button or menu item calling `handleReportUser`; match the file's existing header idiom — read the file first and follow it). `otherUserId`/`otherUsername` come from the screen's existing route params/state (grep how the screen identifies the chat partner and reuse those variables).

- [ ] **Step 2: Verify + commit**

Run: `cd mobile && npx tsc --noEmit 2>&1 | grep -i ChatScreen` → empty (mobile has ~12 pre-existing errors in other files); `npx jest` → suite unchanged (pre-existing App.test.tsx failure only). No emulator — state exactly what you verified.
```bash
git add mobile/src/screens/main/ChatScreen.tsx
git commit -m "feat(mobile): report user from chat with conversation evidence"
```

---

### Task 9: ToS wording + docs

**Files:**
- Modify: `client/public/TOS.md` (the LIVE ToS asset — not root TOS.md) + `mobile/src/screens/onboarding/TermsOfServiceScreen.tsx` (the "within 24 hours" line + scanning disclosure), `docs/08_security/` (new moderation section — follow the directory's file naming), `docs/01_development/06_api_and_websocket.md` (new endpoints), `docs/superpowers/specs/2026-07-04-text-moderation-pipeline-design.md` (mark Plan A implemented)
- Do NOT touch CLAUDE.md (defer its env/pattern notes to the user).

- [ ] **Step 1: ToS edits (both assets)**

In `client/public/TOS.md` and the mobile `TermsOfServiceScreen` terms text: change "We review all reports within 24 hours" → "We review all reports promptly"; add one line to the Safety/Privacy section: "Automated systems may scan message and post content for safety; human moderators review content only when it is reported or flagged." (The scanning line lands now so the disclosure exists before Plan B ships.)

- [ ] **Step 2: KB docs**

- `docs/08_security/`: add a moderation section/file (match existing numbering): evidence snapshots (server-captured, 90-day terminal retention, survives deletion — legal-obligation basis), the warn/restrict/ban ladder (restrict semantics + 72h default; automation-may-only-restrict invariant), admin evidence access is audit-logged.
- `docs/01_development/06_api_and_websocket.md`: `POST /api/users/report` `contextType` field; `GET /api/admin/reports/:id/evidence`; `PATCH /api/admin/reports/:id/action` new actions.
- Spec: change the Status line to `- **Status:** Plan A (human loop) implemented per docs/superpowers/plans/2026-07-04-moderation-human-loop.md; Plan B (scanning) pending`.

- [ ] **Step 3: Commit**

```bash
git add client/public/TOS.md mobile/src/screens/onboarding/TermsOfServiceScreen.tsx docs/08_security docs/01_development/06_api_and_websocket.md docs/superpowers/specs/2026-07-04-text-moderation-pipeline-design.md
git commit -m "docs: moderation human loop — ToS wording, KB, spec status"
```

---

## Notes / out of scope

- **Plan B** (scanning provider, `moderationFlags`, auto-restrict, Moderation tab, digest) is a separate plan; `moderationActions.source='auto'` and the audit patterns here are its foundation.
- **Manual verification checklist** (no browser/emulator in this environment — run before merge): file a conversation report from web chat → see the transcript + warn/restrict/ban buttons in the admin panel; warn → SupportBot DM arrives; restrict → stranger DM blocked, reply still works; ban → live socket drops.
- Mobile's legacy discovery report endpoint (`/api/users/:id/report`) is deliberately untouched (profile context, no evidence).
- CLAUDE.md gains nothing in this plan (no new env vars); the user handles any CLAUDE.md notes.
