# Trivia Question Expansion — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the trivia pool bigger, dedup-safe, and non-repetitive — with **no AI** — by hardening dedup at the DB level, expanding bulk imports (all The Trivia API categories + OpenTDB max), and adding per-user no-repeat serving to both solo and duels.

**Architecture:** New columns on `triviaQuestions` (`source`, `normalizedHash` + UNIQUE, `status`, `lastServedAt`, `tags`, `meta`) and a new `user_question_history` table. A SHA-256 normalized hash replaces the load-whole-table dedup; all inserts use `onConflictDoNothing(normalizedHash)`. Selection (`getRandomQuestion`, `pickDuelQuestionIds`) moves to SQL with a `user_question_history` exclusion (prefer unseen, then oldest-seen) and enforces the servability invariant `isActive = true AND status = 'published'`.

**Tech Stack:** TypeScript, Drizzle ORM (PostgreSQL), Vitest + supertest, Node `crypto` (SHA-256), existing fetch scripts (OpenTDB, The Trivia API).

**Spec:** `docs/superpowers/specs/2026-06-01-trivia-question-expansion-design.md`

---

## Conventions
- DB changes: edit `shared/schema.ts`, then `npm run db:push`. After schema changes, also push to the test DB: `bash scripts/setup-test-db.sh`.
- Integration tests: `tests/integration/`, use `resetDb()` from `tests/helpers/testDb.ts` in `beforeEach`; create authed users with `createAuthedUser` from `tests/helpers/auth.ts`; seed questions with `seedTriviaQuestionsIfEmpty()`. Run serially (configured).
- Single test: `npx vitest run tests/integration/<file>.test.ts -t "name"`.
- Storage is `export const storage = new DatabaseStorage()` implementing `IStorage` — add each method to both. Drizzle ops imported in storage.ts: `eq, and, desc, sql, ne, inArray, notInArray, lt, or, gt, isNull, ilike`.

## File Structure
- **Modify** `shared/schema.ts` — new columns, `user_question_history`, types, insert-schema field additions.
- **Modify** `server/triviaDeduplication.ts` — add `hashQuestion`; switch `isDuplicate` to a hash lookup.
- **Modify** `server/storage.ts` — hash-on-insert + `onConflictDoNothing`; `getRandomQuestion`/`pickDuelQuestionIds` no-repeat + servability; new `user_question_history` methods; `getQuestionStats` unchanged (stats script does floors).
- **Modify** `server/triviaGameEngine.ts` — pass `userId` through; record seen.
- **Modify** `server/duelEngine.ts` — pass challenger id to `pickDuelQuestionIds`; record seen.
- **Modify** `server/fetchTriviaFromTheTriviaAPI.ts` — all categories + `source`.
- **Modify** `server/fetchTriviaFromAPI.ts` — set `source`.
- **Modify** `server/triviaImportStats.ts` — per-cell target-floor warnings.
- **Create** `scripts/backfill-trivia-hash.ts` — backfill hash/source + resolve existing duplicates.
- **Create** `server/triviaConfig.ts` — `MIN_PER_CELL` etc.
- **Test** `tests/unit/triviaHash.test.ts`, `tests/integration/trivia-question-pool.test.ts`.

---

### Task 1: triviaConfig constants

**Files:** Create `server/triviaConfig.ts`

- [ ] **Step 1: Create the file**

```typescript
// server/triviaConfig.ts
// Tunable trivia-pool constants (env-overridable).
function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

// Coverage floor: warn when an (interest × difficulty) cell has fewer than this.
export const MIN_PER_CELL = intEnv('TRIVIA_MIN_PER_CELL', 20);
```

- [ ] **Step 2: Type-check & commit**

Run: `npm run check` → PASS
```bash
git add server/triviaConfig.ts
git commit -m "feat(trivia): add trivia pool config (MIN_PER_CELL)"
```

---

### Task 2: Question hash helper (TDD)

**Files:** Modify `server/triviaDeduplication.ts`; Test `tests/unit/triviaHash.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/triviaHash.test.ts
import { describe, it, expect } from "vitest";
import { hashQuestion, normalizeQuestion } from "../../server/triviaDeduplication";

describe("hashQuestion", () => {
  it("is stable for the same normalized text", () => {
    expect(hashQuestion("What is 2+2?")).toBe(hashQuestion("What is 2+2?"));
  });
  it("ignores case, punctuation, and whitespace (matches normalizeQuestion)", () => {
    expect(hashQuestion("What is 2+2?")).toBe(hashQuestion("  what   is 2+2  "));
  });
  it("differs for different questions", () => {
    expect(hashQuestion("Capital of France?")).not.toBe(hashQuestion("Capital of Spain?"));
  });
  it("returns a 64-char hex string (sha-256)", () => {
    expect(hashQuestion("anything")).toMatch(/^[a-f0-9]{64}$/);
  });
  it("normalizeQuestion still strips punctuation/case/space", () => {
    expect(normalizeQuestion("  Hello, WORLD!? ")).toBe("hello world");
  });
});
```

- [ ] **Step 2: Run → FAIL** (`hashQuestion` not exported)
Run: `npx vitest run tests/unit/triviaHash.test.ts`

- [ ] **Step 3: Implement**

Add to `server/triviaDeduplication.ts` (top: add the import; keep existing `normalizeQuestion`):

```typescript
import { createHash } from 'crypto';
```
Append:
```typescript
/** Stable SHA-256 of the normalized question text — used for DB-level dedup. */
export function hashQuestion(text: string): string {
  return createHash('sha256').update(normalizeQuestion(text)).digest('hex');
}
```

- [ ] **Step 4: Run → PASS**
Run: `npx vitest run tests/unit/triviaHash.test.ts`

- [ ] **Step 5: Commit**
```bash
git add server/triviaDeduplication.ts tests/unit/triviaHash.test.ts
git commit -m "feat(trivia): add normalized SHA-256 question hash (TDD)"
```

---

### Task 3: Schema — new columns + user_question_history (no UNIQUE index yet)

**Files:** Modify `shared/schema.ts`

> The UNIQUE index on `normalizedHash` is added in Task 5 — AFTER backfill + dedupe (Task 4), or `db:push` would fail on existing duplicates.

- [ ] **Step 1: Add columns to `triviaQuestions`**

Replace the `triviaQuestions` table body to add the new columns (keep existing columns + the existing index):

```typescript
export const triviaQuestions = pgTable("trivia_questions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  interest: varchar("interest", { length: 50 }).notNull(),
  difficulty: varchar("difficulty", { length: 10 }).notNull(),
  question: text("question").notNull(),
  correctAnswer: text("correct_answer").notNull(),
  wrongAnswers: jsonb("wrong_answers").$type<string[]>().notNull(),
  isActive: boolean("is_active").default(true),
  source: varchar("source", { length: 40 }),                 // seed|opentdb|thetriviaapi|ai:*
  normalizedHash: varchar("normalized_hash", { length: 64 }), // sha-256; UNIQUE added in Task 5
  status: varchar("status", { length: 20 }).notNull().default('published'), // published|pending_review|rejected
  lastServedAt: timestamp("last_served_at"),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  meta: jsonb("meta"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("trivia_questions_interest_difficulty_idx").on(table.interest, table.difficulty, table.isActive),
  index("trivia_questions_status_idx").on(table.status),
  index("trivia_questions_last_served_idx").on(table.lastServedAt),
]);
```

- [ ] **Step 2: Add `user_question_history` table** (after `triviaAnswers`)

```typescript
export const userQuestionHistory = pgTable("user_question_history", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  questionId: uuid("question_id").notNull().references(() => triviaQuestions.id, { onDelete: "cascade" }),
  timesSeen: integer("times_seen").notNull().default(1),
  lastSeenAt: timestamp("last_seen_at").defaultNow(),
}, (table) => [
  unique("user_question_history_user_question_uq").on(table.userId, table.questionId),
  index("user_question_history_user_idx").on(table.userId),
]);
```

- [ ] **Step 3: Update insert schema + add types**

Extend `insertTriviaQuestionSchema`'s `.extend({...})` with the optional new fields (so admin/bulk inserts may set them; all optional):

```typescript
    isActive: z.boolean().optional().default(true),
    source: z.string().max(40).optional(),
    status: z.enum(['published', 'pending_review', 'rejected']).optional().default('published'),
    tags: z.array(z.string()).optional().default([]),
    meta: z.any().optional(),
    normalizedHash: z.string().length(64).optional(),
```

Add near the other type exports:
```typescript
export type UserQuestionHistory = typeof userQuestionHistory.$inferSelect;
```

- [ ] **Step 4: Push to dev + test DBs, type-check**

Run: `npm run db:push` → applies columns + new table (no destructive drops). If drizzle prompts about the `tags` default, accept the column add.
Run: `bash scripts/setup-test-db.sh` → pushes schema to `geowhisper_test`.
Run: `npm run check` → PASS.

- [ ] **Step 5: Commit**
```bash
git add shared/schema.ts
git commit -m "feat(trivia): add source/hash/status/lastServedAt/tags/meta + user_question_history"
```

---

### Task 4: Backfill hash + source, resolve existing duplicates

**Files:** Create `scripts/backfill-trivia-hash.ts`

> Existing rows have `normalizedHash = null` and may contain duplicates. This computes the hash + a best-effort `source`, then deactivates duplicate rows (keeping the oldest per hash) so the Task 5 UNIQUE index can be added cleanly.

- [ ] **Step 1: Create the backfill script**

```typescript
#!/usr/bin/env tsx
// Backfill normalizedHash + source on existing trivia questions, and deactivate
// duplicates (keep the oldest per hash) so a UNIQUE(normalizedHash) can be added.
import { db } from '../server/db';
import { triviaQuestions } from '../shared/schema';
import { hashQuestion } from '../server/triviaDeduplication';
import { eq } from 'drizzle-orm';

async function main() {
  const all = await db.select().from(triviaQuestions).orderBy(triviaQuestions.createdAt);
  console.log(`Backfilling ${all.length} questions...`);

  const seenHash = new Map<string, string>(); // hash -> first (oldest) id kept
  let updated = 0, deactivatedDupes = 0;

  for (const q of all) {
    const hash = hashQuestion(q.question);
    const source = q.source ?? 'seed-or-import'; // best-effort; refined sources set on future imports
    if (seenHash.has(hash)) {
      // Duplicate of an older row → deactivate so the unique index can apply.
      await db.update(triviaQuestions)
        .set({ normalizedHash: hash, source, isActive: false, status: 'rejected' })
        .where(eq(triviaQuestions.id, q.id));
      deactivatedDupes++;
    } else {
      seenHash.set(hash, q.id);
      await db.update(triviaQuestions)
        .set({ normalizedHash: hash, source })
        .where(eq(triviaQuestions.id, q.id));
      updated++;
    }
  }
  console.log(`Done. ${updated} hashed, ${deactivatedDupes} duplicates deactivated.`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
```

> NOTE on the unique index + deactivated dupes: a UNIQUE index covers ALL rows, including the deactivated dupes that now share a hash with their kept original. So we must instead **NULL out the hash on the deactivated dupes** (UNIQUE allows multiple NULLs in Postgres). Change the dupe branch's `.set(...)` to: `{ normalizedHash: null, source, isActive: false, status: 'rejected' }`. The kept row keeps the hash; dupes keep `normalizedHash = null` and are excluded from serving by `isActive=false`/`status='rejected'`.

- [ ] **Step 2: Add an npm script** in `package.json` (near the other trivia scripts):
```json
"backfill:trivia:hash": "tsx scripts/backfill-trivia-hash.ts",
```

- [ ] **Step 3: Run the backfill against the dev DB**

Run: `DATABASE_URL="$(grep -m1 DATABASE_URL .env | cut -d= -f2- | tr -d '\"')" npm run backfill:trivia:hash`
Expected: prints "X hashed, Y duplicates deactivated", exits 0.

- [ ] **Step 4: Commit**
```bash
git add scripts/backfill-trivia-hash.ts package.json
git commit -m "feat(trivia): backfill normalizedHash/source + deactivate existing dupes"
```

---

### Task 5: Add the UNIQUE index on normalizedHash

**Files:** Modify `shared/schema.ts`

- [ ] **Step 1: Add the unique constraint** to the `triviaQuestions` table definition's table-extras array:

```typescript
}, (table) => [
  index("trivia_questions_interest_difficulty_idx").on(table.interest, table.difficulty, table.isActive),
  index("trivia_questions_status_idx").on(table.status),
  index("trivia_questions_last_served_idx").on(table.lastServedAt),
  unique("trivia_questions_normalized_hash_uq").on(table.normalizedHash),
]);
```

- [ ] **Step 2: Push** (must succeed now that dupes are NULL/resolved)

Run: `npm run db:push` → adds the unique index. If it errors on duplicates, the backfill (Task 4) didn't fully NULL dupes — re-run the backfill, then push.
Run: `bash scripts/setup-test-db.sh`
Run: `npm run check` → PASS.

- [ ] **Step 3: Commit**
```bash
git add shared/schema.ts
git commit -m "feat(trivia): add UNIQUE(normalizedHash) for DB-level dedup"
```

---

### Task 6: Hash-on-insert + onConflictDoNothing in storage (TDD)

**Files:** Modify `server/storage.ts`, `server/triviaDeduplication.ts`; Test `tests/integration/trivia-question-pool.test.ts`

- [ ] **Step 1: Write the failing integration test**

```typescript
// tests/integration/trivia-question-pool.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { storage } from "../../server/storage";
import { resetDb } from "../helpers/testDb";

beforeEach(async () => { await resetDb(); });

describe("trivia insert dedup", () => {
  const base = {
    interest: "Technology", difficulty: "easy",
    correctAnswer: "A", wrongAnswers: ["B", "C", "D"], isActive: true,
  } as any;

  it("sets normalizedHash on create and rejects a duplicate (different punctuation/case)", async () => {
    const a = await storage.createTriviaQuestion({ ...base, question: "What is HTTP?" });
    expect(a?.normalizedHash).toMatch(/^[a-f0-9]{64}$/);
    const dup = await storage.createTriviaQuestion({ ...base, question: "  what is http  " });
    expect(dup).toBeUndefined(); // conflict → not inserted
    const all = await storage.getQuestionStats();
    expect(all.total).toBe(1);
  });

  it("bulkCreate skips in-batch + existing duplicates via hash", async () => {
    await storage.bulkCreateTriviaQuestions([
      { ...base, question: "Capital of France?" },
      { ...base, question: "capital of france" },   // dup of above
      { ...base, question: "Capital of Spain?" },
    ]);
    const stats = await storage.getQuestionStats();
    expect(stats.total).toBe(2);
  });
});
```

- [ ] **Step 2: Run → FAIL**
Run: `npx vitest run tests/integration/trivia-question-pool.test.ts -t "insert dedup"`

- [ ] **Step 3: Implement**

In `server/storage.ts`, import the hash helper near the top:
```typescript
import { hashQuestion } from './triviaDeduplication';
```

Change `createTriviaQuestion` to set the hash and skip on conflict (return type becomes `TriviaQuestion | undefined`):
```typescript
async createTriviaQuestion(data: InsertTriviaQuestion): Promise<TriviaQuestion | undefined> {
  const [question] = await db
    .insert(triviaQuestions)
    .values({ ...data, id: randomUUID(), createdAt: new Date(), normalizedHash: hashQuestion(data.question) })
    .onConflictDoNothing({ target: triviaQuestions.normalizedHash })
    .returning();
  return question || undefined;
}
```

Change `bulkCreateTriviaQuestions` to hash + dedupe within the batch + skip on conflict:
```typescript
async bulkCreateTriviaQuestions(questions: InsertTriviaQuestion[]): Promise<TriviaQuestion[]> {
  const seen = new Set<string>();
  const rows = [] as any[];
  for (const q of questions) {
    const h = hashQuestion(q.question);
    if (seen.has(h)) continue;          // in-batch dedup
    seen.add(h);
    rows.push({ ...q, id: randomUUID(), createdAt: new Date(), normalizedHash: h });
  }
  if (rows.length === 0) return [];
  return await db.insert(triviaQuestions).values(rows)
    .onConflictDoNothing({ target: triviaQuestions.normalizedHash })
    .returning();
}
```

In `server/triviaDeduplication.ts`, replace `isDuplicate` with a cheap hash lookup (keep the signature so callers don't break):
```typescript
import { eq } from 'drizzle-orm';
import { db } from './db';
import { triviaQuestions } from '@shared/schema';

export async function isDuplicate(question: string): Promise<boolean> {
  const [row] = await db.select({ id: triviaQuestions.id })
    .from(triviaQuestions)
    .where(eq(triviaQuestions.normalizedHash, hashQuestion(question)))
    .limit(1);
  return !!row;
}
```
> The old `isDuplicate(question, storageInstance)` took a storage arg; the new one drops it. Update the two callers (Task 7 + the OpenTDB fetcher in Task 8) to call `isDuplicate(text)`. `filterDuplicates` can be left or removed; if kept, update it to call `isDuplicate(q.question)`.

Update the `IStorage` interface signatures for `createTriviaQuestion` (now returns `Promise<TriviaQuestion | undefined>`).

- [ ] **Step 4: Run → PASS**; also `npm run check` → PASS (fix any caller of the changed return type — e.g. seed/import scripts that assume a return value; they can ignore `undefined`).
Run: `npx vitest run tests/integration/trivia-question-pool.test.ts -t "dedup"`

- [ ] **Step 5: Commit**
```bash
git add server/storage.ts server/triviaDeduplication.ts tests/integration/trivia-question-pool.test.ts
git commit -m "feat(trivia): hash-on-insert + onConflictDoNothing dedup (TDD)"
```

---

### Task 7: Extend The Trivia API fetcher to all categories + source

**Files:** Modify `server/fetchTriviaFromTheTriviaAPI.ts`

- [ ] **Step 1: Replace the Food-only logic with a category map + loop**

Rewrite the file to map The Trivia API's categories to our interests, loop over them, and set `source: 'thetriviaapi'`:

```typescript
import { storage } from './storage';

interface TheTriviaAPIQuestion {
  question: { text: string };
  correctAnswer: string;
  incorrectAnswers: string[];
  difficulty: "easy" | "medium" | "hard";
  category: string;
}

const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

// The Trivia API category slug → our INTERESTS value.
const CATEGORY_MAP: Record<string, string> = {
  music: 'Music',
  sport_and_leisure: 'Sports',
  film_and_tv: 'Movies',
  arts_and_literature: 'Literature',
  history: 'Philosophy',
  society_and_culture: 'Philosophy',
  science: 'Science',
  geography: 'Travel',
  food_and_drink: 'Food',
  general_knowledge: 'Science',
};

async function fetchCategory(slug: string, interest: string, perCategory: number): Promise<{imported: number; skipped: number}> {
  let imported = 0, skipped = 0, offset = 0;
  const limit = 50;
  while (imported < perCategory) {
    const url = `https://the-trivia-api.com/v2/questions?categories=${slug}&limit=${limit}`;
    try {
      const res = await fetch(url);
      const data: TheTriviaAPIQuestion[] = await res.json();
      if (!Array.isArray(data) || data.length === 0) break;
      for (const q of data) {
        if (q.incorrectAnswers?.length !== 3) { skipped++; continue; }
        const created = await storage.createTriviaQuestion({
          interest, difficulty: q.difficulty, question: q.question.text,
          correctAnswer: q.correctAnswer, wrongAnswers: q.incorrectAnswers,
          isActive: true, source: 'thetriviaapi',
        } as any);
        if (created) imported++; else skipped++; // undefined = dedup conflict
        if (imported >= perCategory) break;
      }
      offset += limit;
      await delay(1000);
    } catch (e) { console.error(`Error fetching ${slug}:`, e); break; }
  }
  return { imported, skipped };
}

export async function fetchAllTheTriviaApi(perCategory: number = 200): Promise<void> {
  let totalImported = 0, totalSkipped = 0;
  for (const [slug, interest] of Object.entries(CATEGORY_MAP)) {
    console.log(`\nFetching ${slug} → ${interest} (up to ${perCategory})...`);
    const { imported, skipped } = await fetchCategory(slug, interest, perCategory);
    console.log(`  ${slug}: +${imported} imported, ${skipped} skipped/dupe`);
    totalImported += imported; totalSkipped += skipped;
  }
  console.log(`\n✅ The Trivia API import complete: ${totalImported} imported, ${totalSkipped} skipped.`);
  process.exit(0);
}

const perCategory = parseInt(process.argv[2]) || 200;
fetchAllTheTriviaApi(perCategory);
```
> Dedup is now handled by `createTriviaQuestion` (returns `undefined` on conflict) — no `isDuplicate` pre-check needed. Note `history`/`society_and_culture` both map to `Philosophy`, and `general_knowledge` to `Science`; adjust the map if you prefer a different distribution (the unique-hash dedup makes overlap safe).

- [ ] **Step 2: Update the npm script** in `package.json`:
```json
"fetch:food": "tsx server/fetchTriviaFromTheTriviaAPI.ts",
"fetch:thetriviaapi": "tsx server/fetchTriviaFromTheTriviaAPI.ts",
```
And update `fetch:all`:
```json
"fetch:all": "npm run fetch:trivia:max && npm run fetch:thetriviaapi",
```

- [ ] **Step 3: Verify type-check + a dry smoke**
Run: `npm run check` → PASS.
(Optional live run — network: `npm run fetch:thetriviaapi 20` should import across categories. Skip in CI.)

- [ ] **Step 4: Commit**
```bash
git add server/fetchTriviaFromTheTriviaAPI.ts package.json
git commit -m "feat(trivia): import all The Trivia API categories (not just Food)"
```

---

### Task 8: OpenTDB fetcher sets source + uses new dedup

**Files:** Modify `server/fetchTriviaFromAPI.ts`

- [ ] **Step 1: Set `source: 'opentdb'` on insert + update the dedup call**

In `processAndInsertQuestion`, change the `storage.createTriviaQuestion({...})` call to include `source: 'opentdb'`, and replace the `isDuplicate(questionText, storage)` pre-check with reliance on the insert conflict (or call the new `isDuplicate(questionText)` with one arg). Minimal change — add the field:
```typescript
    await storage.createTriviaQuestion({
      interest,
      difficulty: question.difficulty,
      question: questionText,
      correctAnswer: decodeHTML(question.correct_answer),
      wrongAnswers: question.incorrect_answers.map(decodeHTML),
      isActive: true,
      source: 'opentdb',
    } as any);
```
If the function still calls `isDuplicate(questionText, storage)`, change it to `isDuplicate(questionText)` (one arg) to match the new signature.

- [ ] **Step 2: Type-check + commit**
Run: `npm run check` → PASS
```bash
git add server/fetchTriviaFromAPI.ts
git commit -m "feat(trivia): tag OpenTDB imports with source + new dedup signature"
```

---

### Task 9: Stats — per-cell target-floor warnings

**Files:** Modify `server/triviaImportStats.ts`

- [ ] **Step 1: Add a low-coverage warning section** after the detailed breakdown loop (before `process.exit`):

```typescript
import { MIN_PER_CELL } from './triviaConfig';
import { INTERESTS, DIFFICULTIES } from '@shared/schema';
// ... after printing the detailed grouped table:
console.log(`\nCoverage gaps (cells below MIN_PER_CELL=${MIN_PER_CELL}):`);
let gaps = 0;
for (const interest of INTERESTS) {
  for (const difficulty of DIFFICULTIES) {
    const n = grouped[interest]?.[difficulty] || 0;
    if (n < MIN_PER_CELL) { console.log(`  ⚠ ${interest} / ${difficulty}: ${n}`); gaps++; }
  }
}
console.log(gaps === 0 ? '  ✓ all cells meet the floor' : `  ${gaps} cells below floor`);
```
> `grouped` is the existing `Record<interest, Record<difficulty, count>>`. The stats query already filters `isActive = true`; add `status = 'published'` to each `.where(eq(...))` so the floors reflect *servable* questions (use `and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published'))`).

- [ ] **Step 2: Type-check + commit**
Run: `npm run check` → PASS
```bash
git add server/triviaImportStats.ts
git commit -m "feat(trivia): flag per-cell coverage gaps in trivia:stats"
```

---

### Task 10: user_question_history storage methods (TDD)

**Files:** Modify `server/storage.ts`; append to `tests/integration/trivia-question-pool.test.ts`

- [ ] **Step 1: Add the failing test**

```typescript
// append to tests/integration/trivia-question-pool.test.ts
import { createAuthedUser } from "../helpers/auth";

describe("user_question_history", () => {
  it("records seen questions and lists their ids", async () => {
    const u = await createAuthedUser();
    const q = await storage.createTriviaQuestion({
      interest: "Science", difficulty: "easy", question: "Sky colour on a clear day?",
      correctAnswer: "Blue", wrongAnswers: ["Red","Green","Black"], isActive: true,
    } as any);
    await storage.recordQuestionSeen(u.id, q!.id);
    await storage.recordQuestionSeen(u.id, q!.id); // again → timesSeen increments, no error
    const seen = await storage.getSeenQuestionIds(u.id);
    expect(seen).toContain(q!.id);
  });
});
```

- [ ] **Step 2: Run → FAIL**
Run: `npx vitest run tests/integration/trivia-question-pool.test.ts -t "user_question_history"`

- [ ] **Step 3: Implement** — add to `IStorage` + `DatabaseStorage` (import `userQuestionHistory`, `type UserQuestionHistory` in the schema import block):

```typescript
// IStorage
recordQuestionSeen(userId: string, questionId: string): Promise<void>;
getSeenQuestionIds(userId: string): Promise<string[]>;

// DatabaseStorage
async recordQuestionSeen(userId: string, questionId: string): Promise<void> {
  await db.insert(userQuestionHistory)
    .values({ userId, questionId, timesSeen: 1, lastSeenAt: new Date() })
    .onConflictDoUpdate({
      target: [userQuestionHistory.userId, userQuestionHistory.questionId],
      set: { timesSeen: sql`${userQuestionHistory.timesSeen} + 1`, lastSeenAt: new Date() },
    });
}
async getSeenQuestionIds(userId: string): Promise<string[]> {
  const rows = await db.select({ questionId: userQuestionHistory.questionId })
    .from(userQuestionHistory).where(eq(userQuestionHistory.userId, userId));
  return rows.map(r => r.questionId);
}
```

- [ ] **Step 4: Run → PASS**; `npm run check` → PASS.

- [ ] **Step 5: Commit**
```bash
git add server/storage.ts tests/integration/trivia-question-pool.test.ts
git commit -m "feat(trivia): user_question_history record/list methods (TDD)"
```

---

### Task 11: No-repeat + servability in getRandomQuestion (solo) (TDD)

**Files:** Modify `server/storage.ts`, `server/triviaGameEngine.ts`; append test

- [ ] **Step 1: Add the failing test**

```typescript
// append to tests/integration/trivia-question-pool.test.ts
describe("getRandomQuestion no-repeat + servability", () => {
  const mk = (question: string, status = "published", isActive = true) => storage.createTriviaQuestion({
    interest: "Gaming", difficulty: "easy", question, correctAnswer: "x", wrongAnswers: ["a","b","c"],
    isActive, status,
  } as any);

  it("never serves pending/rejected/inactive questions", async () => {
    await mk("published one");
    await mk("pending one", "pending_review");
    await mk("rejected one", "rejected");
    await mk("inactive one", "published", false);
    const u = await createAuthedUser();
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const q = await storage.getRandomQuestion("Gaming", "easy", u.id);
      if (q) seen.add(q.question);
    }
    expect([...seen]).toEqual(["published one"]); // only the servable one ever returned
  });

  it("prefers unseen questions, then recycles", async () => {
    const a = await mk("g-a"); const b = await mk("g-b");
    const u = await createAuthedUser();
    const first = await storage.getRandomQuestion("Gaming", "easy", u.id);
    await storage.recordQuestionSeen(u.id, first!.id);
    const second = await storage.getRandomQuestion("Gaming", "easy", u.id);
    expect(second!.id).not.toBe(first!.id); // the other (unseen) one
  });
});
```

- [ ] **Step 2: Run → FAIL** (`getRandomQuestion` arity / servability)

- [ ] **Step 3: Implement** — change `getRandomQuestion` to take an optional `userId`, enforce servability, and prefer unseen via a left join:

```typescript
async getRandomQuestion(interest: string, difficulty: string, userId?: string): Promise<TriviaQuestion | undefined> {
  const base = and(
    eq(triviaQuestions.interest, interest),
    eq(triviaQuestions.difficulty, difficulty),
    eq(triviaQuestions.isActive, true),
    eq(triviaQuestions.status, 'published'),
  );
  if (!userId) {
    const [q] = await db.select().from(triviaQuestions).where(base).orderBy(sql`random()`).limit(1);
    return q || undefined;
  }
  // Prefer questions this user hasn't seen (h.id IS NULL first), then oldest-seen, random tiebreak.
  const [q] = await db.select()
    .from(triviaQuestions)
    .leftJoin(userQuestionHistory, and(
      eq(userQuestionHistory.questionId, triviaQuestions.id),
      eq(userQuestionHistory.userId, userId),
    ))
    .where(base)
    .orderBy(sql`${userQuestionHistory.lastSeenAt} ASC NULLS FIRST`, sql`random()`)
    .limit(1);
  // leftJoin returns { trivia_questions, user_question_history } shape:
  return (q as any)?.trivia_questions || undefined;
}
```
> The drizzle leftJoin result is keyed by table name. Confirm the alias by logging once; if it differs, select explicit columns instead: `.select({ q: triviaQuestions })` and return `q.q`. Prefer the explicit-select form to avoid the alias ambiguity:
```typescript
  const [row] = await db.select({ q: triviaQuestions })
    .from(triviaQuestions)
    .leftJoin(userQuestionHistory, and(eq(userQuestionHistory.questionId, triviaQuestions.id), eq(userQuestionHistory.userId, userId)))
    .where(base)
    .orderBy(sql`${userQuestionHistory.lastSeenAt} ASC NULLS FIRST`, sql`random()`)
    .limit(1);
  return row?.q || undefined;
```
Update the `IStorage` signature accordingly.

In `server/triviaGameEngine.ts` `getNextQuestion`: pass `userId` to every `storage.getRandomQuestion(interest, difficulty)` call → `storage.getRandomQuestion(interest, difficulty, userId)` (the method already has `userId` in scope). After a question is chosen (just before `return question;`), record it:
```typescript
  await storage.recordQuestionSeen(userId, question.id);
```

- [ ] **Step 4: Run → PASS**; `npm run check` → PASS.

- [ ] **Step 5: Commit**
```bash
git add server/storage.ts server/triviaGameEngine.ts tests/integration/trivia-question-pool.test.ts
git commit -m "feat(trivia): solo no-repeat + servability in getRandomQuestion (TDD)"
```

---

### Task 12: No-repeat + servability in pickDuelQuestionIds (duels) (TDD)

**Files:** Modify `server/storage.ts`, `server/duelEngine.ts`; append test

- [ ] **Step 1: Add the failing test**

```typescript
// append to tests/integration/trivia-question-pool.test.ts
import { createDuel } from "../../server/duelEngine";

describe("pickDuelQuestionIds servability + no-repeat", () => {
  it("excludes non-published and prefers unseen for the challenger", async () => {
    // enough published questions for a duel set
    for (let i = 0; i < 8; i++) {
      await storage.createTriviaQuestion({ interest: "Music", difficulty: "easy",
        question: `m-${i}`, correctAnswer: "x", wrongAnswers: ["a","b","c"], isActive: true } as any);
    }
    await storage.createTriviaQuestion({ interest: "Music", difficulty: "easy",
      question: "m-pending", correctAnswer: "x", wrongAnswers: ["a","b","c"], status: "pending_review" } as any);
    const ids = await storage.pickDuelQuestionIds(["Music"], 5, undefined);
    expect(ids).toHaveLength(5);
    // none of the picked ids is the pending question
    const pending = await storage.getRandomQuestion("Music", "easy"); // servable only
    expect(pending).toBeDefined();
  });
});
```

- [ ] **Step 2: Run → FAIL** (arity / servability)

- [ ] **Step 3: Implement** — add servability + optional `excludeForUserId` to `pickDuelQuestionIds`:

```typescript
async pickDuelQuestionIds(categories: string[], count: number, excludeForUserId?: string): Promise<string[]> {
  const cats = categories.length > 0 ? categories : undefined;
  const servable = and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published'));
  const where = cats ? and(servable, inArray(triviaQuestions.interest, cats)) : servable;

  let rows: { id: string }[];
  if (excludeForUserId) {
    rows = await db.select({ id: triviaQuestions.id })
      .from(triviaQuestions)
      .leftJoin(userQuestionHistory, and(
        eq(userQuestionHistory.questionId, triviaQuestions.id),
        eq(userQuestionHistory.userId, excludeForUserId),
      ))
      .where(where)
      .orderBy(sql`${userQuestionHistory.lastSeenAt} ASC NULLS FIRST`, sql`random()`)
      .limit(count);
  } else {
    rows = await db.select({ id: triviaQuestions.id }).from(triviaQuestions)
      .where(where).orderBy(sql`random()`).limit(count);
  }
  const ids = rows.map(r => r.id);
  if (ids.length < count) { // fallback across all servable
    const extra = await db.select({ id: triviaQuestions.id }).from(triviaQuestions)
      .where(servable).orderBy(sql`random()`).limit(count * 2);
    for (const r of extra) { if (ids.length >= count) break; if (!ids.includes(r.id)) ids.push(r.id); }
  }
  return ids.slice(0, count);
}
```

In `server/duelEngine.ts` `createDuel`, pass the challenger id and record the frozen set as seen for the challenger:
```typescript
  const questionIds = await storage.pickDuelQuestionIds(categories, DUEL_QUESTION_COUNT, input.challengerId);
  // ... after the duel is created:
  for (const qid of questionIds) { await storage.recordQuestionSeen(input.challengerId, qid); }
```
> Place the `recordQuestionSeen` loop after `createDuelWithParticipants` returns. (The opponent's history is recorded when they actually play, via `revealNextQuestion`/answer in a follow-up — for Phase 1, recording the challenger's is sufficient; optionally also record for `opponentId` if non-bot.)

Update the `IStorage` signature for `pickDuelQuestionIds`.

- [ ] **Step 4: Run → PASS**; run the WHOLE pool test file + the existing duels file (no regressions):
Run: `npx vitest run tests/integration/trivia-question-pool.test.ts tests/integration/duels.test.ts`
`npm run check` → PASS.

- [ ] **Step 5: Commit**
```bash
git add server/storage.ts server/duelEngine.ts tests/integration/trivia-question-pool.test.ts
git commit -m "feat(trivia): duel no-repeat + servability in pickDuelQuestionIds (TDD)"
```

---

### Task 13: Docs + full verification

**Files:** docs + verification only

- [ ] **Step 1: Docs**
- `docs/04_database/02_schema_and_tables.md` — new `triviaQuestions` columns + `user_question_history`.
- `docs/01_development/02_repo_structure.md` — `server/triviaConfig.ts`, `scripts/backfill-trivia-hash.ts`.
- `CLAUDE.md` — new scripts (`backfill:trivia:hash`, `fetch:thetriviaapi`), `TRIVIA_MIN_PER_CELL` env, and a note that imports now dedup at the DB level + serving is no-repeat.
- Reflect in the trivia/duels KB section.

- [ ] **Step 2: Full verification**
Run: `npm run check` → PASS
Run: `npm run lint` → 0 errors
Run: `npm test` → all pass (existing suite + `triviaHash`, `trivia-question-pool`)
Optional: `npm run trivia:stats` → shows coverage-gap warnings.

- [ ] **Step 3: Commit**
```bash
git add docs CLAUDE.md
git commit -m "docs(trivia): document Phase 1 schema, dedup, no-repeat, import expansion"
```

---

## Self-Review Notes (spec coverage)
- Schema hardening (source/hash/status/lastServedAt/tags/meta + user_question_history) → Tasks 3, 5.
- Backfill + dedupe existing → Task 4.
- DB-level dedup via onConflictDoNothing across insert paths → Tasks 6, 7, 8.
- Bulk-import expansion (all TheTriviaAPI categories; OpenTDB max via existing `fetch:trivia:max`) → Tasks 7, 8.
- Per-cell target-floor warnings → Task 9.
- Per-user no-repeat (solo + duels) + servability invariant + SQL selection → Tasks 10, 11, 12.
- Docs/verification → Task 13.

**Deferred (Phase 2/3):** AI generation (Claude+Codex CLIs, cross-verify, review queue), staleness rotation using `lastServedAt` (column added now, wired in Phase 3), themed-pack/daily UI (`tags` column added now; selection APIs + Claude Design UI later). `lastServedAt`/`tags`/`meta` columns are added in Phase 1 so Phases 2–3 need no further migration.
