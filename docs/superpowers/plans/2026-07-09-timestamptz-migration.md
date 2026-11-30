# `timestamp` → `timestamptz` Migration Plan (post-launch)

> **Status:** Ready to execute. **Priority:** tech-debt, NOT a launch blocker.
> **Why deferred:** The app has no live timezone defect — every timestamp read/write
> goes through one process, and production is pinned to UTC end-to-end (see the
> `TZ: UTC` guardrail added to `docker-compose.prod.yml` on 2026-07-09). This plan
> hardens the schema so correctness no longer *depends* on that single-frame + UTC
> assumption.

**Goal:** Convert all 88 naive `timestamp without time zone` columns (40 tables) to
`timestamptz`, so timestamps carry an absolute instant and can never be misread by a
process in a different timezone (a stray `psql`, a BI tool, a future non-UTC deploy,
or mixed-TZ instances during a rolling deploy).

**Architecture:** One idempotent SQL conversion (`ALTER … TYPE timestamptz USING col
AT TIME ZONE 'UTC'`) + the matching `shared/schema.ts` change (`{ withTimezone: true }`).
The conversion is **safe precisely because production wrote every value as UTC** — so
interpreting each naive value "AT TIME ZONE 'UTC'" yields the correct instant. The
`AT TIME ZONE 'UTC'` is explicit (not session-dependent), so the migration is correct
even if run from a `psql` in a non-UTC timezone.

**Pre-condition (MUST verify before running in prod):** production has been running
with `TZ=UTC` on the app + migrate + db services. If any timestamp rows were ever
written by a non-UTC process, `AT TIME ZONE 'UTC'` would mis-convert *those* rows.
Given the UTC-only history, this holds.

---

## Global Constraints

- **Do NOT use `db:push` to perform the type change.** drizzle-kit emits a drop/recreate
  or a bare `ALTER … SET DATA TYPE` and triggers the interactive "truncate?" prompt that
  fails without a TTY (documented in `CLAUDE.md`). The conversion is done by explicit SQL
  that runs **before** `db:push`.
- The conversion is **idempotent**: once a column is `timestamptz` it no longer matches
  the `data_type='timestamp without time zone'` filter, so re-running is a no-op. Safe to
  run on every deploy and on already-migrated DBs.
- Column defaults (`defaultNow()` → `DEFAULT now()`) survive `ALTER TYPE` and remain
  correct (`now()` is already `timestamptz`).
- A fresh DB built from the updated `shared/schema.ts` creates these columns as
  `timestamptz` directly, so the conversion is a no-op there (test DB included).

---

## Task 1: The idempotent conversion SQL

**Files:**
- Create: `migrations/2026-xx-xx_timestamptz.sql` (historical record, matches the runtime module)

The single conversion statement — a `DO` block that sweeps every naive column:

```sql
-- Convert every naive `timestamp` column in the public schema to timestamptz,
-- interpreting the stored wall-clock as UTC (correct because prod is UTC-only).
-- Idempotent: converted columns no longer match the filter.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type = 'timestamp without time zone'
    ORDER BY table_name, ordinal_position
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I TYPE timestamptz USING %I AT TIME ZONE ''UTC''',
      r.table_name, r.column_name, r.column_name
    );
    RAISE NOTICE 'converted %.%', r.table_name, r.column_name;
  END LOOP;
END $$;
```

- [ ] **Step 1:** Save the SQL above to `migrations/<date>_timestamptz.sql`.
- [ ] **Step 2 (staging dry-run):** Restore a copy of the prod DB to a scratch instance,
  run the SQL, and confirm `SELECT count(*) FROM information_schema.columns WHERE
  table_schema='public' AND data_type='timestamp without time zone'` returns **0**.
- [ ] **Step 3 (spot-check correctness):** Before/after, pick one row and confirm the
  instant is unchanged — e.g. `SELECT created_at FROM users ORDER BY created_at DESC
  LIMIT 1;` should read the same wall-clock in a UTC session before and after (only the
  type/`+00` suffix changes).

## Task 2: Runtime self-healing module (matches existing pattern)

**Files:**
- Create: `server/migrations/convertTimestamptz.ts` (mirror `renameUserRatingsConstraints.ts`)
- Modify: `server/index.ts` — call it at startup alongside the existing self-healing migrations

Follow `server/migrations/renameUserRatingsConstraints.ts` exactly: advisory-lock guarded,
idempotent, no-ops once applied, runs on every boot. Body executes the same `DO` block as
Task 1 via `db.execute(sql.raw(...))`. This covers deploys that don't use the compose
`migrate` service (e.g. a Neon-hosted deploy).

- [ ] **Step 1:** Copy the rename module, swap in the `DO` block from Task 1.
- [ ] **Step 2:** Register it in `server/index.ts` in the startup migration sequence,
  **before** anything reads timestamps.
- [ ] **Step 3:** Boot locally against the dev DB; confirm the `RAISE NOTICE` lines appear
  once, and a second boot is a silent no-op.

## Task 3: Compose ordering (convert before `db:push`)

**Files:**
- Modify: `docker-compose.prod.yml` — the `migrate` service command
- Add: an npm script `db:migrate:timestamptz` that runs the module from Task 2 standalone
  (like `npx tsx server/migrations/renameUserRatingsConstraints.ts`)

The `migrate` service runs `db:push` **before** the app boots. With `shared/schema.ts`
declaring `withTimezone: true` against a still-naive DB, `db:push` would try the unsafe
type change itself. Prevent that by converting first:

```yaml
    command: ["sh", "-c", "npm run db:migrate:timestamptz && npm run db:push && npm run ensure:trivia"]
```

After the explicit conversion, `db:push` sees `schema.ts` (timestamptz) == DB (timestamptz)
→ no diff, no prompt.

- [ ] **Step 1:** Add the `db:migrate:timestamptz` script to `package.json`.
- [ ] **Step 2:** Update the `migrate` command as above.

## Task 4: The `shared/schema.ts` change

**Files:**
- Modify: `shared/schema.ts` (88 `timestamp(...)` call sites)

Every column uses the form `timestamp("name")` (name is always the sole first arg), so a
single regex adds the config object without disturbing chained `.defaultNow()`/`.notNull()`
/`.$onUpdate(...)`:

```bash
# Preview first:
grep -nE 'timestamp\((["'"'"'][^"'"'"']+["'"'"'])\)' shared/schema.ts | head
# Apply:
perl -i -pe 's/timestamp\((["\x27][^"\x27]+["\x27])\)/timestamp($1, { withTimezone: true })/g' shared/schema.ts
```

- [ ] **Step 1:** Run the preview grep; confirm the count matches the 88 columns.
- [ ] **Step 2:** Apply the perl substitution.
- [ ] **Step 3:** `npm run check` — TypeScript must stay green (drizzle's `timestamp`
  accepts `{ withTimezone: true }`; `mode` stays default `'date'`, so app code that reads
  `Date` objects is unaffected).
- [ ] **Step 4:** Verify no accidental double-config (`, { withTimezone: true }, {`), which
  would indicate a call site that already had a config arg (none currently do, but check).

## Task 5: Test-DB parity + verification

- [ ] **Step 1:** `bash scripts/setup-test-db.sh` — a fresh DB now creates timestamptz
  columns directly. Confirm `npm test` passes.
- [ ] **Step 2:** On the migrated dev DB, re-run the end-to-end timestamp trace
  (`scratchpad/tztrace.mjs` equivalent): a fresh message's API `createdAt` still ends in
  `Z` and client-computed age is ≈ 0.
- [ ] **Step 3:** Confirm `db:push` reports no pending diff for any timestamp column
  (ignore the known drizzle-kit cosmetic re-emits noted in `CLAUDE.md`).

## Rollback

`timestamptz` → `timestamp` is reversible with the inverse (`… TYPE timestamp USING col AT
TIME ZONE 'UTC'`) and reverting the `schema.ts` change, but there is no reason to: the new
type is a strict superset of information. If the deploy misbehaves, the safer path is to
roll the *app image* back (schema change is backward-compatible — old code reading
timestamptz still gets correct `Date`s).

---

## Self-Review

- **Coverage:** all 88 columns handled by the dynamic sweep (no hand-list to drift). ✅
- **Ordering:** conversion runs before `db:push` (Task 3) and before app reads (Task 2). ✅
- **Correctness hinge:** `AT TIME ZONE 'UTC'` is valid only because prod history is UTC —
  called out as the pre-condition. ✅
- **No placeholders:** every step has exact SQL / commands. ✅
```
