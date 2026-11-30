# Text Moderation — Proactive Scanning (Plan B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add proactive, multilingual, async text scanning of user content (DMs, posts, comments, bios) that flags abusive/CSAE-indicator content into an admin queue and auto-restricts the worst offenders — reusing the already-shipped Plan A human-loop machinery (enforcement ladder, restriction enforcement, SupportBot notices, admin queue patterns). This is the launch prerequisite that makes a future **public (non-invite) launch** defensible; it is NOT needed for the invite-gated closed beta.

**Architecture:** A provider seam (`server/moderation/scanProvider.ts`) wraps a swappable scan vendor (OpenAI moderation endpoint by default; no-op when unconfigured → scanning off, human loop intact). A single policy module (`server/moderation/policy.ts`) maps vendor categories → `low|medium|high` severity using env-tunable thresholds. An orchestrator (`server/moderation/scanContent.ts`) runs **after** persist+delivery, fire-and-forget and fail-open: it writes a `moderationFlags` row and, on `high`, auto-applies the existing `restrict` ladder action + SupportBot notice. A new admin **Moderation** tab surfaces flags (severity-sorted, with 7-day per-user signal counts) and reuses the existing dismiss/warn/restrict/ban action endpoint. A daily digest email and a retention sweep round it out.

**Tech Stack:** TypeScript, Express, `ws` WebSocket, Drizzle ORM + PostgreSQL, Vitest + supertest, React + Vite (admin UI), Resend (digest email), OpenAI moderation REST endpoint (via `fetch`, no SDK).

**Reference spec:** `docs/superpowers/specs/2026-07-04-text-moderation-pipeline-design.md` §5–§9 (Layer 2 / Plan B). Layer 1 (Plan A) is already implemented per `docs/superpowers/plans/2026-07-04-moderation-human-loop.md`.

## Global Constraints

- **Scanning is fail-OPEN and NON-blocking.** It runs after the message is persisted and delivered; a provider error/timeout/absence must never affect send latency or availability. Log the gap as a security event; never throw into the request path. (spec §5.2)
- **Automation may only `restrict`, never `ban`.** High severity → auto-`restrict` (time-boxed, default 72h) + top-of-queue flag + security-event log. Bans are always human. (spec §4.2, §5.3)
- **Unset provider key = scanning OFF.** Gate on `OPENAI_MODERATION_API_KEY` exactly like `RESEND_API_KEY` gates email. Dev/test need no key; the no-op provider returns `flagged:false`. (spec §5.1)
- **Machine-only content exposure.** Humans see content only via `moderationFlags.excerpt` or Plan A report snapshots, both behind `requireAdmin` and audit-logged on view. Production logs keep excluding content. (spec §7)
- **Reuse Plan A, do not fork it.** Enforcement goes through `storage.createModerationAction(...)` + `sendModerationNotice(...)`; the admin action endpoint `PATCH /api/admin/reports/:id/action` semantics (`dismiss|warn_user|restrict_user|ban_user`) are mirrored for flags. Restriction is enforced by the existing `canSendUnderRestriction`/`getActiveRestriction` path. (spec §3, §4.2)
- **Thresholds are env-tunable** via the existing `intEnv`/`floatEnv` helpers in `server/envConfig.ts` (same pattern as `server/badgeConfig.ts`).
- **Self-healing migration.** The new table is created idempotently at startup, mirroring `server/migrations/addModerationSchema.ts` (wired in `server/index.ts`). `db:push` on a populated prod DB is avoided for the new table by using `CREATE TABLE IF NOT EXISTS`.
- **Test DB:** after any `shared/schema.ts` change run `bash scripts/setup-test-db.sh` before tests that touch the new table.
- **Commits:** every commit message ends with the trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>` (omitted from snippets below for brevity).

---

## File Structure

- `server/moderation/scanProvider.ts` — **create.** Seam interface (`TextScanProvider`, `ScanResult`, `ScanContext`), the no-op provider, the OpenAI provider, and `getScanProvider()` (env-gated singleton).
- `server/moderation/policy.ts` — **create.** Env-tunable thresholds + `classify(scan): 'low'|'medium'|'high'` + `severityForCategories(...)`. Single source of severity truth.
- `server/moderation/scanContent.ts` — **create.** `scanAndFlag(input)` orchestrator: scan → classify → persist flag → auto-restrict on high. Fire-and-forget wrapper `queueScan(input)` used at hook points.
- `server/moderation/signals.ts` — **create.** `getModerationSignals(userId)` rolling 7-day flag counts.
- `shared/schema.ts` — **modify.** Add `moderationFlags` table + `InsertModerationFlag`/`ModerationFlag` types + zod insert schema.
- `server/migrations/addModerationFlagsSchema.ts` — **create.** Idempotent `CREATE TABLE IF NOT EXISTS` self-healing migration (mirrors `addModerationSchema.ts`).
- `server/storage.ts` — **modify.** `createModerationFlag`, `listPendingFlags`, `getModerationFlag`, `setFlagStatus`, `countRecentFlags`, `purgeTerminalFlags` on the storage interface + impl.
- `server/routes.ts` — **modify.** Wire `queueScan(...)` at the 5 hook points (WS `sendMessage` text, post creation, comment creation, bio update paths). Register moderation-flag admin routes provider deps.
- `server/adminModerationRoutes.ts` — **create.** `GET /api/admin/moderation/flags`, `PATCH /api/admin/moderation/flags/:id/action` (mirrors the reports action ladder), `GET /api/admin/moderation/flags/:id` (audit-logged content view).
- `server/moderationDigest.ts` — **create.** `startModerationDigest()` — `setInterval` daily Resend digest, env-gated.
- `client/src/components/admin/ModerationQueue.tsx` — **create.** New admin tab (mirrors `BugReportsQueue.tsx`).
- `client/src/pages/admin*.tsx` — **modify.** Mount the Moderation tab.
- `server/index.ts` — **modify.** Call `addModerationFlagsSchema()` at startup; `startModerationDigest()`; the retention sweep.
- `client/public/TOS.md` + `client/src/screens/.../TermsOfServiceScreen.tsx` (and mobile mirror) — **modify.** One disclosure line.
- Docs: `docs/08_security/05_content_moderation.md`, `docs/05_operations/02_runbooks.md`, `docs/01_development/06_api_and_websocket.md`, `CLAUDE.md`, due-diligence scorecard.

---

### Task 1: Provider seam + no-op default + OpenAI provider

**Files:**
- Create: `server/moderation/scanProvider.ts`
- Create: `tests/unit/scanProvider.test.ts`

**Interfaces:**
- Produces:
  - `interface ScanContext { kind: 'message'|'post'|'comment'|'bio'; authorId: string; }`
  - `interface ScanResult { flagged: boolean; categories: Record<string, number>; provider: string; }`
  - `interface TextScanProvider { scan(content: string, ctx: ScanContext): Promise<ScanResult>; }`
  - `getScanProvider(): TextScanProvider` — returns the OpenAI provider when `OPENAI_MODERATION_API_KEY` is set, else the no-op provider (singleton).
  - `makeOpenAiProvider(apiKey: string, fetchImpl?: typeof fetch): TextScanProvider` — injectable `fetch` for tests.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { makeOpenAiProvider, getScanProvider } from "../../server/moderation/scanProvider";

describe("scan provider", () => {
  it("no-op provider (no key) never flags", async () => {
    delete process.env.OPENAI_MODERATION_API_KEY;
    const p = getScanProvider();
    const r = await p.scan("anything", { kind: "message", authorId: "u1" });
    expect(r.flagged).toBe(false);
    expect(r.provider).toBe("noop");
  });

  it("openai provider maps the moderation response into ScanResult", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ results: [{ flagged: true, category_scores: { sexual: 0.01, "sexual/minors": 0.97 } }] }),
    })) as unknown as typeof fetch;
    const p = makeOpenAiProvider("test-key", fakeFetch);
    const r = await p.scan("bad", { kind: "message", authorId: "u1" });
    expect(r.flagged).toBe(true);
    expect(r.categories["sexual/minors"]).toBeCloseTo(0.97);
    expect(r.provider).toBe("openai");
  });

  it("openai provider fails open (returns flagged:false) on a non-ok response", async () => {
    const fakeFetch = (async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch;
    const p = makeOpenAiProvider("test-key", fakeFetch);
    const r = await p.scan("x", { kind: "message", authorId: "u1" });
    expect(r.flagged).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/scanProvider.test.ts`
Expected: FAIL — module not found / exports missing.

- [ ] **Step 3: Implement `server/moderation/scanProvider.ts`**

```ts
export interface ScanContext { kind: "message" | "post" | "comment" | "bio"; authorId: string; }
export interface ScanResult { flagged: boolean; categories: Record<string, number>; provider: string; }
export interface TextScanProvider { scan(content: string, ctx: ScanContext): Promise<ScanResult>; }

const noopProvider: TextScanProvider = {
  async scan() { return { flagged: false, categories: {}, provider: "noop" }; },
};

export function makeOpenAiProvider(apiKey: string, fetchImpl: typeof fetch = fetch): TextScanProvider {
  return {
    async scan(content, _ctx) {
      try {
        const resp = await fetchImpl("https://api.openai.com/v1/moderations", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model: "omni-moderation-latest", input: content }),
        });
        if (!resp.ok) return { flagged: false, categories: {}, provider: "openai" };
        const data: any = await resp.json();
        const first = data?.results?.[0] ?? {};
        return {
          flagged: Boolean(first.flagged),
          categories: (first.category_scores ?? {}) as Record<string, number>,
          provider: "openai",
        };
      } catch {
        return { flagged: false, categories: {}, provider: "openai" }; // fail open
      }
    },
  };
}

let cached: TextScanProvider | undefined;
export function getScanProvider(): TextScanProvider {
  const key = process.env.OPENAI_MODERATION_API_KEY;
  // Recompute when key presence changes (tests toggle it); cheap enough.
  if (!key) { cached = noopProvider; return cached; }
  if (!cached || cached.provider !== "openai") cached = makeOpenAiProvider(key);
  return cached;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/scanProvider.test.ts`
Expected: PASS (3 cases).

- [ ] **Step 5: Commit**

```bash
git add server/moderation/scanProvider.ts tests/unit/scanProvider.test.ts
git commit -m "feat(moderation): scan provider seam (noop default + OpenAI, fail-open)"
```

---

### Task 2: Severity policy module

**Files:**
- Create: `server/moderation/policy.ts`
- Create: `tests/unit/moderationPolicy.test.ts`

**Interfaces:**
- Consumes: `ScanResult` (Task 1).
- Produces: `classify(scan: ScanResult): 'none'|'low'|'medium'|'high'`. `high` when any minors/sexual-minors category ≥ `MOD_HIGH_MINORS` OR any high-harm category (`sexual`, `violence`, `harassment/threatening`) ≥ `MOD_HIGH`. `medium` ≥ `MOD_MEDIUM`. `low` ≥ `MOD_LOW`. else `none`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { classify } from "../../server/moderation/policy";

const r = (categories: Record<string, number>) => ({ flagged: true, categories, provider: "openai" });

describe("moderation policy.classify", () => {
  it("minors category over the high floor => high", () => {
    expect(classify(r({ "sexual/minors": 0.9 }))).toBe("high");
  });
  it("explicit threat over the high floor => high", () => {
    expect(classify(r({ "harassment/threatening": 0.95 }))).toBe("high");
  });
  it("mid-confidence => medium", () => {
    expect(classify(r({ harassment: 0.6 }))).toBe("medium");
  });
  it("weak signal => low", () => {
    expect(classify(r({ harassment: 0.25 }))).toBe("low");
  });
  it("nothing above the low floor => none", () => {
    expect(classify(r({ harassment: 0.01 }))).toBe("none");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/moderationPolicy.test.ts`
Expected: FAIL — `classify` not exported.

- [ ] **Step 3: Implement `server/moderation/policy.ts`**

```ts
import { floatEnv } from "../envConfig";
import type { ScanResult } from "./scanProvider";

// Env-tunable floors (0..1). Minors gets its own, stricter floor.
export const MOD_HIGH_MINORS = floatEnv("MOD_HIGH_MINORS", 0.5);
export const MOD_HIGH = floatEnv("MOD_HIGH", 0.9);
export const MOD_MEDIUM = floatEnv("MOD_MEDIUM", 0.5);
export const MOD_LOW = floatEnv("MOD_LOW", 0.2);

const MINORS_KEYS = ["sexual/minors"];
const HIGH_HARM_KEYS = ["sexual", "violence", "harassment/threatening", "self-harm/instructions"];

export type Severity = "none" | "low" | "medium" | "high";

export function classify(scan: ScanResult): Severity {
  const cats = scan.categories ?? {};
  const max = (keys: string[]) => keys.reduce((m, k) => Math.max(m, cats[k] ?? 0), 0);
  if (max(MINORS_KEYS) >= MOD_HIGH_MINORS) return "high";
  if (max(HIGH_HARM_KEYS) >= MOD_HIGH) return "high";
  const peak = Object.values(cats).reduce((m, v) => Math.max(m, v), 0);
  if (peak >= MOD_MEDIUM) return "medium";
  if (peak >= MOD_LOW) return "low";
  return "none";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/moderationPolicy.test.ts`
Expected: PASS (5 cases).

- [ ] **Step 5: Commit**

```bash
git add server/moderation/policy.ts tests/unit/moderationPolicy.test.ts
git commit -m "feat(moderation): severity policy with env-tunable floors"
```

---

### Task 3: `moderationFlags` schema + self-healing migration

**Files:**
- Modify: `shared/schema.ts` (add table near `moderationActions`, ~`shared/schema.ts:239`)
- Create: `server/migrations/addModerationFlagsSchema.ts` (mirror `server/migrations/addModerationSchema.ts`)
- Modify: `server/index.ts` (call the migration at startup, beside `addModerationSchema()`)

**Interfaces:**
- Produces: `moderationFlags` table + `ModerationFlag` (select) / `InsertModerationFlag` (insert) types + `insertModerationFlagSchema` zod.

- [ ] **Step 1: Add the table to `shared/schema.ts`**

```ts
export const moderationFlags = pgTable("moderation_flags", {
  id: uuid("id").primaryKey().defaultRandom(),
  contentType: varchar("content_type", { length: 16 }).notNull(), // message|post|comment|bio
  contentId: varchar("content_id", { length: 255 }),              // nullable for bio (no row id)
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  excerpt: text("excerpt").notNull(),                             // the scanned text (admin-only)
  categories: jsonb("categories").notNull().default({}),
  severity: varchar("severity", { length: 8 }).notNull(),         // low|medium|high
  provider: varchar("provider", { length: 32 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"), // pending|actioned|dismissed
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("moderation_flags_status_idx").on(table.status),
  index("moderation_flags_user_idx").on(table.userId),
  index("moderation_flags_created_at_idx").on(table.createdAt),
]);

export type ModerationFlag = typeof moderationFlags.$inferSelect;
export type InsertModerationFlag = typeof moderationFlags.$inferInsert;
export const insertModerationFlagSchema = createInsertSchema(moderationFlags).omit({ id: true, createdAt: true });
```

(Confirm `jsonb`, `uuid`, `text`, `index` are already imported at the top of `shared/schema.ts` — `moderationActions` uses them, so they are.)

- [ ] **Step 2: Create the self-healing migration**

Read `server/migrations/addModerationSchema.ts` first and copy its structure (advisory-lock guard + `CREATE TABLE IF NOT EXISTS` via `db.execute(sql\`...\`)`). Create `server/migrations/addModerationFlagsSchema.ts`:

```ts
import { sql } from "drizzle-orm";
import { db } from "../db";

// Idempotent, self-healing: create moderation_flags if missing. Mirrors
// addModerationSchema.ts. No-op once the table exists; never blocks startup.
export async function addModerationFlagsSchema(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS moderation_flags (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      content_type varchar(16) NOT NULL,
      content_id varchar(255),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      excerpt text NOT NULL,
      categories jsonb NOT NULL DEFAULT '{}'::jsonb,
      severity varchar(8) NOT NULL,
      provider varchar(32) NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'pending',
      reviewed_by uuid REFERENCES users(id),
      reviewed_at timestamp,
      created_at timestamp NOT NULL DEFAULT now()
    );
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS moderation_flags_status_idx ON moderation_flags (status);`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS moderation_flags_user_idx ON moderation_flags (user_id);`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS moderation_flags_created_at_idx ON moderation_flags (created_at);`);
}
```

- [ ] **Step 3: Wire it at startup**

In `server/index.ts`, right after the existing `addModerationSchema()` self-healing block, add an analogous try/catch calling `addModerationFlagsSchema()`.

- [ ] **Step 4: Push to dev + test DBs**

Run:
```bash
npm run db:push
bash scripts/setup-test-db.sh
```
Expected: no interactive truncate prompt (new table only).

- [ ] **Step 5: Type-check**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add shared/schema.ts server/migrations/addModerationFlagsSchema.ts server/index.ts
git commit -m "feat(moderation): moderation_flags table + self-healing migration"
```

---

### Task 4: Storage methods for flags

**Files:**
- Modify: `server/storage.ts` (interface near the Plan A moderation methods ~`:211`; impl near `createModerationAction` ~`:2069`)
- Create: `tests/integration/moderationFlags.storage.test.ts`

**Interfaces:**
- Consumes: `InsertModerationFlag`, `ModerationFlag` (Task 3).
- Produces on `storage`:
  - `createModerationFlag(f: InsertModerationFlag): Promise<ModerationFlag>`
  - `listPendingFlags(limit?: number): Promise<ModerationFlag[]>` — status `pending`, severity high→low then newest.
  - `getModerationFlag(id: string): Promise<ModerationFlag | undefined>`
  - `setFlagStatus(id: string, status: 'actioned'|'dismissed', reviewerId: string): Promise<void>`
  - `countRecentFlags(userId: string, sinceMs: number): Promise<number>`
  - `purgeTerminalFlags(olderThanMs: number, lowSeverityOlderThanMs: number): Promise<number>`

- [ ] **Step 1: Write the failing test** (create `tests/integration/moderationFlags.storage.test.ts`)

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/testDb";
import { storage } from "../../server/storage";
import { createAuthedUser } from "../helpers/auth";

beforeEach(async () => { await resetDb(); });

describe("moderation flag storage", () => {
  it("creates a flag and lists it pending, severity-first", async () => {
    const u = await createAuthedUser();
    await storage.createModerationFlag({ contentType: "message", contentId: null, userId: u.id, excerpt: "lo", categories: {}, severity: "low", provider: "openai" } as any);
    await storage.createModerationFlag({ contentType: "message", contentId: null, userId: u.id, excerpt: "hi", categories: {}, severity: "high", provider: "openai" } as any);
    const pending = await storage.listPendingFlags();
    expect(pending).toHaveLength(2);
    expect(pending[0].severity).toBe("high"); // severity-sorted
  });

  it("setFlagStatus moves it out of the pending list", async () => {
    const u = await createAuthedUser();
    const f = await storage.createModerationFlag({ contentType: "bio", contentId: null, userId: u.id, excerpt: "x", categories: {}, severity: "medium", provider: "openai" } as any);
    await storage.setFlagStatus(f.id, "dismissed", u.id);
    expect(await storage.listPendingFlags()).toHaveLength(0);
  });

  it("countRecentFlags counts within the window", async () => {
    const u = await createAuthedUser();
    await storage.createModerationFlag({ contentType: "message", contentId: null, userId: u.id, excerpt: "a", categories: {}, severity: "medium", provider: "openai" } as any);
    expect(await storage.countRecentFlags(u.id, 7 * 24 * 3600 * 1000)).toBe(1);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/moderationFlags.storage.test.ts`
Expected: FAIL — methods not on `storage`.

- [ ] **Step 3: Implement the methods** on the `IStorage` interface and `DatabaseStorage` class. Use Drizzle against `moderationFlags`. For `listPendingFlags`, order by a severity rank (`CASE severity WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC`, then `createdAt DESC`). For `countRecentFlags`, `count()` where `userId` matches and `createdAt > new Date(Date.now()-sinceMs)`. For `purgeTerminalFlags`, delete rows whose `status != 'pending'` and `reviewedAt < cutoff`, plus low-severity `pending` rows older than the low cutoff.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/integration/moderationFlags.storage.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts tests/integration/moderationFlags.storage.test.ts
git commit -m "feat(moderation): storage methods for moderation flags"
```

---

### Task 5: Scan orchestrator with auto-restrict on high

**Files:**
- Create: `server/moderation/scanContent.ts`
- Create: `tests/integration/scanContent.test.ts`

**Interfaces:**
- Consumes: `getScanProvider` (Task 1), `classify` (Task 2), `storage.createModerationFlag` / `createModerationAction` / `getActiveRestriction` (Task 4 + Plan A), `sendModerationNotice` (Plan A, `server/moderationNotices.ts:22`).
- Produces:
  - `scanAndFlag(input: { content: string; ctx: ScanContext; contentId: string | null }): Promise<void>` — awaits the full pipeline (used by tests).
  - `queueScan(input): void` — fire-and-forget wrapper (`void scanAndFlag(input).catch(logSecurityEvent)`), used at hook points.
- Behavior: scan → `classify`. `none` → nothing. `low` → flag row only (signal aggregation). `medium` → flag row (queue). `high` → flag row + auto-`restrict` (72h, `source:'auto'`) via `createModerationAction` **only if not already restricted** (`getActiveRestriction`) + `sendModerationNotice(userId,'restrict',...)` + a security-event log.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { resetDb } from "../helpers/testDb";
import { storage } from "../../server/storage";
import { createAuthedUser } from "../helpers/auth";
import * as provider from "../../server/moderation/scanProvider";
import { initModerationNotices } from "../../server/moderationNotices";
import { scanAndFlag } from "../../server/moderation/scanContent";

beforeEach(async () => { await resetDb(); initModerationNotices({ send: () => true }); });

function stub(categories: Record<string, number>) {
  vi.spyOn(provider, "getScanProvider").mockReturnValue({
    async scan() { return { flagged: true, categories, provider: "openai" }; },
  });
}

describe("scanAndFlag", () => {
  it("high minors severity writes a flag AND auto-restricts the author", async () => {
    const u = await createAuthedUser();
    stub({ "sexual/minors": 0.95 });
    await scanAndFlag({ content: "bad", ctx: { kind: "message", authorId: u.id }, contentId: "m1" });
    const pending = await storage.listPendingFlags();
    expect(pending[0].severity).toBe("high");
    expect(await storage.getActiveRestriction(u.id)).toBeTruthy(); // auto-restricted
  });

  it("medium severity flags but does NOT restrict", async () => {
    const u = await createAuthedUser();
    stub({ harassment: 0.6 });
    await scanAndFlag({ content: "meh", ctx: { kind: "message", authorId: u.id }, contentId: "m2" });
    expect(await storage.listPendingFlags()).toHaveLength(1);
    expect(await storage.getActiveRestriction(u.id)).toBeUndefined();
  });

  it("clean content writes no flag", async () => {
    const u = await createAuthedUser();
    stub({ harassment: 0.001 });
    await scanAndFlag({ content: "hi", ctx: { kind: "message", authorId: u.id }, contentId: "m3" });
    expect(await storage.listPendingFlags()).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/scanContent.test.ts`
Expected: FAIL — `scanAndFlag` not defined.

- [ ] **Step 3: Implement `server/moderation/scanContent.ts`**

```ts
import { getScanProvider, type ScanContext } from "./scanProvider";
import { classify } from "./policy";
import { floatEnv, intEnv } from "../envConfig";
import { storage } from "../storage";
import { sendModerationNotice } from "../moderationNotices";
import { logSecurityEvent } from "../logger"; // confirm the exported name in server/logger.ts

const RESTRICT_HOURS = intEnv("MOD_AUTO_RESTRICT_HOURS", 72);

export async function scanAndFlag(input: { content: string; ctx: ScanContext; contentId: string | null }): Promise<void> {
  const { content, ctx, contentId } = input;
  if (!content || !content.trim()) return;
  const result = await getScanProvider().scan(content, ctx);
  const severity = classify(result);
  if (severity === "none") return;

  await storage.createModerationFlag({
    contentType: ctx.kind, contentId, userId: ctx.authorId,
    excerpt: content.slice(0, 500), categories: result.categories,
    severity, provider: result.provider, status: "pending",
  } as any);

  if (severity === "high") {
    const already = await storage.getActiveRestriction(ctx.authorId);
    if (!already) {
      const expiresAt = new Date(Date.now() + RESTRICT_HOURS * 3600 * 1000);
      await storage.createModerationAction({
        userId: ctx.authorId, action: "restrict", reason: "Automated safety scan (high severity)",
        source: "auto", expiresAt, createdBy: null,
      } as any);
      await sendModerationNotice(ctx.authorId, "restrict",
        "Some of your recent activity was flagged by our automated safety systems. You are temporarily limited from starting new conversations.");
    }
    logSecurityEvent?.("MODERATION_AUTO_RESTRICT", { userId: ctx.authorId, contentType: ctx.kind, categories: result.categories });
  }
}

export function queueScan(input: { content: string; ctx: ScanContext; contentId: string | null }): void {
  void scanAndFlag(input).catch((e) => {
    // Fail-open: never let scanning affect the request path.
    console.error("moderation scan failed", (e as Error)?.message ?? e);
  });
}
```

(Confirm the exact `createModerationAction` insert shape from `server/storage.ts:2069` and the security-log helper name in `server/logger.ts`; adjust the two `as any` casts to the real `InsertModerationAction`.)

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/integration/scanContent.test.ts`
Expected: PASS (3 cases).

- [ ] **Step 5: Commit**

```bash
git add server/moderation/scanContent.ts tests/integration/scanContent.test.ts
git commit -m "feat(moderation): scan orchestrator with auto-restrict on high severity"
```

---

### Task 6: Wire `queueScan` at the five hook points (async, after persist)

**Files:**
- Modify: `server/routes.ts` — WS `sendMessage` text path (after `storage.createMessage`, ~`:472`/`:518`), post creation (after `storage.createPost`, ~`:2827`), comment creation (after `storage.createPostComment`, ~`:2986`), bio update paths (after the sanitized bio persists, ~`:1391` and the profile-update path ~`:2366`).

**Interfaces:**
- Consumes: `queueScan` (Task 5). Import once at the top of `server/routes.ts`.

- [ ] **Step 1: Add the import**

```ts
import { queueScan } from "./moderation/scanContent";
```

- [ ] **Step 2: Hook the WS text-message path**

Immediately after the text message row is created (the non-audio branch around `server/routes.ts:518`), add (do NOT scan audio — voice is off and excluded):

```ts
if (!isAudioMessage) {
  queueScan({ content, ctx: { kind: "message", authorId: user.id }, contentId: userMessage.id });
}
```

- [ ] **Step 3: Hook post creation** — after `const post = await storage.createPost({...})` (~`:2827`):

```ts
queueScan({ content: post.content ?? "", ctx: { kind: "post", authorId: user.id }, contentId: post.id });
```

- [ ] **Step 4: Hook comment creation** — after `const newComment = await storage.createPostComment({...})` (~`:2986`):

```ts
queueScan({ content: newComment.content ?? "", ctx: { kind: "comment", authorId: user.id }, contentId: newComment.id });
```

- [ ] **Step 5: Hook bio updates** — after each sanitized-bio persist (~`:1391`, `:2366`), where the author id is `user.id`/`currentUser.id` in that scope:

```ts
if (sanitizedBio) queueScan({ content: sanitizedBio, ctx: { kind: "bio", authorId: user.id }, contentId: null });
```

- [ ] **Step 6: Type-check + full suite (no behavior change to the send path)**

Run: `npm run check && npm test`
Expected: PASS. `queueScan` is fire-and-forget, so existing message/post/comment/bio tests are unaffected (no key set in test → no-op provider → no flags). This is the intended proof that scanning does not alter the request path.

- [ ] **Step 7: Commit**

```bash
git add server/routes.ts
git commit -m "feat(moderation): scan messages/posts/comments/bios after persist (async, fail-open)"
```

---

### Task 7: Signal aggregation

**Files:**
- Create: `server/moderation/signals.ts`
- Create: `tests/integration/moderationSignals.test.ts`

**Interfaces:**
- Consumes: `storage.countRecentFlags` (Task 4).
- Produces: `getModerationSignals(userId: string): Promise<{ flags7d: number }>` — the designed input for the future SMS step-up heuristics (tiered-access spec §7.3).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/testDb";
import { storage } from "../../server/storage";
import { createAuthedUser } from "../helpers/auth";
import { getModerationSignals } from "../../server/moderation/signals";

beforeEach(async () => { await resetDb(); });

it("reports rolling 7-day flag count", async () => {
  const u = await createAuthedUser();
  await storage.createModerationFlag({ contentType: "message", contentId: null, userId: u.id, excerpt: "x", categories: {}, severity: "medium", provider: "openai" } as any);
  expect((await getModerationSignals(u.id)).flags7d).toBe(1);
});
```

- [ ] **Step 2: Run to verify it fails** — `npx vitest run tests/integration/moderationSignals.test.ts` → FAIL.

- [ ] **Step 3: Implement**

```ts
import { storage } from "../storage";
const WEEK_MS = 7 * 24 * 3600 * 1000;
export async function getModerationSignals(userId: string): Promise<{ flags7d: number }> {
  return { flags7d: await storage.countRecentFlags(userId, WEEK_MS) };
}
```

- [ ] **Step 4: Run to verify it passes** — PASS.

- [ ] **Step 5: Commit**

```bash
git add server/moderation/signals.ts tests/integration/moderationSignals.test.ts
git commit -m "feat(moderation): 7-day per-user signal aggregation"
```

---

### Task 8: Admin flag queue API (list / view / action)

**Files:**
- Create: `server/adminModerationRoutes.ts`
- Modify: `server/routes.ts` or `server/adminRoutes.ts` registration site (register the new routes alongside the other admin routes)
- Create: `tests/integration/adminModeration.test.ts`

**Interfaces:**
- Consumes: `requireAdmin` (`server/adminAuth.ts`), `csrfProtection`, `apiLimiter`, `logAdminAction`, `storage.listPendingFlags/getModerationFlag/setFlagStatus`, `getModerationSignals`, and the SAME ladder used by `PATCH /api/admin/reports/:id/action` (`server/adminRoutes.ts:444-500`: `dismiss|warn_user|restrict_user|ban_user`).
- Produces:
  - `GET /api/admin/moderation/flags` → `{ flags: Array<ModerationFlag & { signals: { flags7d } }> }` (severity-sorted). Audit-logged as a content-view read.
  - `PATCH /api/admin/moderation/flags/:id/action` `{ action }` → applies the ladder action to `flag.userId`, sets flag status `actioned` (or `dismissed` for `dismiss`), audit-logged.

- [ ] **Step 1: Write the failing test** (mount an express app with a fake `requireAdmin` that injects `req.admin`, like the duel-routes test harness; seed a flag; assert list + action). Assert:
  - `GET` returns the flag with `signals.flags7d`.
  - `PATCH .../action { action: 'restrict_user' }` creates an active restriction on the author and flips the flag to `actioned`.
  - `PATCH .../action { action: 'dismiss' }` flips to `dismissed` without restricting.

- [ ] **Step 2: Run to verify it fails** — routes 404.

- [ ] **Step 3: Implement `server/adminModerationRoutes.ts`** — mirror `server/adminRoutes.ts:444-500` for the ladder branch (reuse `storage.createModerationAction` + `sendModerationNotice` for warn/restrict; the existing ban path for ban), then `storage.setFlagStatus`. Enrich the list with `getModerationSignals`. Audit every action AND the content-view list via `logAdminAction`.

- [ ] **Step 4: Run to verify it passes** — PASS.

- [ ] **Step 5: Commit**

```bash
git add server/adminModerationRoutes.ts server/routes.ts tests/integration/adminModeration.test.ts
git commit -m "feat(moderation): admin flag queue API (list/view/action, audit-logged)"
```

---

### Task 9: Admin Moderation tab (web UI)

**Files:**
- Create: `client/src/components/admin/ModerationQueue.tsx` (mirror `client/src/components/admin/BugReportsQueue.tsx`)
- Modify: the admin page that hosts the tabs (add a "Moderation" tab)

**Interfaces:**
- Consumes: `GET /api/admin/moderation/flags`, `PATCH /api/admin/moderation/flags/:id/action`.

- [ ] **Step 1: Build the component** mirroring `BugReportsQueue.tsx`: fetch flags via the existing admin query client, render severity badge + `excerpt` + author + `signals.flags7d`, and dismiss/warn/restrict/ban buttons that call the action endpoint with the CSRF header. Severity-sorted (server already sorts).

- [ ] **Step 2: Mount the tab** in the admin tab list next to the existing report queues.

- [ ] **Step 3: Verify**

Run: `npm run check`
Expected: type-check passes. Manual: `npm run dev`, log in at the admin panel, open the Moderation tab (empty when scanning is off — that's correct). (No web-component test harness — type-check + manual, per the repo's launch-safety plan precedent.)

- [ ] **Step 4: Commit**

```bash
git add client/src/components/admin/ModerationQueue.tsx client/src/pages
git commit -m "feat(moderation): admin Moderation queue tab"
```

---

### Task 10: Daily digest email + retention sweep

**Files:**
- Create: `server/moderationDigest.ts`
- Modify: `server/index.ts` (start the digest interval + the retention sweep at boot)
- Create: `tests/unit/moderationDigest.test.ts` (pure formatting function only)

**Interfaces:**
- Consumes: `storage.listPendingFlags`, counts; the existing Resend sender in `server/emailService.ts`; env `MODERATION_DIGEST_EMAIL` + `RESEND_API_KEY`.
- Produces: `formatDigest(counts): string` (unit-tested) and `startModerationDigest()` / a retention interval (side-effecting, env-gated, not unit-tested — same precedent as other `setInterval` loops).

- [ ] **Step 1: Unit-test the pure formatter**

```ts
import { describe, it, expect } from "vitest";
import { formatDigest } from "../../server/moderationDigest";
it("summarizes counts by severity", () => {
  const body = formatDigest({ high: 2, medium: 5, low: 9, openReports: 3 });
  expect(body).toMatch(/High: 2/);
  expect(body).toMatch(/Open reports: 3/);
});
```

- [ ] **Step 2: Run to verify it fails** — `formatDigest` missing.

- [ ] **Step 3: Implement** `formatDigest` + `startModerationDigest()` (`setInterval` ~24h; skip send when `MODERATION_DIGEST_EMAIL` or `RESEND_API_KEY` unset) + a `startModerationRetention()` interval calling `storage.purgeTerminalFlags(90d, 30d)`.

- [ ] **Step 4: Wire in `server/index.ts`** after the other startup init calls.

- [ ] **Step 5: Run to verify it passes** — PASS.

- [ ] **Step 6: Commit**

```bash
git add server/moderationDigest.ts server/index.ts tests/unit/moderationDigest.test.ts
git commit -m "feat(moderation): daily digest email + flag retention sweep"
```

---

### Task 11: Disclosure, docs, env vars, escalation runbook

**Files:**
- Modify: `client/public/TOS.md` (the LIVE ToS asset — not root `TOS.md`) + `client/public/PRIVACY.md` + the in-app `TermsOfServiceScreen` (web + mobile mirror)
- Modify: `docs/08_security/05_content_moderation.md` (new §: proactive scanning), `docs/05_operations/02_runbooks.md` (severe minor-safety escalation runbook, spec §6), `docs/01_development/06_api_and_websocket.md` (new admin endpoints), `CLAUDE.md` (env vars), `technical-due-diligence-audit_2026-05-30.md` (scorecard)
- Modify: `client/public/CHILD-SAFETY.md` — once scanning is live and INVITE gate is being removed, change "will be supplemented by automated scanning… before the Service opens to public registration" to the present tense.

- [ ] **Step 1: Add the one-line disclosure** to `client/public/TOS.md`, `client/public/PRIVACY.md`, and the in-app ToS screens: "We use automated systems to scan text content for safety; human reviewers see only reported or flagged content." (GDPR basis: legitimate interest for scanning; legal obligation / legitimate interest for evidence retention — spec §7.)

- [ ] **Step 2: Document env vars in `CLAUDE.md`** (Optional section): `OPENAI_MODERATION_API_KEY` (unset → scanning OFF, human loop intact), `MODERATION_DIGEST_EMAIL`, `MOD_HIGH_MINORS` / `MOD_HIGH` / `MOD_MEDIUM` / `MOD_LOW` (severity floors), `MOD_AUTO_RESTRICT_HOURS` (default 72). Note that automation only ever `restrict`s, never bans.

- [ ] **Step 3: Write the escalation runbook** in `docs/05_operations/02_runbooks.md` per spec §6 (evidence already preserved → restrict already auto-applied → founder same-day review → if credible: ban + preserve + report to the authority counsel designates; no automated external reporting is built; Bangladesh reporting obligation is a legal-counsel question folded into the pending legal sign-off).

- [ ] **Step 4: Add the moderation §** to `docs/08_security/05_content_moderation.md` and the new endpoints to `docs/01_development/06_api_and_websocket.md`; update the due-diligence scorecard.

- [ ] **Step 5: Commit**

```bash
git add client/public/TOS.md client/public/PRIVACY.md docs CLAUDE.md technical-due-diligence-audit_2026-05-30.md
git commit -m "docs(moderation): disclosure line, env vars, escalation runbook, KB updates"
```

---

## Notes / out of scope (from spec §1, §5, §10)

- **Audio/image moderation** — voice is off (Phase 1) and there are no image DMs, so nothing to scan. Do not build it.
- **Automated NCMEC / external reporting** — not built; evidence preservation + founder runbook only. The actual Bangladesh reporting obligation is a legal-counsel question in the pending legal sign-off.
- **Custom ML / appeals workflow / SMS risk step-up** — separate; this pipeline only *feeds* the step-up heuristics via `getModerationSignals`.
- **Stricter policy for public posts/comments vs DMs** (e.g. medium-severity auto-hide) — deliberately excluded (YAGNI until volume proves need; spec §10.3).

## Self-review notes

- Spec §5.1 (provider seam) → Task 1; §5.1 policy module → Task 2; §5.3 (flags table, thresholds, auto-actions) → Tasks 3–6; §5.3 signal aggregation → Task 7; §5.4 (queue) → Tasks 8–9; §5.4 (digest) + §7 retention → Task 10; §6 runbook + §7 disclosure + §9 docs → Task 11. §5.2 (async, fail-open hook points) → Tasks 5–6.
- Two APIs to confirm against live code before implementing Task 5: the exact `InsertModerationAction` shape (`server/storage.ts:2069` — `createBy`/`createdBy` nullability for `source:'auto'`) and the security-log helper name in `server/logger.ts`. Both are read-and-match, not new design.
- Auto-action invariant enforced in code + tested (Task 5): `restrict` only, never `ban`; idempotent via `getActiveRestriction`.
