/**
 * Startup clean-up: one row per (user, interest) in `user_interests`.
 *
 * Background: PUT /api/users/profile stored interests with an insert-only
 * helper, so every profile save added each interest once more. The app calls
 * that route right after sign-up, so every app account had its interests
 * twice, and people lists showed "#Technology #Sports #Technology" (found in
 * the three-way launch test, 2026-12-25; the route now replaces the set).
 * The table has no uniqueness guard, so this also covers any copy written by
 * an older build that is still running during a deploy.
 *
 * Naturally idempotent (a second run finds nothing), so it runs on every boot
 * and needs no app_migrations marker. Keeps one row of each group (the lowest id; the table has no timestamp).
 *
 * PII: logs a COUNT only. Advisory lock key 8472013019.
 */
import { db } from '../db';
import { sql } from 'drizzle-orm';

const ADVISORY_KEY = 8472013019;

export async function removeDuplicateInterests(): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_KEY})`);
    const result = await tx.execute(sql`
      DELETE FROM user_interests
      WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER (PARTITION BY user_id, interest ORDER BY id) AS copy
          FROM user_interests
        ) numbered
        WHERE copy > 1
      )
    `);
    const removed = result.rowCount ?? 0;
    if (removed > 0) console.log(`[startup] removed ${removed} duplicate interest rows`);
    return removed;
  });
}
