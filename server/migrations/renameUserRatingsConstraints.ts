/**
 * Migration: rename the two `user_ratings` composite unique constraints to their
 * explicit short names (see shared/schema.ts).
 *
 * Why not `db:push`: pushing the rename would DROP the old-named constraint and
 * ADD the new one — which prompts the interactive "truncate?" question (fails
 * without a TTY) and briefly leaves the table with no uniqueness guard. An
 * in-place `RENAME CONSTRAINT` avoids both.
 *
 * Idempotent + race-safe — runs at startup on every boot (see server/index.ts)
 * and must be a no-op once applied:
 *  - a transaction-scoped advisory lock serialises concurrent boots (released
 *    when the DO block's implicit transaction ends);
 *  - each rename is guarded by `IF EXISTS old AND NOT EXISTS new`, so it no-ops
 *    on fresh DBs (which already have the new names, e.g. the test DB) and on
 *    every boot after the first application.
 *
 * The old `..._uni` name is Postgres's 63-char truncation of the auto-generated
 * `user_ratings_conversation_partner_id_rater_id_rated_user_id_unique`.
 *
 * SAFE TO REMOVE (this whole file + its call in server/index.ts) once every
 * data-bearing environment is confirmed renamed — after that it's a permanent
 * per-boot no-op.
 */

import { db } from '../db';
import { sql } from 'drizzle-orm';

export async function renameUserRatingsConstraints(): Promise<void> {
  // The DO block runs as a single statement (one implicit transaction on both the
  // pg and Neon drivers), so the advisory lock is held across the check+rename and
  // released when it commits. The lock key is an arbitrary app-wide-unique bigint —
  // future startup migrations must pick a DIFFERENT number (a shared key would
  // needlessly serialise them).
  await db.execute(sql`
    DO $$
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013001);

      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_ratings_ip_address_rated_user_id_unique')
         AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_ratings_ip_user_uq') THEN
        ALTER TABLE user_ratings
          RENAME CONSTRAINT "user_ratings_ip_address_rated_user_id_unique" TO "user_ratings_ip_user_uq";
      END IF;

      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_ratings_conversation_partner_id_rater_id_rated_user_id_uni')
         AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_ratings_convo_uq') THEN
        ALTER TABLE user_ratings
          RENAME CONSTRAINT "user_ratings_conversation_partner_id_rater_id_rated_user_id_uni" TO "user_ratings_convo_uq";
      END IF;
    END $$;
  `);
}

// Run migration if executed directly
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  renameUserRatingsConstraints()
    .then(() => {
      console.log('\n✓ user_ratings constraint rename completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n✗ user_ratings constraint rename failed:', error);
      process.exit(1);
    });
}
