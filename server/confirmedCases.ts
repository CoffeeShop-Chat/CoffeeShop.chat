import { sql } from "drizzle-orm";
import { confirmedHistoryDays, contactLimitReason } from "@shared/moderation";

// Both callers supply subjects(user_id) with one row per requested account.
// Count decisions, never allegations. Keep the link to the review event so
// moderators can inspect the exact cases behind the number.
const recent = sql`r.reviewed_at BETWEEN (statement_timestamp() AT TIME ZONE 'UTC') - make_interval(days => ${confirmedHistoryDays})
  AND (statement_timestamp() AT TIME ZONE 'UTC')`;

export const confirmedCases = sql`
  decisions AS (
    SELECT DISTINCT ON (r.id) r.id, s.user_id, a.action, a.expires_at, r.reviewed_at, r.reviewed_by
    FROM subjects s
    JOIN user_reports r ON r.reported_user_id=s.user_id
    JOIN moderation_actions a ON a.report_id=r.id AND a.user_id=s.user_id AND a.created_by=r.reviewed_by
    WHERE r.status='reviewed' AND ${recent}
      AND a.source='admin' AND a.action IN ('warn','restrict','ban')
      AND a.reason<>${contactLimitReason}
      AND NOT EXISTS (SELECT FROM contact_review_limits l WHERE l.action_id=a.id)
      AND NOT EXISTS (
        SELECT FROM admin_action_logs l WHERE l.target_type='report' AND l.target_id=r.id
          AND l.action IN ('review_report','dismiss_report') AND l.details->>'flagAssessment'='false_positive'
      )
    ORDER BY r.id, a.created_at DESC, a.id DESC
  ), confirmed AS (
    SELECT d.id, d.user_id,
      CASE WHEN d.action='ban' AND d.expires_at IS NOT NULL THEN 'suspend' ELSE d.action END AS action
    FROM decisions d
    WHERE d.action<>'ban' OR EXISTS (
      -- A ban row can be reused. Never revive an overturned case on re-ban.
      SELECT FROM banned_users b
      WHERE b.user_id=d.user_id AND b.is_active AND b.banned_by=d.reviewed_by AND b.banned_at=d.reviewed_at
        AND NOT EXISTS (SELECT FROM ban_appeals v WHERE v.ban_id=b.id AND v.banned_at=b.banned_at
          AND v.status IN ('pending','lifted'))
    )
    UNION ALL
    (
      SELECT DISTINCT ON (r.post_id) r.id, s.user_id, 'delete_post'
      FROM subjects s
      JOIN report_evidence e ON e.sender_id=s.user_id AND e.message_type='post'
      JOIN post_reports r ON r.id=e.report_id AND r.post_id=e.message_id
      WHERE r.status='reviewed' AND ${recent}
        AND EXISTS (
          SELECT FROM admin_action_logs l WHERE l.action='delete_post' AND l.target_type='post'
            AND l.target_id=r.post_id AND l.admin_id=r.reviewed_by AND l.details->>'reportId'=r.id::text
        )
      ORDER BY r.post_id,r.reviewed_at DESC,r.id DESC
    )
  )`;
