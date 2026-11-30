/**
 * Migration: add the text-moderation "human loop" schema (PR #68) —
 * `user_reports.context_type`, the `report_evidence` snapshot table, and the
 * `moderation_actions` ladder table (see shared/schema.ts).
 *
 * Why not `db:push`: on a populated DB, adding the NOT NULL `context_type`
 * column and the new tables makes drizzle-kit emit interactive prompts (the
 * "truncate?" question) that fail without a TTY, and it re-emits constraints on
 * every run. Applying the equivalent `IF NOT EXISTS` DDL directly is
 * non-interactive and idempotent.
 *
 * CRITICAL — FK/cascade semantics (the three review Criticals for this feature):
 *  - report_evidence carries NO foreign keys: evidence must survive report,
 *    message, AND account deletion (legal-obligation retention; purged 90 days
 *    after terminal status / capture).
 *  - moderation_actions.report_id + created_by are ON DELETE SET NULL: the
 *    history/strike row must survive report deletion and admin-account GDPR
 *    erasure. Only user_id cascades.
 *
 * Idempotent + race-safe — runs at startup on every boot (see server/index.ts)
 * and must be a no-op once applied: a transaction-scoped advisory lock (a key
 * DISTINCT from every other startup migration) serialises concurrent boots, and
 * every statement is `IF NOT EXISTS`-guarded so it no-ops on fresh DBs (which
 * db:push already provisioned, e.g. the test DB) and on every boot after the
 * first application.
 *
 * SAFE TO REMOVE (this whole file + its call in server/index.ts) once every
 * data-bearing environment is confirmed migrated — after that it's a permanent
 * per-boot no-op.
 */

import { db } from '../db';
import { sql } from 'drizzle-orm';

export async function addModerationSchema(): Promise<void> {
  // Single DO block → one implicit transaction on both the pg and Neon drivers,
  // so the advisory lock is held across the whole apply and released on commit.
  // Lock key is app-wide-unique; MUST differ from other startup migrations.
  await db.execute(sql`
    DO $$
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013002);

      -- 1. user_reports.context_type ('profile' | 'conversation')
      ALTER TABLE user_reports
        ADD COLUMN IF NOT EXISTS context_type varchar(20) NOT NULL DEFAULT 'profile';

      -- 2. report_evidence — deliberately NO foreign keys (survives erasure)
      CREATE TABLE IF NOT EXISTS report_evidence (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        report_id          uuid NOT NULL,
        message_id         uuid NOT NULL,
        sender_id          uuid NOT NULL,
        content            text NOT NULL,
        message_type       varchar(10) NOT NULL,
        message_created_at timestamp NOT NULL,
        captured_at        timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS report_evidence_report_idx
        ON report_evidence (report_id);

      -- 3. moderation_actions — report_id/created_by ON DELETE SET NULL,
      --    user_id ON DELETE CASCADE
      CREATE TABLE IF NOT EXISTS moderation_actions (
        id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action     varchar(20) NOT NULL,
        reason     text NOT NULL,
        source     varchar(10) NOT NULL DEFAULT 'admin',
        report_id  uuid REFERENCES user_reports(id) ON DELETE SET NULL,
        expires_at timestamp,
        created_by uuid REFERENCES users(id) ON DELETE SET NULL,
        created_at timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS moderation_actions_user_idx
        ON moderation_actions (user_id);
      CREATE INDEX IF NOT EXISTS moderation_actions_created_at_idx
        ON moderation_actions (created_at);
    END $$;
  `);
}

// Run migration if executed directly
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  addModerationSchema()
    .then(() => {
      console.log('\n✓ moderation schema migration completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n✗ moderation schema migration failed:', error);
      process.exit(1);
    });
}
