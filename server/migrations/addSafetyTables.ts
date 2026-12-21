import { sql } from "drizzle-orm";
import { db } from "../db";

// Existing databases may start a new release without running db:push first.
// A missing privacy table must never silently open a closed inbox.
export async function addSafetyTables() {
  await db.execute(sql`
    DO $$
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013010);
      CREATE INDEX IF NOT EXISTS report_evidence_post_author_idx ON report_evidence(sender_id) WHERE message_type='post';
      CREATE INDEX IF NOT EXISTS admin_action_logs_target_action_idx ON admin_action_logs(target_id,action);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS show_online_status boolean NOT NULL DEFAULT true;
      ALTER TABLE banned_users ADD COLUMN IF NOT EXISTS appeal_policy text NOT NULL DEFAULT 'legacy';
      CREATE TABLE IF NOT EXISTS ban_appeals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ban_id uuid NOT NULL REFERENCES banned_users(id) ON DELETE CASCADE,
        banned_at timestamp NOT NULL,
        statement text,
        status text NOT NULL DEFAULT 'pending',
        submitted_at timestamptz NOT NULL DEFAULT now(),
        decided_at timestamptz,
        decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT ban_appeals_once UNIQUE (ban_id,banned_at)
      );
      CREATE INDEX IF NOT EXISTS ban_appeals_queue ON ban_appeals(status,submitted_at);
      ALTER TABLE ban_appeals ADD COLUMN IF NOT EXISTS original_moderator_id uuid REFERENCES users(id) ON DELETE SET NULL;
      -- An earlier ban might have been replaced on the same row.
      UPDATE ban_appeals a SET original_moderator_id=b.banned_by FROM banned_users b
        WHERE a.original_moderator_id IS NULL AND a.ban_id=b.id AND a.banned_at=b.banned_at;
      CREATE INDEX IF NOT EXISTS ban_appeals_decided_idx ON ban_appeals(decided_at) WHERE decided_at IS NOT NULL;
      CREATE INDEX IF NOT EXISTS user_reports_reviewed_idx ON user_reports(reviewed_at) WHERE reviewed_at IS NOT NULL;
      CREATE INDEX IF NOT EXISTS post_reports_reviewed_idx ON post_reports(reviewed_at) WHERE reviewed_at IS NOT NULL;
      CREATE TABLE IF NOT EXISTS moderation_case_work (
        report_id uuid PRIMARY KEY,
        user_report_id uuid REFERENCES user_reports(id) ON DELETE CASCADE,
        post_report_id uuid REFERENCES post_reports(id) ON DELETE CASCADE,
        owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
        claim_until timestamptz,
        requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT case_work_source CHECK (
          num_nonnulls(user_report_id,post_report_id)=1 AND report_id=coalesce(user_report_id,post_report_id)
        )
      );
      CREATE TABLE IF NOT EXISTS contact_review_limits (
        report_id uuid PRIMARY KEY REFERENCES user_reports(id) ON DELETE CASCADE,
        action_id uuid NOT NULL REFERENCES moderation_actions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS contact_review_limits_action_idx ON contact_review_limits(action_id);
      CREATE TABLE IF NOT EXISTS signup_markers (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        digest text NOT NULL, expires_at timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS signup_markers_digest_idx ON signup_markers(digest);
      CREATE INDEX IF NOT EXISTS signup_markers_expiry_idx ON signup_markers(expires_at);
      CREATE TABLE IF NOT EXISTS ban_evasion_reviews (
        report_id uuid PRIMARY KEY REFERENCES user_reports(id) ON DELETE CASCADE,
        ban_id uuid NOT NULL REFERENCES banned_users(id) ON DELETE CASCADE,
        banned_at timestamp NOT NULL
      );
      CREATE TABLE IF NOT EXISTS age_checks (
        report_id uuid PRIMARY KEY REFERENCES user_reports(id) ON DELETE CASCADE,
        user_id uuid UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        state text NOT NULL DEFAULT 'requested', attempts integer NOT NULL DEFAULT 0,
        challenge uuid, session_id uuid UNIQUE, expires_at timestamptz, last_poll timestamptz
      );
      CREATE TABLE IF NOT EXISTS closed_inboxes (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS chat_dismissals (
        recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sender_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        dismissed_at timestamp NOT NULL,
        through_at timestamp NOT NULL,
        PRIMARY KEY(recipient_id, sender_id)
      );
      CREATE TABLE IF NOT EXISTS moderation_deliveries (
        key text PRIMARY KEY, claimed_at timestamp NOT NULL DEFAULT now(), sent_at timestamp
      );
      CREATE TABLE IF NOT EXISTS moderation_pilot_jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        message_id uuid UNIQUE REFERENCES messages(id) ON DELETE SET NULL,
        generation uuid NOT NULL, state text NOT NULL DEFAULT 'queued',
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS moderation_pilot_jobs_created_idx ON moderation_pilot_jobs(created_at);
      CREATE TABLE IF NOT EXISTS moderation_pilot_reviews (
        report_id uuid PRIMARY KEY REFERENCES user_reports(id) ON DELETE CASCADE,
        model text NOT NULL, version text NOT NULL, prediction text NOT NULL,
        category text, language text, escalated_by uuid REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS moderation_pilot_reviews_created_idx ON moderation_pilot_reviews(created_at);
      CREATE TABLE IF NOT EXISTS moderation_observations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_report_id uuid UNIQUE REFERENCES user_reports(id) ON DELETE CASCADE,
        post_report_id uuid UNIQUE REFERENCES post_reports(id) ON DELETE CASCADE,
        model text NOT NULL, version text NOT NULL, language text NOT NULL,
        judgment text NOT NULL, prediction text, state text NOT NULL DEFAULT 'queued',
        attempts integer NOT NULL DEFAULT 0, ready_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
        CONSTRAINT moderation_observations_one_report CHECK (num_nonnulls(user_report_id, post_report_id) = 1)
      );
      CREATE INDEX IF NOT EXISTS moderation_observations_ready_idx ON moderation_observations(state, ready_at);
      CREATE INDEX IF NOT EXISTS moderation_observations_created_idx ON moderation_observations(created_at);
    END $$
  `);
}
