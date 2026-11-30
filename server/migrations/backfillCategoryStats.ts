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
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  backfillCategoryStats()
    .then(() => { console.log('\n✓ category stats backfill completed'); process.exit(0); })
    .catch((error) => { console.error('\n✗ category stats backfill failed:', error); process.exit(1); });
}
