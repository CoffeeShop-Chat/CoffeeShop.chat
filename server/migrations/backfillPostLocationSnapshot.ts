/**
 * One-shot migration for the post-location snapshot model (spec:
 * docs/superpowers/specs/2026-07-15-post-location-snapshot-design.md).
 *
 * 1. Self-heals the schema pieces on deployed DBs (ADD COLUMN IF NOT EXISTS /
 *    CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS) — fresh/test DBs
 *    already have them via db:push.
 * 2. Null Island cleanup: the old web location toggle wrote (0,0) for "off";
 *    those accounts meant "no location", so exact-(0,0) coords are nulled on
 *    users and posts. Runs BEFORE the backfill so those users' posts backfill
 *    as location-less → global feed.
 * 3. Backfill: stamps each existing post with its author's CURRENT city/country
 *    (best available approximation of "where it was posted").
 *
 * UNLIKE the other startup migrations this is NOT naturally idempotent — a
 * re-run after an author changes city would wrongly re-stamp their old posts.
 * It is gated by the app_migrations marker table and runs exactly once.
 * Advisory lock key 8472013005 (0001-0004 are taken by earlier migrations).
 */

import { db } from '../db';
import { sql } from 'drizzle-orm';

export async function backfillPostLocationSnapshot(): Promise<void> {
  // Schema self-heal — safe every boot, prompt-free, no-ops when present.
  await db.execute(sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS city varchar`);
  await db.execute(sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS country varchar`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS posts_city_country_idx ON posts (country, city)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS app_migrations (
      name varchar PRIMARY KEY,
      applied_at timestamp NOT NULL DEFAULT now()
    )
  `);

  // One-shot body: marker-guarded, serialised by a transaction-scoped advisory
  // lock (single DO block = single implicit transaction on both drivers).
  await db.execute(sql`
    DO $$
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013005);

      IF EXISTS (SELECT 1 FROM app_migrations WHERE name = 'post_location_snapshot_backfill') THEN
        RETURN;
      END IF;

      -- Null Island cleanup FIRST (see header).
      UPDATE users SET latitude = NULL, longitude = NULL
        WHERE latitude = 0 AND longitude = 0;
      UPDATE posts SET latitude = NULL, longitude = NULL
        WHERE latitude = 0 AND longitude = 0;

      -- Snapshot backfill from the author's current locale.
      UPDATE posts SET city = u.city, country = u.country
        FROM users u
        WHERE posts.user_id = u.id AND u.city IS NOT NULL;

      INSERT INTO app_migrations (name) VALUES ('post_location_snapshot_backfill');
    END $$;
  `);
}

// Run migration if executed directly
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  backfillPostLocationSnapshot()
    .then(() => {
      console.log('\n✓ post location snapshot backfill completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n✗ post location snapshot backfill failed:', error);
      process.exit(1);
    });
}
