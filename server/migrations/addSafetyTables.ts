import { sql } from "drizzle-orm";
import { db } from "../db";
import { reviewCoverageMigration } from "./reviewCoverage";

// Existing databases may start a new release without running db:push first.
// A missing privacy table must never silently open a closed inbox.
export async function addSafetyTables() {
  await db.execute(sql`
    DO $$
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013010);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS show_online_status boolean NOT NULL DEFAULT true;
      ALTER TABLE admins ADD COLUMN IF NOT EXISTS permissions text[];
      ALTER TABLE admins ADD COLUMN IF NOT EXISTS permission_revision uuid;
      ALTER TABLE admins ADD COLUMN IF NOT EXISTS suspended_at timestamptz;
      ALTER TABLE admins ADD COLUMN IF NOT EXISTS last_panel_activity_at timestamptz;
      ALTER TABLE admins ADD COLUMN IF NOT EXISTS inactivity_protected_until timestamptz;
      CREATE TABLE IF NOT EXISTS admin_lockdown_incidents (
        id uuid PRIMARY KEY, started_at timestamptz NOT NULL,
        started_by uuid REFERENCES users(id) ON DELETE SET NULL,
        until timestamptz NOT NULL, ended_at timestamptz,
        ended_by uuid REFERENCES users(id) ON DELETE SET NULL,
        extensions integer NOT NULL DEFAULT 0, moderators integer NOT NULL,
        sessions integer NOT NULL, pending integer NOT NULL, blocked jsonb NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS admin_lockdown_started_idx ON admin_lockdown_incidents(started_at,id);
      ALTER TABLE admin_lockdown_incidents ADD COLUMN IF NOT EXISTS recent_blocks timestamptz[] NOT NULL DEFAULT '{}';
      ALTER TABLE admin_lockdown_incidents ADD COLUMN IF NOT EXISTS last_spike_at timestamptz;
      CREATE TABLE IF NOT EXISTS incident_follow_ups (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        incident_id uuid NOT NULL REFERENCES admin_lockdown_incidents(id) ON DELETE CASCADE,
        action text NOT NULL, owner_id uuid REFERENCES admins(id) ON DELETE SET NULL,
        due_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
        created_by uuid REFERENCES users(id) ON DELETE SET NULL,
        revision uuid NOT NULL DEFAULT gen_random_uuid(),
        completed_at timestamptz, completed_by uuid REFERENCES users(id) ON DELETE SET NULL, outcome text
      );
      ALTER TABLE incident_follow_ups ADD COLUMN IF NOT EXISTS high_risk boolean NOT NULL DEFAULT false;
      CREATE TABLE IF NOT EXISTS incident_follow_up_reviews (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        task_id uuid NOT NULL REFERENCES incident_follow_ups(id) ON DELETE CASCADE,
        submitted_by uuid REFERENCES users(id) ON DELETE SET NULL,
        submitted_at timestamptz NOT NULL DEFAULT now(), outcome text NOT NULL,
        decision text, reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at timestamptz, note text,
        CONSTRAINT incident_follow_up_independent CHECK (submitted_by <> reviewed_by),
        CONSTRAINT incident_follow_up_decision CHECK (decision IN ('approve','changes'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS incident_follow_up_pending_idx ON incident_follow_up_reviews(task_id)
        WHERE decision IS NULL;
      CREATE INDEX IF NOT EXISTS incident_follow_up_history_idx ON incident_follow_up_reviews(task_id,submitted_at);
      CREATE TABLE IF NOT EXISTS reviewer_emergency_tests (
        id uuid PRIMARY KEY, recipient_hash text NOT NULL,
        started_at timestamptz NOT NULL DEFAULT statement_timestamp(), finished_at timestamptz,
        outcome text NOT NULL DEFAULT 'unconfirmed',
        CONSTRAINT emergency_test_result CHECK (outcome IN ('unconfirmed','accepted','failed'))
      );
      ALTER TABLE reviewer_emergency_tests
        ADD COLUMN IF NOT EXISTS receipt_hash text,
        ADD COLUMN IF NOT EXISTS receipt_expires_at timestamptz,
        ADD COLUMN IF NOT EXISTS receipt_attempts integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
        ADD COLUMN IF NOT EXISTS confirmed_by uuid REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS emergency_test_time_idx ON reviewer_emergency_tests(started_at,id);
      CREATE TABLE IF NOT EXISTS reviewer_emergencies (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), started_at timestamptz NOT NULL DEFAULT now(),
        restored_at timestamptz
      );
      CREATE UNIQUE INDEX IF NOT EXISTS reviewer_emergency_open_idx ON reviewer_emergencies ((true)) WHERE restored_at IS NULL;
      CREATE INDEX IF NOT EXISTS reviewer_emergency_start_idx ON reviewer_emergencies(started_at,id);
      CREATE TABLE IF NOT EXISTS reviewer_emergency_mail (
        emergency_id uuid NOT NULL REFERENCES reviewer_emergencies(id) ON DELETE CASCADE,
        stage text NOT NULL, recipient_hash text NOT NULL, claimed_at timestamptz NOT NULL DEFAULT now(),
        sent_at timestamptz, failures integer NOT NULL DEFAULT 0, last_failed_at timestamptz,
        PRIMARY KEY(emergency_id,stage,recipient_hash),
        CONSTRAINT reviewer_emergency_stage CHECK (stage IN ('alert','reminder','recovery'))
      );
      CREATE TABLE IF NOT EXISTS reviewer_shortage_events (
        id serial PRIMARY KEY, episode uuid NOT NULL, started_at timestamptz NOT NULL,
        occurred_at timestamptz NOT NULL DEFAULT now(), level text NOT NULL,
        escalated boolean NOT NULL, eligible integer NOT NULL,
        sent_at timestamptz[] NOT NULL DEFAULT '{}'::timestamptz[],
        CONSTRAINT reviewer_shortage_level CHECK (level IN ('warning','critical','recovered'))
      );
      ${reviewCoverageMigration}
      CREATE INDEX IF NOT EXISTS incident_follow_ups_incident_idx ON incident_follow_ups(incident_id);
      CREATE INDEX IF NOT EXISTS incident_follow_ups_due_idx ON incident_follow_ups(due_at,id) WHERE completed_at IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS incident_follow_ups_action_idx ON incident_follow_ups(incident_id,lower(action))
        WHERE completed_at IS NULL;
      CREATE TABLE IF NOT EXISTS admin_lockdown_alerts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        incident_id uuid NOT NULL REFERENCES admin_lockdown_incidents(id) ON DELETE CASCADE,
        kind text NOT NULL, occurred_at timestamptz NOT NULL, deadline timestamptz
      );
      ALTER TABLE admin_lockdown_alerts ADD COLUMN IF NOT EXISTS ack_due_at timestamptz;
      ALTER TABLE admin_lockdown_alerts ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz;
      ALTER TABLE admin_lockdown_alerts ADD COLUMN IF NOT EXISTS acknowledged_by uuid REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS admin_lockdown_pending_idx ON admin_lockdown_alerts(ack_due_at,id)
        WHERE ack_due_at IS NOT NULL AND acknowledged_at IS NULL;
      CREATE INDEX IF NOT EXISTS admin_lockdown_alert_time_idx ON admin_lockdown_alerts(occurred_at,id);
      CREATE UNIQUE INDEX IF NOT EXISTS admin_lockdown_expiry_idx ON admin_lockdown_alerts(incident_id) WHERE kind='expired';
      -- An incident may already be active when notifications are installed.
      INSERT INTO admin_lockdown_alerts(incident_id,kind,occurred_at)
        SELECT id,'expired',until FROM admin_lockdown_incidents
        WHERE ended_at IS NULL AND until>statement_timestamp() ON CONFLICT DO NOTHING;
      CREATE TABLE IF NOT EXISTS moderator_access_requests (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id uuid NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        requested_by uuid REFERENCES admins(id) ON DELETE SET NULL,
        revision uuid, previous text[] NOT NULL, permissions text[] NOT NULL,
        hours integer, grant_until timestamptz, reason text NOT NULL,
        requested_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
        decision text, decided_by uuid REFERENCES admins(id) ON DELETE SET NULL,
        decided_at timestamptz, decision_reason text
      );
      ALTER TABLE moderator_access_requests ADD COLUMN IF NOT EXISTS rejection_read_at timestamptz;
      CREATE INDEX IF NOT EXISTS moderator_access_unread_idx ON moderator_access_requests(requested_by,decided_at)
        WHERE decision='rejected' AND rejection_read_at IS NULL;
      CREATE INDEX IF NOT EXISTS moderator_access_pending_idx ON moderator_access_requests(admin_id,expires_at)
        WHERE decision IS NULL;
      CREATE INDEX IF NOT EXISTS moderator_access_queue_idx ON moderator_access_requests(requested_at);
      CREATE TABLE IF NOT EXISTS moderator_temporary_grants (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id uuid NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        permission text NOT NULL, granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
        granted_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
        ended_at timestamptz, end_reason text
      );
      CREATE UNIQUE INDEX IF NOT EXISTS moderator_temporary_open_idx
        ON moderator_temporary_grants(admin_id,permission) WHERE ended_at IS NULL;
      CREATE INDEX IF NOT EXISTS moderator_temporary_due_idx
        ON moderator_temporary_grants(expires_at) WHERE ended_at IS NULL;
      CREATE TABLE IF NOT EXISTS moderator_inactivity_suspensions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id uuid NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        suspended_at timestamptz NOT NULL, deadline timestamptz NOT NULL, sessions_ended integer NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS moderator_inactivity_event_idx
        ON moderator_inactivity_suspensions(admin_id, suspended_at);
      CREATE TABLE IF NOT EXISTS app_migrations (
        name varchar PRIMARY KEY, applied_at timestamp NOT NULL DEFAULT now()
      );
      -- Allow an initial warning period even for accounts already past the cutoff.
      -- Use a migration marker because db:push may already have added the columns.
      IF NOT EXISTS (SELECT FROM app_migrations WHERE name='moderator_inactivity_grace') THEN
        UPDATE admins SET created_at=now() AT TIME ZONE 'UTC' WHERE created_at IS NULL AND role='moderator';
        UPDATE admins SET inactivity_protected_until=greatest(inactivity_protected_until, now()+interval '168 hours')
          WHERE role='moderator' AND suspended_at IS NULL;
        INSERT INTO app_migrations (name) VALUES ('moderator_inactivity_grace');
      END IF;
      ALTER TABLE admins ADD COLUMN IF NOT EXISTS access_review_due_at timestamptz NOT NULL
        DEFAULT (((now() AT TIME ZONE 'UTC') + interval '3 months') AT TIME ZONE 'UTC');
      ALTER TABLE admins ADD COLUMN IF NOT EXISTS access_review_paused_at timestamptz;
      IF NOT EXISTS (SELECT FROM app_migrations WHERE name='quarterly_moderator_reviews') THEN
        UPDATE admins SET access_review_due_at=now()+interval '336 hours' WHERE role='moderator';
        INSERT INTO app_migrations (name) VALUES ('quarterly_moderator_reviews');
      END IF;
      ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS device text;
      ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
      ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS last_interaction_at timestamptz;
      CREATE TABLE IF NOT EXISTS admin_sign_in_alerts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id uuid NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        session_id uuid NOT NULL UNIQUE,device text,backup boolean NOT NULL,
        signed_in_at timestamptz NOT NULL DEFAULT now(),browser_hash text,
        outcome text,reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,reviewed_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS admin_sign_in_browser_idx ON admin_sign_in_alerts(admin_id,browser_hash);
      CREATE INDEX IF NOT EXISTS admin_sign_in_review_idx ON admin_sign_in_alerts(outcome,signed_in_at);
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
      CREATE TABLE IF NOT EXISTS moderation_approvals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text NOT NULL,
        requested_by uuid REFERENCES users(id) ON DELETE SET NULL,targets uuid[] NOT NULL,
        report_id uuid REFERENCES user_reports(id) ON DELETE SET NULL,
        penalty_version timestamp,reason text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL,
        status text NOT NULL DEFAULT 'pending',reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at timestamptz,note text,
        CHECK(cardinality(targets) BETWEEN 1 AND 200),
        CHECK(reviewed_by IS DISTINCT FROM requested_by OR reviewed_by IS NULL)
      );
      CREATE INDEX IF NOT EXISTS approvals_queue_idx ON moderation_approvals(status,created_at);
      CREATE UNIQUE INDEX IF NOT EXISTS emergency_once ON moderation_approvals(report_id) WHERE kind='emergency';
      CREATE INDEX IF NOT EXISTS emergency_active_idx ON moderation_approvals((targets[1]),expires_at) WHERE kind='emergency';
      CREATE TABLE IF NOT EXISTS staff_alerts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        moderator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rule text NOT NULL,scope text NOT NULL,hits integer NOT NULL,total integer,
        threshold text NOT NULL,events jsonb NOT NULL,revision uuid NOT NULL DEFAULT gen_random_uuid(),
        opened_at timestamptz NOT NULL DEFAULT now(),last_at timestamptz NOT NULL,
        closed_at timestamptz,reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
        outcome text,note text
      );
      CREATE UNIQUE INDEX IF NOT EXISTS staff_alerts_active ON staff_alerts(moderator_id,rule,scope) WHERE closed_at IS NULL;
      CREATE INDEX IF NOT EXISTS staff_alerts_history ON staff_alerts(moderator_id,rule,scope,closed_at);
      CREATE TABLE IF NOT EXISTS moderation_quality_reviews (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_report_id uuid UNIQUE REFERENCES user_reports(id) ON DELETE CASCADE,
        post_report_id uuid UNIQUE REFERENCES post_reports(id) ON DELETE CASCADE,
        direct_ban_id uuid REFERENCES banned_users(id) ON DELETE CASCADE,
        banned_at timestamp,
        original_by uuid REFERENCES users(id) ON DELETE SET NULL,
        original text NOT NULL, selection text NOT NULL,
        reversed_by uuid REFERENCES users(id) ON DELETE SET NULL,
        appeal_id uuid REFERENCES ban_appeals(id) ON DELETE SET NULL,
        queued_at timestamptz NOT NULL DEFAULT now(),
        stage text NOT NULL DEFAULT 'pending',
        assessed_by uuid REFERENCES users(id) ON DELETE SET NULL,
        assessment text, rationale text, resolution text, instruction text, completion text,
        CONSTRAINT quality_direct_version UNIQUE(direct_ban_id,banned_at),
        CONSTRAINT quality_source CHECK (num_nonnulls(user_report_id,post_report_id,direct_ban_id)=1
          AND (direct_ban_id IS NULL)=(banned_at IS NULL))
      );
      ALTER TABLE moderation_quality_reviews ADD COLUMN IF NOT EXISTS prior_resolution jsonb;
      CREATE INDEX IF NOT EXISTS quality_stage_idx ON moderation_quality_reviews(stage,queued_at,id);
      CREATE TABLE IF NOT EXISTS moderation_corrections (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        review_id uuid NOT NULL REFERENCES moderation_quality_reviews(id) ON DELETE CASCADE,
        kind text, target_id uuid,
        owner_id uuid REFERENCES admins(user_id) ON DELETE SET NULL,
        approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
        approved_at timestamptz NOT NULL DEFAULT now(),
        revision uuid NOT NULL DEFAULT gen_random_uuid(),
        executed_by uuid REFERENCES users(id) ON DELETE SET NULL, executed_at timestamptz,
        penalty_version timestamp, addendum text,
        verified_by uuid REFERENCES users(id) ON DELETE SET NULL, verified_at timestamptz,
        withdrawn_at timestamptz
      );
      ALTER TABLE moderation_corrections ADD COLUMN IF NOT EXISTS changes jsonb NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE moderation_corrections ADD COLUMN IF NOT EXISTS penalty_expiry timestamp;
      CREATE UNIQUE INDEX IF NOT EXISTS correction_open_review ON moderation_corrections(review_id)
        WHERE verified_at IS NULL AND withdrawn_at IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS correction_open_target ON moderation_corrections(target_id)
        WHERE verified_at IS NULL AND withdrawn_at IS NULL AND kind <> 'addendum';
      CREATE INDEX IF NOT EXISTS correction_deadline ON moderation_corrections(approved_at)
        WHERE verified_at IS NULL AND withdrawn_at IS NULL;
      -- Older instructions were free text. Preserve their clock but never
      -- infer an enforcement action from a note.
      INSERT INTO moderation_corrections (review_id,approved_by,approved_at)
      SELECT q.id,l.admin_id,coalesce(l.created_at AT TIME ZONE 'UTC',q.queued_at)
      FROM moderation_quality_reviews q LEFT JOIN LATERAL (
        SELECT admin_id,created_at FROM admin_action_logs
        WHERE target_type='quality_review' AND target_id=q.id AND action='resolve_quality_review'
          AND details->>'resolution'='approve' ORDER BY created_at DESC LIMIT 1
      ) l ON true WHERE q.stage='approved' ON CONFLICT DO NOTHING;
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
