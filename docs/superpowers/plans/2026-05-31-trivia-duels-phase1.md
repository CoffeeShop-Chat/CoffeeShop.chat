# Trivia Duels — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the async-first 1v1 Trivia Duel MVP: two players answer the same frozen set of 5 questions under a server-authoritative 15s-per-question timer with speed-weighted scoring, ranked by Glicko rating, matched human-first with a rating-neutral bot fallback, with anonymous progress carrying into registration.

**Architecture:** Pure, unit-tested core modules (`duelScoring`, `glickoRating`) feed a `duelEngine` orchestration layer that persists through new storage methods on the existing Drizzle `DatabaseStorage`. Duels are created/answered over REST (`/api/duels*`) with live events and async "your turn" nudges delivered over the existing `/ws` WebSocket + `notificationService`. Mobile (React Native) is the priority client; web (wouter) reaches parity through the same APIs. The existing solo `triviaGameEngine` is retained unchanged as "Practice mode."

**Tech Stack:** TypeScript, Express, Drizzle ORM (PostgreSQL), `ws` WebSocket, Vitest + supertest, the `glicko2` npm package, React Native (mobile), React + wouter + TanStack Query (web). Shared Zod/Drizzle types in `/shared/schema.ts`.

**Spec:** `docs/superpowers/specs/2026-05-31-trivia-duels-design.md`

---

## File Structure

**New server files:**
- `server/duelConfig.ts` — tunable constants (question count, timer, turn window, Glicko seeds), env-overridable.
- `server/duelScoring.ts` — pure scoring: `(isCorrect, msElapsed, timerMs) → points`.
- `server/glickoRating.ts` — thin wrapper over `glicko2`: settle a 1v1 result into new ratings/RD.
- `server/duelEngine.ts` — orchestration: create, reveal question, submit answer, finalize, expire.
- `server/duelMatchmaking.ts` — human-first → async → bot opponent selection.
- `server/initializeDuelBot.ts` — creates/loads the rating-neutral DuelBot user; human-paced auto-play.
- `server/duelRoutes.ts` — REST endpoints, registered from `routes.ts`.
- `server/duelWebSocket.ts` — duel WS message handlers, dispatched from the `/ws` handler in `routes.ts`.

**New test files:**
- `tests/unit/duelScoring.test.ts`, `tests/unit/glickoRating.test.ts`, `tests/unit/duelMatchmaking.test.ts`
- `tests/integration/duels.test.ts` — full lifecycle, anti-cheat timing, bot fallback, identity carry-over.
- `tests/helpers/auth.ts` — test helper to create an authenticated user + session token.

**Modified server files:**
- `shared/schema.ts` — 4 new tables + insert schemas + types.
- `server/storage.ts` — new duel/stats storage methods (+ `IStorage` signatures).
- `server/routes.ts` — register duel routes, dispatch duel WS messages, export `wsConnections` send helper, verify-email sets `isRegistered`.

**New mobile files:** `mobile/src/screens/main/DuelsHubScreen.tsx`, `mobile/src/screens/main/DuelScreen.tsx`, `mobile/src/services/duelApi.ts`.
**Modified mobile:** `mobile/src/navigation/AppNavigator.tsx`, `mobile/src/contexts/WebSocketContext.tsx`.

**New web files:** `client/src/pages/duels.tsx`, `client/src/lib/duelApi.ts`.
**Modified web:** `client/src/App.tsx`, `client/src/contexts/WebSocketContext.tsx`.

**Docs:** `docs/01_development/06_api_and_websocket.md`, `docs/04_database/02_schema_and_tables.md`, `docs/01_development/02_repo_structure.md`, `docs/00_overview/04_roadmap.md`, `CLAUDE.md`.

---

## Conventions (read before starting)

- **DB changes:** edit `shared/schema.ts`, then `npm run db:push`. Hand-written SQL migrations are historical only.
- **Test DB:** integration tests need the `geowhisper_test` DB — run `bash scripts/setup-test-db.sh` once.
- **Run a single test:** `npx vitest run tests/unit/duelScoring.test.ts -t "name"`.
- **Storage** is `export const storage = new DatabaseStorage()` implementing `interface IStorage`. Add each new method to **both** the interface and the class.
- **Route middleware order:** `authenticateSession` → `csrfProtection` → a rate limiter → handler. `(req as any).user` holds the authenticated user.
- **WS send to a user:** `wsConnections.get(userId)` returns a `WebSocket | undefined`; check `readyState === WebSocket.OPEN` before `.send(JSON.stringify(...))`.
- **No client clock trust:** all timing decisions use `Date.now()` on the server, persisted in `duel_answers.serverRevealedAt`.

---

### Task 1: Duel config constants

**Files:**
- Create: `server/duelConfig.ts`

- [ ] **Step 1: Create the config module**

```typescript
// server/duelConfig.ts
// Tunable Trivia Duel parameters. Env-overridable so they can be A/B tested
// in production without a redeploy (see spec §7.4). Keep all magic numbers here.

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const DUEL_QUESTION_COUNT = intEnv('DUEL_QUESTION_COUNT', 5);
export const DUEL_QUESTION_TIMER_MS = intEnv('DUEL_QUESTION_TIMER_SECONDS', 15) * 1000;
export const DUEL_TURN_WINDOW_MS = intEnv('DUEL_TURN_WINDOW_HOURS', 24) * 60 * 60 * 1000;

// Scoring: a correct answer earns BASE plus up to SPEED_BONUS scaled by how much
// of the timer remained when answered. Wrong/timeout = 0.
export const DUEL_BASE_POINTS = intEnv('DUEL_BASE_POINTS', 100);
export const DUEL_SPEED_BONUS = intEnv('DUEL_SPEED_BONUS', 100);

// Glicko-2 seed values for a brand-new player (spec §4.5).
export const GLICKO_DEFAULT_RATING = intEnv('GLICKO_DEFAULT_RATING', 1500);
export const GLICKO_DEFAULT_RD = intEnv('GLICKO_DEFAULT_RD', 350);
export const GLICKO_DEFAULT_VOL = 0.06; // glicko2 library default volatility

// Matchmaking: how close in rating an opponent must be. The band widens with the
// searching player's rating deviation so uncertain players still find a match.
export const MATCHMAKING_BASE_BAND = intEnv('MATCHMAKING_BASE_BAND', 150);
```

- [ ] **Step 2: Verify it type-checks**

Run: `npm run check`
Expected: PASS (no errors introduced).

- [ ] **Step 3: Commit**

```bash
git add server/duelConfig.ts
git commit -m "feat(duels): add tunable duel config constants"
```

---

### Task 2: Pure scoring module (TDD)

**Files:**
- Create: `server/duelScoring.ts`
- Test: `tests/unit/duelScoring.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/duelScoring.test.ts
import { describe, it, expect } from "vitest";
import { computeAnswerPoints } from "../../server/duelScoring";
import { DUEL_BASE_POINTS, DUEL_SPEED_BONUS, DUEL_QUESTION_TIMER_MS } from "../../server/duelConfig";

describe("computeAnswerPoints", () => {
  it("awards zero for an incorrect answer regardless of speed", () => {
    expect(computeAnswerPoints(false, 10, DUEL_QUESTION_TIMER_MS)).toBe(0);
  });

  it("awards base + full speed bonus for an instant correct answer", () => {
    // 0ms elapsed => full remaining time => full speed bonus
    expect(computeAnswerPoints(true, 0, DUEL_QUESTION_TIMER_MS)).toBe(
      DUEL_BASE_POINTS + DUEL_SPEED_BONUS,
    );
  });

  it("awards only base points for a correct answer at the buzzer", () => {
    expect(computeAnswerPoints(true, DUEL_QUESTION_TIMER_MS, DUEL_QUESTION_TIMER_MS)).toBe(
      DUEL_BASE_POINTS,
    );
  });

  it("awards roughly base + half bonus at the timer midpoint", () => {
    const half = DUEL_QUESTION_TIMER_MS / 2;
    expect(computeAnswerPoints(true, half, DUEL_QUESTION_TIMER_MS)).toBe(
      DUEL_BASE_POINTS + Math.round(DUEL_SPEED_BONUS * 0.5),
    );
  });

  it("treats an over-time correct answer as a timeout (zero)", () => {
    expect(computeAnswerPoints(true, DUEL_QUESTION_TIMER_MS + 1, DUEL_QUESTION_TIMER_MS)).toBe(0);
  });

  it("clamps negative elapsed (clock skew) to the instant-answer case", () => {
    expect(computeAnswerPoints(true, -50, DUEL_QUESTION_TIMER_MS)).toBe(
      DUEL_BASE_POINTS + DUEL_SPEED_BONUS,
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/duelScoring.test.ts`
Expected: FAIL — "Failed to resolve import ... duelScoring" / `computeAnswerPoints is not a function`.

- [ ] **Step 3: Write minimal implementation**

```typescript
// server/duelScoring.ts
import { DUEL_BASE_POINTS, DUEL_SPEED_BONUS } from "./duelConfig";

/**
 * Points for one duel answer. Correctness is binary; speed is a bonus scaled by
 * how much of the per-question timer remained when the answer landed. An answer
 * past the timer scores 0 (a timeout). This is the anti-cheat lever: a googled
 * answer arrives slow and earns little (spec §4.6). All timing comes from the
 * server, never the client.
 */
export function computeAnswerPoints(
  isCorrect: boolean,
  msElapsed: number,
  timerMs: number,
): number {
  if (!isCorrect) return 0;
  if (msElapsed > timerMs) return 0; // answered after the window closed
  const elapsed = Math.max(0, msElapsed); // clamp clock skew
  const fractionRemaining = (timerMs - elapsed) / timerMs; // 1.0 instant → 0.0 buzzer
  return DUEL_BASE_POINTS + Math.round(DUEL_SPEED_BONUS * fractionRemaining);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/duelScoring.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add server/duelScoring.ts tests/unit/duelScoring.test.ts
git commit -m "feat(duels): add speed-weighted answer scoring (TDD)"
```

---

### Task 3: Glicko rating wrapper (TDD)

**Files:**
- Modify: `package.json` (add `glicko2` dependency)
- Create: `server/glickoRating.ts`
- Test: `tests/unit/glickoRating.test.ts`

- [ ] **Step 1: Install the library**

Run: `npm install glicko2`
Expected: adds `glicko2` to `dependencies`.

- [ ] **Step 2: Write the failing test**

```typescript
// tests/unit/glickoRating.test.ts
import { describe, it, expect } from "vitest";
import { settleDuelRatings, type RatingState } from "../../server/glickoRating";
import { GLICKO_DEFAULT_RATING, GLICKO_DEFAULT_RD } from "../../server/duelConfig";

const fresh = (): RatingState => ({
  rating: GLICKO_DEFAULT_RATING,
  rd: GLICKO_DEFAULT_RD,
  volatility: 0.06,
});

describe("settleDuelRatings", () => {
  it("raises the winner's rating and lowers the loser's", () => {
    const { winner, loser } = settleDuelRatings(fresh(), fresh(), "a");
    expect(winner.rating).toBeGreaterThan(GLICKO_DEFAULT_RATING);
    expect(loser.rating).toBeLessThan(GLICKO_DEFAULT_RATING);
  });

  it("shrinks rating deviation after a played game", () => {
    const { winner } = settleDuelRatings(fresh(), fresh(), "a");
    expect(winner.rd).toBeLessThan(GLICKO_DEFAULT_RD);
  });

  it("moves both ratings only modestly on a draw between equal players", () => {
    const { winner, loser } = settleDuelRatings(fresh(), fresh(), "draw");
    expect(Math.abs(winner.rating - GLICKO_DEFAULT_RATING)).toBeLessThan(20);
    expect(Math.abs(loser.rating - GLICKO_DEFAULT_RATING)).toBeLessThan(20);
  });

  it("rewards an underdog win more than a favored win", () => {
    const strong: RatingState = { rating: 1800, rd: 60, volatility: 0.06 };
    const weak: RatingState = { rating: 1300, rd: 60, volatility: 0.06 };
    // weak (player a) beats strong (player b)
    const upset = settleDuelRatings(weak, strong, "a");
    const gainFromUpset = upset.winner.rating - 1300;
    // strong (player a) beats weak (player b) — expected result
    const expected = settleDuelRatings(strong, weak, "a");
    const gainFromExpected = expected.winner.rating - 1800;
    expect(gainFromUpset).toBeGreaterThan(gainFromExpected);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/unit/glickoRating.test.ts`
Expected: FAIL — cannot resolve `../../server/glickoRating`.

- [ ] **Step 4: Write minimal implementation**

```typescript
// server/glickoRating.ts
// Thin, testable wrapper over the well-tested `glicko2` package (spec §4.5):
// we own a tiny, stable interface and can swap the engine without touching callers.
import glicko2 from "glicko2";
import { GLICKO_DEFAULT_VOL } from "./duelConfig";

export interface RatingState {
  rating: number;
  rd: number;
  volatility: number;
}

export type DuelOutcome = "a" | "b" | "draw"; // who won (player a, player b, or tie)

export interface SettledRatings {
  winner: RatingState; // updated state for player a's perspective when "a" wins
  loser: RatingState;
  a: RatingState;
  b: RatingState;
}

/**
 * Settle one 1v1 result into updated Glicko-2 states for both players. `outcome`
 * is from player a's perspective. `winner`/`loser` are convenience aliases that
 * follow the actual outcome ("draw" maps winner→a, loser→b for callers that
 * ignore them). Returns NEW states; never mutates inputs.
 */
export function settleDuelRatings(
  aState: RatingState,
  bState: RatingState,
  outcome: DuelOutcome,
): SettledRatings {
  const ranking = new glicko2.Glicko2({
    tau: 0.5,
    rating: 1500,
    rd: 350,
    vol: GLICKO_DEFAULT_VOL,
  });
  const a = ranking.makePlayer(aState.rating, aState.rd, aState.volatility);
  const b = ranking.makePlayer(bState.rating, bState.rd, bState.volatility);

  // glicko2 score: 1 = first player wins, 0 = first player loses, 0.5 = draw.
  const score = outcome === "a" ? 1 : outcome === "b" ? 0 : 0.5;
  ranking.updateRatings([[a, b, score]]);

  const aOut: RatingState = { rating: a.getRating(), rd: a.getRd(), volatility: a.getVol() };
  const bOut: RatingState = { rating: b.getRating(), rd: b.getRd(), volatility: b.getVol() };

  const aWon = outcome !== "b"; // "a" or "draw" → treat a as winner alias
  return {
    a: aOut,
    b: bOut,
    winner: aWon ? aOut : bOut,
    loser: aWon ? bOut : aOut,
  };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/unit/glickoRating.test.ts`
Expected: PASS (4 tests). If the `glicko2` import is CommonJS-only and `glicko2.Glicko2` is undefined, change the import to `import * as glicko2 from "glicko2";` and re-run.

- [ ] **Step 6: Commit**

```bash
git add server/glickoRating.ts tests/unit/glickoRating.test.ts package.json package-lock.json
git commit -m "feat(duels): add Glicko-2 rating wrapper (TDD)"
```

---

### Task 4: Database schema — duel tables

**Files:**
- Modify: `shared/schema.ts`

- [ ] **Step 1: Add the four tables**

Add after the existing `triviaAnswers` table definition in `shared/schema.ts` (the import block already includes `uuid, varchar, integer, boolean, timestamp, text, index` from `drizzle-orm/pg-core`):

```typescript
// ─── Trivia Duels (Phase 1) ──────────────────────────────────────────────
// All FKs reference users.id, which is immutable across the anonymous→registered
// upgrade, so duel history and rating carry over for free (spec §4.7).

export const duels = pgTable("duels", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  category: varchar("category", { length: 50 }), // null = mixed across user interests
  questionIds: text("question_ids").array().notNull(), // frozen, ordered question set
  challengerId: uuid("challenger_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  opponentId: uuid("opponent_id").references(() => users.id, { onDelete: "cascade" }), // null until matched
  status: varchar("status", { length: 20 }).notNull().default('pending'),
  // pending | active | awaiting_opponent | completed | expired
  winnerId: uuid("winner_id").references(() => users.id, { onDelete: "set null" }), // null = draw/none
  isBotOpponent: boolean("is_bot_opponent").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("duels_challenger_status_idx").on(table.challengerId, table.status),
  index("duels_opponent_status_idx").on(table.opponentId, table.status),
  index("duels_status_expires_idx").on(table.status, table.expiresAt),
]);

export const duelParticipants = pgTable("duel_participants", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  duelId: uuid("duel_id").notNull().references(() => duels.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  score: integer("score").notNull().default(0),
  finishedAt: timestamp("finished_at"),
  ratingBefore: integer("rating_before"),
  ratingAfter: integer("rating_after"),
}, (table) => [
  unique("duel_participants_duel_user_uq").on(table.duelId, table.userId),
  index("duel_participants_user_idx").on(table.userId),
]);

export const duelAnswers = pgTable("duel_answers", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  duelId: uuid("duel_id").notNull().references(() => duels.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  questionId: uuid("question_id").notNull().references(() => triviaQuestions.id),
  selectedAnswer: text("selected_answer"),
  isCorrect: boolean("is_correct").notNull().default(false),
  serverRevealedAt: timestamp("server_revealed_at").notNull(), // when the server sent the question
  answeredAt: timestamp("answered_at"),
  pointsAwarded: integer("points_awarded").notNull().default(0),
}, (table) => [
  // One answer row per (duel, user, question) — enforces the one-shot rule (spec §4.6).
  unique("duel_answers_duel_user_question_uq").on(table.duelId, table.userId, table.questionId),
]);

export const userGameStats = pgTable("user_game_stats", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  glickoRating: integer("glicko_rating").notNull().default(1500),
  glickoRd: integer("glicko_rd").notNull().default(350),
  glickoVolatility: real("glicko_volatility").notNull().default(0.06),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  draws: integer("draws").notNull().default(0),
  currentWinStreak: integer("current_win_streak").notNull().default(0),
  bestWinStreak: integer("best_win_streak").notNull().default(0),
  totalDuels: integer("total_duels").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow(),
});
```

- [ ] **Step 2: Add insert schemas and types**

Add near the other `createInsertSchema`/type exports at the bottom of `shared/schema.ts`:

```typescript
export const insertDuelSchema = createInsertSchema(duels).omit({ id: true, createdAt: true, completedAt: true });
export const insertDuelParticipantSchema = createInsertSchema(duelParticipants).omit({ id: true });
export const insertDuelAnswerSchema = createInsertSchema(duelAnswers).omit({ id: true });
export const insertUserGameStatsSchema = createInsertSchema(userGameStats).omit({ updatedAt: true });

export type Duel = typeof duels.$inferSelect;
export type InsertDuel = z.infer<typeof insertDuelSchema>;
export type DuelParticipant = typeof duelParticipants.$inferSelect;
export type InsertDuelParticipant = z.infer<typeof insertDuelParticipantSchema>;
export type DuelAnswer = typeof duelAnswers.$inferSelect;
export type InsertDuelAnswer = z.infer<typeof insertDuelAnswerSchema>;
export type UserGameStats = typeof userGameStats.$inferSelect;
export type InsertUserGameStats = z.infer<typeof insertUserGameStatsSchema>;

// API request validation (used by duelRoutes).
export const createDuelRequestSchema = z.object({
  category: z.string().max(50).optional(),
  opponentId: z.string().uuid().optional(), // present = direct challenge; absent = matchmake
  allowBot: z.boolean().optional().default(true),
});
export const submitAnswerRequestSchema = z.object({
  questionId: z.string().uuid(),
  selectedAnswer: z.string().max(500),
});
```

Confirm `unique` and `real` are in the `drizzle-orm/pg-core` import at the top of the file (the existing import already lists `real` and `unique`); if `unique` is missing, add it.

- [ ] **Step 3: Push the schema and type-check**

Run: `npm run db:push`
Expected: Drizzle reports the 4 new tables created, no destructive changes to existing tables.

Run: `npm run check`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add shared/schema.ts
git commit -m "feat(duels): add duels, participants, answers, user_game_stats tables"
```

---

### Task 5: Storage — user game stats methods

**Files:**
- Modify: `server/storage.ts`

- [ ] **Step 1: Add imports**

In the `@shared/schema` import block at the top of `server/storage.ts`, add the new table identifiers and types:

```typescript
  duels,
  duelParticipants,
  duelAnswers,
  userGameStats,
  type Duel,
  type InsertDuel,
  type DuelParticipant,
  type DuelAnswer,
  type UserGameStats,
```

- [ ] **Step 2: Add the `IStorage` signatures**

Inside `export interface IStorage { ... }` add:

```typescript
  // Duel stats
  getOrCreateUserGameStats(userId: string): Promise<UserGameStats>;
  updateUserGameStats(userId: string, patch: Partial<UserGameStats>): Promise<UserGameStats>;
```

- [ ] **Step 3: Implement in `DatabaseStorage`**

Add methods to the `DatabaseStorage` class (mirrors the existing `db.insert(...).onConflict...returning()` style):

```typescript
async getOrCreateUserGameStats(userId: string): Promise<UserGameStats> {
  const [existing] = await db.select().from(userGameStats).where(eq(userGameStats.userId, userId)).limit(1);
  if (existing) return existing;
  const [created] = await db.insert(userGameStats).values({ userId }).returning();
  return created;
}

async updateUserGameStats(userId: string, patch: Partial<UserGameStats>): Promise<UserGameStats> {
  const [updated] = await db
    .update(userGameStats)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(userGameStats.userId, userId))
    .returning();
  return updated;
}
```

- [ ] **Step 4: Type-check**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts
git commit -m "feat(duels): add user game stats storage methods"
```

---

### Task 6: Storage — duel persistence methods

**Files:**
- Modify: `server/storage.ts`

- [ ] **Step 1: Add `IStorage` signatures**

```typescript
  // Duels
  createDuel(duel: InsertDuel): Promise<Duel>;
  getDuel(id: string): Promise<Duel | undefined>;
  updateDuel(id: string, patch: Partial<Duel>): Promise<Duel>;
  listDuelsForUser(userId: string): Promise<Duel[]>;
  addDuelParticipant(p: { duelId: string; userId: string; ratingBefore?: number }): Promise<DuelParticipant>;
  getDuelParticipants(duelId: string): Promise<DuelParticipant[]>;
  updateDuelParticipant(duelId: string, userId: string, patch: Partial<DuelParticipant>): Promise<DuelParticipant>;
  recordDuelAnswer(answer: {
    duelId: string; userId: string; questionId: string;
    selectedAnswer: string; isCorrect: boolean;
    serverRevealedAt: Date; answeredAt: Date; pointsAwarded: number;
  }): Promise<DuelAnswer | null>;
  getDuelAnswers(duelId: string, userId: string): Promise<DuelAnswer[]>;
  getExpiredActiveDuels(now: Date): Promise<Duel[]>;
```

- [ ] **Step 2: Implement in `DatabaseStorage`**

```typescript
async createDuel(duel: InsertDuel): Promise<Duel> {
  const [created] = await db.insert(duels).values(duel).returning();
  return created;
}

async getDuel(id: string): Promise<Duel | undefined> {
  const [row] = await db.select().from(duels).where(eq(duels.id, id)).limit(1);
  return row || undefined;
}

async updateDuel(id: string, patch: Partial<Duel>): Promise<Duel> {
  const [row] = await db.update(duels).set(patch).where(eq(duels.id, id)).returning();
  return row;
}

async listDuelsForUser(userId: string): Promise<Duel[]> {
  return db.select().from(duels)
    .where(or(eq(duels.challengerId, userId), eq(duels.opponentId, userId)))
    .orderBy(desc(duels.createdAt))
    .limit(50);
}

async addDuelParticipant(p: { duelId: string; userId: string; ratingBefore?: number }): Promise<DuelParticipant> {
  const [row] = await db.insert(duelParticipants)
    .values({ duelId: p.duelId, userId: p.userId, ratingBefore: p.ratingBefore ?? null })
    .returning();
  return row;
}

async getDuelParticipants(duelId: string): Promise<DuelParticipant[]> {
  return db.select().from(duelParticipants).where(eq(duelParticipants.duelId, duelId));
}

async updateDuelParticipant(duelId: string, userId: string, patch: Partial<DuelParticipant>): Promise<DuelParticipant> {
  const [row] = await db.update(duelParticipants)
    .set(patch)
    .where(and(eq(duelParticipants.duelId, duelId), eq(duelParticipants.userId, userId)))
    .returning();
  return row;
}

// Returns null if the (duel,user,question) row already exists — enforces one-shot
// answering at the DB level (unique constraint), so retries/double-taps are no-ops.
async recordDuelAnswer(a: {
  duelId: string; userId: string; questionId: string;
  selectedAnswer: string; isCorrect: boolean;
  serverRevealedAt: Date; answeredAt: Date; pointsAwarded: number;
}): Promise<DuelAnswer | null> {
  const [row] = await db.insert(duelAnswers)
    .values(a)
    .onConflictDoNothing({ target: [duelAnswers.duelId, duelAnswers.userId, duelAnswers.questionId] })
    .returning();
  return row || null;
}

async getDuelAnswers(duelId: string, userId: string): Promise<DuelAnswer[]> {
  return db.select().from(duelAnswers)
    .where(and(eq(duelAnswers.duelId, duelId), eq(duelAnswers.userId, userId)));
}

async getExpiredActiveDuels(now: Date): Promise<Duel[]> {
  return db.select().from(duels)
    .where(and(
      inArray(duels.status, ['pending', 'active', 'awaiting_opponent']),
      lt(duels.expiresAt, now),
    ));
}
```

`or`, `and`, `eq`, `desc`, `inArray`, `lt` are already imported from `drizzle-orm` at the top of `storage.ts`.

- [ ] **Step 3: Type-check**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add server/storage.ts
git commit -m "feat(duels): add duel persistence storage methods"
```

---

### Task 7: Question selection helper (reuse existing pool)

**Files:**
- Modify: `server/storage.ts`

- [ ] **Step 1: Add `IStorage` signature**

```typescript
  // Pick N distinct active question ids for a duel; spreads across the given
  // categories (interests). Falls back across categories when a pool is thin.
  pickDuelQuestionIds(categories: string[], count: number): Promise<string[]>;
```

- [ ] **Step 2: Implement in `DatabaseStorage`**

```typescript
async pickDuelQuestionIds(categories: string[], count: number): Promise<string[]> {
  // Pull active question ids in the requested categories, randomly ordered.
  const cats = categories.length > 0 ? categories : undefined;
  const rows = await db.select({ id: triviaQuestions.id })
    .from(triviaQuestions)
    .where(cats
      ? and(eq(triviaQuestions.isActive, true), inArray(triviaQuestions.interest, cats))
      : eq(triviaQuestions.isActive, true))
    .orderBy(sql`random()`)
    .limit(count);
  let ids = rows.map(r => r.id);
  // Fallback: if the category pool was too thin, top up from all active questions.
  if (ids.length < count) {
    const extra = await db.select({ id: triviaQuestions.id })
      .from(triviaQuestions)
      .where(eq(triviaQuestions.isActive, true))
      .orderBy(sql`random()`)
      .limit(count * 2);
    for (const r of extra) {
      if (ids.length >= count) break;
      if (!ids.includes(r.id)) ids.push(r.id);
    }
  }
  return ids.slice(0, count);
}
```

`triviaQuestions` is already imported in `storage.ts`.

- [ ] **Step 3: Type-check & commit**

Run: `npm run check` → PASS

```bash
git add server/storage.ts
git commit -m "feat(duels): add duel question selection helper"
```

---

### Task 8: Test auth helper (for integration tests)

**Files:**
- Create: `tests/helpers/auth.ts`

- [ ] **Step 1: Create the helper**

```typescript
// tests/helpers/auth.ts
import { randomBytes, randomUUID } from "crypto";
import { storage } from "../../server/storage";

export interface TestUser {
  id: string;
  username: string;
  sessionToken: string;
}

/** Create a real anonymous user + a valid session token usable as a cookie. */
export async function createAuthedUser(overrides: Partial<{ username: string; city: string; country: string }> = {}): Promise<TestUser> {
  const username = overrides.username ?? `tester_${randomBytes(4).toString("hex")}`;
  const user = await storage.createUser({
    username,
    isRegistered: false,
    latitude: null, longitude: null,
    city: overrides.city ?? null, country: overrides.country ?? null,
    ageRange: null, gender: null,
  } as any);
  const sessionToken = randomBytes(32).toString("hex");
  await storage.createAnonymousSession({
    userId: user.id,
    sessionToken,
    expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
  } as any);
  return { id: user.id, username: user.username, sessionToken };
}

/** Cookie header value for supertest: `.set("Cookie", cookie(user))`. */
export function cookie(u: TestUser): string {
  return `sessionToken=${u.sessionToken}`;
}
```

- [ ] **Step 2: Verify it imports cleanly (compile only)**

Run: `npm run check`
Expected: PASS. (If `createAnonymousSession`'s insert type complains, the `as any` casts absorb it — this is a test helper.)

- [ ] **Step 3: Commit**

```bash
git add tests/helpers/auth.ts
git commit -m "test(duels): add authenticated-user test helper"
```

---

### Task 9: Duel engine — create & start

**Files:**
- Create: `server/duelEngine.ts`
- Test: `tests/integration/duels.test.ts`

- [ ] **Step 1: Write the failing integration test**

```typescript
// tests/integration/duels.test.ts
import { describe, it, expect, beforeAll } from "vitest";
import { storage } from "../../server/storage";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createDuel } from "../../server/duelEngine";
import { createAuthedUser } from "../helpers/auth";
import { DUEL_QUESTION_COUNT } from "../../server/duelConfig";

beforeAll(async () => {
  await seedTriviaQuestionsIfEmpty(); // ensure the test DB has a question pool
});

describe("createDuel", () => {
  it("freezes N questions and seeds participant + stats rows", async () => {
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();

    const duel = await createDuel({
      challengerId: challenger.id,
      opponentId: opponent.id,
      category: null,
      isBotOpponent: false,
    });

    expect(duel.questionIds).toHaveLength(DUEL_QUESTION_COUNT);
    expect(duel.status).toBe("pending");
    expect(duel.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const participants = await storage.getDuelParticipants(duel.id);
    expect(participants).toHaveLength(2);

    // Stats rows are created (default rating recorded as ratingBefore)
    const stats = await storage.getOrCreateUserGameStats(challenger.id);
    expect(stats.glickoRating).toBe(1500);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/duels.test.ts -t "freezes N questions"`
Expected: FAIL — cannot resolve `../../server/duelEngine`.

- [ ] **Step 3: Implement `createDuel`**

```typescript
// server/duelEngine.ts
import { storage } from "./storage";
import { DUEL_QUESTION_COUNT, DUEL_TURN_WINDOW_MS } from "./duelConfig";
import type { Duel } from "@shared/schema";

export interface CreateDuelInput {
  challengerId: string;
  opponentId: string | null; // null only for an unmatched matchmaking placeholder (not used in Phase 1)
  category: string | null;
  isBotOpponent: boolean;
}

/**
 * Create a duel: freeze a question set, persist the duel as `pending`, seed a
 * participant row for each side with their current rating, and ensure both have
 * a stats row. The frozen `questionIds` guarantee both players answer the same
 * questions so scores are comparable (spec §4.2).
 */
export async function createDuel(input: CreateDuelInput): Promise<Duel> {
  // Use the challenger's interests (or category) to pick questions.
  const challengerInterests = await storage.getUserInterests(input.challengerId);
  const categories = input.category ? [input.category] : challengerInterests;
  const questionIds = await storage.pickDuelQuestionIds(categories, DUEL_QUESTION_COUNT);
  if (questionIds.length < DUEL_QUESTION_COUNT) {
    throw new Error("Not enough trivia questions available to start a duel");
  }

  const duel = await storage.createDuel({
    challengerId: input.challengerId,
    opponentId: input.opponentId,
    category: input.category,
    questionIds,
    status: "pending",
    isBotOpponent: input.isBotOpponent,
    winnerId: null,
    expiresAt: new Date(Date.now() + DUEL_TURN_WINDOW_MS),
  } as any);

  // Seed stats + participant rows, recording the pre-duel rating for audit.
  const challengerStats = await storage.getOrCreateUserGameStats(input.challengerId);
  await storage.addDuelParticipant({ duelId: duel.id, userId: input.challengerId, ratingBefore: challengerStats.glickoRating });
  if (input.opponentId) {
    const oppStats = await storage.getOrCreateUserGameStats(input.opponentId);
    await storage.addDuelParticipant({ duelId: duel.id, userId: input.opponentId, ratingBefore: oppStats.glickoRating });
  }
  return duel;
}
```

> Note: `storage.getUserInterests(userId)` already exists (used by the trivia engine). If its name differs, grep `getUserInterests` in `server/storage.ts` and use the actual name.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/integration/duels.test.ts -t "freezes N questions"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/duelEngine.ts tests/integration/duels.test.ts
git commit -m "feat(duels): create duel with frozen question set (TDD)"
```

---

### Task 10: Duel engine — reveal a question (server-timestamped, secret answers)

**Files:**
- Modify: `server/duelEngine.ts`
- Modify: `tests/integration/duels.test.ts`

- [ ] **Step 1: Add the failing test**

```typescript
// append to tests/integration/duels.test.ts
import { revealNextQuestion } from "../../server/duelEngine";

describe("revealNextQuestion", () => {
  it("returns the next unanswered question WITHOUT the correct answer and records reveal time", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });

    const q = await revealNextQuestion(duel.id, a.id);
    expect(q).not.toBeNull();
    expect(q!.question).toBeTruthy();
    expect(q!.options).toHaveLength(4);
    expect(q!.index).toBe(0);
    expect((q as any).correctAnswer).toBeUndefined(); // secrecy: answer never leaves the server

    // A reveal row exists with a server timestamp and no answer yet.
    const answers = await storage.getDuelAnswers(duel.id, a.id);
    expect(answers).toHaveLength(1);
    expect(answers[0].answeredAt).toBeNull();
    expect(answers[0].serverRevealedAt).toBeInstanceOf(Date);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/duels.test.ts -t "returns the next unanswered"`
Expected: FAIL — `revealNextQuestion` is not exported.

- [ ] **Step 3: Implement `revealNextQuestion`**

Add to `server/duelEngine.ts`:

```typescript
export interface RevealedQuestion {
  index: number;        // 0-based position in the frozen set
  total: number;
  questionId: string;
  question: string;
  options: string[];    // shuffled; correct answer hidden among them
  timerMs: number;      // client renders a countdown; server is authoritative
}

/**
 * Reveal the next not-yet-revealed question to `userId`, recording the server
 * reveal time so answer timing can't be forged (spec §4.6). The correct answer
 * is NEVER included in the payload. Returns null when the player has seen all
 * questions (their run is complete). Idempotent per question: re-revealing an
 * already-revealed-but-unanswered question returns it with its original timer.
 */
export async function revealNextQuestion(duelId: string, userId: string): Promise<RevealedQuestion | null> {
  const duel = await storage.getDuel(duelId);
  if (!duel) throw new Error("Duel not found");

  const answers = await storage.getDuelAnswers(duelId, userId);
  const seen = new Map(answers.map(a => [a.questionId, a]));

  // Find the first frozen question this user hasn't answered yet.
  let targetIndex = -1;
  for (let i = 0; i < duel.questionIds.length; i++) {
    const existing = seen.get(duel.questionIds[i]);
    if (!existing || existing.answeredAt == null) { targetIndex = i; break; }
  }
  if (targetIndex === -1) return null; // all answered

  const questionId = duel.questionIds[targetIndex];
  const q = await storage.getQuestionById(questionId);
  if (!q) throw new Error("Frozen duel question missing");

  // Record (or reuse) the reveal row. serverRevealedAt anchors the timer.
  const now = new Date();
  const existing = seen.get(questionId);
  let revealedAt = now;
  if (!existing) {
    await storage.recordDuelAnswer({
      duelId, userId, questionId,
      selectedAnswer: "", isCorrect: false,
      serverRevealedAt: now, answeredAt: null as any, pointsAwarded: 0,
    });
  } else {
    revealedAt = existing.serverRevealedAt; // keep original anchor on re-reveal
  }

  const options = shuffle([q.correctAnswer, ...(q.wrongAnswers as string[])]);
  return {
    index: targetIndex,
    total: duel.questionIds.length,
    questionId,
    question: q.question,
    options,
    timerMs: DUEL_QUESTION_TIMER_MS,
  };
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
```

Add `DUEL_QUESTION_TIMER_MS` to the import from `./duelConfig` at the top of `duelEngine.ts`.

> Note: `recordDuelAnswer` with `answeredAt: null` records the reveal as a placeholder row; the unique constraint makes the later answer an UPDATE (see Task 11). Confirm `storage.getQuestionById` exists — if the actual method is `getTriviaQuestionById` or similar, grep and use the real name. If none exists, add a one-liner: `async getQuestionById(id: string){ const [r] = await db.select().from(triviaQuestions).where(eq(triviaQuestions.id, id)).limit(1); return r || undefined; }`.

- [ ] **Step 4: Adjust `recordDuelAnswer` for placeholder reveals**

The reveal writes a placeholder row, and the answer (Task 11) must UPDATE it rather than insert. Change `recordDuelAnswer` in `storage.ts` to upsert on the unique key:

```typescript
async recordDuelAnswer(a: {
  duelId: string; userId: string; questionId: string;
  selectedAnswer: string; isCorrect: boolean;
  serverRevealedAt: Date; answeredAt: Date | null; pointsAwarded: number;
}): Promise<DuelAnswer | null> {
  const [row] = await db.insert(duelAnswers)
    .values(a as any)
    .onConflictDoNothing({ target: [duelAnswers.duelId, duelAnswers.userId, duelAnswers.questionId] })
    .returning();
  return row || null; // null = a row already existed (reveal placeholder or prior answer)
}
```

Also add a dedicated finalize-answer updater to `IStorage` + class:

```typescript
// signature
finalizeDuelAnswer(duelId: string, userId: string, questionId: string, patch: { selectedAnswer: string; isCorrect: boolean; answeredAt: Date; pointsAwarded: number }): Promise<DuelAnswer | undefined>;

// impl
async finalizeDuelAnswer(duelId, userId, questionId, patch) {
  const [row] = await db.update(duelAnswers)
    .set(patch)
    .where(and(
      eq(duelAnswers.duelId, duelId),
      eq(duelAnswers.userId, userId),
      eq(duelAnswers.questionId, questionId),
      isNull(duelAnswers.answeredAt), // one-shot: only an unanswered row can be finalized
    ))
    .returning();
  return row || undefined; // undefined = already answered (one-shot rejection)
}
```

`isNull` is already imported in `storage.ts`.

- [ ] **Step 5: Run to verify it passes**

Run: `npx vitest run tests/integration/duels.test.ts -t "returns the next unanswered"`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/duelEngine.ts server/storage.ts tests/integration/duels.test.ts
git commit -m "feat(duels): server-timestamped question reveal with hidden answers (TDD)"
```

---

### Task 11: Duel engine — submit an answer (timing, one-shot, scoring)

**Files:**
- Modify: `server/duelEngine.ts`
- Modify: `tests/integration/duels.test.ts`

- [ ] **Step 1: Add the failing tests**

```typescript
// append to tests/integration/duels.test.ts
import { submitAnswer, revealNextQuestion as reveal2 } from "../../server/duelEngine";
import { DUEL_BASE_POINTS } from "../../server/duelConfig";

describe("submitAnswer", () => {
  it("scores a correct answer and rejects a second answer to the same question (one-shot)", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });

    const q = await reveal2(duel.id, a.id);
    const correct = await storage.getQuestionById(q!.questionId);
    const first = await submitAnswer(duel.id, a.id, q!.questionId, correct!.correctAnswer);
    expect(first.accepted).toBe(true);
    expect(first.isCorrect).toBe(true);
    expect(first.pointsAwarded).toBeGreaterThanOrEqual(DUEL_BASE_POINTS);

    // Second submission to the same question is rejected (no double scoring).
    const second = await submitAnswer(duel.id, a.id, q!.questionId, correct!.correctAnswer);
    expect(second.accepted).toBe(false);
  });

  it("rejects an answer to a question that was never revealed (no reveal row)", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const res = await submitAnswer(duel.id, a.id, duel.questionIds[2], "anything");
    expect(res.accepted).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/duels.test.ts -t "scores a correct answer"`
Expected: FAIL — `submitAnswer` not exported.

- [ ] **Step 3: Implement `submitAnswer`**

Add to `server/duelEngine.ts`:

```typescript
import { computeAnswerPoints } from "./duelScoring";

export interface SubmitResult {
  accepted: boolean;     // false = no reveal row, already answered, or duel not playable
  isCorrect: boolean;
  pointsAwarded: number;
  runComplete: boolean;  // this player has answered all questions
}

/**
 * Score one answer. Validity and speed are computed from the SERVER reveal time
 * (anti-cheat, spec §4.6); the client's clock is irrelevant. One-shot is enforced
 * by `finalizeDuelAnswer` only updating an unanswered reveal row. After the last
 * answer, the player's run is marked complete and the duel is advanced/finalized.
 */
export async function submitAnswer(
  duelId: string, userId: string, questionId: string, selectedAnswer: string,
): Promise<SubmitResult> {
  const duel = await storage.getDuel(duelId);
  if (!duel || duel.status === "completed" || duel.status === "expired") {
    return { accepted: false, isCorrect: false, pointsAwarded: 0, runComplete: false };
  }

  // Must have a reveal row (question was actually served) and not be answered yet.
  const answers = await storage.getDuelAnswers(duelId, userId);
  const revealRow = answers.find(a => a.questionId === questionId);
  if (!revealRow || revealRow.answeredAt != null) {
    return { accepted: false, isCorrect: false, pointsAwarded: 0, runComplete: false };
  }

  const q = await storage.getQuestionById(questionId);
  if (!q) return { accepted: false, isCorrect: false, pointsAwarded: 0, runComplete: false };

  const now = new Date();
  const msElapsed = now.getTime() - revealRow.serverRevealedAt.getTime();
  const isCorrect = selectedAnswer.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase();
  const points = computeAnswerPoints(isCorrect, msElapsed, DUEL_QUESTION_TIMER_MS);

  const finalized = await storage.finalizeDuelAnswer(duelId, userId, questionId, {
    selectedAnswer: selectedAnswer.slice(0, 500),
    isCorrect,
    answeredAt: now,
    pointsAwarded: points,
  });
  if (!finalized) {
    // Lost a race — another request answered first. One-shot holds.
    return { accepted: false, isCorrect: false, pointsAwarded: 0, runComplete: false };
  }

  // Accumulate the participant's score.
  const all = await storage.getDuelAnswers(duelId, userId);
  const total = all.reduce((s, a) => s + (a.pointsAwarded || 0), 0);
  const answeredCount = all.filter(a => a.answeredAt != null).length;
  const runComplete = answeredCount >= duel.questionIds.length;
  await storage.updateDuelParticipant(duelId, userId, {
    score: total,
    finishedAt: runComplete ? now : null,
  });

  return { accepted: true, isCorrect, pointsAwarded: points, runComplete };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/integration/duels.test.ts -t "submitAnswer"`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/duelEngine.ts tests/integration/duels.test.ts
git commit -m "feat(duels): server-authoritative answer scoring + one-shot (TDD)"
```

---

### Task 12: Duel engine — finalize (compare scores, settle ratings)

**Files:**
- Modify: `server/duelEngine.ts`
- Modify: `tests/integration/duels.test.ts`

- [ ] **Step 1: Add the failing tests**

```typescript
// append to tests/integration/duels.test.ts
import { finalizeDuelIfReady } from "../../server/duelEngine";

async function playFullRun(duelId: string, userId: string, answerCorrectly: boolean) {
  // Reveal + answer every question for this user.
  // (loop count = question set size)
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const q = await revealNextQuestion(duelId, userId);
    if (!q) break;
    const full = await storage.getQuestionById(q.questionId);
    const answer = answerCorrectly ? full!.correctAnswer : "definitely-wrong-xyz";
    await submitAnswer(duelId, userId, q.questionId, answer);
  }
}

describe("finalizeDuelIfReady", () => {
  it("does not finalize until both players have finished", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    const r = await finalizeDuelIfReady(duel.id);
    expect(r.finalized).toBe(false); // b hasn't played
    const mid = await storage.getDuel(duel.id);
    expect(mid!.status).toBe("awaiting_opponent");
  });

  it("settles ratings for a human duel: winner gains, loser loses", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);   // a all correct
    await playFullRun(duel.id, b.id, false);  // b all wrong
    const r = await finalizeDuelIfReady(duel.id);
    expect(r.finalized).toBe(true);

    const done = await storage.getDuel(duel.id);
    expect(done!.status).toBe("completed");
    expect(done!.winnerId).toBe(a.id);

    const aStats = await storage.getOrCreateUserGameStats(a.id);
    const bStats = await storage.getOrCreateUserGameStats(b.id);
    expect(aStats.glickoRating).toBeGreaterThan(1500);
    expect(aStats.wins).toBe(1);
    expect(bStats.glickoRating).toBeLessThan(1500);
    expect(bStats.losses).toBe(1);
  });

  it("does NOT change ratings for a bot duel (rating-neutral)", async () => {
    const a = await createAuthedUser();
    const bot = await createAuthedUser({ username: `botclone_${Math.floor(performance.now())}` });
    const duel = await createDuel({ challengerId: a.id, opponentId: bot.id, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, bot.id, false);
    await finalizeDuelIfReady(duel.id);
    const aStats = await storage.getOrCreateUserGameStats(a.id);
    expect(aStats.glickoRating).toBe(1500); // unchanged
    expect(aStats.totalDuels).toBe(0);       // bot duels don't count toward the ladder
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/duels.test.ts -t "finalizeDuelIfReady"`
Expected: FAIL — not exported.

- [ ] **Step 3: Implement `finalizeDuelIfReady`**

Add to `server/duelEngine.ts`:

```typescript
import { settleDuelRatings, type RatingState } from "./glickoRating";

export interface FinalizeResult {
  finalized: boolean;
  winnerId: string | null; // null = draw or not finalized
}

/**
 * Finalize a duel once BOTH participants have finished their runs. Compares
 * total scores; for human duels settles Glicko ratings and updates W/L/streak
 * stats. Bot duels (isBotOpponent) are rating-neutral and don't touch the ladder
 * (spec §4.4). Idempotent: a second call on a completed duel is a no-op.
 */
export async function finalizeDuelIfReady(duelId: string): Promise<FinalizeResult> {
  const duel = await storage.getDuel(duelId);
  if (!duel) throw new Error("Duel not found");
  if (duel.status === "completed" || duel.status === "expired") {
    return { finalized: false, winnerId: duel.winnerId ?? null };
  }
  if (!duel.opponentId) return { finalized: false, winnerId: null };

  const parts = await storage.getDuelParticipants(duelId);
  const challenger = parts.find(p => p.userId === duel.challengerId);
  const opponent = parts.find(p => p.userId === duel.opponentId);
  const bothDone = challenger?.finishedAt && opponent?.finishedAt;

  if (!bothDone) {
    // At least the challenger finished → mark awaiting_opponent so it shows as "their turn".
    if (challenger?.finishedAt && duel.status === "pending") {
      await storage.updateDuel(duelId, { status: "awaiting_opponent" });
    }
    return { finalized: false, winnerId: null };
  }

  const aScore = challenger!.score, bScore = opponent!.score;
  const winnerId = aScore === bScore ? null : aScore > bScore ? duel.challengerId : duel.opponentId;

  if (!duel.isBotOpponent) {
    await settleAndPersistRatings(duel.challengerId, duel.opponentId, aScore, bScore);
  }

  await storage.updateDuel(duelId, { status: "completed", winnerId, completedAt: new Date() });
  return { finalized: true, winnerId };
}

async function settleAndPersistRatings(aId: string, bId: string, aScore: number, bScore: number) {
  const aStats = await storage.getOrCreateUserGameStats(aId);
  const bStats = await storage.getOrCreateUserGameStats(bId);
  const aState: RatingState = { rating: aStats.glickoRating, rd: aStats.glickoRd, volatility: aStats.glickoVolatility };
  const bState: RatingState = { rating: bStats.glickoRating, rd: bStats.glickoRd, volatility: bStats.glickoVolatility };
  const outcome = aScore === bScore ? "draw" : aScore > bScore ? "a" : "b";
  const settled = settleDuelRatings(aState, bState, outcome);

  const aWon = outcome === "a", bWon = outcome === "b", draw = outcome === "draw";
  await storage.updateUserGameStats(aId, {
    glickoRating: Math.round(settled.a.rating),
    glickoRd: Math.round(settled.a.rd),
    glickoVolatility: settled.a.volatility,
    wins: aStats.wins + (aWon ? 1 : 0),
    losses: aStats.losses + (bWon ? 1 : 0),
    draws: aStats.draws + (draw ? 1 : 0),
    currentWinStreak: aWon ? aStats.currentWinStreak + 1 : 0,
    bestWinStreak: aWon ? Math.max(aStats.bestWinStreak, aStats.currentWinStreak + 1) : aStats.bestWinStreak,
    totalDuels: aStats.totalDuels + 1,
  });
  await storage.updateUserGameStats(bId, {
    glickoRating: Math.round(settled.b.rating),
    glickoRd: Math.round(settled.b.rd),
    glickoVolatility: settled.b.volatility,
    wins: bStats.wins + (bWon ? 1 : 0),
    losses: bStats.losses + (aWon ? 1 : 0),
    draws: bStats.draws + (draw ? 1 : 0),
    currentWinStreak: bWon ? bStats.currentWinStreak + 1 : 0,
    bestWinStreak: bWon ? Math.max(bStats.bestWinStreak, bStats.currentWinStreak + 1) : bStats.bestWinStreak,
    totalDuels: bStats.totalDuels + 1,
  });
}
```

Also call `finalizeDuelIfReady` at the end of `submitAnswer` when `runComplete` is true, so finalization happens automatically:

```typescript
// at the end of submitAnswer, before `return { accepted: true, ... }`:
if (runComplete) {
  await finalizeDuelIfReady(duelId);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/integration/duels.test.ts -t "finalizeDuelIfReady"`
Expected: PASS (3 tests).

- [ ] **Step 5: Run the whole duel test file**

Run: `npx vitest run tests/integration/duels.test.ts`
Expected: PASS (all tests so far).

- [ ] **Step 6: Commit**

```bash
git add server/duelEngine.ts tests/integration/duels.test.ts
git commit -m "feat(duels): finalize duel with Glicko settlement + rating-neutral bots (TDD)"
```

---

### Task 13: Duel engine — expire stale duels

**Files:**
- Modify: `server/duelEngine.ts`
- Modify: `tests/integration/duels.test.ts`

- [ ] **Step 1: Add the failing test**

```typescript
// append to tests/integration/duels.test.ts
import { expireStaleDuels } from "../../server/duelEngine";

describe("expireStaleDuels", () => {
  it("marks past-window unfinished duels as expired without penalizing the player who showed", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true); // a played, b never did
    // Force the window into the past.
    await storage.updateDuel(duel.id, { expiresAt: new Date(Date.now() - 1000) });

    const count = await expireStaleDuels();
    expect(count).toBeGreaterThanOrEqual(1);

    const done = await storage.getDuel(duel.id);
    expect(done!.status).toBe("expired");
    // No rating change for the player who showed up.
    const aStats = await storage.getOrCreateUserGameStats(a.id);
    expect(aStats.glickoRating).toBe(1500);
    expect(aStats.totalDuels).toBe(0);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/duels.test.ts -t "expireStaleDuels"`
Expected: FAIL — not exported.

- [ ] **Step 3: Implement `expireStaleDuels`**

```typescript
/**
 * Mark all past-window, unfinished duels as expired (spec §7.1). No rating
 * penalty — a no-contest is fair to the player who actually showed up. Intended
 * to be called periodically (Task 15 wires a lightweight interval).
 */
export async function expireStaleDuels(): Promise<number> {
  const now = new Date();
  const stale = await storage.getExpiredActiveDuels(now);
  for (const duel of stale) {
    await storage.updateDuel(duel.id, { status: "expired", completedAt: now });
  }
  return stale.length;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/integration/duels.test.ts -t "expireStaleDuels"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/duelEngine.ts tests/integration/duels.test.ts
git commit -m "feat(duels): expire stale duels as no-contest (TDD)"
```

---

### Task 14: Matchmaking module (TDD)

**Files:**
- Create: `server/duelMatchmaking.ts`
- Modify: `server/storage.ts` (candidate query)
- Test: `tests/unit/duelMatchmaking.test.ts`

- [ ] **Step 1: Add a storage candidate query**

Add to `IStorage` + `DatabaseStorage`:

```typescript
// signature
findDuelOpponentCandidates(excludeUserId: string, minRating: number, maxRating: number, limit: number): Promise<{ userId: string; lastActive: Date | null }[]>;

// impl — recently-active non-bot users within a rating band (joined to stats).
async findDuelOpponentCandidates(excludeUserId, minRating, maxRating, limit) {
  const rows = await db
    .select({ userId: userGameStats.userId, lastActive: users.lastActive })
    .from(userGameStats)
    .innerJoin(users, eq(userGameStats.userId, users.id))
    .leftJoin(botUsers, eq(botUsers.userId, users.id))
    .where(and(
      ne(userGameStats.userId, excludeUserId),
      isNull(botUsers.userId), // exclude bots from human matchmaking
      gt(userGameStats.glickoRating, minRating),
      lt(userGameStats.glickoRating, maxRating),
    ))
    .orderBy(desc(users.lastActive))
    .limit(limit);
  return rows;
}
```

`botUsers`, `ne`, `gt`, `lt`, `isNull`, `desc` are imported already (add `botUsers` to the schema import if missing).

- [ ] **Step 2: Write the failing unit test**

```typescript
// tests/unit/duelMatchmaking.test.ts
import { describe, it, expect } from "vitest";
import { chooseOpponent, type Candidate } from "../../server/duelMatchmaking";

const onlineIds = new Set<string>(["live-1"]);

describe("chooseOpponent", () => {
  it("prefers a live (online) human candidate", () => {
    const candidates: Candidate[] = [
      { userId: "async-1", isOnline: false },
      { userId: "live-1", isOnline: true },
    ];
    const r = chooseOpponent(candidates, { allowBot: true });
    expect(r.opponentId).toBe("live-1");
    expect(r.mode).toBe("live");
    expect(r.isBot).toBe(false);
  });

  it("falls back to an async human when none are online", () => {
    const candidates: Candidate[] = [{ userId: "async-1", isOnline: false }];
    const r = chooseOpponent(candidates, { allowBot: true });
    expect(r.opponentId).toBe("async-1");
    expect(r.mode).toBe("async");
    expect(r.isBot).toBe(false);
  });

  it("falls back to a bot only when no humans exist and bot is allowed", () => {
    const r = chooseOpponent([], { allowBot: true });
    expect(r.isBot).toBe(true);
    expect(r.mode).toBe("bot");
  });

  it("returns no opponent when no humans and bot disallowed", () => {
    const r = chooseOpponent([], { allowBot: false });
    expect(r.opponentId).toBeNull();
    expect(r.isBot).toBe(false);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npx vitest run tests/unit/duelMatchmaking.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement the pure chooser + the DB-backed resolver**

```typescript
// server/duelMatchmaking.ts
import { storage } from "./storage";
import { MATCHMAKING_BASE_BAND } from "./duelConfig";

export interface Candidate { userId: string; isOnline: boolean; }
export interface MatchChoice {
  opponentId: string | null;
  isBot: boolean;
  mode: "live" | "async" | "bot" | "none";
}

/** Pure selection policy: live human → async human → bot → none (spec §4.4). */
export function chooseOpponent(candidates: Candidate[], opts: { allowBot: boolean }): MatchChoice {
  const live = candidates.find(c => c.isOnline);
  if (live) return { opponentId: live.userId, isBot: false, mode: "live" };
  if (candidates.length > 0) return { opponentId: candidates[0].userId, isBot: false, mode: "async" };
  if (opts.allowBot) return { opponentId: null, isBot: true, mode: "bot" };
  return { opponentId: null, isBot: false, mode: "none" };
}

/**
 * Resolve a real opponent from the DB. `isOnline(userId)` is injected so the
 * route can pass a check against the live `wsConnections` map.
 */
export async function findMatch(
  userId: string,
  isOnline: (id: string) => boolean,
  opts: { allowBot: boolean },
): Promise<MatchChoice> {
  const stats = await storage.getOrCreateUserGameStats(userId);
  const band = MATCHMAKING_BASE_BAND + stats.glickoRd; // wider band for uncertain players
  const rows = await storage.findDuelOpponentCandidates(
    userId, stats.glickoRating - band, stats.glickoRating + band, 20,
  );
  const candidates: Candidate[] = rows.map(r => ({ userId: r.userId, isOnline: isOnline(r.userId) }));
  return chooseOpponent(candidates, opts);
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npx vitest run tests/unit/duelMatchmaking.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add server/duelMatchmaking.ts server/storage.ts tests/unit/duelMatchmaking.test.ts
git commit -m "feat(duels): human-first matchmaking with async + bot fallback (TDD)"
```

---

### Task 15: Duel bot opponent (rating-neutral, human-paced)

**Files:**
- Create: `server/initializeDuelBot.ts`
- Modify: `server/index.ts` (call initializer on boot)

- [ ] **Step 1: Create the bot initializer + autoplay**

```typescript
// server/initializeDuelBot.ts
import { storage } from "./storage";
import { revealNextQuestion, submitAnswer } from "./duelEngine";

const DUELBOT_USERNAME = "DuelBot";

/** Ensure the DuelBot user exists and is registered in bot_users (mirrors TriviaBot). */
export async function initializeDuelBot(): Promise<string> {
  const existing = await storage.getUserByUsername(DUELBOT_USERNAME);
  if (existing) {
    if (!(await storage.isBotUser(existing.id))) {
      await storage.createBotUser({ userId: existing.id, botType: "duelbot", isActive: true } as any);
    }
    await storage.getOrCreateUserGameStats(existing.id);
    return existing.id;
  }
  const bot = await storage.createUser({
    username: DUELBOT_USERNAME,
    bio: "I'm always up for a Trivia Duel!",
    isRegistered: true,
    latitude: null, longitude: null, country: null, city: null, ageRange: null, gender: null,
  } as any);
  await storage.createBotUser({ userId: bot.id, botType: "duelbot", isActive: true } as any);
  await storage.getOrCreateUserGameStats(bot.id);
  return bot.id;
}

export async function getDuelBotId(): Promise<string> {
  const bot = await storage.getUserByUsername(DUELBOT_USERNAME);
  return bot ? bot.id : initializeDuelBot();
}

/**
 * Play the bot's half of a duel, human-paced (a short delay per question, never
 * instant — spec §4.4). Accuracy is moderate so the bot is beatable. Bot duels
 * are rating-neutral; finalization (Task 12) skips ratings when isBotOpponent.
 */
export async function playBotTurn(duelId: string, botId: string): Promise<void> {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const q = await revealNextQuestion(duelId, botId);
    if (!q) break;
    // Human-paced think time: 2–6s.
    await new Promise(res => setTimeout(res, 2000 + Math.floor(Math.random() * 4000)));
    const full = await storage.getQuestionById(q.questionId);
    // ~65% accuracy; otherwise pick a random option.
    const answerCorrectly = Math.random() < 0.65;
    const answer = answerCorrectly && full ? full.correctAnswer : q.options[Math.floor(Math.random() * q.options.length)];
    await submitAnswer(duelId, botId, q.questionId, answer);
  }
}
```

- [ ] **Step 2: Initialize on boot**

In `server/index.ts`, find where `initializeTriviabot()` is awaited during startup and add alongside it:

```typescript
import { initializeDuelBot } from "./initializeDuelBot";
// ... in the startup sequence, near initializeTriviabot():
await initializeDuelBot();
```

- [ ] **Step 3: Type-check**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add server/initializeDuelBot.ts server/index.ts
git commit -m "feat(duels): add rating-neutral, human-paced DuelBot opponent"
```

---

### Task 16: REST routes

**Files:**
- Create: `server/duelRoutes.ts`
- Modify: `server/routes.ts` (register + export `sendToUser`)
- Modify: `server/security.ts` (add `duelLimiter`)

- [ ] **Step 1: Add a rate limiter**

In `server/security.ts`, alongside the other `rateLimit(...)` exports:

```typescript
export const duelLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30, // create/answer calls per minute per IP — stops challenge-spam (spec §7.1)
  message: 'Too many duel requests, please slow down.',
  standardHeaders: true,
  legacyHeaders: false,
});
```

- [ ] **Step 2: Export a WS send helper from routes.ts**

In `server/routes.ts`, just after `const wsConnections = new Map<string, WebSocket>();`, add an exported helper so duel modules can push live events:

```typescript
export function sendToUser(userId: string, payload: unknown): boolean {
  const ws = wsConnections.get(userId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
}
export function isUserOnline(userId: string): boolean {
  const ws = wsConnections.get(userId);
  return !!ws && ws.readyState === WebSocket.OPEN;
}
```

- [ ] **Step 3: Create the routes module**

```typescript
// server/duelRoutes.ts
import type { Express } from "express";
import { storage } from "./storage";
import { createDuel, revealNextQuestion, submitAnswer, finalizeDuelIfReady } from "./duelEngine";
import { findMatch } from "./duelMatchmaking";
import { getDuelBotId, playBotTurn } from "./initializeDuelBot";
import { createDuelRequestSchema, submitAnswerRequestSchema } from "@shared/schema";
import { duelLimiter } from "./security";
import { sendNotificationToUser } from "./notificationService";

/**
 * Register duel REST endpoints. `deps` are injected from routes.ts so this module
 * doesn't import the WebSocket map directly (avoids a cycle).
 */
export function registerDuelRoutes(
  app: Express,
  deps: {
    authenticateSession: any;
    csrfProtection: any;
    sendToUser: (userId: string, payload: unknown) => boolean;
    isUserOnline: (userId: string) => boolean;
  },
) {
  const { authenticateSession, csrfProtection, sendToUser, isUserOnline } = deps;

  // Create a duel — direct challenge (opponentId given) or matchmake.
  app.post("/api/duels", authenticateSession, csrfProtection, duelLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const parsed = createDuelRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });
      const { category, opponentId, allowBot } = parsed.data;

      let resolvedOpponentId = opponentId ?? null;
      let isBot = false;

      if (!resolvedOpponentId) {
        const match = await findMatch(user.id, isUserOnline, { allowBot });
        if (match.isBot) { resolvedOpponentId = await getDuelBotId(); isBot = true; }
        else if (match.opponentId) { resolvedOpponentId = match.opponentId; }
        else return res.status(409).json({ message: "No opponent available right now" });
      }

      const duel = await createDuel({
        challengerId: user.id,
        opponentId: resolvedOpponentId,
        category: category ?? null,
        isBotOpponent: isBot,
      });

      // Notify / wake the opponent.
      if (isBot) {
        // Kick the bot's run asynchronously; challenger plays now.
        void playBotTurn(duel.id, resolvedOpponentId!).then(() => finalizeDuelIfReady(duel.id));
      } else if (resolvedOpponentId) {
        const live = sendToUser(resolvedOpponentId, { type: "duelChallenge", duelId: duel.id, from: user.username });
        if (!live) {
          await sendNotificationToUser(resolvedOpponentId, {
            title: `${user.username} challenged you to a Trivia Duel!`,
            body: "Tap to play your turn.",
            data: { duelId: duel.id, type: "duel_challenge" },
          }, { type: "message", priority: "high" });
        }
      }

      res.json({ duel });
    } catch (e: any) {
      res.status(500).json({ message: e?.message || "Failed to create duel" });
    }
  });

  // List my duels.
  app.get("/api/duels", authenticateSession, async (req, res) => {
    const user = (req as any).user;
    const duels = await storage.listDuelsForUser(user.id);
    res.json({ duels });
  });

  // Get the next question for me in a duel (server reveals + starts the timer).
  app.get("/api/duels/:id/next", authenticateSession, async (req, res) => {
    try {
      const user = (req as any).user;
      const duel = await storage.getDuel(req.params.id);
      if (!duel) return res.status(404).json({ message: "Duel not found" });
      if (duel.challengerId !== user.id && duel.opponentId !== user.id) {
        return res.status(403).json({ message: "Not your duel" });
      }
      const q = await revealNextQuestion(req.params.id, user.id);
      res.json({ question: q }); // null when the run is complete
    } catch (e: any) {
      res.status(500).json({ message: e?.message || "Failed to get question" });
    }
  });

  // Submit one answer.
  app.post("/api/duels/:id/answer", authenticateSession, csrfProtection, duelLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const parsed = submitAnswerRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });
      const duel = await storage.getDuel(req.params.id);
      if (!duel) return res.status(404).json({ message: "Duel not found" });
      if (duel.challengerId !== user.id && duel.opponentId !== user.id) {
        return res.status(403).json({ message: "Not your duel" });
      }
      const result = await submitAnswer(req.params.id, user.id, parsed.data.questionId, parsed.data.selectedAnswer);

      // If the duel just finalized, notify both sides.
      if (result.runComplete) {
        const fresh = await storage.getDuel(req.params.id);
        if (fresh?.status === "completed") {
          [fresh.challengerId, fresh.opponentId].forEach(uid => {
            if (uid) sendToUser(uid, { type: "duelComplete", duelId: fresh.id, winnerId: fresh.winnerId });
          });
        } else if (fresh?.opponentId && !fresh.isBotOpponent) {
          // Challenger finished first → nudge opponent it's their turn.
          const live = sendToUser(fresh.opponentId, { type: "duelChallenge", duelId: fresh.id, from: user.username });
          if (!live) {
            await sendNotificationToUser(fresh.opponentId, {
              title: "Your turn in a Trivia Duel!",
              body: `${user.username} is waiting for your answers.`,
              data: { duelId: fresh.id, type: "duel_turn" },
            }, { type: "message", priority: "high" });
          }
        }
      }
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ message: e?.message || "Failed to submit answer" });
    }
  });

  // Rematch the same opponent.
  app.post("/api/duels/:id/rematch", authenticateSession, csrfProtection, duelLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const prev = await storage.getDuel(req.params.id);
      if (!prev) return res.status(404).json({ message: "Duel not found" });
      const opponentId = prev.challengerId === user.id ? prev.opponentId : prev.challengerId;
      const duel = await createDuel({
        challengerId: user.id, opponentId, category: prev.category, isBotOpponent: prev.isBotOpponent,
      });
      if (prev.isBotOpponent && opponentId) {
        void playBotTurn(duel.id, opponentId).then(() => finalizeDuelIfReady(duel.id));
      }
      res.json({ duel });
    } catch (e: any) {
      res.status(500).json({ message: e?.message || "Failed to rematch" });
    }
  });

  // My stats.
  app.get("/api/me/stats", authenticateSession, async (req, res) => {
    const user = (req as any).user;
    const stats = await storage.getOrCreateUserGameStats(user.id);
    res.json({ stats });
  });
}
```

- [ ] **Step 4: Register from routes.ts + start the expiry sweep**

In `server/routes.ts`, inside `registerRoutes(app)`, after the existing routes are set up, add:

```typescript
import { registerDuelRoutes } from "./duelRoutes";
import { expireStaleDuels } from "./duelEngine";
// ... inside registerRoutes, after wss/authenticateSession exist:
registerDuelRoutes(app, { authenticateSession, csrfProtection, sendToUser, isUserOnline });

// Lightweight expiry sweep (no external scheduler needed for Phase 1).
setInterval(() => { expireStaleDuels().catch(err => console.error("duel expiry sweep failed", err)); }, 5 * 60 * 1000);
```

`csrfProtection` is already imported in `routes.ts`; `authenticateSession` is defined locally there.

- [ ] **Step 5: Add a route-level integration test**

```typescript
// append to tests/integration/duels.test.ts
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import { registerDuelRoutes } from "../../server/duelRoutes";

describe("duel routes", () => {
  // Minimal app: CSRF is stubbed (passes through) so we test routing + engine wiring.
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  const authenticateSession = async (req: any, res: any, next: any) => {
    const token = req.cookies?.sessionToken;
    const user = token ? await storage.getUserBySessionToken(token) : null;
    if (!user) return res.status(401).json({ message: "no" });
    req.user = user; next();
  };
  const csrfPass = (_req: any, _res: any, next: any) => next();
  const sent: any[] = [];
  registerDuelRoutes(app, {
    authenticateSession,
    csrfProtection: csrfPass,
    sendToUser: (uid, p) => { sent.push({ uid, p }); return false; },
    isUserOnline: () => false,
  });

  it("creates a bot duel and plays it end-to-end via HTTP", async () => {
    const a = await createAuthedUser();
    const create = await request(app).post("/api/duels")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .send({ allowBot: true });
    expect(create.status).toBe(200);
    const duelId = create.body.duel.id;
    expect(create.body.duel.isBotOpponent).toBe(true);

    // Play all questions for the human.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const nx = await request(app).get(`/api/duels/${duelId}/next`).set("Cookie", `sessionToken=${a.sessionToken}`);
      if (!nx.body.question) break;
      const full = await storage.getQuestionById(nx.body.question.questionId);
      await request(app).post(`/api/duels/${duelId}/answer`)
        .set("Cookie", `sessionToken=${a.sessionToken}`)
        .send({ questionId: nx.body.question.questionId, selectedAnswer: full!.correctAnswer });
    }

    const stats = await request(app).get("/api/me/stats").set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(stats.body.stats.glickoRating).toBe(1500); // bot duel = rating-neutral
  });
});
```

- [ ] **Step 6: Run the routes test**

Run: `npx vitest run tests/integration/duels.test.ts -t "duel routes"`
Expected: PASS. (The bot plays asynchronously with think-time delays, so the human may finish first; the human's rating stays 1500 either way.)

- [ ] **Step 7: Type-check & commit**

Run: `npm run check` → PASS

```bash
git add server/duelRoutes.ts server/routes.ts server/security.ts tests/integration/duels.test.ts
git commit -m "feat(duels): REST endpoints for create/next/answer/rematch/stats"
```

---

### Task 17: WebSocket duel events

**Files:**
- Create: `server/duelWebSocket.ts`
- Modify: `server/routes.ts` (dispatch new message types)

- [ ] **Step 1: Create the WS handler**

```typescript
// server/duelWebSocket.ts
import type { WebSocket } from "ws";
import { revealNextQuestion, submitAnswer, finalizeDuelIfReady } from "./duelEngine";
import { storage } from "./storage";

/**
 * Handle a duel WebSocket message for an authenticated user. Returns true if the
 * message was a duel message (so the main handler can stop processing). `send`
 * pushes to a specific user via the shared connection map.
 */
export async function handleDuelWsMessage(
  userId: string,
  username: string,
  message: any,
  ws: WebSocket,
  send: (userId: string, payload: unknown) => boolean,
): Promise<boolean> {
  switch (message.type) {
    case "duelGetQuestion": {
      const q = await revealNextQuestion(message.duelId, userId);
      ws.send(JSON.stringify({ type: "duelQuestion", duelId: message.duelId, question: q }));
      return true;
    }
    case "duelAnswer": {
      const result = await submitAnswer(message.duelId, userId, message.questionId, message.selectedAnswer ?? "");
      ws.send(JSON.stringify({ type: "duelAnswerResult", duelId: message.duelId, ...result }));
      // Live opponent progress + completion fan-out.
      const duel = await storage.getDuel(message.duelId);
      if (duel?.opponentId) {
        const other = duel.challengerId === userId ? duel.opponentId : duel.challengerId;
        send(other, { type: "duelOpponentProgress", duelId: duel.id, from: username });
      }
      if (result.runComplete) {
        const fresh = await storage.getDuel(message.duelId);
        if (fresh?.status === "completed") {
          [fresh.challengerId, fresh.opponentId].forEach(uid => {
            if (uid) send(uid, { type: "duelComplete", duelId: fresh.id, winnerId: fresh.winnerId });
          });
        }
      }
      return true;
    }
    default:
      return false;
  }
}
```

- [ ] **Step 2: Dispatch from the main WS handler**

In `server/routes.ts`, inside the `ws.on('message', ...)` handler, after the `ping` block and before the `sendMessage` block, add:

```typescript
import { handleDuelWsMessage } from "./duelWebSocket";
// ... inside ws.on('message'):
if (message.type && String(message.type).startsWith("duel")) {
  const handled = await handleDuelWsMessage(
    authenticatedUser.id, authenticatedUser.username, message, ws, sendToUser,
  );
  if (handled) return;
}
```

- [ ] **Step 3: Type-check**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 4: Manual smoke (optional but recommended)**

Run the dev server (`npm run dev`), open the app, and confirm via browser devtools/Network WS frames that sending `{"type":"duelGetQuestion","duelId":"<id>"}` returns a `duelQuestion` frame. (Covered functionally by the REST path tests; this confirms WS wiring.)

- [ ] **Step 5: Commit**

```bash
git add server/duelWebSocket.ts server/routes.ts
git commit -m "feat(duels): WebSocket duel events (question/answer/progress/complete)"
```

---

### Task 18: Identity — verify-email sets isRegistered (the spec §4.7 tidy)

**Files:**
- Modify: `server/routes.ts` (verify-email handler)
- Modify: `tests/integration/duels.test.ts` (carry-over assertion)

- [ ] **Step 1: Add the failing carry-over test**

```typescript
// append to tests/integration/duels.test.ts
describe("identity carry-over", () => {
  it("keeps the same user id (and thus stats) after credentials are linked", async () => {
    const a = await createAuthedUser();
    // Build some stats by playing a bot duel.
    const duel = await createDuel({ challengerId: a.id, opponentId: await (await import("../../server/initializeDuelBot")).getDuelBotId(), category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    const before = await storage.getOrCreateUserGameStats(a.id);

    // Linking credentials must not change the user id → stats remain reachable.
    await storage.createUserCredential({
      userId: a.id, email: `${a.username}@example.com`, passwordHash: "x",
      emailVerified: false, verificationToken: "tok", verificationTokenExpiresAt: new Date(Date.now() + 3600_000), failedLoginAttempts: 0,
    } as any);
    await storage.verifyUserEmail(a.id);

    const user = await storage.getUser(a.id);
    expect(user!.isRegistered).toBe(true); // tidy: verification flips the flag
    const after = await storage.getOrCreateUserGameStats(a.id);
    expect(after.totalDuels).toBe(before.totalDuels); // same id, same stats
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/duels.test.ts -t "identity carry-over"`
Expected: FAIL — `isRegistered` is still false after verification (the current gap).

- [ ] **Step 3: Make verification flip `isRegistered`**

Two options; pick the one matching the codebase:

(a) If `storage.verifyUserEmail(userId)` is the single chokepoint, update it to also set the flag:

```typescript
// in server/storage.ts verifyUserEmail
async verifyUserEmail(userId: string): Promise<void> {
  await db.update(userCredentials).set({ emailVerified: true, verificationToken: null }).where(eq(userCredentials.userId, userId));
  await db.update(users).set({ isRegistered: true, updatedAt: new Date() }).where(eq(users.id, userId));
}
```

(b) If verification happens inline in the route handler (`GET /api/users/verify-email/:token` in `routes.ts`), add right after the existing `storage.verifyUserEmail(userId)` call:

```typescript
await storage.updateUser(userId, { isRegistered: true });
```

Grep `verifyUserEmail` to confirm which exists; implement in exactly one place.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/integration/duels.test.ts -t "identity carry-over"`
Expected: PASS.

- [ ] **Step 5: Run the full server test suite**

Run: `npm test`
Expected: PASS (existing suite + all new duel tests). Investigate any regression before continuing.

- [ ] **Step 6: Commit**

```bash
git add server/storage.ts server/routes.ts tests/integration/duels.test.ts
git commit -m "fix(auth): verify-email flips users.isRegistered; assert duel stats carry-over"
```

---

### Task 19: Web client — duel API + page + route

**Files:**
- Create: `client/src/lib/duelApi.ts`
- Create: `client/src/pages/duels.tsx`
- Modify: `client/src/App.tsx`

- [ ] **Step 1: Create the duel API helper**

```typescript
// client/src/lib/duelApi.ts
import { apiClient } from "./apiClient";

export interface DuelQuestion {
  index: number; total: number; questionId: string;
  question: string; options: string[]; timerMs: number;
}
export interface MyStats { glickoRating: number; wins: number; losses: number; draws: number; currentWinStreak: number; totalDuels: number; }

export const duelApi = {
  create: (body: { category?: string; opponentId?: string; allowBot?: boolean }) =>
    apiClient.post<{ duel: { id: string; isBotOpponent: boolean } }>("/api/duels", body),
  list: () => apiClient.get<{ duels: any[] }>("/api/duels"),
  next: (id: string) => apiClient.get<{ question: DuelQuestion | null }>(`/api/duels/${id}/next`),
  answer: (id: string, questionId: string, selectedAnswer: string) =>
    apiClient.post<{ accepted: boolean; isCorrect: boolean; pointsAwarded: number; runComplete: boolean }>(`/api/duels/${id}/answer`, { questionId, selectedAnswer }),
  rematch: (id: string) => apiClient.post<{ duel: { id: string } }>(`/api/duels/${id}/rematch`),
  stats: () => apiClient.get<{ stats: MyStats }>("/api/me/stats"),
};
```

> Note: `apiClient` posts need the CSRF token. Confirm how existing pages attach `x-csrf-token` (the app has `CsrfTokenSetup` in `App.tsx`). If `apiClient` doesn't auto-attach it, mirror whatever existing mutating calls do (e.g. read the token from the CSRF context/meta and pass it via the `options.headers`). Follow the existing pattern exactly.

- [ ] **Step 2: Create the Duels page**

```tsx
// client/src/pages/duels.tsx
import React, { useEffect, useRef, useState } from "react";
import { useUser } from "@/contexts/UserContext";
import { duelApi, type DuelQuestion, type MyStats } from "@/lib/duelApi";

type Phase = "hub" | "searching" | "playing" | "result";

export default function Duels() {
  const { user } = useUser();
  const [phase, setPhase] = useState<Phase>("hub");
  const [stats, setStats] = useState<MyStats | null>(null);
  const [duelId, setDuelId] = useState<string | null>(null);
  const [q, setQ] = useState<DuelQuestion | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [myScore, setMyScore] = useState(0);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => { duelApi.stats().then(r => setStats(r.data.stats)).catch(() => {}); }, []);

  async function startDuel() {
    setPhase("searching"); setMyScore(0);
    const r = await duelApi.create({ allowBot: true });
    setDuelId(r.data.duel.id);
    await loadNext(r.data.duel.id);
  }

  async function loadNext(id: string) {
    const r = await duelApi.next(id);
    if (!r.data.question) { await finish(); return; }
    setQ(r.data.question);
    setRemaining(r.data.question.timerMs);
    setPhase("playing");
    if (tick.current) clearInterval(tick.current);
    const startedAt = Date.now();
    tick.current = setInterval(() => {
      const left = r.data.question!.timerMs - (Date.now() - startedAt);
      setRemaining(Math.max(0, left));
      if (left <= 0) { clearInterval(tick.current!); void answer(id, r.data.question!.questionId, "__timeout__"); }
    }, 100);
  }

  async function answer(id: string, questionId: string, choice: string) {
    if (tick.current) clearInterval(tick.current);
    const r = await duelApi.answer(id, questionId, choice);
    if (r.data.accepted && r.data.isCorrect) setMyScore(s => s + r.data.pointsAwarded);
    if (r.data.runComplete) { await finish(); return; }
    await loadNext(id);
  }

  async function finish() {
    if (tick.current) clearInterval(tick.current);
    setPhase("result");
    duelApi.stats().then(r => setStats(r.data.stats)).catch(() => {});
  }

  if (!user) return <div className="p-6">Please open the app to play.</div>;

  return (
    <div className="max-w-md mx-auto p-6">
      <h1 className="text-2xl font-bold mb-4">Trivia Duels</h1>

      {phase === "hub" && (
        <div className="space-y-4">
          {stats && (
            <div className="rounded-lg border p-4">
              <div className="text-sm text-muted-foreground">Your rating</div>
              <div className="text-3xl font-bold">{stats.glickoRating}</div>
              <div className="text-sm">{stats.wins}W · {stats.losses}L · {stats.draws}D · streak {stats.currentWinStreak}</div>
            </div>
          )}
          <button className="w-full rounded-lg bg-primary text-primary-foreground py-3 font-semibold" onClick={startDuel}>
            Find a duel
          </button>
        </div>
      )}

      {phase === "searching" && <div className="text-center py-12">Finding an opponent…</div>}

      {phase === "playing" && q && (
        <div className="space-y-4">
          <div className="flex justify-between text-sm"><span>Q{q.index + 1}/{q.total}</span><span>{Math.ceil(remaining / 1000)}s</span></div>
          <div className="h-2 bg-muted rounded"><div className="h-2 bg-primary rounded" style={{ width: `${(remaining / q.timerMs) * 100}%` }} /></div>
          <div className="text-lg font-medium">{q.question}</div>
          <div className="grid gap-2">
            {q.options.map(opt => (
              <button key={opt} className="rounded-lg border py-3 px-4 text-left hover:bg-muted" onClick={() => answer(duelId!, q.questionId, opt)}>{opt}</button>
            ))}
          </div>
          <div className="text-right text-sm">Score: {myScore}</div>
        </div>
      )}

      {phase === "result" && (
        <div className="space-y-4 text-center">
          <div className="text-xl font-semibold">Your run is in!</div>
          <div className="text-3xl font-bold">{myScore} pts</div>
          {stats && <div>Rating now {stats.glickoRating}</div>}
          <button className="w-full rounded-lg bg-primary text-primary-foreground py-3 font-semibold" onClick={startDuel}>Play again</button>
          <button className="w-full rounded-lg border py-3" onClick={() => setPhase("hub")}>Back</button>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Register the route**

In `client/src/App.tsx`, add the import and a `<Route>` inside the `<Switch>`:

```tsx
import Duels from "@/pages/duels";
// inside <Switch>:
<Route path="/duels" component={Duels} />
```

- [ ] **Step 4: Verify build/type-check**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 5: Manual verification**

Run `npm run dev`, open `/duels`, click "Find a duel" → you should be matched against DuelBot, play 5 timed questions, and land on the result screen with a score. Rating stays the same (bot duel).

- [ ] **Step 6: Commit**

```bash
git add client/src/lib/duelApi.ts client/src/pages/duels.tsx client/src/App.tsx
git commit -m "feat(duels): web Duels page (hub → timed play → result)"
```

---

### Task 20: Mobile client — duel API service

**Files:**
- Create: `mobile/src/services/duelApi.ts`

- [ ] **Step 1: Create the service (mirrors web, uses the mobile apiClient)**

```typescript
// mobile/src/services/duelApi.ts
import apiClient from "./apiClient";

export interface DuelQuestion {
  index: number; total: number; questionId: string;
  question: string; options: string[]; timerMs: number;
}
export interface MyStats { glickoRating: number; wins: number; losses: number; draws: number; currentWinStreak: number; totalDuels: number; }

export const duelApi = {
  create: (body: { category?: string; opponentId?: string; allowBot?: boolean }) =>
    apiClient.post<{ duel: { id: string; isBotOpponent: boolean } }>("/api/duels", body),
  list: () => apiClient.get<{ duels: any[] }>("/api/duels"),
  next: (id: string) => apiClient.get<{ question: DuelQuestion | null }>(`/api/duels/${id}/next`),
  answer: (id: string, questionId: string, selectedAnswer: string) =>
    apiClient.post<{ accepted: boolean; isCorrect: boolean; pointsAwarded: number; runComplete: boolean }>(`/api/duels/${id}/answer`, { questionId, selectedAnswer }),
  rematch: (id: string) => apiClient.post<{ duel: { id: string } }>(`/api/duels/${id}/rematch`),
  stats: () => apiClient.get<{ stats: MyStats }>("/api/me/stats"),
};
```

> The mobile `apiClient` already attaches the CSRF token (it stores it in keychain and sets the header). Confirm `post` resolves to the parsed body (the mobile client returns `T` directly, not `{ data }` — adjust call sites accordingly in the next task).

- [ ] **Step 2: Type-check (mobile)**

Run: `cd mobile && npx tsc --noEmit`
Expected: PASS (or no new errors).

- [ ] **Step 3: Commit**

```bash
git add mobile/src/services/duelApi.ts
git commit -m "feat(duels): mobile duel API service"
```

---

### Task 21: Mobile client — Duels hub + play screens + navigation

**Files:**
- Create: `mobile/src/screens/main/DuelsHubScreen.tsx`
- Create: `mobile/src/screens/main/DuelScreen.tsx`
- Modify: `mobile/src/navigation/AppNavigator.tsx`

- [ ] **Step 1: Create the hub screen**

```tsx
// mobile/src/screens/main/DuelsHubScreen.tsx
import React, { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { duelApi, type MyStats } from "@services/duelApi";

export function DuelsHubScreen() {
  const navigation = useNavigation<any>();
  const [stats, setStats] = useState<MyStats | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => { duelApi.stats().then(r => setStats((r as any).stats ?? (r as any).data?.stats)).catch(() => {}); }, []);

  async function findDuel() {
    setLoading(true);
    try {
      const res: any = await duelApi.create({ allowBot: true });
      const duel = res.duel ?? res.data?.duel;
      navigation.navigate("Duel", { duelId: duel.id });
    } finally { setLoading(false); }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Trivia Duels</Text>
      {stats && (
        <View style={styles.card}>
          <Text style={styles.label}>Your rating</Text>
          <Text style={styles.rating}>{stats.glickoRating}</Text>
          <Text style={styles.record}>{stats.wins}W · {stats.losses}L · {stats.draws}D · streak {stats.currentWinStreak}</Text>
        </View>
      )}
      <TouchableOpacity style={styles.cta} onPress={findDuel} disabled={loading}>
        {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.ctaText}>Find a duel</Text>}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20 },
  title: { fontSize: 24, fontWeight: "700", marginBottom: 16 },
  card: { borderWidth: 1, borderColor: "#E5E0D8", borderRadius: 12, padding: 16, marginBottom: 16 },
  label: { color: "#999", fontSize: 13 },
  rating: { fontSize: 32, fontWeight: "700", color: "#6F4E37" },
  record: { fontSize: 13 },
  cta: { backgroundColor: "#6F4E37", borderRadius: 12, paddingVertical: 14, alignItems: "center" },
  ctaText: { color: "#fff", fontWeight: "700", fontSize: 16 },
});
```

- [ ] **Step 2: Create the play screen**

```tsx
// mobile/src/screens/main/DuelScreen.tsx
import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { useRoute, useNavigation } from "@react-navigation/native";
import { duelApi, type DuelQuestion } from "@services/duelApi";

export function DuelScreen() {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const { duelId } = route.params as { duelId: string };
  const [q, setQ] = useState<DuelQuestion | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);

  function unwrap<T>(r: any): T { return (r?.data ?? r) as T; }

  useEffect(() => { loadNext(); return () => { if (tick.current) clearInterval(tick.current); }; }, []);

  async function loadNext() {
    const r = unwrap<{ question: DuelQuestion | null }>(await duelApi.next(duelId));
    if (!r.question) { setDone(true); return; }
    setQ(r.question); setRemaining(r.question.timerMs);
    if (tick.current) clearInterval(tick.current);
    const startedAt = Date.now();
    tick.current = setInterval(() => {
      const left = r.question!.timerMs - (Date.now() - startedAt);
      setRemaining(Math.max(0, left));
      if (left <= 0) { clearInterval(tick.current!); void answer(r.question!.questionId, "__timeout__"); }
    }, 100);
  }

  async function answer(questionId: string, choice: string) {
    if (tick.current) clearInterval(tick.current);
    const res = unwrap<{ accepted: boolean; isCorrect: boolean; pointsAwarded: number; runComplete: boolean }>(await duelApi.answer(duelId, questionId, choice));
    if (res.accepted && res.isCorrect) setScore(s => s + res.pointsAwarded);
    if (res.runComplete) { setDone(true); return; }
    await loadNext();
  }

  if (done) {
    return (
      <View style={styles.container}>
        <Text style={styles.big}>Your run is in!</Text>
        <Text style={styles.score}>{score} pts</Text>
        <TouchableOpacity style={styles.cta} onPress={() => navigation.goBack()}><Text style={styles.ctaText}>Back to Duels</Text></TouchableOpacity>
      </View>
    );
  }
  if (!q) return <View style={styles.container}><Text>Loading…</Text></View>;

  return (
    <View style={styles.container}>
      <View style={styles.row}><Text>Q{q.index + 1}/{q.total}</Text><Text>{Math.ceil(remaining / 1000)}s</Text></View>
      <View style={styles.barBg}><View style={[styles.barFg, { width: `${(remaining / q.timerMs) * 100}%` }]} /></View>
      <Text style={styles.question}>{q.question}</Text>
      {q.options.map(opt => (
        <TouchableOpacity key={opt} style={styles.option} onPress={() => answer(q.questionId, opt)}>
          <Text>{opt}</Text>
        </TouchableOpacity>
      ))}
      <Text style={styles.scoreSmall}>Score: {score}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20 },
  row: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  barBg: { height: 8, backgroundColor: "#E5E0D8", borderRadius: 4, marginBottom: 16 },
  barFg: { height: 8, backgroundColor: "#6F4E37", borderRadius: 4 },
  question: { fontSize: 18, fontWeight: "600", marginBottom: 16 },
  option: { borderWidth: 1, borderColor: "#E5E0D8", borderRadius: 12, padding: 14, marginBottom: 10 },
  scoreSmall: { textAlign: "right", marginTop: 8 },
  big: { fontSize: 20, fontWeight: "700", textAlign: "center", marginBottom: 8 },
  score: { fontSize: 32, fontWeight: "700", textAlign: "center", color: "#6F4E37", marginBottom: 24 },
  cta: { backgroundColor: "#6F4E37", borderRadius: 12, paddingVertical: 14, alignItems: "center" },
  ctaText: { color: "#fff", fontWeight: "700" },
});
```

- [ ] **Step 3: Add to navigation**

In `mobile/src/navigation/AppNavigator.tsx`, create a Duels stack and add it as a tab (mirror the existing `ChatsStackNavigator` pattern):

```tsx
import { DuelsHubScreen } from "@screens/main/DuelsHubScreen";
import { DuelScreen } from "@screens/main/DuelScreen";

function DuelsStackNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="DuelsHub" component={DuelsHubScreen} />
      <Stack.Screen name="Duel" component={DuelScreen} />
    </Stack.Navigator>
  );
}
// inside MainTabNavigator's <Tab.Navigator>, add:
<Tab.Screen name="Duels" component={DuelsStackNavigator} />
```

If the tab bar maps icons by `route.name`, add a `Duels` case to that icon mapping (use any existing icon, e.g. a trophy/`flash` glyph) so the tab renders.

- [ ] **Step 4: Type-check (mobile)**

Run: `cd mobile && npx tsc --noEmit`
Expected: PASS (or no new errors).

- [ ] **Step 5: Manual verification**

Run the app (`cd mobile && npm run android` or `npm run ios`), open the **Duels** tab, tap **Find a duel**, play through 5 timed questions against DuelBot, and confirm the result screen shows your score.

- [ ] **Step 6: Commit**

```bash
git add mobile/src/screens/main/DuelsHubScreen.tsx mobile/src/screens/main/DuelScreen.tsx mobile/src/navigation/AppNavigator.tsx
git commit -m "feat(duels): mobile Duels hub + timed play screens + tab"
```

---

### Task 22: Practice mode — keep solo TriviaBot, label it

**Files:**
- Modify: `server/routes.ts` (TriviaBot help/intro copy only)

- [ ] **Step 1: Update the bot's framing copy**

The solo `triviaGameEngine` and `handleTriviaBotMessage` stay exactly as-is (no logic change — spec retains solo as Practice mode). Only update the user-facing intro/help text in `handleTriviaBotMessage` (the `help`/`?` branch around `routes.ts:512`) so it positions solo as practice and points to duels. Change the help string to include:

```
"This is Practice mode — play solo to warm up. Ready to compete? Open the Duels tab to challenge real players head-to-head."
```

- [ ] **Step 2: Type-check & commit**

Run: `npm run check` → PASS

```bash
git add server/routes.ts
git commit -m "feat(duels): position solo TriviaBot as Practice mode"
```

---

### Task 23: Documentation updates (CLAUDE.md "done" definition)

**Files:**
- Modify: `docs/01_development/06_api_and_websocket.md`, `docs/04_database/02_schema_and_tables.md`, `docs/01_development/02_repo_structure.md`, `docs/00_overview/04_roadmap.md`, `CLAUDE.md`

- [ ] **Step 1: Document the API + WS surface**

In `docs/01_development/06_api_and_websocket.md`, add a "Trivia Duels" section listing the REST endpoints (`POST /api/duels`, `GET /api/duels`, `GET /api/duels/:id/next`, `POST /api/duels/:id/answer`, `POST /api/duels/:id/rematch`, `GET /api/me/stats`) and the WS message types (`duelGetQuestion`/`duelQuestion`, `duelAnswer`/`duelAnswerResult`, `duelChallenge`, `duelOpponentProgress`, `duelComplete`), with one line each.

- [ ] **Step 2: Document the schema**

In `docs/04_database/02_schema_and_tables.md`, add the four new tables (`duels`, `duel_participants`, `duel_answers`, `user_game_stats`) with their purpose and key columns.

- [ ] **Step 3: Document new files**

In `docs/01_development/02_repo_structure.md`, add the new server files (`duelConfig.ts`, `duelScoring.ts`, `glickoRating.ts`, `duelEngine.ts`, `duelMatchmaking.ts`, `initializeDuelBot.ts`, `duelRoutes.ts`, `duelWebSocket.ts`) and the new client/mobile files.

- [ ] **Step 4: Update the roadmap + CLAUDE.md**

In `docs/00_overview/04_roadmap.md`, mark Trivia Duels Phase 1 as delivered. In `CLAUDE.md`, add the new env/config vars (`DUEL_QUESTION_COUNT`, `DUEL_QUESTION_TIMER_SECONDS`, `DUEL_TURN_WINDOW_HOURS`, `DUEL_BASE_POINTS`, `DUEL_SPEED_BONUS`, `MATCHMAKING_BASE_BAND`, `GLICKO_DEFAULT_RATING`, `GLICKO_DEFAULT_RD`) under Environment Variables (Optional), and note DuelBot in the bot list.

- [ ] **Step 5: Commit**

```bash
git add docs CLAUDE.md
git commit -m "docs(duels): document Phase 1 API, WS, schema, files, env vars"
```

---

### Task 24: Full verification pass

**Files:** none (verification only)

- [ ] **Step 1: Type-check the whole project**

Run: `npm run check`
Expected: PASS (no errors).

- [ ] **Step 2: Lint**

Run: `npm run lint`
Expected: no errors (warnings allowed).

- [ ] **Step 3: Run the full server test suite**

Run: `npm test`
Expected: PASS — existing suite plus `tests/unit/duelScoring.test.ts`, `tests/unit/glickoRating.test.ts`, `tests/unit/duelMatchmaking.test.ts`, and `tests/integration/duels.test.ts`.

- [ ] **Step 4: Mobile type-check**

Run: `cd mobile && npx tsc --noEmit`
Expected: PASS (or no new errors).

- [ ] **Step 5: Manual end-to-end smoke (web)**

Run `npm run dev`, open `/duels`, complete one bot duel, confirm score + unchanged rating. Then (optional) open two browsers with two anonymous users and issue a direct challenge to confirm the async "your turn" path lights up for the second user.

- [ ] **Step 6: Final commit (if any docs/cleanup remain)**

```bash
git add -A
git commit -m "chore(duels): Phase 1 verification pass" || echo "nothing to commit"
```

---

## Self-Review Notes (spec coverage)

- **Async-first duel, 5 frozen questions, 15s server timer, speed scoring** → Tasks 1, 2, 9–11.
- **Glicko rating (1500/350), human duels only** → Tasks 3, 12.
- **Human-first matchmaking + async + rating-neutral bot** → Tasks 14, 15, 16.
- **Anti-cheat (server-authoritative timing, secrecy, one-shot)** → Tasks 10, 11 (+ unique constraint in Task 4).
- **Async fallback notifications** → Task 16 (`sendNotificationToUser`).
- **Identity carry-over + isRegistered tidy** → Task 18.
- **REST + WS surface** → Tasks 16, 17.
- **Mobile-first duel screen + web parity** → Tasks 19–21.
- **Solo retained as Practice mode** → Task 22.
- **Expiry / no-contest, error handling** → Task 13; idempotent answers via one-shot (Tasks 10–11).
- **Docs** → Task 23. **Verification** → Task 24.

**Deferred to Phase 2/3 (out of scope here):** adaptive geo-tier leaderboards, weekly leagues, daily challenge, rivalry history UI, contextual registration prompts, live group rooms. The `user_game_stats` table and per-user `users.city/district/country` fields already in the schema are the hooks those phases will build on.
