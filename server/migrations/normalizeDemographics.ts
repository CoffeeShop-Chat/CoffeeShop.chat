/**
 * One-shot migration: normalize legacy `users.age_range` / `users.gender` rows.
 *
 * Background: mobile EditProfile's free-text inputs wrote raw demographics
 * (`age_range = "25"`, arbitrary `gender` text) through PUT /api/users/profile,
 * which — unlike PATCH /api/users/me — had NO enum validation (fixed alongside
 * this migration). The DB therefore holds a mix of clean-bucket rows and garbage
 * that breaks matching filters. This backfill maps the garbage onto the canonical
 * AGE_RANGES / GENDERS buckets (or NULL when it can't be mapped).
 *
 * Rules:
 *  - age_range not already an AGE_RANGES value: parse as an integer —
 *    18–25 → "18-25", 26–35 → "26-35", 36–45 → "36-45", ≥46 → "46+";
 *    <18 or unparseable → NULL.
 *  - gender not already a GENDERS value: case-insensitive match against GENDERS
 *    → canonical casing; else NULL.
 *  - Rows already holding a canonical value are left untouched.
 *
 * PII: logs COUNTS ONLY (updated / nulled per column) — never a value, username,
 * email, or user id (production-logs-no-PII rule).
 *
 * NOT naturally idempotent — a re-run could clobber a value a user legitimately
 * re-entered after normalization. Gated by the app_migrations marker table and
 * run exactly once. Advisory lock key 8472013006 (…001–005 taken by earlier
 * migrations); serialises concurrent boots (released on the enclosing commit).
 */

import { db } from '../db';
import { sql, and, eq, isNotNull, notInArray } from 'drizzle-orm';
import { users, appMigrations } from '@shared/schema';
import { AGE_RANGES, GENDERS } from '@shared/constants';

const MARKER = 'normalize-demographics-2026-07-16';
const ADVISORY_KEY = 8472013006;

/** Map a raw age string to a canonical AGE_RANGES bucket, or null. */
export function bucketAge(raw: string): string | null {
  const n = parseInt(raw, 10);
  // Band labels below are coupled to AGE_RANGES in shared/constants.ts.
  // <18 → not eligible; >120 → implausible as an age (e.g. a birth year like
  // "1990"/"2000" parsing to 1990/2000), so null rather than banding into "46+".
  if (Number.isNaN(n) || n < 18 || n > 120) return null;
  if (n <= 25) return '18-25';
  if (n <= 35) return '26-35';
  if (n <= 45) return '36-45';
  return '46+';
}

/** Case-insensitive canonicalization of a raw gender string, or null. */
export function canonicalGender(raw: string): string | null {
  const target = raw.trim().toLowerCase();
  return GENDERS.find((g) => g.toLowerCase() === target) ?? null;
}

export async function normalizeDemographics(): Promise<void> {
  // Self-heal the marker table on DBs that predate app_migrations (prompt-free,
  // no-ops once present); fresh/test DBs already have it via db:push.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS app_migrations (
      name varchar PRIMARY KEY,
      applied_at timestamp NOT NULL DEFAULT now()
    )
  `);

  await db.transaction(async (tx) => {
    // Serialise concurrent boots; released on this transaction's commit.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_KEY})`);

    const [marker] = await tx.select().from(appMigrations).where(eq(appMigrations.name, MARKER));
    if (marker) return; // already applied — permanent no-op.

    // --- age_range: only rows NOT already a canonical bucket ---
    const dirtyAges = await tx
      .select({ id: users.id, ageRange: users.ageRange })
      .from(users)
      .where(and(isNotNull(users.ageRange), notInArray(users.ageRange, [...AGE_RANGES])));
    let ageUpdated = 0;
    let ageNulled = 0;
    for (const row of dirtyAges) {
      const bucket = bucketAge(row.ageRange as string);
      await tx.update(users).set({ ageRange: bucket }).where(eq(users.id, row.id));
      if (bucket === null) ageNulled++;
      else ageUpdated++;
    }

    // --- gender: only rows NOT already a canonical value ---
    const dirtyGenders = await tx
      .select({ id: users.id, gender: users.gender })
      .from(users)
      .where(and(isNotNull(users.gender), notInArray(users.gender, [...GENDERS])));
    let genderUpdated = 0;
    let genderNulled = 0;
    for (const row of dirtyGenders) {
      const canonical = canonicalGender(row.gender as string);
      await tx.update(users).set({ gender: canonical }).where(eq(users.id, row.id));
      if (canonical === null) genderNulled++;
      else genderUpdated++;
    }

    await tx.insert(appMigrations).values({ name: MARKER });

    // COUNTS ONLY — never values or user identifiers (PII rule).
    console.log(
      `[migration:normalizeDemographics] age_range updated=${ageUpdated} nulled=${ageNulled}; ` +
        `gender updated=${genderUpdated} nulled=${genderNulled}`,
    );
  });
}

// Run migration if executed directly (guard also skips inside the esbuild bundle).
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  normalizeDemographics()
    .then(() => { console.log('\n✓ demographics normalization completed'); process.exit(0); })
    .catch((error) => { console.error('\n✗ demographics normalization failed:', error); process.exit(1); });
}
