# Trivia Badge System — Design Spec

**Date:** 2026-07-06
**Status:** Approved design, pending implementation plan

## Summary

A public, per-category badge/title system ("Tech Genius", "Science Guru") for users who
regularly play trivia duels. Badges are earned by hitting skill + activity thresholds in a
category, go dormant on inactivity, and surface their holders at the top of the active-users
list. Registered users only; anonymous users accumulate progress silently and unlock display
on registration (user IDs survive the anonymous→registered upgrade).

## Decisions (settled during brainstorming)

| Question | Decision |
|---|---|
| Badge basis | Skill + activity thresholds per category (not competitive top-N, not tiers) |
| What counts | Duel answers only — completed **human-vs-human** duels; bot duels excluded (mirrors the Bean-earning `opponentIsBot === false` rule); solo trivia sessions excluded |
| Decay | Badge goes **dormant** (hidden publicly) when no qualifying duel in the category within the window (default 30 days); instantly restored by the next qualifying duel. Stats are never reset. |
| Users list | Active-badge holders sort **first**, then existing match-% / distance sort; bots stay pinned at positions 0/1 |
| Display | Compact surfaces show **one primary badge + "+N" count**; full badge list on the profile view |
| Architecture | Incremental aggregate table updated in the duel-settlement transaction; badge status **derived at read time** (no scheduler needed for dormancy) |
| Visual design | Out of engineering scope — a Claude Design prompt is drafted as part of this work (see UI section); engineering builds with minimal placeholder styling |

## Data model

New table `user_category_stats` in `shared/schema.ts`:

| column | type | notes |
|---|---|---|
| `userId` | varchar, FK → `users.id` (cascade delete) | composite PK with `interest` |
| `interest` | varchar(50) | one of the 15 `INTERESTS` (`shared/constants.ts`) |
| `answerCount` | integer, default 0 | answers in this category from qualifying duels |
| `correctCount` | integer, default 0 | correct ones |
| `duelsPlayed` | integer, default 0 | distinct qualifying duels contributing |
| `lastQualifyingDuelAt` | timestamp | drives the dormancy check |
| `updatedAt` | timestamp | |

Rows are created lazily on a user's first qualifying answer in a category. Index: PK
`(userId, interest)`; plus an index on `userId` for the batch fetch (covered by the PK's
leading column).

## Badge criteria (derived at read time — never stored)

A user holds an **active** badge in category C iff all of:

1. `answerCount >= BADGE_MIN_ANSWERS` (default **100**)
2. `correctCount / answerCount >= BADGE_MIN_ACCURACY` (default **0.80**)
3. `lastQualifyingDuelAt` within the last `BADGE_ACTIVE_WINDOW_DAYS` (default **30**)
4. `users.isRegistered = true`

A row meeting 1, 2, 4 but failing 3 is a **dormant** badge: hidden from all public
surfaces, shown only to the owner (with a reactivation hint). Env-configurable thresholds
follow the existing env-var pattern; because criteria are evaluated on read, changing a
threshold takes effect immediately with no migration.

**Primary badge** (compact surfaces): among active badges — highest `correctCount`,
tiebreak higher accuracy, then alphabetical `interest`. No self-selection in v1 (can be
added later as a `users` column without schema disruption).

## Badge names

Display-layer-only map `BADGE_NAMES` in `shared/constants.ts` (API carries the `interest`
key; renaming is a constants edit, no migration):

Technology → Tech Genius · Science → Science Guru · Sports → Sports Legend ·
Philosophy → Philosophy Sage · Politics → Politics Pundit · Gaming → Gaming Master ·
Music → Music Maestro · Art → Art Connoisseur · Literature → Literature Laureate ·
Movies → Movie Buff · Travel → Globe Trotter · Food → Food Aficionado ·
Fitness → Fitness Champion · Photography → Photography Pro · Anime → Anime Otaku

## Write path

### Duel settlement hook

In the existing settlement transaction (`server/duelEngine.ts` → `persistDuelSettlement`),
after Glicko/win-loss writes, for **human-vs-human** duels:

- Load the duel's `duel_answers` joined to `trivia_questions.interest`, grouped per
  participant per interest. Group by each **question's actual interest**, not
  `duels.category` (uncategorized duels can mix interests).
- Upsert `user_category_stats` per (participant, interest):
  `answerCount += n`, `correctCount += c`, `duelsPlayed += 1`,
  `lastQualifyingDuelAt = now()`, via `INSERT ... ON CONFLICT (user_id, interest) DO UPDATE`.

The hook keys off **answers recorded**, not outcome: forfeit wins count the finisher's
answers (the absent player wrote none); no-contest draws count whatever was answered.
Settlement runs exactly once per duel (existing guarantee), so there is no double-count
path; being in the same transaction means stats can never disagree with recorded results.

### Historical backfill

Self-healing startup migration `server/migrations/backfillCategoryStats.ts`, wired into
`server/index.ts` alongside `addModerationSchema` (idempotent, advisory-lock-guarded,
failure never blocks boot):

1. `CREATE TABLE IF NOT EXISTS user_category_stats (...)` matching the Drizzle schema.
2. If the table is empty: one INSERT-SELECT aggregating all historical `duel_answers`
   from completed human-vs-human duels joined to `trivia_questions.interest`.
   `lastQualifyingDuelAt` = per (user, interest), the completion time of that user's most
   recent qualifying duel touching that category, so currently-active long-time players
   hold badges on day one.

## Read path

### `server/badges.ts`

- `computeBadges(statsRows, user)` — pure function applying the criteria; returns active
  badges, primary first. Unit-testable without a DB.
- `getBadgesForUsers(userIds)` — single indexed batch query over `user_category_stats`
  for a set of user IDs; returns a per-user map. The only read-path DB touch. Fails soft
  (empty map + logged error) so discovery never 500s because of badges.

### Payload shape

API carries `interest` keys only; clients render names from `BADGE_NAMES`:

```typescript
// compact/public payloads (users list, friends, chat header source data):
primaryBadge: string | null   // e.g. 'Technology'
badgeCount: number            // active badges held

// full public profile additionally:
badges: string[]              // active only, primary first
```

### Endpoints

- **`GET /api/users/active`** — batch-fetch badges for the page's candidate IDs; attach
  `primaryBadge`/`badgeCount`; sort becomes **active-badge-holders first → match % →
  distance**; bots stay pinned at 0/1. One extra indexed query per page (no N+1).
- **Public profile** (`GET /api/users/:id`) — adds the `badges` array.
- **Friends payloads** (`sanitizeFriendUser`) — adds `primaryBadge`/`badgeCount`.
  Badges carry no location/presence; the payload's privacy stance is unchanged. (Dormancy
  coarsely implies "played this category within 30 days" — strictly weaker than the
  `lastActive` already public on discovery payloads; accepted.)
- **`GET /api/me/badges`** (new, auth'd) — own-user progress: every category stat row
  with counts, accuracy, active/dormant flag, plus current threshold values so clients can
  render "73/100 answers to Science Guru" and "play a Technology duel to reactivate".

### Explicitly unchanged

WebSocket protocol; ghost-mode semantics (ghost users are already absent from discovery);
`sanitizeUserData`'s existing field set (badge fields are attached at call sites, the same
pattern as `interests`).

## UI touchpoints (engineering scope: wiring + placeholder styling)

**Web** (`client/src`):
- Users list row (`components/users/ActiveUsersTab.tsx`) — compact chip: primary badge
  name + "+N" overflow.
- Public profile / user detail — full active-badge list.
- Own profile — badge-progress section from `GET /api/me/badges`, including dormant
  badges with reactivation hints.
- Chat header (`ChatWindow`) — same compact chip.

**Mobile** (`mobile/src`): mirrors — chip in `components/UserCard.tsx` (discovery rows),
full list on the profile screen, progress in Settings/Profile. Names via the shared
`@shared/*` alias.

Client logic is thin: `BADGE_NAMES[primaryBadge]`, `+N` when `badgeCount > 1`, progress
bars from `/api/me/badges`. No client-side criteria computation — the server is the sole
authority.

**Claude Design prompt (in scope):** draft a theme-faithful (Café Quotidien) prompt saved
to `docs/design/`, scoped to exactly three elements, web + mobile variants: (1) compact
badge chip, (2) profile badge list, (3) badge-progress section. Engineering does not block
on the design landing.

## Edge cases

- **Question later deleted/deactivated** — aggregates are append-only counters written at
  settlement time; later question changes don't retroactively alter stats.
- **GDPR user deletion** — `user_category_stats` cascade-deletes with the user.
- **Ignore/block** — no interaction; badges derive from the holder's own play only.
- **Old DBs missing the table** — the startup migration creates it (designing out the
  `friendships`-style "relation does not exist" failure class); reads additionally fail
  soft.
- **Threshold env changes** — read-time evaluation means instant, correct effect.

## Testing (Vitest + supertest, `geowhisper_test` DB)

- **Unit — `computeBadges`:** criteria matrix at the boundaries (exactly 100 answers,
  exactly 80%, day-30 edge), registered-only rule, dormant vs active, primary-badge
  tiebreaks (correctCount → accuracy → alphabetical).
- **Integration:**
  - Settlement writes correct upserts; human duel counts, bot duel doesn't; forfeit
    counts only the finisher; mixed-interest duels split per question interest.
  - Backfill idempotency: run twice → identical rows; non-empty table → no-op.
  - `/api/users/active`: badge holders sort first among mixed users; bots stay pinned;
    payload fields present.
  - `/api/me/badges`: progress payload with thresholds.
  - Friend payloads: badge fields present, still no location/presence fields.

## Environment variables (new, all optional)

- `BADGE_MIN_ANSWERS` — per-category answer floor for a badge (default `100`)
- `BADGE_MIN_ACCURACY` — accuracy floor, 0–1 (default `0.8`)
- `BADGE_ACTIVE_WINDOW_DAYS` — dormancy window in days (default `30`)

## Documentation updates (same change, per working agreement)

- `docs/01_development/06_api_and_websocket.md` — new endpoint + payload fields
- `docs/01_development/02_repo_structure.md` — new files (`server/badges.ts`, migration)
- `docs/00_overview/04_roadmap.md` — feature status
- `CLAUDE.md` — env vars + feature summary
- `technical-due-diligence-audit_2026-05-30.md` — reflect the change where relevant
