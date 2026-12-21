import { eq, sql } from "drizzle-orm";
import { adminSessions, admins } from "@shared/schema";
import { reviewNoticeDays } from "@shared/adminPermissions";
import { db } from "./db";
import { releaseWork } from "./moderatorSuspension";

export const nextReview = sql`((statement_timestamp() AT TIME ZONE 'UTC') + interval '3 months') AT TIME ZONE 'UTC'`;
export const reviewSoon = sql`a.access_review_due_at <= statement_timestamp() + make_interval(hours => ${
  reviewNoticeDays * 24
}::integer)`;

// Only return the last matching audit timestamp per tool. Some reads are not
// audited, so missing history is a prompt for the reviewer, never a decision.
export const recentActivity = sql`coalesce((
  SELECT json_object_agg(activity.tool,activity.last_at) FROM (
    SELECT CASE
      WHEN l.action='review_report' AND l.details->>'viewedEvidence'='true' THEN 'evidence'
      WHEN l.action IN ('view_quality_review','assess_quality_review','resolve_quality_review','request_local_summary') THEN 'evidence'
      WHEN l.action IN ('claim_report','release_report','escalate_report','renew_report','review_report','dismiss_report',
        'review_post_report','dismiss_post_report','delete_post','warn_user','restrict_user','emergency_hold') THEN 'cases'
      WHEN l.action='view_moderation_timeline' THEN 'investigations'
      WHEN l.action IN ('ban_user','unban_user','suspend_user','create_ip_ban','delete_ip_ban','view_ban_appeal',
        'decide_ban_appeal','request_approval','decide_approval') THEN 'bans'
      WHEN l.action='delete_user' THEN 'deleteAccounts'
      WHEN l.action IN ('update_bug_report','update_feature_request','update_faq_entry') THEN 'support'
      WHEN l.action IN ('grant_pro','revoke_pro','update_join_policy','update_server_identity','approve_invite_request',
        'deny_invite_request','delete_invite_request') THEN 'settings'
      WHEN l.action IN ('create_trivia_question','update_trivia_question','soft_delete_trivia_question',
        'hard_delete_trivia_question','bulk_create_trivia_questions') THEN 'trivia'
    END AS tool, max(l.created_at) AT TIME ZONE 'UTC' AS last_at
    FROM admin_action_logs l WHERE l.admin_id=a.user_id
      AND l.created_at >= (statement_timestamp() AT TIME ZONE 'UTC')-interval '3 months'
    GROUP BY 1
  ) activity WHERE activity.tool IS NOT NULL
),'{}'::json)`;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function pauseReviewAccess(
  tx: Tx,
  target: { id: string; userId: string }
) {
  await tx.delete(adminSessions).where(eq(adminSessions.adminId, target.id));
  await releaseWork(tx, target.userId, true, true, true);
}

// Access checks stop authorization at the deadline. This sweep releases
// assignments once, without overwriting an independent suspension or grants.
export async function pauseOverdueReviews() {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: string; userId: string }>(sql`
      SELECT id,user_id AS "userId" FROM admins WHERE role='moderator'
        AND access_review_due_at<=statement_timestamp() AND access_review_paused_at IS NULL
        AND suspended_at IS NULL ORDER BY id FOR UPDATE SKIP LOCKED`);
    for (const target of rows) {
      await pauseReviewAccess(tx, target);
      await tx
        .update(admins)
        .set({
          accessReviewPausedAt: sql`clock_timestamp()`,
          permissionRevision: sql`gen_random_uuid()`,
        })
        .where(eq(admins.id, target.id));
    }
    return rows.length;
  });
}
