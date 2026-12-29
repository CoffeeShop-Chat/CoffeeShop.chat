# Migrations and Seeding

GeoWhisper uses two complementary mechanisms to evolve the database schema: **drizzle-kit** for DDL synchronisation and a set of **seed scripts** for populating reference data. The canonical schema lives in `shared/schema.ts`; everything here derives from that file.

## Applying Schema Changes with `db:push`

```bash
npm run db:push
# equivalent to: drizzle-kit push
```

`drizzle-kit push` introspects the live database, diffs it against `shared/schema.ts`, and executes the required `CREATE TABLE`, `ALTER TABLE`, and `CREATE INDEX` statements automatically. It does **not** generate a migration file; it applies changes directly.

Use `db:push` for:
- Local development iteration
- A database you can throw away

**Production uses `npm run db:push:guarded`** (`scripts/guardedDbPush.ts`), never a bare push. `drizzle-kit push --force` drops every table and column the code does not declare, and it exits 0 even when the database refuses a statement. The guarded step:

1. reads the database and stops, changing nothing, if a push would drop a table or column that is not named in `ALLOW_SCHEMA_DROPS` (exact `table` or `table.column` names, comma-separated, for one run);
2. runs `drizzle-kit push --force` and fails if it exits non-zero or prints a database error;
3. reads the database again and fails unless every declared table, column, index, unique rule and foreign key is there, and every allowed drop is gone.

**List a multi-column `unique()` in the table's column order.** drizzle-kit reads the rule back from the database in that order; declared otherwise, every push tries to add it again, and adding a unique rule to a table with rows makes drizzle-kit ask "truncate the table?". `--force` does not answer that, and without a terminal the push gives up with exit 0 and nothing applied (this switched production's schema step off until 2026-12-26). The guarded step reports it as "drizzle-kit could not ask a question" and prints the question.

**Two more declarations make every push drop a thing and add it again** (three foreign keys and two indexes did, until 2026-12-26). The note on `LONG_FOREIGN_KEY_NAMES` in `shared/schema.ts` has the detail:

- **A foreign key whose generated name is longer than 63 bytes.** drizzle names it `<table>_<column>_<other table>_<other column>_fk`; Postgres keeps 63 bytes, so the name in the database never equals the name in the code. Declare it with `foreignKey({ name, columns, foreignColumns })` and a name of at most 63 bytes.
- **An index that puts a plain column next to an expression.** drizzle-kit reads it back with every column marked as an expression and cannot match it. Write every column as SQL (``sql`incident_id` ``). drizzle-kit then compares only the index's name, so a changed index needs a new name.

`tests/unit/schemaGuard.test.ts` fails on a new case of either, and `tests/integration/guardedDbPush.test.ts` checks that a repeat run leaves every constraint and index in place (same object id).

`npm run db:check` does step 1 only and also lists what a push would create. It changes nothing and exits 1 when the push would be refused. The checks live in `server/schemaGuard.ts`; tables that belong to an extension (PostGIS's `spatial_ref_sys`) are left out, as in `drizzle.config.ts`. See the [deployment runbook](../03_hosting/06_hetzner_deployment.md) (B9) for how a deploy and a rollback use it.

`drizzle-kit generate` + `drizzle-kit migrate` can be used if you need an explicit, reviewable SQL trail (useful for auditing or staging environments).

---

## Migration Files

Two sets of SQL files exist in the repository:

### `migrations/` — drizzle-kit generated files

These are the formally generated files tracked by drizzle-kit's `meta/` journal.

| File | Purpose |
|---|---|
| `0000_third_stark_industries.sql` | Initial schema — creates `ignored_users`, `messages`, `posts`, `sessions`, `user_interests`, `users` and their foreign key constraints |
| `0001_add_performance_indexes.sql` | Adds indexes for hot query paths: `users_location_idx`, `users_last_active_idx`, `user_interests_user_id_idx`, `user_interests_interest_idx`, and composite message/post indexes |
| `add_admin_password_auth.sql` | Adds `email`, `password_hash`, `must_change_password`, `failed_login_attempts`, `locked_until`, `last_login` columns to the `admins` table |
| `add_admin_tables.sql` | Adds moderation columns (`status`, `reviewed_by`, `reviewed_at`, `admin_notes`) to `user_reports`; creates `admins`, `banned_users`, `admin_action_logs`, and `admin_sessions` tables |
| `add_email_auth.sql` | Creates `user_credentials` and `magic_link_tokens` tables for email-based and passwordless authentication |
| `add_post_reports.sql` | Creates the `post_reports` table for content moderation |
| `add_triviabot_tables.sql` | Creates `bot_users`, `trivia_questions`, `trivia_game_sessions`, `trivia_answers`, and `support_*` tables |
| `add_user_favorites.sql` | Creates the `user_favorites` table |

### `db/migrations/` — legacy handwritten files

These files pre-date the drizzle-kit workflow and are **not** tracked by drizzle-kit's meta journal. They serve as documentation of earlier, manual migrations. Do not apply them to a database managed by `db:push`.

| File | Purpose |
|---|---|
| `enable_postgis.sql` | Enables the PostGIS extension and creates spatial GIST indexes on `posts` and `users` (see PostGIS section below) |
| `add_performance_indexes.sql` | Earlier handwritten index additions (superseded by `0001_add_performance_indexes.sql`) |
| `add_post_comments.sql` | Earlier handwritten creation of `post_comments` table |
| `add_supportbot_tables.sql` | Earlier handwritten creation of SupportBot tables |

### `server/migrations/` — idempotent startup migrations

TypeScript migrations that **run automatically at server startup** (invoked from `server/index.ts`), for schema changes `db:push` can't apply cleanly on a *populated* database — e.g. adding a `NOT NULL` column or a table/constraint whose creation triggers drizzle-kit's interactive "truncate?" prompt (which fails without a TTY in CI/prod). Each is advisory-lock-guarded (a distinct lock key per migration), fully idempotent (`IF NOT EXISTS` / existence-checked), and a no-op once applied — so they're safe to run on every boot and let production self-heal on the next deploy. Each can also be run standalone with `npx tsx --env-file=.env server/migrations/<file>`.

| File | Purpose |
|---|---|
| `renameUserRatingsConstraints.ts` | Renames the two `user_ratings` composite unique constraints in place (avoids a drop-then-add that would drop the uniqueness guard and prompt for truncation) |
| `addModerationSchema.ts` | Adds the moderation human-loop schema: `user_reports.context_type`, the FK-less `report_evidence` snapshot table, and the `moderation_actions` ladder table (with `report_id`/`created_by` `ON DELETE SET NULL`, `user_id` `ON DELETE CASCADE`) |
| `addGeographyIndexes.ts` | (advisory key `8472013007`) GiST indexes `posts_location_geog_gist_idx` and `users_location_geog_gist_idx` on `(ST_Point(longitude, latitude)::geography)` — the exact expression the local feed and match candidates pass to `ST_DWithin`, so those queries stop reading every row. Not in `shared/schema.ts`: `db:push` drops them on every deploy and this puts them back at boot. Lifts `statement_timeout` for its own transaction; no-op without PostGIS. |

A fresh database (including the test DB) gets these tables/columns directly from `db:push` against `shared/schema.ts`, so on a clean DB these startup migrations simply find everything already present and no-op.

---

## Seed Scripts

Seed scripts populate reference data. They are run with `tsx` directly against `DATABASE_URL`.

### Trivia Questions

```bash
# Seed the 225 hand-curated sample questions, 15 per interest (from server/seedTriviaQuestions.ts)
npm run seed:trivia

# Fetch questions from the Open Trivia DB API (moderate fetch)
npm run fetch:trivia

# Fetch the maximum available questions from the Open Trivia DB API
npm run fetch:trivia:max

# Fetch Food category questions from TheTriviaAPI.com (server/fetchTriviaFromTheTriviaAPI.ts)
npm run fetch:food

# Run both fetch:trivia:max and fetch:food in sequence
npm run fetch:all

# Ensure a minimum number of questions exist (scripts/ensure-trivia-questions.ts)
# Safe to call repeatedly — only fetches if below the threshold
npm run ensure:trivia

# Print import statistics for the trivia_questions table
npm run trivia:stats
```

`seed:trivia` loads a set of hand-written questions covering every interest category (`Technology`, `Sports`, `Science`, `Philosophy`, `Politics`, `Gaming`, `Music`, `Art`, `Literature`, `Movies`, `Travel`, `Food`, `Fitness`, `Photography`, `Anime`) across all three difficulty levels (`easy`, `medium`, `hard`).

`fetch:trivia` and `fetch:trivia:max` pull questions from the Open Trivia Database API and upsert them into `trivia_questions`. The `--max` flag increases the per-category request size.

`fetch:food` sources additional food-category questions from TheTriviaAPI.com.

`ensure:trivia` is the idempotent variant suitable for CI or startup hooks: it checks the current row count and only triggers a fetch if the count is below a configured minimum.

### Support FAQ

The SupportBot FAQ knowledge base is seeded by `server/seedSupportFaqs.ts`. This script is not exposed as a `package.json` script; run it directly:

```bash
tsx server/seedSupportFaqs.ts
```

It inserts entries into `support_faq_entries` across five categories (`account`, `features`, `privacy`, `technical`, `general`). The script is safe to run multiple times — it checks for existing entries before inserting. It also runs at every app start (`server/initializeSupportbot.ts`), which is how a new question reaches production.

**A changed answer does not reach an existing database by itself**: the seeder only adds questions that are missing, so that an answer an admin has rewritten is never overwritten. To change a stock answer everywhere, add the text it replaces to the list of earlier answers next to it (`DELETION_FAQ_ANSWERS_SHIPPED_BEFORE` for the deletion question; the feed question has the same rule inline). An active entry that still holds one of those texts is brought up to date; a rewritten or switched-off entry is left alone. Pinned by `tests/integration/supportFaqs.test.ts`.

---

## PostGIS

### What PostGIS is for

PostGIS is a PostgreSQL extension that adds geographic object support. GeoWhisper uses it for the **local feed** feature: finding posts and users within a configurable radius of the viewer's GPS coordinates via the `ST_DWithin` function. Without PostGIS, the local feed returns empty results and the server logs `function st_dwithin(geometry, geography, integer) does not exist`.

The global feed and city-based filtering work without PostGIS. PostGIS is only required when GPS-based (`latitude`/`longitude`) proximity filtering is active.

### Is PostGIS currently required?

PostGIS is **conditionally required**: the codebase falls back gracefully to city/country matching when `ST_DWithin` is unavailable, but GPS-based local filtering will not function without the extension. Neon databases include PostGIS by default; check with your provider if using a different host.

### Enabling PostGIS

Run the migration file `db/migrations/enable_postgis.sql` against your production database. The file creates the extension and adds three spatial indexes:

```sql
-- Enable the extension
CREATE EXTENSION IF NOT EXISTS postgis;

-- GIST index for posts (GPS-based local feed)
CREATE INDEX idx_posts_location
  ON posts USING GIST (ST_Point(longitude, latitude))
  WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- B-tree index for city/country filtering
CREATE INDEX idx_users_city_country
  ON users (country, city)
  WHERE country IS NOT NULL AND city IS NOT NULL;

-- GIST index for users (nearby active users)
CREATE INDEX idx_users_location
  ON users USING GIST (ST_Point(longitude, latitude))
  WHERE latitude IS NOT NULL AND longitude IS NOT NULL;
```

Using `psql`:

```bash
psql <DATABASE_URL> -f db/migrations/enable_postgis.sql
```

Or paste the file contents into your provider's SQL console.

### Verify PostGIS is enabled

```sql
SELECT extname, extversion
FROM pg_extension
WHERE extname = 'postgis';
```

A row returned (e.g. `postgis | 3.5.2`) confirms the extension is active.

Note: `drizzle.config.ts` sets `extensionsFilters: ["postgis"]` to prevent `drizzle-kit push` from attempting to diff or drop PostGIS-managed system tables.
