# Trivia Duels — Design Spec

**Date:** 2026-05-31
**Status:** Approved design, pre-implementation
**Author:** Brainstorming session (muntasir + Claude)
**Feature:** Transform the solo TriviaBot into a social, async-first, location-aware competitive trivia feature for the GeoWhisper (CoffeeShop.chat) mobile-first app.

---

## 1. Problem & Goal

### Current state
TriviaBot today is a **solo, text-only quiz** delivered through a chat thread with a bot. A user types `play`, gets a question with 4 options, replies with a number, and the bot scores it and adjusts difficulty. A parallel vocabulary mode exists. The data model, admin CRUD, adaptive difficulty, and multi-source question import (OpenTDB, TheTriviaAPI) are solid.

### Why it doesn't retain users
- **It's solo** — the one antisocial feature in a *location-based social* app.
- **Nothing persists or progresses** — score resets each session; no rating, rank, or rivalry.
- **No reason to return tomorrow** — no daily hook, no events, no social pressure.
- **It's a chat transcript, not a game** — no timer, tension, or celebration.

### Goal
Make trivia a **social-engagement driver**: the feature that gives anonymous strangers a *reason to interact*. The centerpiece is a **persistent async 1v1 duel loop** wrapped around a tight, timed, speed-scored question core, with location-aware leaderboards and a clean anonymous→registered identity carry-over. Mobile is the priority surface; web reaches parity via the same APIs.

> **Core insight:** the magnet isn't questions — it's a person on the other side of a rivalry. Anonymous + location-based is an *asset*: *"someone in your city just beat you — rematch?"* is a stronger hook than question volume.

---

## 2. Research Basis (what the design is grounded in)

A deep, multi-source, adversarially-verified research pass (22 sources, 101 claims, 25 verified — 18 confirmed, 7 refuted) produced these load-bearing findings:

**Confirmed — build on these:**
1. **Async-first trivia is a proven, shippable pattern.** Trivia Crack: ~36h turn window, 20s per-question timer, compare scores after both play. → Use a **24–48h turn window + 15–20s per-question timer** (config values, A/B-tunable).
2. **Short, server-authoritative per-question countdown + speed-weighted scoring is the effective async anti-cheat.** Faster correct answers score more, so Googling is unprofitable; a server-anchored timer can't be reset by refreshing. "Answerable once per device" was *refuted* as a standalone defense.
3. **Use Glicko, not plain Elo.** Glicko adds a ratings-deviation (RD) uncertainty term (defaults rating 1500, RD 350); handles sparse, intermittent, anonymous players far better. Plain Elo converges too slowly and produces unfair novice matches that degrade satisfaction (CIKM 2022, QuickSkill).
4. **Cold-start fix = human-first matchmaking, bot only as backfill** — prioritize real humans; inject a clearly-labeled bot/ghost only when nobody's available.
5. **Retention is stage-specific:** D1 won in the first session (no-registration = advantage); **D7 from progression + social features**; **D30 from limited-time/social-pressure events + variety.**
6. **PBL (points/badges/leaderboards) is decoration, not engagement** — invest first in question quality + head-to-head tension + fast feedback + rematch loop; the rivalry layer must wrap a genuinely fun core.
7. **Small leaderboards (~30-player cohorts), scoped to city/neighborhood,** give engaged anonymous users *attainable* bragging rights.

**Refuted — do NOT design around these:** specific Duolingo streak-freeze numbers, "day-1 achievement → retention" lift, streak-wager D14 lift, "leaderboards demotivate most users," "streaks cause anxiety," and "answerable-once-per-device" as a sole anti-cheat. Streaks and leaderboards are fine; we just won't copy fabricated stat numbers as if they were laws.

**Honest caveats:** the competitor teardowns (why QuizUp/HQ died, why Trivia Crack endured) did **not** survive verification — the design does not rest on those narratives. The algorithmic findings (Glicko, anti-cheat timing) are the strongest evidence; retention/league specifics rest on industry blogs and should be A/B tested. No optimal turn-window/timer exists for thin anonymous play — hence config values.

---

## 3. Scope & Phasing

| Phase | Theme | Ships |
|-------|-------|-------|
| **1** | Core duel MVP | Async 1v1 duels, Glicko rating, speed-scored timed questions, anti-cheat, human-first matchmaking + bot fallback, identity carry-over, mobile duel screen + web parity. Solo TriviaBot retained as **Practice mode**. |
| **2** | Social & retention | Adaptive geo-tier leaderboards, weekly leagues/seasons, daily challenge, rivalry/rematch history, contextual registration prompts. |
| **3** | Live group rooms | N-player rooms (Kahoot/HQ feel) reusing the same engine; backfill tuning. |

Phases are sequential. Phase 2 builds only after the Phase 1 loop is validated as fun (research: loop before PBL).

---

## 4. Phase 1 — Core Duel Loop (the shippable MVP)

### 4.1 Player mental model
*"Pick a topic → race through 5 questions → see how I stacked up against my opponent → rematch."* Async-first: the comparison may resolve in seconds (live) or hours (opponent plays when notified).

### 4.2 Duel structure
- **One duel = a fixed, shared, frozen set of N questions (N = 5 to start).** On creation the server selects 5 questions for the chosen category (or mixed), freezes them as an ordered list, and **both players answer the same set** — this makes scores comparable.
- Questions revealed **one at a time**, each with a **server-authoritative 15s countdown** (config: `DUEL_QUESTION_TIMER_SECONDS`).
- **Score = correctness × speed.** Correct = base points + speed bonus scaled by how fast within the window (e.g. base 100 + up to 100, linear/curved on remaining time). Wrong or timeout = 0.
- No question repeats within a duel; difficulty fallback across categories reuses the existing engine logic when a pool is thin.

### 4.3 Duel lifecycle (state machine)
```
pending           → challenge created, awaiting opponent accept/play
active            → at least one player is answering
awaiting_opponent → challenger finished; opponent notified, has until expiresAt
completed         → both finished; scores compared; ratings settle (human duels only)
expired           → turn window elapsed before opponent played
```
- **Turn window:** 24h default (config: `DUEL_TURN_WINDOW_HOURS`, research range 24–48h).
- Expiry handled as forfeit/no-contest: the player who *did* play takes **no rating penalty** (config-tunable).

### 4.4 Matchmaking (human-first, async-fallback)
On "Find a duel," the server tries in order:
1. **Live human** within a Glicko band (rating ± window that widens with RD) currently online → live duel.
2. **Async human** — pick a recently-active opponent in band; create duel as `pending`; fire "you've been challenged" notification; challenger plays now, opponent plays on return. **Default path; works at any concurrency.**
3. **Bot fallback** (empty pool or user wants instant play) — a **clearly labeled** bot calibrated near the user's rating, **human-paced** (never answers in 0.2s). **Bot duels are rating-neutral** (no Glicko change) so the ladder stays honest.

Users can also **directly challenge** a specific person (from chat, profile, or rematch) → skips matchmaking, goes straight to `pending`.

### 4.5 Rating — Glicko
- New user starts at **rating 1500, RD 350** in `user_game_stats`.
- After each **human** duel both ratings update; RD shrinks with activity and **re-widens during idle periods** so returning/intermittent players recalibrate fast.
- Matchmaking bands use RD: uncertain (new/returning) players get wider bands so they actually find matches.
- Use a small, well-tested Glicko/Glicko-2 library rather than hand-rolling the math.

### 4.6 Anti-cheat (mostly free from correct timing)
- **Server-authoritative timing** — server stamps `serverRevealedAt` when each question is sent; answer validity and speed-points computed from *server* time. Client timestamps ignored.
- **Speed-weighted scoring** makes a googled (slow) correct answer score low.
- **Question secrecy** — question text/answers sent only at the moment its timer starts, never pre-loaded; correct answer never sent to the client until the question closes.
- **Per-question one-shot** — first answer locks; no resubmits (one layer, not the sole defense).
- **Light anomaly flagging** (e.g. impossibly fast streaks) recorded for later admin review; non-blocking in Phase 1.

### 4.7 Identity & continuity
- All new tables key to the **immutable `users.id`** → anonymous progress carries into registration **for free** (verified: registration is an in-place upgrade of the same row via `userCredentials`, not a new user).
- **Anonymous-first play:** a new user can duel and build rating immediately, zero friction (D1 advantage).
- **Contextual registration prompt:** once a user has something worth losing (a real rating, win streak, or leaderboard rank), surface *"Save your rank — don't lose your N wins."* Loss-aversion at the moment it bites, not a signup wall.
- **Tidy existing gap:** make email verification flip `users.isRegistered = true` (currently only sets `userCredentials.emailVerified`).
- **Accepted limitation:** an anonymous user who uninstalls/clears storage *before* registering loses their identity — the cost of true anonymity, and exactly what the registration prompt mitigates.

### 4.8 Data model (new tables)
- **`duels`** — `id`, `mode`/`category`, `questionIds` (frozen ordered list), `challengerId`, `opponentId` (nullable until matched), `status`, `winnerId` (nullable), `isBotOpponent` (bool), `createdAt`, `expiresAt`.
- **`duel_participants`** — `duelId`, `userId`, `score`, `finishedAt`, `ratingBefore`, `ratingAfter` (one row per side).
- **`duel_answers`** — `duelId`, `userId`, `questionId`, `selectedAnswer`, `isCorrect`, `serverRevealedAt`, `answeredAt`, `pointsAwarded` (audit + anti-cheat evidence).
- **`user_game_stats`** — `userId` (PK), `glickoRating`, `glickoRD`, `glickoVolatility`, `wins`, `losses`, `draws`, `currentWinStreak`, `bestWinStreak`, `totalDuels`.

All FKs reference `users.id`. Schema changes go in `shared/schema.ts` then `npm run db:push` (Drizzle).

### 4.9 API & WebSocket surface
**REST:**
- `POST /api/duels` — create/challenge/matchmake (body specifies direct-challenge target or matchmaking + category).
- `GET /api/duels` — my active/past duels ("3 waiting on you").
- `GET /api/duels/:id` — duel state (never leaks unrevealed questions/answers).
- `POST /api/duels/:id/answer` — submit one answer; server validates timing, computes points; **idempotent**.
- `POST /api/duels/:id/rematch` — re-challenge same opponent.
- `GET /api/me/stats` — rating, W/L, streaks, rematch records.

**WebSocket (reuse existing `/ws`):** new message types — `duelChallenge`, `duelQuestion` (reveals one question + starts its server timer), `duelAnswerResult`, `duelOpponentProgress` (live duels), `duelComplete`. Async nudges use the existing `notificationService` (push on mobile).

### 4.10 Client surface (mobile-first, web parity)
- **Duel screen** (React Native priority): category pick → "finding opponent" → question cards with a visible countdown ring → instant right/wrong + speed-bonus feedback → **versus results screen** (your run vs opponent, question-by-question) → **Rematch / New duel** CTAs.
- **Duels hub / tab:** rating, active duels, "Find a duel" button.
- **Chat bridge:** challenges can originate from a chat conversation (challenge whom you're talking to) — social entry through chat, real gameplay on the duel screen.
- Web client gets parity via the same APIs/WS; shared Zod types in `/shared` keep both honest.
- Solo TriviaBot retained as **Practice mode** (rating-neutral, onboarding/warm-up path).

---

## 5. Phase 2 — Social & Retention Layer

Built on top of the validated duel engine.

### 5.1 Adaptive geo-tier leaderboards
**Rule: show the *tightest* geographic tier that has enough players to feel alive.** Resolution order, narrowest → widest:
```
neighborhood/district → city → country → global
```
For each user, the server walks inward-out: start at their district; if it has fewer than `LEADERBOARD_MIN_COHORT` qualifying (weekly-active) players, fall back to city, then country, then global. Show the **first tier that clears the threshold.**

**Auto-inverts as the userbase grows — no manual switch:**
- **Launch (sparse):** district 2 → skip; city 8 → skip; country 40 → **show country**, labeled *"Top players in Bangladesh."*
- **Later (dense):** same user's district now 60 → **show district**, labeled *"Top players in Banani, Dhaka."*

Same rule both times; the resolved tier tightens naturally as density rises.

**Details:**
- `LEADERBOARD_MIN_COHORT` is **server-config** (start ~20 weekly-active), tuned against real density.
- **Always label the resolved scope** (honest about what's shown) and use it as an aspirational/virality hook: *"Not enough players in your city yet — here's your country. Invite people to unlock your city board."*
- Resolved **per-user** from the existing `city`/`district`/`country` fields on `users`; ranked by weekly league score within the resolved cohort.
- Keep the **~30-player display cap** once a tier qualifies (attainable top slice, not 10,000 names).

### 5.2 Weekly leagues / seasons
Time-boxed competition that resets weekly — fresh shot + recurring return reason (D30 driver). Ranks by score accumulated within the season inside the resolved geo cohort.

### 5.3 Daily challenge
One fixed question set per day everyone can play — a light daily-return hook. Streaks optional and modest (a gentle nudge, **not** the strategy; no fabricated streak mechanics).

### 5.4 Rivalry loop
Surface rematch history ("you're 3–2 against this player") and persistent anonymous head-to-head records — the real social glue for anonymous users.

### 5.5 Contextual registration prompts
Wired to milestones: first leaderboard placement, first rival, streak at risk, rating worth keeping.

---

## 6. Phase 3 — Live Group Rooms (N-player)

The duel engine **is** the room engine: a 1v1 duel is the 2-player case; a room is the N-player case. Same frozen question set, same server-authoritative timer, same speed scoring; the addition is a **shared live leaderboard updating per question** (Kahoot/HQ feel).

**Open tuning question (from research):** minimum concurrency that "feels alive" and when bot/ghost backfill should engage without feeling fake — treated as an experiment, not a guess. Group rooms ship last because they're the most concurrency-hungry.

---

## 7. Cross-Cutting Concerns (designed in from Phase 1)

### 7.1 Error handling & resilience
- **Disconnect mid-duel** — server timer keeps running; on reconnect the client resumes the *server's* remaining time. Miss the window → that question scores 0. No client clock trust.
- **Opponent never plays** — duel `expires` at the turn window; no-contest/forfeit, no rating penalty for the player who showed (config-tunable).
- **Thin question pool** — fall back across difficulties/categories (existing engine behavior); never repeat a question within a duel.
- **Idempotent answer submission** — `POST /:id/answer` safe to retry (first answer per question locks; dupes are no-ops) for flaky mobile networks.
- **Abuse/rate limits** — reuse `server/security.ts` rate limiting on duel creation to stop challenge-spam.

### 7.2 Privacy (GeoWhisper invariant)
- Production logs must never contain PII (GPS, city/country↔username links). Leaderboard geo uses only the coarse `city`/`district`/`country` fields already collected; coordinates remain rounded to 0.001°. No new precise-location exposure.

### 7.3 Testing strategy
- **Unit:** scoring (correctness × speed), Glicko updates, matchmaking band selection, state-machine transitions, expiry, adaptive geo-tier resolution.
- **Integration (Vitest + supertest, existing harness):** full duel lifecycle incl. async fallback, bot fallback (rating-neutral), anti-cheat timing (server rejects late/forged-fast answers), identity carry-over through registration, idempotent answer submission.
- **Anti-cheat regression tests are first-class** — server-authoritative timing is the security boundary.

### 7.4 Configuration values (A/B-tunable, not baked in)
| Config | Default | Notes |
|--------|---------|-------|
| `DUEL_QUESTION_COUNT` | 5 | questions per duel |
| `DUEL_QUESTION_TIMER_SECONDS` | 15 | per-question countdown (research 15–20) |
| `DUEL_TURN_WINDOW_HOURS` | 24 | async turn window (research 24–48) |
| `LEADERBOARD_MIN_COHORT` | ~20 | min weekly-active players to show a geo tier |
| `LEADERBOARD_DISPLAY_CAP` | ~30 | attainable top slice shown |
| `GLICKO_DEFAULT_RATING` / `GLICKO_DEFAULT_RD` | 1500 / 350 | new-player seed |

---

## 8. Reuse Map (what we extend vs. build)

| Need | Reuse existing | Build new |
|------|----------------|-----------|
| Question pool | `triviaQuestions` + import scripts | duel question freezing/selection |
| Real-time transport | WebSocket `/ws` | duel message types |
| Async nudges | `notificationService` (push) | duel notification triggers |
| Identity / carry-over | `users.id`, `userCredentials`, session rotation | `user_game_stats`, registration-prompt triggers |
| Rate limiting | `server/security.ts` | duel-creation limits |
| Solo quiz | `triviaGameEngine` | repurpose as Practice mode |
| Admin | `adminRoutes` trivia CRUD | duel/leaderboard admin views (later) |

---

## 9. Open Questions (carry into implementation / A-B testing)

1. Optimal turn-window (24 vs 36h) and per-question timer (15 vs 20s) for thin, anonymous, location-clustered concurrency — no source gives an optimum; A/B test.
2. Anonymous identity persistence vs. token loss/rotation — confirmed carry-over on the same `users.id`; remaining edge: device loss before registration (mitigated by registration prompt, not eliminated).
3. Minimum concurrency for live group rooms to feel alive, and backfill threshold (Phase 3 tuning).
4. Monetization & content-freshness mechanics (daily packs, AI-generated questions, UGC moderation, repetition-fatigue thresholds) — **no verified research gathered**; out of scope for now, revisit later.

---

## 10. Documentation Touchpoints (per CLAUDE.md "done" definition)

On implementation, update: `docs/01_development/06_api_and_websocket.md` (new endpoints + WS types), `docs/01_development/02_repo_structure.md` (new files), `docs/04_database/02_schema_and_tables.md` (new tables), `docs/00_overview/04_roadmap.md` (feature status), `docs/08_security/` (anti-cheat/timing boundary), and `CLAUDE.md` (new env/config vars). Reflect in `technical-due-diligence-audit_2026-05-30.md` if scope warrants.
