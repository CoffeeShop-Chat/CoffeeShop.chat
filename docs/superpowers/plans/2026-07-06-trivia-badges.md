# Trivia Badge System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Public per-category badges ("Tech Genius", "Science Guru") earned by skill+activity thresholds in human-vs-human trivia duels, surfacing holders at the top of the active-users list.

**Architecture:** A new `user_category_stats` aggregate table is incremented inside the existing duel settlement transaction (plus the expiry path); badge status is **derived at read time** (`server/badges.ts`) so dormancy needs no scheduler. A self-healing startup migration backfills history. Read path attaches `primaryBadge`/`badgeCount`/`badges` to existing payloads and re-sorts discovery.

**Tech Stack:** Drizzle ORM (PostgreSQL), Express, Vitest + supertest, React (web), React Native + react-native-paper (mobile).

**Spec:** `docs/superpowers/specs/2026-07-06-trivia-badges-design.md` — read it first.

## Global Constraints

- Badge criteria (defaults): `answerCount >= 100`, accuracy `>= 0.80`, `lastQualifyingDuelAt` within **30 days**, holder `isRegistered = true`. Env overrides: `BADGE_MIN_ANSWERS`, `BADGE_MIN_ACCURACY`, `BADGE_ACTIVE_WINDOW_DAYS`.
- Only answers from **completed/expired human-vs-human duels** count (`isBotOpponent === false` AND `opponentId !== null`). Solo trivia sessions and bot duels never count.
- API payloads carry the `interest` key (e.g. `'Technology'`), NEVER display names. Clients render names from `BADGE_NAMES` in `shared/constants.ts`.
- Primary badge ordering: highest `correctCount`, then higher accuracy, then alphabetical `interest`.
- Read path must **fail soft**: a badge-fetch error logs and returns empty — discovery/friends endpoints must never 500 because of badges.
- API response pattern: success `res.json({...})`, error `res.status(4xx).json({ message: '...' })`.
- Never log PII (no coordinates, no username↔location pairs).
- Run `npm run check` (tsc) and targeted tests before every commit. Integration tests need the test DB: run `bash scripts/setup-test-db.sh` once after the schema task.
- Commit messages end with: `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`

## File Map

| File | Action | Responsibility |
|---|---|---|
| `shared/constants.ts` | modify | `BADGE_NAMES` display map |
| `shared/schema.ts` | modify | `userCategoryStats` table + types; `UserWithInterests` badge fields |
| `server/badgeConfig.ts` | create | env-tunable thresholds |
| `server/badges.ts` | create | pure badge derivation + batch read + delta grouping |
| `server/storage.ts` | modify | stats CRUD + settlement extension |
| `server/duelEngine.ts` | modify | write-path wiring (finalize + expiry) |
| `server/migrations/backfillCategoryStats.ts` | create | self-healing table create + backfill |
| `server/index.ts` | modify | wire migration at startup |
| `server/badgeRoutes.ts` | create | `GET /api/me/badges` |
| `server/routes.ts` | modify | discovery sort + payload, public profile badges, route registration |
| `server/friendRoutes.ts` | modify | badge fields on friend payloads |
| `tests/unit/badges.test.ts` | create | criteria matrix, tiebreaks, grouping |
| `tests/integration/badgeStats.test.ts` | create | write path + backfill |
| `tests/integration/badgeRoutes.test.ts` | create | endpoints + sort + friends payload |
| `client/src/components/badges/BadgeChip.tsx` | create | compact chip (web) |
| `client/src/components/badges/BadgeProgress.tsx` | create | own-progress section (web) |
| `client/src/components/users/ActiveUsersTab.tsx` | modify | chip on discovery rows |
| `client/src/components/chat/ChatWindow.tsx` | modify | chip in chat header |
| `client/src/components/ui/user-action-dialog.tsx` | modify | full badge list in profile dialog |
| `client/src/components/profile/ProfileTab.tsx` | modify | mount BadgeProgress |
| `client/src/lib/friendsApi.ts` | modify | badge fields on FriendUser type |
| `mobile/src/services/badgesApi.ts` | create | `/api/me/badges` client |
| `mobile/src/services/friendsApi.ts` | modify | badge fields on FriendUser type |
| `mobile/src/components/BadgeChip.tsx` | create | compact chip (RN) |
| `mobile/src/components/BadgeProgress.tsx` | create | own-progress section (RN) |
| `mobile/src/components/UserCard.tsx` | modify | chip on discovery cards |
| `mobile/src/screens/main/ProfileScreen.tsx` | modify | mount BadgeProgress |
| `docs/design/2026-07-06-trivia-badges-design-prompt.md` | create | Claude Design prompt |
| docs KB + `CLAUDE.md` | modify | documentation (final task) |

---

### Task 1: Schema, constants, and config

**Files:**
- Modify: `shared/constants.ts` (append after `BEAN_REASONS`, ~line 26)
- Modify: `shared/schema.ts` (table after `userGameStats` ~line 531; type near other `$inferSelect` exports; `UserWithInterests` at line 1055)
- Create: `server/badgeConfig.ts`

**Interfaces:**
- Consumes: `INTERESTS` from `shared/constants.ts`.
- Produces: `BADGE_NAMES` map; `userCategoryStats` Drizzle table with composite PK `(userId, interest)`; `UserCategoryStats` type; `BADGE_MIN_ANSWERS: number`, `BADGE_MIN_ACCURACY: number`, `BADGE_ACTIVE_WINDOW_MS: number` from `server/badgeConfig.ts`; `UserWithInterests` gains `primaryBadge?: string | null; badgeCount?: number;`.

- [ ] **Step 1: Add `BADGE_NAMES` to `shared/constants.ts`** (after the `BEAN_REASONS` line):

```typescript
// Badge display names, one per interest category. Display-layer ONLY — the API
// always carries the `interest` key; renaming a badge is an edit here, no migration.
export const BADGE_NAMES: Record<(typeof INTERESTS)[number], string> = {
  Technology: "Tech Genius",
  Sports: "Sports Legend",
  Science: "Science Guru",
  Philosophy: "Philosophy Sage",
  Politics: "Politics Pundit",
  Gaming: "Gaming Master",
  Music: "Music Maestro",
  Art: "Art Connoisseur",
  Literature: "Literature Laureate",
  Movies: "Movie Buff",
  Travel: "Globe Trotter",
  Food: "Food Aficionado",
  Fitness: "Fitness Champion",
  Photography: "Photography Pro",
  Anime: "Anime Otaku",
};
```

- [ ] **Step 2: Add the table to `shared/schema.ts`** directly after the `userGameStats` table (~line 531). Add `primaryKey` to the existing `drizzle-orm/pg-core` import at the top of the file if not already imported:

```typescript
// ─── Trivia Badges ───────────────────────────────────────────────────────────
// Per-user-per-interest duel performance aggregates (spec:
// docs/superpowers/specs/2026-07-06-trivia-badges-design.md). Incremented in the
// duel settlement/expiry write path — human-vs-human duels only. Badge status is
// DERIVED at read time (server/badges.ts), never stored, so threshold changes
// and 30-day dormancy need no migration or scheduler.
export const userCategoryStats = pgTable("user_category_stats", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  interest: varchar("interest", { length: 50 }).notNull(),
  answerCount: integer("answer_count").notNull().default(0),
  correctCount: integer("correct_count").notNull().default(0),
  duelsPlayed: integer("duels_played").notNull().default(0),
  lastQualifyingDuelAt: timestamp("last_qualifying_duel_at").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: "user_category_stats_pk", columns: [t.userId, t.interest] }),
]);

export type UserCategoryStats = typeof userCategoryStats.$inferSelect;
```

- [ ] **Step 3: Extend `UserWithInterests`** (`shared/schema.ts:1055`):

```typescript
export type UserWithInterests = User & {
  interests: string[];
  distance?: number;
  matchPercentage?: number;
  primaryBadge?: string | null;
  badgeCount?: number;
};
```

- [ ] **Step 4: Create `server/badgeConfig.ts`** (mirror `server/duelConfig.ts` style):

```typescript
// server/badgeConfig.ts
// Tunable trivia-badge thresholds. Criteria are evaluated at READ time
// (server/badges.ts), so changing any of these takes effect immediately —
// no migration, no recompute job.

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function floatEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

// A badge in category C is ACTIVE iff: answerCount >= BADGE_MIN_ANSWERS,
// accuracy >= BADGE_MIN_ACCURACY, lastQualifyingDuelAt within the window,
// and the holder is registered.
export const BADGE_MIN_ANSWERS = intEnv('BADGE_MIN_ANSWERS', 100);
export const BADGE_MIN_ACCURACY = floatEnv('BADGE_MIN_ACCURACY', 0.8);
export const BADGE_ACTIVE_WINDOW_DAYS = intEnv('BADGE_ACTIVE_WINDOW_DAYS', 30);
export const BADGE_ACTIVE_WINDOW_MS = BADGE_ACTIVE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
```

- [ ] **Step 5: Type-check and push schema to the test DB**

Run: `npm run check`
Expected: no errors.

Run: `bash scripts/setup-test-db.sh`
Expected: completes; `user_category_stats` now exists in `geowhisper_test` (new empty table — prompt-free).

- [ ] **Step 6: Commit**

```bash
git add shared/constants.ts shared/schema.ts server/badgeConfig.ts
git commit -m "feat(badges): user_category_stats schema, BADGE_NAMES, thresholds config"
```

---

### Task 2: Pure badge logic (`server/badges.ts` — derivation + grouping)

**Files:**
- Create: `server/badges.ts` (pure functions only in this task; the DB batch read is Task 6)
- Test: `tests/unit/badges.test.ts`

**Interfaces:**
- Consumes: `BADGE_MIN_ANSWERS`, `BADGE_MIN_ACCURACY`, `BADGE_ACTIVE_WINDOW_MS` from `server/badgeConfig.ts`; `UserCategoryStats` type from `@shared/schema`.
- Produces (exact exports later tasks rely on):
  - `interface BadgeSet { badges: string[]; primaryBadge: string | null; badgeCount: number }`
  - `const NO_BADGES: BadgeSet`
  - `type CategoryStatFields = Pick<UserCategoryStats, 'interest' | 'answerCount' | 'correctCount' | 'lastQualifyingDuelAt'>`
  - `computeBadges(rows: CategoryStatFields[], isRegistered: boolean, now?: Date): BadgeSet`
  - `badgeStateForRow(row: CategoryStatFields, now?: Date): 'active' | 'dormant' | 'none'` (ignores registration — used by the own-progress endpoint)
  - `interface CategoryStatDelta { userId: string; interest: string; answers: number; correct: number }`
  - `groupCategoryDeltas(rows: { userId: string; interest: string; isCorrect: boolean }[]): CategoryStatDelta[]`

- [ ] **Step 1: Write the failing tests** — `tests/unit/badges.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { computeBadges, badgeStateForRow, groupCategoryDeltas, NO_BADGES } from "../../server/badges";

const NOW = new Date("2026-07-06T12:00:00Z");
const fresh = new Date(NOW.getTime() - 1 * 24 * 60 * 60 * 1000);        // 1 day ago
const dayThirty = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);   // exactly 30 days
const stale = new Date(NOW.getTime() - 31 * 24 * 60 * 60 * 1000);       // 31 days ago

function row(interest: string, answers: number, correct: number, at: Date) {
  return { interest, answerCount: answers, correctCount: correct, lastQualifyingDuelAt: at };
}

describe("computeBadges", () => {
  it("grants a badge at exactly the volume and accuracy floors (100 answers, 80%)", () => {
    const set = computeBadges([row("Technology", 100, 80, fresh)], true, NOW);
    expect(set.badges).toEqual(["Technology"]);
    expect(set.primaryBadge).toBe("Technology");
    expect(set.badgeCount).toBe(1);
  });

  it("denies below the volume floor (99 answers) even at 100% accuracy", () => {
    expect(computeBadges([row("Technology", 99, 99, fresh)], true, NOW)).toEqual(NO_BADGES);
  });

  it("denies below the accuracy floor (79/100)", () => {
    expect(computeBadges([row("Technology", 100, 79, fresh)], true, NOW)).toEqual(NO_BADGES);
  });

  it("day-30 edge: exactly 30 days old is still active; 31 days is not", () => {
    expect(computeBadges([row("Science", 100, 90, dayThirty)], true, NOW).badgeCount).toBe(1);
    expect(computeBadges([row("Science", 100, 90, stale)], true, NOW)).toEqual(NO_BADGES);
  });

  it("returns NO_BADGES for unregistered users regardless of stats", () => {
    expect(computeBadges([row("Technology", 500, 500, fresh)], false, NOW)).toEqual(NO_BADGES);
  });

  it("primary = highest correctCount, tiebreak accuracy, tiebreak alphabetical", () => {
    // Music: 200 correct beats the others on correctCount.
    // Art vs Anime both 150/170 correct — equal count AND equal accuracy → alphabetical (Anime first).
    const set = computeBadges([
      row("Art", 170, 150, fresh),
      row("Music", 250, 200, fresh),
      row("Anime", 170, 150, fresh),
    ], true, NOW);
    expect(set.primaryBadge).toBe("Music");
    expect(set.badges).toEqual(["Music", "Anime", "Art"]);
    expect(set.badgeCount).toBe(3);
  });

  it("accuracy tiebreak: equal correctCount, higher accuracy first", () => {
    const set = computeBadges([
      row("Travel", 125, 100, fresh),   // 80%
      row("Food", 100, 100, fresh),     // 100%
    ], true, NOW);
    expect(set.badges).toEqual(["Food", "Travel"]);
  });
});

describe("badgeStateForRow", () => {
  it("active / dormant / none", () => {
    expect(badgeStateForRow(row("Technology", 100, 80, fresh), NOW)).toBe("active");
    expect(badgeStateForRow(row("Technology", 100, 80, stale), NOW)).toBe("dormant");
    expect(badgeStateForRow(row("Technology", 40, 40, fresh), NOW)).toBe("none");
  });
});

describe("groupCategoryDeltas", () => {
  it("groups per (user, interest) with answer and correct counts", () => {
    const deltas = groupCategoryDeltas([
      { userId: "u1", interest: "Science", isCorrect: true },
      { userId: "u1", interest: "Science", isCorrect: false },
      { userId: "u1", interest: "Movies", isCorrect: true },
      { userId: "u2", interest: "Science", isCorrect: true },
    ]);
    expect(deltas).toContainEqual({ userId: "u1", interest: "Science", answers: 2, correct: 1 });
    expect(deltas).toContainEqual({ userId: "u1", interest: "Movies", answers: 1, correct: 1 });
    expect(deltas).toContainEqual({ userId: "u2", interest: "Science", answers: 1, correct: 1 });
    expect(deltas).toHaveLength(3);
  });

  it("returns [] for no rows", () => {
    expect(groupCategoryDeltas([])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/badges.test.ts`
Expected: FAIL — `Cannot find module '../../server/badges'` (or missing exports).

- [ ] **Step 3: Create `server/badges.ts`**:

```typescript
// server/badges.ts
// Badge derivation for the trivia badge system (spec:
// docs/superpowers/specs/2026-07-06-trivia-badges-design.md). Badge status is
// computed from user_category_stats rows at READ time — never stored — so
// 30-day dormancy is just a timestamp comparison and threshold changes apply
// instantly. This module's pure functions are DB-free; getBadgesForUsers (the
// one read-path DB touch) is added alongside them.
import type { UserCategoryStats } from "@shared/schema";
import { BADGE_MIN_ANSWERS, BADGE_MIN_ACCURACY, BADGE_ACTIVE_WINDOW_MS } from "./badgeConfig";

export interface BadgeSet {
  badges: string[];           // active badge interests, primary first
  primaryBadge: string | null;
  badgeCount: number;
}

export const NO_BADGES: BadgeSet = { badges: [], primaryBadge: null, badgeCount: 0 };

export type CategoryStatFields = Pick<
  UserCategoryStats,
  "interest" | "answerCount" | "correctCount" | "lastQualifyingDuelAt"
>;

function meetsSkillBar(row: CategoryStatFields): boolean {
  return (
    row.answerCount >= BADGE_MIN_ANSWERS &&
    row.correctCount / row.answerCount >= BADGE_MIN_ACCURACY
  );
}

function isFresh(row: CategoryStatFields, now: Date): boolean {
  return now.getTime() - row.lastQualifyingDuelAt.getTime() <= BADGE_ACTIVE_WINDOW_MS;
}

/** Active badges for one user. Public surfaces only — enforces isRegistered. */
export function computeBadges(
  rows: CategoryStatFields[],
  isRegistered: boolean,
  now: Date = new Date(),
): BadgeSet {
  if (!isRegistered) return NO_BADGES;
  const active = rows.filter((r) => meetsSkillBar(r) && isFresh(r, now));
  active.sort(
    (a, b) =>
      b.correctCount - a.correctCount ||
      b.correctCount / b.answerCount - a.correctCount / a.answerCount ||
      a.interest.localeCompare(b.interest),
  );
  const badges = active.map((r) => r.interest);
  return { badges, primaryBadge: badges[0] ?? null, badgeCount: badges.length };
}

/** Per-row state for the own-progress view. Deliberately ignores registration —
 *  an anonymous user sees honest progress plus a "register to display" hint
 *  client-side (public payloads still enforce registration via computeBadges). */
export function badgeStateForRow(
  row: CategoryStatFields,
  now: Date = new Date(),
): "active" | "dormant" | "none" {
  if (!meetsSkillBar(row)) return "none";
  return isFresh(row, now) ? "active" : "dormant";
}

// ─── Write-path helpers ──────────────────────────────────────────────────────

export interface CategoryStatDelta {
  userId: string;
  interest: string;
  answers: number;
  correct: number;
}

/** Group per-answer rows (one duel) into per-(user, interest) deltas. */
export function groupCategoryDeltas(
  rows: { userId: string; interest: string; isCorrect: boolean }[],
): CategoryStatDelta[] {
  const map = new Map<string, CategoryStatDelta>();
  for (const r of rows) {
    const key = `${r.userId} ${r.interest}`;
    const d = map.get(key) ?? { userId: r.userId, interest: r.interest, answers: 0, correct: 0 };
    d.answers += 1;
    if (r.isCorrect) d.correct += 1;
    map.set(key, d);
  }
  return Array.from(map.values());
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/badges.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/badges.ts tests/unit/badges.test.ts
git commit -m "feat(badges): pure badge derivation and delta grouping"
```

---

### Task 3: Storage layer — stats upsert, fetch, settlement extension

**Files:**
- Modify: `server/storage.ts` — add methods next to `persistDuelSettlement` (~line 3370) and matching signatures in the `IStorage` interface (~line 294); add `userCategoryStats` to the existing `@shared/schema` import
- Test: `tests/integration/badgeStats.test.ts` (new file; more cases added in Tasks 4–5)

**Interfaces:**
- Consumes: `CategoryStatDelta` from `server/badges.ts` (type-only import); `userCategoryStats`, `UserCategoryStats` from `@shared/schema`.
- Produces (on `storage`):
  - `upsertUserCategoryStats(deltas: CategoryStatDelta[], now?: Date): Promise<void>` — `INSERT ... ON CONFLICT (user_id, interest) DO UPDATE` incrementing counters, `duelsPlayed += 1`, refreshing `lastQualifyingDuelAt`
  - `getUserCategoryStats(userId: string): Promise<UserCategoryStats[]>`
  - `getCategoryStatsForUsers(userIds: string[]): Promise<Array<UserCategoryStats & { isRegistered: boolean }>>` — join to `users.isRegistered`
  - `getDuelAnswerInterestRows(duelId: string): Promise<{ userId: string; interest: string; isCorrect: boolean }[]>` — answered rows only (`answeredAt IS NOT NULL`), joined to `triviaQuestions.interest`
  - `persistDuelSettlement` input gains optional `categoryStats?: CategoryStatDelta[]`, applied inside the same transaction

- [ ] **Step 1: Write the failing tests** — `tests/integration/badgeStats.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from "vitest";
import { storage } from "../../server/storage";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";

beforeEach(async () => { await resetDb(); });

describe("upsertUserCategoryStats", () => {
  it("inserts a new row then increments it on conflict", async () => {
    const u = await createAuthedUser();
    await storage.upsertUserCategoryStats([{ userId: u.id, interest: "Science", answers: 5, correct: 4 }]);
    await storage.upsertUserCategoryStats([{ userId: u.id, interest: "Science", answers: 3, correct: 3 }]);
    const rows = await storage.getUserCategoryStats(u.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].answerCount).toBe(8);
    expect(rows[0].correctCount).toBe(7);
    expect(rows[0].duelsPlayed).toBe(2);
    expect(rows[0].lastQualifyingDuelAt).toBeInstanceOf(Date);
  });

  it("keeps interests separate and no-ops on an empty delta list", async () => {
    const u = await createAuthedUser();
    await storage.upsertUserCategoryStats([]);
    await storage.upsertUserCategoryStats([
      { userId: u.id, interest: "Science", answers: 2, correct: 1 },
      { userId: u.id, interest: "Movies", answers: 3, correct: 3 },
    ]);
    const rows = await storage.getUserCategoryStats(u.id);
    expect(rows).toHaveLength(2);
  });
});

describe("getCategoryStatsForUsers", () => {
  it("returns rows for the requested users with isRegistered joined", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.upsertUserCategoryStats([{ userId: a.id, interest: "Art", answers: 1, correct: 1 }]);
    await storage.upsertUserCategoryStats([{ userId: b.id, interest: "Art", answers: 1, correct: 0 }]);
    const rows = await storage.getCategoryStatsForUsers([a.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(a.id);
    expect(rows[0].isRegistered).toBe(false);
    expect(await storage.getCategoryStatsForUsers([])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/integration/badgeStats.test.ts`
Expected: FAIL — `storage.upsertUserCategoryStats is not a function`.

- [ ] **Step 3: Implement in `server/storage.ts`.** Add `userCategoryStats` to the `@shared/schema` import list, `UserCategoryStats` to the type imports, and `import type { CategoryStatDelta } from "./badges";` near the other type imports. Add to the `IStorage` interface (next to the duel-stats signatures, ~line 294):

```typescript
  upsertUserCategoryStats(deltas: CategoryStatDelta[], now?: Date): Promise<void>;
  getUserCategoryStats(userId: string): Promise<UserCategoryStats[]>;
  getCategoryStatsForUsers(userIds: string[]): Promise<Array<UserCategoryStats & { isRegistered: boolean }>>;
  getDuelAnswerInterestRows(duelId: string): Promise<{ userId: string; interest: string; isCorrect: boolean }[]>;
```

Implementation (place directly after `persistDuelSettlement`, ~line 3383). The private helper takes the executor so the settlement transaction can reuse it:

```typescript
  // Apply per-(user, interest) duel aggregates. `ex` lets the duel-settlement
  // transaction reuse this atomically; standalone calls pass `db`.
  private async applyCategoryStatDeltas(
    ex: typeof db, deltas: CategoryStatDelta[], now: Date,
  ): Promise<void> {
    for (const d of deltas) {
      await ex.insert(userCategoryStats).values({
        userId: d.userId, interest: d.interest,
        answerCount: d.answers, correctCount: d.correct,
        duelsPlayed: 1, lastQualifyingDuelAt: now, updatedAt: now,
      }).onConflictDoUpdate({
        target: [userCategoryStats.userId, userCategoryStats.interest],
        set: {
          answerCount: sql`${userCategoryStats.answerCount} + ${d.answers}`,
          correctCount: sql`${userCategoryStats.correctCount} + ${d.correct}`,
          duelsPlayed: sql`${userCategoryStats.duelsPlayed} + 1`,
          lastQualifyingDuelAt: now, updatedAt: now,
        },
      });
    }
  }

  async upsertUserCategoryStats(deltas: CategoryStatDelta[], now: Date = new Date()): Promise<void> {
    if (deltas.length === 0) return;
    await this.applyCategoryStatDeltas(db, deltas, now);
  }

  async getUserCategoryStats(userId: string): Promise<UserCategoryStats[]> {
    return db.select().from(userCategoryStats).where(eq(userCategoryStats.userId, userId));
  }

  async getCategoryStatsForUsers(userIds: string[]): Promise<Array<UserCategoryStats & { isRegistered: boolean }>> {
    if (userIds.length === 0) return [];
    const rows = await db.select({ stat: userCategoryStats, isRegistered: users.isRegistered })
      .from(userCategoryStats)
      .innerJoin(users, eq(users.id, userCategoryStats.userId))
      .where(inArray(userCategoryStats.userId, userIds));
    return rows.map((r) => ({ ...r.stat, isRegistered: r.isRegistered ?? false }));
  }

  // Answered rows only: reveal-only rows (answeredAt IS NULL) never count.
  async getDuelAnswerInterestRows(duelId: string): Promise<{ userId: string; interest: string; isCorrect: boolean }[]> {
    return db.select({
      userId: duelAnswers.userId,
      interest: triviaQuestions.interest,
      isCorrect: duelAnswers.isCorrect,
    })
      .from(duelAnswers)
      .innerJoin(triviaQuestions, eq(triviaQuestions.id, duelAnswers.questionId))
      .where(and(eq(duelAnswers.duelId, duelId), isNotNull(duelAnswers.answeredAt)));
  }
```

(`sql`, `eq`, `and`, `inArray` are already imported in storage.ts; add `isNotNull` to the `drizzle-orm` import if missing.)

Then extend `persistDuelSettlement`: add `categoryStats?: CategoryStatDelta[];` to its input type (both in `IStorage` at ~line 294 and the implementation at ~line 3370) and, inside the existing `db.transaction` callback after the participants/stats loop:

```typescript
      if (input.categoryStats && input.categoryStats.length > 0) {
        await this.applyCategoryStatDeltas(tx as unknown as typeof db, input.categoryStats, new Date());
      }
```

- [ ] **Step 4: Run tests + type check**

Run: `npx vitest run tests/integration/badgeStats.test.ts && npm run check`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts tests/integration/badgeStats.test.ts
git commit -m "feat(badges): category-stats storage layer + settlement transaction extension"
```

---

### Task 4: Write path — duel finalization and expiry

**Files:**
- Modify: `server/duelEngine.ts` — `finalizeDuelIfReady` (~line 178), `settleAndPersistRatings` (~line 185), `expireStaleDuels` (~line 225)
- Test: append to `tests/integration/badgeStats.test.ts`

**Interfaces:**
- Consumes: `groupCategoryDeltas` from `./badges`; `storage.getDuelAnswerInterestRows`, `storage.upsertUserCategoryStats`, extended `persistDuelSettlement` (Task 3).
- Produces: completed human-vs-human duels write category stats atomically with rating settlement; expired non-bot duels write whatever was answered. Bot duels never write.

- [ ] **Step 1: Write the failing tests** — append to `tests/integration/badgeStats.test.ts`:

```typescript
import { users, duels } from "@shared/schema";
import { eq } from "drizzle-orm";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createDuel, revealNextQuestion, submitAnswer, expireStaleDuels } from "../../server/duelEngine";
import { DUEL_QUESTION_COUNT } from "../../server/duelConfig";
import { storage as s } from "../../server/storage";

async function playFullRun(duelId: string, userId: string, answerCorrectly: boolean) {
  while (true) {
    const q = await revealNextQuestion(duelId, userId);
    if (!q) break;
    const full = await s.getTriviaQuestion(q.questionId);
    await submitAnswer(duelId, userId, q.questionId, answerCorrectly ? full!.correctAnswer : "wrong-xyz");
  }
}

describe("category stats write path", () => {
  beforeEach(async () => { await seedTriviaQuestionsIfEmpty(); });

  it("a completed human duel writes per-interest aggregates for both players", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false);

    for (const [uid, expectCorrect] of [[a.id, DUEL_QUESTION_COUNT], [b.id, 0]] as const) {
      const rows = await s.getUserCategoryStats(uid);
      const answers = rows.reduce((n, r) => n + r.answerCount, 0);
      const correct = rows.reduce((n, r) => n + r.correctCount, 0);
      expect(answers).toBe(DUEL_QUESTION_COUNT);
      expect(correct).toBe(expectCorrect);
      for (const r of rows) expect(r.duelsPlayed).toBe(1);
    }
  });

  it("a bot duel writes nothing", async () => {
    const a = await createAuthedUser();
    const bot = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: bot.id, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, bot.id, true);
    expect(await s.getUserCategoryStats(a.id)).toEqual([]);
    expect(await s.getUserCategoryStats(bot.id)).toEqual([]);
  });

  it("forfeit expiry counts only the finisher's answers", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    // b never plays; force expiry
    await db.update(duels).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(duels.id, duel.id));
    const n = await expireStaleDuels();
    expect(n).toBe(1);
    const aRows = await s.getUserCategoryStats(a.id);
    expect(aRows.reduce((x, r) => x + r.answerCount, 0)).toBe(DUEL_QUESTION_COUNT);
    expect(await s.getUserCategoryStats(b.id)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/integration/badgeStats.test.ts`
Expected: the three new tests FAIL (no stats written); Task 3 tests still PASS.

- [ ] **Step 3: Wire the write path in `server/duelEngine.ts`.**

Add to the imports: `import { groupCategoryDeltas } from "./badges";`

In `finalizeDuelIfReady`, replace the settled block (lines 178–181):

```typescript
  if (!duel.isBotOpponent) {
    // Category stats ride the same transaction as the rating settlement so a
    // completed duel can never persist ratings without its badge aggregates.
    const categoryStats = groupCategoryDeltas(await storage.getDuelAnswerInterestRows(duelId));
    await settleAndPersistRatings(duelId, duel.challengerId, duel.opponentId, aScore, bScore, categoryStats);
    await creditDuelEarnings(duelId, winnerId);
  }
```

Update `settleAndPersistRatings` signature and the `persistDuelSettlement` call:

```typescript
async function settleAndPersistRatings(
  duelId: string, aId: string, bId: string, aScore: number, bScore: number,
  categoryStats: CategoryStatDelta[] = [],
) {
```

…and add `categoryStats,` as a top-level field of the existing `storage.persistDuelSettlement({ duelId, a: {...}, b: {...} })` input object. Add `import type { CategoryStatDelta } from "./badges";` (merge with the value import above: `import { groupCategoryDeltas, type CategoryStatDelta } from "./badges";`).

In `expireStaleDuels`, inside the loop after `if (row) expired++;`:

```typescript
    if (row && !duel.isBotOpponent && duel.opponentId) {
      // Spec: expiry counts whatever was actually answered (forfeit counts the
      // finisher; the ghosting player wrote no answered rows so gets nothing).
      // expireDuelIfActive returns a row exactly once, so no double-count.
      try {
        await storage.upsertUserCategoryStats(
          groupCategoryDeltas(await storage.getDuelAnswerInterestRows(duel.id)),
        );
      } catch (error) {
        console.error("category stats on expiry failed (non-fatal):", error);
      }
    }
```

- [ ] **Step 4: Run the whole duel + badge test surface**

Run: `npx vitest run tests/integration/badgeStats.test.ts tests/integration/duels.test.ts && npm run check`
Expected: all PASS (duels.test.ts guards against regressions in the settlement path).

- [ ] **Step 5: Commit**

```bash
git add server/duelEngine.ts tests/integration/badgeStats.test.ts
git commit -m "feat(badges): write category stats on duel completion and expiry"
```

---

### Task 5: Backfill migration (self-healing, startup-wired)

**Files:**
- Create: `server/migrations/backfillCategoryStats.ts`
- Modify: `server/index.ts` (add after the `addModerationSchema` block, ~line 43)
- Test: append to `tests/integration/badgeStats.test.ts`

**Interfaces:**
- Consumes: `db` from `../db`.
- Produces: `backfillCategoryStats(): Promise<void>` — creates `user_category_stats` if missing and, only when the table is empty, aggregates historical qualifying duels. Advisory lock key **8472013003** (unique app-wide; existing migrations use 8472013002 and others — verify uniqueness with `grep -rn "pg_advisory_xact_lock" server/`).

- [ ] **Step 1: Write the failing tests** — append to `tests/integration/badgeStats.test.ts`:

```typescript
import { backfillCategoryStats } from "../../server/migrations/backfillCategoryStats";
import { userCategoryStats } from "@shared/schema";

describe("backfillCategoryStats", () => {
  beforeEach(async () => { await seedTriviaQuestionsIfEmpty(); });

  it("backfills historical completed human duels, once, idempotently", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false);
    // Simulate a pre-badge-era DB: wipe the live-written aggregates.
    await db.delete(userCategoryStats);

    await backfillCategoryStats();
    const aRows = await s.getUserCategoryStats(a.id);
    expect(aRows.reduce((x, r) => x + r.answerCount, 0)).toBe(DUEL_QUESTION_COUNT);
    expect(aRows[0].lastQualifyingDuelAt).toBeInstanceOf(Date);

    // Second run must not double anything (non-empty table → no-op).
    await backfillCategoryStats();
    const again = await s.getUserCategoryStats(a.id);
    expect(again.reduce((x, r) => x + r.answerCount, 0)).toBe(DUEL_QUESTION_COUNT);
  });

  it("ignores bot duels in the backfill", async () => {
    const a = await createAuthedUser();
    const bot = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: bot.id, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, bot.id, true);
    await db.delete(userCategoryStats);
    await backfillCategoryStats();
    expect(await s.getUserCategoryStats(a.id)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/integration/badgeStats.test.ts`
Expected: new tests FAIL — module not found.

- [ ] **Step 3: Create `server/migrations/backfillCategoryStats.ts`** (pattern: `addModerationSchema.ts`):

```typescript
/**
 * Migration: create `user_category_stats` (trivia badges, spec
 * docs/superpowers/specs/2026-07-06-trivia-badges-design.md) and backfill it
 * from historical duel answers so long-time active players hold badges on day
 * one instead of starting from zero.
 *
 * Why not `db:push`: existing production DBs predate the table; creating it via
 * IF NOT EXISTS DDL at startup designs out the `friendships`-style
 * "relation does not exist" 500s on deploys that skip a manual push.
 *
 * Backfill semantics (must mirror the live write path in duelEngine.ts):
 *  - qualifying duels = status completed/expired, is_bot_opponent = false,
 *    opponent_id IS NOT NULL (human-vs-human only)
 *  - answered rows only (answered_at IS NOT NULL); reveal-only rows don't count
 *  - grouped by (user, question-interest); duels_played = distinct duels
 *  - last_qualifying_duel_at = most recent qualifying duel's completed_at
 *    (falling back to expires_at for expired duels)
 *  - runs ONLY when the table is empty, so it can never double live-written rows
 *
 * Idempotent + race-safe: advisory xact lock 8472013003 (app-wide unique;
 * distinct from every other startup migration), IF NOT EXISTS DDL, and the
 * empty-table guard. Runs at every boot (see server/index.ts); permanent no-op
 * once populated.
 */

import { db } from '../db';
import { sql } from 'drizzle-orm';

export async function backfillCategoryStats(): Promise<void> {
  await db.execute(sql`
    DO $$
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013003);

      CREATE TABLE IF NOT EXISTS user_category_stats (
        user_id                 uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        interest                varchar(50) NOT NULL,
        answer_count            integer NOT NULL DEFAULT 0,
        correct_count           integer NOT NULL DEFAULT 0,
        duels_played            integer NOT NULL DEFAULT 0,
        last_qualifying_duel_at timestamp NOT NULL,
        updated_at              timestamp NOT NULL DEFAULT now(),
        CONSTRAINT user_category_stats_pk PRIMARY KEY (user_id, interest)
      );

      IF NOT EXISTS (SELECT 1 FROM user_category_stats LIMIT 1) THEN
        INSERT INTO user_category_stats
          (user_id, interest, answer_count, correct_count, duels_played, last_qualifying_duel_at, updated_at)
        SELECT
          da.user_id,
          tq.interest,
          count(*),
          count(*) FILTER (WHERE da.is_correct),
          count(DISTINCT da.duel_id),
          max(COALESCE(d.completed_at, d.expires_at)),
          now()
        FROM duel_answers da
        JOIN duels d  ON d.id = da.duel_id
        JOIN trivia_questions tq ON tq.id = da.question_id
        WHERE d.status IN ('completed', 'expired')
          AND d.is_bot_opponent = false
          AND d.opponent_id IS NOT NULL
          AND da.answered_at IS NOT NULL
        GROUP BY da.user_id, tq.interest;
      END IF;
    END $$;
  `);
}

// Run migration if executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  backfillCategoryStats()
    .then(() => { console.log('\n✓ category stats backfill completed'); process.exit(0); })
    .catch((error) => { console.error('\n✗ category stats backfill failed:', error); process.exit(1); });
}
```

- [ ] **Step 4: Wire into `server/index.ts`** after the `addModerationSchema` try/catch block (~line 43):

```typescript
  // Idempotent, self-healing: create user_category_stats (trivia badges) if
  // missing and backfill it from historical duels on first application. No-op
  // once populated; never block startup if it fails.
  try {
    const { backfillCategoryStats } = await import("./migrations/backfillCategoryStats");
    await backfillCategoryStats();
  } catch (error) {
    console.error("[startup] category stats backfill skipped:", error);
  }
```

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/integration/badgeStats.test.ts && npm run check`
Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add server/migrations/backfillCategoryStats.ts server/index.ts tests/integration/badgeStats.test.ts
git commit -m "feat(badges): self-healing user_category_stats migration + historical backfill"
```

---

### Task 6: Read path part 1 — `getBadgesForUsers` + `GET /api/me/badges`

**Files:**
- Modify: `server/badges.ts` (add the batch read)
- Create: `server/badgeRoutes.ts`
- Modify: `server/routes.ts` (register the routes — grep for `registerFriendRoutes(` and register alongside, passing the same middleware deps)
- Test: `tests/integration/badgeRoutes.test.ts`

**Interfaces:**
- Consumes: `storage.getCategoryStatsForUsers`, `storage.getUserCategoryStats` (Task 3); `computeBadges`, `badgeStateForRow` (Task 2); config values (Task 1).
- Produces:
  - `getBadgesForUsers(userIds: string[]): Promise<Map<string, BadgeSet>>` in `server/badges.ts` — fail-soft (returns what it has, logs on error); users with no active badges simply have no map entry
  - `registerBadgeRoutes(app: Express, deps: { authenticateSession: RequestHandler; apiLimiter: RequestHandler }): void` exposing `GET /api/me/badges` →
    `{ thresholds: { minAnswers, minAccuracy, activeWindowDays }, isRegistered: boolean, categories: [{ interest, answerCount, correctCount, accuracy, duelsPlayed, lastQualifyingDuelAt, state }] }`

- [ ] **Step 1: Write the failing tests** — `tests/integration/badgeRoutes.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { storage } from "../../server/storage";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";
import { createAuthedUser, cookie } from "../helpers/auth";
import { getBadgesForUsers } from "../../server/badges";
import { createApp } from "../../server/app";

let app: any;
beforeEach(async () => {
  await resetDb();
  ({ app } = await createApp());
});

/** Seed a user with badge-qualifying Science stats and mark them registered. */
async function makeBadgeHolder(userId: string, interest = "Science") {
  await storage.upsertUserCategoryStats(
    Array.from({ length: 20 }, () => ({ userId, interest, answers: 5, correct: 5 })),
  ); // 20 duels × 5 answers = 100 answers, 100 correct
  await db.update(users).set({ isRegistered: true }).where(eq(users.id, userId));
}

describe("getBadgesForUsers", () => {
  it("returns active badges for registered users and nothing for unregistered", async () => {
    const reg = await createAuthedUser();
    const anon = await createAuthedUser();
    await makeBadgeHolder(reg.id);
    await storage.upsertUserCategoryStats(
      Array.from({ length: 20 }, () => ({ userId: anon.id, interest: "Science", answers: 5, correct: 5 })),
    ); // same stats, but not registered
    const map = await getBadgesForUsers([reg.id, anon.id]);
    expect(map.get(reg.id)?.primaryBadge).toBe("Science");
    expect(map.get(anon.id)?.badgeCount ?? 0).toBe(0);
  });
});

describe("GET /api/me/badges", () => {
  it("returns thresholds and per-category progress with state", async () => {
    const u = await createAuthedUser();
    await makeBadgeHolder(u.id);
    await storage.upsertUserCategoryStats([{ userId: u.id, interest: "Movies", answers: 10, correct: 7 }]);
    const res = await request(app).get("/api/me/badges").set("Cookie", cookie(u));
    expect(res.status).toBe(200);
    expect(res.body.thresholds).toEqual({ minAnswers: 100, minAccuracy: 0.8, activeWindowDays: 30 });
    expect(res.body.isRegistered).toBe(true);
    const science = res.body.categories.find((c: any) => c.interest === "Science");
    expect(science.state).toBe("active");
    expect(science.answerCount).toBe(100);
    expect(science.accuracy).toBe(1);
    const movies = res.body.categories.find((c: any) => c.interest === "Movies");
    expect(movies.state).toBe("none");
  });

  it("401s without a session", async () => {
    const res = await request(app).get("/api/me/badges");
    expect(res.status).toBe(401);
  });
});
```

(If `createApp` in `server/app.ts` has a different export shape, mirror how `tests/integration/friends.test.ts` builds its app and use that pattern instead — keep the assertions identical.)

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/integration/badgeRoutes.test.ts`
Expected: FAIL — `getBadgesForUsers` not exported; `/api/me/badges` 404s.

- [ ] **Step 3: Add `getBadgesForUsers` to `server/badges.ts`**:

```typescript
import { storage } from "./storage";

/** Batch badge lookup — the ONLY read-path DB touch. Fail-soft: on error, log
 *  and return an empty map so discovery/friends never 500 because of badges. */
export async function getBadgesForUsers(userIds: string[]): Promise<Map<string, BadgeSet>> {
  const map = new Map<string, BadgeSet>();
  if (userIds.length === 0) return map;
  try {
    const rows = await storage.getCategoryStatsForUsers(userIds);
    const byUser = new Map<string, { rows: CategoryStatFields[]; isRegistered: boolean }>();
    for (const r of rows) {
      const g = byUser.get(r.userId) ?? { rows: [], isRegistered: r.isRegistered };
      g.rows.push(r);
      byUser.set(r.userId, g);
    }
    const now = new Date();
    for (const [id, g] of byUser) {
      const set = computeBadges(g.rows, g.isRegistered, now);
      if (set.badgeCount > 0) map.set(id, set);
    }
  } catch (error) {
    console.error("getBadgesForUsers failed (fail-soft, returning empty):", error);
  }
  return map;
}
```

(Import cycle check: `storage.ts` imports only `type CategoryStatDelta` from `./badges` — type-only, erased at compile time — so this value import of `storage` is safe.)

- [ ] **Step 4: Create `server/badgeRoutes.ts`**:

```typescript
import type { Express, RequestHandler } from "express";
import { storage } from "./storage";
import { badgeStateForRow } from "./badges";
import { BADGE_MIN_ANSWERS, BADGE_MIN_ACCURACY, BADGE_ACTIVE_WINDOW_DAYS } from "./badgeConfig";

/** Own-user badge progress. States come from stats alone (anonymous users see
 *  honest progress); PUBLIC payloads enforce isRegistered via computeBadges —
 *  the client uses `isRegistered` here to show a "register to display" hint. */
export function registerBadgeRoutes(app: Express, deps: {
  authenticateSession: RequestHandler; apiLimiter: RequestHandler;
}): void {
  const { authenticateSession, apiLimiter } = deps;

  app.get("/api/me/badges", authenticateSession, apiLimiter, async (req, res) => {
    try {
      const me = (req as any).user;
      const rows = await storage.getUserCategoryStats(me.id);
      const now = new Date();
      res.json({
        thresholds: {
          minAnswers: BADGE_MIN_ANSWERS,
          minAccuracy: BADGE_MIN_ACCURACY,
          activeWindowDays: BADGE_ACTIVE_WINDOW_DAYS,
        },
        isRegistered: !!me.isRegistered,
        categories: rows.map((r) => ({
          interest: r.interest,
          answerCount: r.answerCount,
          correctCount: r.correctCount,
          accuracy: r.answerCount > 0 ? r.correctCount / r.answerCount : 0,
          duelsPlayed: r.duelsPlayed,
          lastQualifyingDuelAt: r.lastQualifyingDuelAt,
          state: badgeStateForRow(r, now),
        })),
      });
    } catch (error) {
      console.error("Get my badges error:", error);
      res.status(500).json({ message: "Failed to load badges" });
    }
  });
}
```

- [ ] **Step 5: Register in `server/routes.ts`.** Find the `registerFriendRoutes(app, {...})` call (grep `registerFriendRoutes(`), add next to it:

```typescript
  registerBadgeRoutes(app, { authenticateSession, apiLimiter });
```

with the import `import { registerBadgeRoutes } from "./badgeRoutes";` at the top of the file.

- [ ] **Step 6: Run tests**

Run: `npx vitest run tests/integration/badgeRoutes.test.ts && npm run check`
Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add server/badges.ts server/badgeRoutes.ts server/routes.ts tests/integration/badgeRoutes.test.ts
git commit -m "feat(badges): batch badge lookup + GET /api/me/badges"
```

---

### Task 7: Read path part 2 — discovery sort, public profile, friends payloads

**Files:**
- Modify: `server/routes.ts` — `/api/users/active` (sort at ~line 2582, payload at ~line 2649) and `GET /api/users/:id` (~line 2744); add `import { getBadgesForUsers, NO_BADGES } from "./badges";`
- Modify: `server/friendRoutes.ts` — `sanitizeFriendUser` (line 12) and `withInterests` (line 32)
- Test: append to `tests/integration/badgeRoutes.test.ts`

**Interfaces:**
- Consumes: `getBadgesForUsers`, `NO_BADGES`, `BadgeSet` (Task 6).
- Produces: `/api/users/active` users sorted **badge-holders first → matchPercentage → distance** (bots still pinned 0/1), each user carrying `primaryBadge: string | null` and `badgeCount: number`; `GET /api/users/:id` additionally carrying `badges: string[]`; friend/request payloads carrying `primaryBadge`/`badgeCount` (still no location/presence).

- [ ] **Step 1: Write the failing tests** — append to `tests/integration/badgeRoutes.test.ts`:

```typescript
describe("discovery + profile + friends badge surfaces", () => {
  it("/api/users/active: badge holders sort first and carry badge fields", async () => {
    const me = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    const plain = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    const holder = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    await makeBadgeHolder(holder.id);

    const res = await request(app).get("/api/users/active").set("Cookie", cookie(me));
    expect(res.status).toBe(200);
    const list = res.body.users;
    const holderIdx = list.findIndex((u: any) => u.id === holder.id);
    const plainIdx = list.findIndex((u: any) => u.id === plain.id);
    expect(holderIdx).toBeGreaterThanOrEqual(0);
    expect(holderIdx).toBeLessThan(plainIdx);
    expect(list[holderIdx].primaryBadge).toBe("Science");
    expect(list[holderIdx].badgeCount).toBe(1);
    expect(list[plainIdx].primaryBadge).toBeNull();
  });

  it("GET /api/users/:id includes the full badges array", async () => {
    const me = await createAuthedUser();
    const holder = await createAuthedUser();
    await makeBadgeHolder(holder.id);
    const res = await request(app).get(`/api/users/${holder.id}`).set("Cookie", cookie(me));
    expect(res.status).toBe(200);
    expect(res.body.badges).toEqual(["Science"]);
    expect(res.body.primaryBadge).toBe("Science");
  });

  it("friend payloads carry badges but still no location/presence", async () => {
    const me = await createAuthedUser();
    const friend = await createAuthedUser();
    await makeBadgeHolder(friend.id);
    await db.update(users).set({ isRegistered: true }).where(eq(users.id, me.id));
    await storage.createFriendRequest(friend.id, me.id);
    const rev = await storage.getDirectedFriendship(friend.id, me.id);
    await storage.acceptFriendRequest(rev!.id, me.id);

    const res = await request(app).get("/api/friends").set("Cookie", cookie(me));
    expect(res.status).toBe(200);
    const f = res.body.friends.find((x: any) => x.id === friend.id);
    expect(f.primaryBadge).toBe("Science");
    expect(f.badgeCount).toBe(1);
    expect(f.latitude).toBeUndefined();
    expect(f.lastActive).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/integration/badgeRoutes.test.ts`
Expected: new tests FAIL (no badge fields, wrong order).

- [ ] **Step 3: Modify `/api/users/active` in `server/routes.ts`.** Replace the sort block (~lines 2581–2587):

```typescript
      // Badge holders first (active badges only), then match %, then distance.
      // getBadgesForUsers is fail-soft: on error it returns an empty map and the
      // list degrades to the old ordering rather than 500ing.
      const badgeMap = await getBadgesForUsers(users.map((u: any) => u.id));
      users.sort((a, b) => {
        const aBadge = badgeMap.has(a.id) ? 1 : 0;
        const bBadge = badgeMap.has(b.id) ? 1 : 0;
        if (bBadge !== aBadge) return bBadge - aBadge;
        if (b.matchPercentage !== a.matchPercentage) {
          return b.matchPercentage - a.matchPercentage;
        }
        return (a.distance || 0) - (b.distance || 0);
      });
```

and the sanitize block (~line 2649):

```typescript
      const sanitizedUsers = paginatedUsers.map(u => ({
        ...sanitizeUserData(u),
        matchPercentage: u.matchPercentage,
        distance: u.distance,
        interests: u.interests,
        primaryBadge: badgeMap.get(u.id)?.primaryBadge ?? null,
        badgeCount: badgeMap.get(u.id)?.badgeCount ?? 0,
      }));
```

(Bots are injected AFTER the sort and carry no badge fields → they render without chips; positions 0/1 unchanged.)

- [ ] **Step 4: Modify `GET /api/users/:id`** (~line 2759) — replace `res.json(sanitizeUserData(user));` with:

```typescript
      const badgeSet = (await getBadgesForUsers([id])).get(id) ?? NO_BADGES;
      res.json({
        ...sanitizeUserData(user),
        badges: badgeSet.badges,
        primaryBadge: badgeSet.primaryBadge,
        badgeCount: badgeSet.badgeCount,
      });
```

- [ ] **Step 5: Modify `server/friendRoutes.ts`.** Add `import { getBadgesForUsers, NO_BADGES, type BadgeSet } from "./badges";`. Change `sanitizeFriendUser` to accept a badge set and emit the two fields, and batch-fetch in `withInterests`:

```typescript
function sanitizeFriendUser(user: User, interests: string[] = [], badges: BadgeSet = NO_BADGES) {
  return {
    id: user.id,
    username: user.username,
    avatarUrl: user.avatarUrl,
    ageRange: user.ageRange,
    gender: user.gender,
    bio: user.bio,
    city: user.city,
    country: user.country,
    averageRating: user.averageRating,
    ratingCount: user.ratingCount,
    isPro: isPro(user),
    interests,
    // Trivia badges: public, carries no location/presence (see badges spec).
    primaryBadge: badges.primaryBadge,
    badgeCount: badges.badgeCount,
  };
}

async function withInterests(users: User[]): Promise<ReturnType<typeof sanitizeFriendUser>[]> {
  const badgeMap = await getBadgesForUsers(users.map((u) => u.id));
  return Promise.all(users.map(async (u) =>
    sanitizeFriendUser(u, await storage.getUserInterests(u.id), badgeMap.get(u.id)),
  ));
}
```

- [ ] **Step 6: Run tests**

Run: `npx vitest run tests/integration/badgeRoutes.test.ts tests/integration/friends.test.ts && npm run check && npm run lint`
Expected: all PASS (friends.test.ts guards the existing friend payload contract).

- [ ] **Step 7: Commit**

```bash
git add server/routes.ts server/friendRoutes.ts tests/integration/badgeRoutes.test.ts
git commit -m "feat(badges): discovery badge-first sort + badge fields on public/friend payloads"
```

---

### Task 8: Web UI — chip, surfaces, progress section

**Files:**
- Create: `client/src/components/badges/BadgeChip.tsx`
- Create: `client/src/components/badges/BadgeProgress.tsx`
- Modify: `client/src/components/users/ActiveUsersTab.tsx` (name row, ~line 60)
- Modify: `client/src/components/chat/ChatWindow.tsx` (header name row, ~line 369)
- Modify: `client/src/components/ui/user-action-dialog.tsx` (under the DialogHeader)
- Modify: `client/src/components/profile/ProfileTab.tsx` (mount BadgeProgress)
- Modify: `client/src/lib/friendsApi.ts` (FriendUser type)

Placeholder styling only (matches existing stamp/mono idiom) — final visuals come from the Claude Design prompt (Task 10). No client-side criteria computation: render exactly what the API sent.

- [ ] **Step 1: Create `client/src/components/badges/BadgeChip.tsx`**:

```tsx
import { BADGE_NAMES } from '@shared/constants';
import { Award } from 'lucide-react';

/** Compact public badge chip. `interest` is the API key (e.g. 'Technology');
 *  the display name comes from BADGE_NAMES. Renders nothing for unknown/absent
 *  interests. `extraCount` shows a "+N" overflow for multi-badge holders.
 *  Placeholder styling (stamp idiom) until the Claude Design pass lands. */
export function BadgeChip({ interest, extraCount = 0 }: { interest?: string | null; extraCount?: number }) {
  if (!interest) return null;
  const name = (BADGE_NAMES as Record<string, string>)[interest];
  if (!name) return null;
  return (
    <span className="inline-flex flex-none items-center gap-1 rounded-stamp border border-primary px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-primary">
      <Award className="h-2.5 w-2.5" />
      {name}
      {extraCount > 0 ? ` +${extraCount}` : ''}
    </span>
  );
}
```

- [ ] **Step 2: Chip on discovery rows** — `ActiveUsersTab.tsx`. Add `import { BadgeChip } from '@/components/badges/BadgeChip';`. In `ActiveUserCard`'s name row (after the bot-tag conditional, before `distanceLabel`, ~line 65):

```tsx
            {!userIsBot && (
              <BadgeChip
                interest={activeUser.primaryBadge}
                extraCount={(activeUser.badgeCount ?? 0) - 1}
              />
            )}
```

(`UserWithInterests` already carries the optional fields from Task 1 — no type changes needed here.)

- [ ] **Step 3: Chip in the chat header** — `ChatWindow.tsx`. Add the same import. In the header name row next to the bot tag (~line 371), add:

```tsx
              {!otherIsBot && (
                <BadgeChip
                  interest={(otherUser as any).primaryBadge}
                  extraCount={((otherUser as any).badgeCount ?? 0) - 1}
                />
              )}
```

(`otherUser` is loaded from `GET /api/users/:id`, which now includes the fields. If `otherUser` has a precise local type in this file, extend that type instead of casting.)

- [ ] **Step 4: Full badge list in the profile dialog** — `user-action-dialog.tsx`. Add imports:

```tsx
import { useQuery } from '@tanstack/react-query';
import { BadgeChip } from '@/components/badges/BadgeChip';
```

(merge `useQuery` into the existing `@tanstack/react-query` import). Inside the component, after the mutations:

```tsx
  const { data: profile } = useQuery({
    queryKey: ['/api/users', userId],
    queryFn: async () => {
      const response = await apiRequest('GET', `/api/users/${userId}`, undefined);
      return response.json() as Promise<{ badges?: string[] }>;
    },
    enabled: open,
  });
```

and render under `</DialogHeader>` (before `<DialogFooter>`):

```tsx
          {profile?.badges && profile.badges.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {profile.badges.map((b) => <BadgeChip key={b} interest={b} />)}
            </div>
          )}
```

- [ ] **Step 5: Create `client/src/components/badges/BadgeProgress.tsx`** (own progress, incl. dormant reactivation hints):

```tsx
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { BADGE_NAMES } from '@shared/constants';
import { BadgeChip } from '@/components/badges/BadgeChip';

interface MyBadgeCategory {
  interest: string;
  answerCount: number;
  correctCount: number;
  accuracy: number;
  duelsPlayed: number;
  lastQualifyingDuelAt: string;
  state: 'active' | 'dormant' | 'none';
}

interface MyBadgesResponse {
  thresholds: { minAnswers: number; minAccuracy: number; activeWindowDays: number };
  isRegistered: boolean;
  categories: MyBadgeCategory[];
}

/** Own badge-progress section (Profile tab). Server is the sole authority on
 *  badge state — this only renders /api/me/badges. Placeholder styling. */
export function BadgeProgress() {
  const { data } = useQuery({
    queryKey: ['/api/me/badges'],
    queryFn: async () => {
      const response = await apiRequest('GET', '/api/me/badges', undefined);
      return response.json() as Promise<MyBadgesResponse>;
    },
  });

  if (!data || data.categories.length === 0) return null;
  const { thresholds, isRegistered, categories } = data;
  const names = BADGE_NAMES as Record<string, string>;
  const sorted = [...categories].sort((a, b) => b.answerCount - a.answerCount);

  return (
    <div className="space-y-3">
      <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-primary">—— trivia badges ——</div>
      {!isRegistered && (
        <p className="font-mono text-[11px] text-muted-foreground">
          Register to display earned badges on your public profile.
        </p>
      )}
      <div className="space-y-2.5">
        {sorted.map((c) => {
          const name = names[c.interest] ?? c.interest;
          const answerPct = Math.min(100, (c.answerCount / thresholds.minAnswers) * 100);
          return (
            <div key={c.interest} className="rounded-xl border border-border bg-card px-3.5 py-3">
              <div className="flex items-center justify-between gap-2">
                {c.state === 'active'
                  ? <BadgeChip interest={c.interest} />
                  : <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">{name}</span>}
                <span className="font-mono text-[10px] text-muted-foreground">
                  {c.answerCount}/{thresholds.minAnswers} answers · {Math.round(c.accuracy * 100)}%
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded bg-muted">
                <div className="h-full bg-primary" style={{ width: `${answerPct}%` }} />
              </div>
              {c.state === 'dormant' && (
                <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                  Dormant — play a {c.interest} duel to reactivate {name}.
                </p>
              )}
              {c.state === 'none' && c.answerCount < thresholds.minAnswers && (
                <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                  {thresholds.minAnswers - c.answerCount} answers to go for {name}
                  {c.accuracy < thresholds.minAccuracy ? ` · accuracy needs ${Math.round(thresholds.minAccuracy * 100)}%` : ''}.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
```

- [ ] **Step 6: Mount in `ProfileTab.tsx`.** Read `client/src/components/profile/ProfileTab.tsx`, add `import { BadgeProgress } from '@/components/badges/BadgeProgress';`, and render `<BadgeProgress />` as its own block directly after the main profile-info card/section in the returned JSX (before any settings/danger sections), matching the file's spacing wrappers.

- [ ] **Step 7: FriendUser type** — in `client/src/lib/friendsApi.ts`, add to the `FriendUser` interface:

```typescript
  // Trivia badges (public, no location/presence). Render defensively.
  primaryBadge?: string | null;
  badgeCount?: number;
```

- [ ] **Step 8: Verify**

Run: `npm run check && npm run lint && npm run build`
Expected: clean. Then a quick manual smoke: `npm run dev`, open the app, confirm the users list renders (badge chips appear only for badge holders — likely none in dev data; no console errors).

- [ ] **Step 9: Commit**

```bash
git add client/src/components/badges/ client/src/components/users/ActiveUsersTab.tsx client/src/components/chat/ChatWindow.tsx client/src/components/ui/user-action-dialog.tsx client/src/components/profile/ProfileTab.tsx client/src/lib/friendsApi.ts
git commit -m "feat(badges): web badge chip, surfaces, and progress section (placeholder styling)"
```

---

### Task 9: Mobile UI — chip, discovery card, progress section

**Files:**
- Create: `mobile/src/components/BadgeChip.tsx`
- Create: `mobile/src/components/BadgeProgress.tsx`
- Create: `mobile/src/services/badgesApi.ts`
- Modify: `mobile/src/components/UserCard.tsx` (name row, ~line 62)
- Modify: `mobile/src/screens/main/ProfileScreen.tsx` (after `<ProfileSection user={user} />`, line 127)
- Modify: `mobile/src/services/friendsApi.ts` (FriendUser type, same two optional fields as web)

- [ ] **Step 1: Create `mobile/src/components/BadgeChip.tsx`**:

```tsx
import React from 'react';
import {Chip} from 'react-native-paper';
import {StyleSheet} from 'react-native';
import {BADGE_NAMES} from '@shared/constants';

/** Compact public badge chip (RN). Same contract as the web BadgeChip:
 *  `interest` is the API key; renders nothing when absent/unknown. */
export function BadgeChip({interest, extraCount = 0}: {interest?: string | null; extraCount?: number}) {
  if (!interest) return null;
  const name = (BADGE_NAMES as Record<string, string>)[interest];
  if (!name) return null;
  return (
    <Chip compact icon="medal" style={styles.chip} textStyle={styles.text}>
      {name}
      {extraCount > 0 ? ` +${extraCount}` : ''}
    </Chip>
  );
}

const styles = StyleSheet.create({
  chip: {height: 24},
  text: {fontSize: 10, lineHeight: 14},
});

export default BadgeChip;
```

- [ ] **Step 2: Create `mobile/src/services/badgesApi.ts`** (mirror `friendsApi.ts` style):

```typescript
import {apiClient} from './apiClient';

export interface MyBadgeCategory {
  interest: string;
  answerCount: number;
  correctCount: number;
  accuracy: number;
  duelsPlayed: number;
  lastQualifyingDuelAt: string;
  state: 'active' | 'dormant' | 'none';
}

export interface MyBadgesResponse {
  thresholds: {minAnswers: number; minAccuracy: number; activeWindowDays: number};
  isRegistered: boolean;
  categories: MyBadgeCategory[];
}

export const badgesApi = {
  /** Own per-category badge progress. */
  mine: () => apiClient.get<MyBadgesResponse>('/api/me/badges'),
};

export default badgesApi;
```

- [ ] **Step 3: Chip on discovery cards** — `mobile/src/components/UserCard.tsx`. Add `import {BadgeChip} from './BadgeChip';`. In the `nameRow` View (after the `onlineDot` conditional, ~line 66):

```tsx
                {!isBot(user.username) && (
                  <BadgeChip
                    interest={user.primaryBadge}
                    extraCount={(user.badgeCount ?? 0) - 1}
                  />
                )}
```

- [ ] **Step 4: Create `mobile/src/components/BadgeProgress.tsx`**:

```tsx
import React from 'react';
import {View, StyleSheet} from 'react-native';
import {Card, Text, ProgressBar} from 'react-native-paper';
import {useQuery} from '@tanstack/react-query';
import {BADGE_NAMES} from '@shared/constants';
import badgesApi from '@services/badgesApi';
import {BadgeChip} from './BadgeChip';

/** Own badge-progress section (Profile screen). Renders /api/me/badges only —
 *  the server is the sole authority on badge state. Placeholder styling. */
export function BadgeProgress() {
  const {data} = useQuery({queryKey: ['/api/me/badges'], queryFn: badgesApi.mine});
  if (!data || data.categories.length === 0) return null;
  const {thresholds, isRegistered, categories} = data;
  const names = BADGE_NAMES as Record<string, string>;
  const sorted = [...categories].sort((a, b) => b.answerCount - a.answerCount);

  return (
    <Card style={styles.card} mode="elevated">
      <Card.Content style={styles.content}>
        <Text variant="titleMedium">Trivia Badges</Text>
        {!isRegistered && (
          <Text variant="bodySmall" style={styles.hint}>
            Register to display earned badges on your public profile.
          </Text>
        )}
        {sorted.map(c => {
          const name = names[c.interest] ?? c.interest;
          return (
            <View key={c.interest} style={styles.row}>
              <View style={styles.rowHeader}>
                {c.state === 'active' ? (
                  <BadgeChip interest={c.interest} />
                ) : (
                  <Text variant="bodyMedium">{name}</Text>
                )}
                <Text variant="bodySmall" style={styles.stats}>
                  {c.answerCount}/{thresholds.minAnswers} · {Math.round(c.accuracy * 100)}%
                </Text>
              </View>
              <ProgressBar progress={Math.min(1, c.answerCount / thresholds.minAnswers)} style={styles.bar} />
              {c.state === 'dormant' && (
                <Text variant="bodySmall" style={styles.hint}>
                  Dormant — play a {c.interest} duel to reactivate {name}.
                </Text>
              )}
            </View>
          );
        })}
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {marginHorizontal: 16, marginVertical: 8},
  content: {gap: 12},
  row: {gap: 6},
  rowHeader: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  stats: {color: '#666'},
  bar: {height: 6, borderRadius: 3},
  hint: {color: '#666'},
});

export default BadgeProgress;
```

- [ ] **Step 5: Mount in `ProfileScreen.tsx`** — add `import {BadgeProgress} from '@components/BadgeProgress';` and insert directly after `<ProfileSection user={user} />` (line 127):

```tsx
        {/* Trivia badge progress */}
        <BadgeProgress />
```

- [ ] **Step 6: FriendUser type** — in `mobile/src/services/friendsApi.ts`, add to `FriendUser`:

```typescript
  // Trivia badges (public, no location/presence). Render defensively.
  primaryBadge?: string | null;
  badgeCount?: number;
```

- [ ] **Step 7: Verify**

Run: `cd mobile && npm run lint && npx tsc --noEmit && cd ..`
Expected: clean (the mobile lint MUST be run via the npm script — see the CLAUDE.md mobile-ESLint gotcha).

- [ ] **Step 8: Commit**

```bash
git add mobile/src/components/BadgeChip.tsx mobile/src/components/BadgeProgress.tsx mobile/src/services/badgesApi.ts mobile/src/components/UserCard.tsx mobile/src/screens/main/ProfileScreen.tsx mobile/src/services/friendsApi.ts
git commit -m "feat(badges): mobile badge chip, discovery card, and progress section"
```

---

### Task 10: Claude Design prompt + documentation

**Files:**
- Create: `docs/design/2026-07-06-trivia-badges-design-prompt.md`
- Modify: `CLAUDE.md`, `docs/01_development/06_api_and_websocket.md`, `docs/01_development/02_repo_structure.md`, `docs/00_overview/04_roadmap.md`, `technical-due-diligence-audit_2026-05-30.md`

- [ ] **Step 1: Write the Claude Design prompt** — `docs/design/2026-07-06-trivia-badges-design-prompt.md`:

```markdown
# Claude Design Prompt — Trivia Badges (Café Quotidien)

## Context
CoffeeShop.chat is adding public trivia badges: per-category titles ("Tech Genius",
"Science Guru") earned by skill + regular play in trivia duels. Engineering has
shipped the feature with placeholder styling; this prompt requests final visuals,
faithful to the existing Café Quotidien design system (stamp chips, mono eyebrows,
display serif headings, warm café palette).

Badge display names (one per interest category): Tech Genius, Sports Legend,
Science Guru, Philosophy Sage, Politics Pundit, Gaming Master, Music Maestro,
Art Connoisseur, Literature Laureate, Movie Buff, Globe Trotter, Food Aficionado,
Fitness Champion, Photography Pro, Anime Otaku.

## Scope — exactly three elements, web + mobile variants each. Nothing else.

### 1. Compact badge chip
- Appears inline next to the username on: the active-users list row, the chat
  header, and friend rows. Must coexist with the existing distance label and
  bot tag without crowding a one-line row.
- Shows ONE badge name (the holder's primary) plus an optional "+N" overflow
  count when the user holds more badges.
- Needs a small badge glyph (currently a medal/award icon placeholder).
- Mobile variant: react-native-paper Chip-sized, one line, ~24px tall.

### 2. Profile badge list
- The full set of a user's active badges (1–15 chips) shown on the public
  profile dialog (web) / profile view (mobile). Wraps to multiple lines.

### 3. Badge progress section (own profile)
- Per-category progress cards: category name or earned chip, "73/100 answers ·
  81% accuracy" stat line, a progress bar toward the answer floor, and two
  special states: DORMANT ("play a Technology duel to reactivate Tech Genius")
  and unregistered hint ("Register to display earned badges").

## Constraints
- Theme-faithful to Café Quotidien; reuse existing tokens (rounded-stamp,
  font-mono eyebrow styles, primary/muted palette). No new colors unless the
  system demands a badge accent.
- Badges are text-first (names carry the meaning); the glyph is secondary.
- Must read at 9–11px chip type sizes on dense list rows.
- Deliver: web (Tailwind/shadcn idiom) + mobile (react-native-paper idiom)
  specs for all three elements, light + dark.
```

- [ ] **Step 2: Update `CLAUDE.md`**:
  - Development-commands/architecture section: add `server/badges.ts`, `server/badgeConfig.ts`, `server/badgeRoutes.ts`, `server/migrations/backfillCategoryStats.ts` to the Server list.
  - Key Patterns: add a **Trivia Badges** subsection (mirror the Friends one) stating: `user_category_stats` aggregates (human-duel answers only, written in duel settlement/expiry), badge criteria derived at read time via `computeBadges` (registered-only, 100 answers / 80% / 30-day window defaults), `BADGE_NAMES` display map in `shared/constants.ts` (API carries interest keys), discovery sorts badge-holders first, `GET /api/me/badges` progress endpoint, fail-soft reads.
  - Environment Variables: add `BADGE_MIN_ANSWERS`, `BADGE_MIN_ACCURACY`, `BADGE_ACTIVE_WINDOW_DAYS` with defaults and one-line meanings.

- [ ] **Step 3: Update the docs KB** (follow `docs/10_governance/02_documentation_update_process.md`; surgical edits):
  - `docs/01_development/06_api_and_websocket.md`: document `GET /api/me/badges` (payload shape), the new `primaryBadge`/`badgeCount`/`badges` fields on `/api/users/active`, `/api/users/:id`, and friends payloads, and the discovery sort change.
  - `docs/01_development/02_repo_structure.md`: list the new server/client/mobile files.
  - `docs/00_overview/04_roadmap.md`: mark the badge system shipped (engineering; visuals pending Claude Design).
  - `technical-due-diligence-audit_2026-05-30.md`: add a per-section note where gamification/engagement features are scored.

- [ ] **Step 4: Full verification sweep**

Run: `npm run check && npm run lint && npm test`
Expected: everything green.

- [ ] **Step 5: Commit**

```bash
git add docs/ CLAUDE.md technical-due-diligence-audit_2026-05-30.md
git commit -m "docs(badges): design prompt, KB updates, env vars"
```
