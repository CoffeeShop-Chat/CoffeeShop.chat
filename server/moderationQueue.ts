import {canUse} from "./permissionQueries";
import {reportConflict} from "./moderationConflicts";
import { sql } from "drizzle-orm";
import { contactCases } from "./contactReviewQueries";
import { evasionReason, repeatCaseThreshold } from "@shared/moderation";
import { confirmedCases } from "./confirmedCases";
import type { Counts, DeadlineCounts, DeadlineFilter, FlagQuality, QueueItem } from "@shared/moderation";
import { db } from "./db";

export const urgentReasons=sql`reasons ?| array['Threats of violence or harm','Inappropriate contact with minors','Suspected underage account','Child abuse or exploitation',
          'Self-harm or suicide content','Doxxing','Doxxing (sharing personal information)']
          OR (kind = 'pilot' AND reasons->>0 IN ('Priority context review','Second review requested'))
          OR (kind = 'auto' AND reasons->>0 ~ '(csae|direct_threat|^safety: )')`;

// Calculate severity from current reasons, including a new reason on an old
// case. Only the server can set context_type 'auto'. Do not copy transcripts,
// reporter details, usernames or free-form notes into this overview.
// Reuse the same deadline calculation with either all pending reports or
// just the pending reports on one account. The input CTE is named reports.
export const reportDeadlines = sql`
  prioritized AS (
    SELECT r.id, kind, opened, a.id IS NOT NULL AS claimed, a.user_id AS owner,
      (w.requested_by IS NOT NULL OR (kind='pilot' AND reasons->>0='Second review requested')) AS second_review,
      CASE
        WHEN w.requested_by IS NOT NULL THEN 'urgent'
        WHEN ${urgentReasons} THEN 'urgent'
        WHEN reasons ?| array['Bullying or harassment','Targeted harassment','Stalking or unwanted contact',
          'Location tracking or surveillance','Sharing private information without consent',
          'Revealing personal details','Hate speech or discrimination','Sexual content or solicitation',
          'Sexual content','Graphic violence or disturbing content','Scams or fraudulent activity',
          'Scams or fraudulent content','Circumventing blocks or bans']
          OR (kind = 'auto' AND reasons->>0 = ${evasionReason})
          OR (kind = 'auto' AND reasons->>0 ~ '(sexual_solicitation|harassment_slur|scam)') THEN 'high'
        ELSE 'standard'
      END AS priority
    FROM reports r
    LEFT JOIN moderation_case_work w ON w.report_id=r.id
    LEFT JOIN admins a ON a.user_id=w.owner_id AND ${canUse(sql`a`,"cases")} AND w.claim_until>now() AND NOT ${reportConflict(sql`w.owner_id`,sql`r.id`)}
  ), deadlines AS (
    SELECT *, opened + CASE WHEN priority='urgent' THEN interval '24 hours' ELSE interval '5 days' END AS due_at
    FROM prioritized
  ), timed AS (
    SELECT *, CASE
      WHEN due_at <= now() AT TIME ZONE 'UTC' THEN 'overdue'
      WHEN due_at <= (now() AT TIME ZONE 'UTC') +
        CASE WHEN priority='urgent' THEN interval '4 hours' ELSE interval '1 day' END THEN 'soon'
      ELSE 'on_track'
    END AS deadline
    FROM deadlines
  ), pending AS (
    SELECT *, (NOT claimed AND priority='urgent' AND (deadline<>'on_track' OR second_review)) AS needs_attention
    FROM timed
  )
`;

export const pendingCases = sql`
  WITH reports AS (
    SELECT id, context_type AS kind, reasons, report_timestamp AS opened
    FROM user_reports WHERE status = 'pending'
    UNION ALL
    SELECT id, 'post', reasons, report_timestamp
    FROM post_reports WHERE status = 'pending'
  ), ${reportDeadlines}
`;

const deadlineCounts = sql`
  count(*) FILTER (WHERE deadline = 'overdue')::int overdue,
  count(*) FILTER (WHERE deadline = 'soon')::int soon`;

export async function moderationDeadlines(): Promise<DeadlineCounts> {
  const result = await db.execute<DeadlineCounts>(sql`${pendingCases}
    SELECT ${deadlineCounts} FROM pending`);
  return result.rows[0];
}

export async function moderationCounts(start: Date, end: Date, adminId: string | null = null): Promise<Counts> {
  const from = start.toISOString().slice(0, -1);
  const until = end.toISOString().slice(0, -1);
  const result = await db.execute<Counts>(sql`${pendingCases},
    activity AS (
      SELECT report_timestamp, reviewed_at FROM user_reports
      UNION ALL SELECT report_timestamp, reviewed_at FROM post_reports
    )
    SELECT count(*)::int pending, count(*) FILTER (WHERE priority = 'urgent')::int urgent,
      count(*) FILTER (WHERE priority = 'high')::int high,
      count(*) FILTER (WHERE owner=${adminId})::int mine,
      count(*) FILTER (WHERE needs_attention)::int attention,
      ${deadlineCounts},
      (SELECT count(*)::int FROM activity WHERE report_timestamp >= ${from} AND report_timestamp < ${until}) opened,
      (SELECT count(*)::int FROM activity WHERE reviewed_at >= ${from} AND reviewed_at < ${until}) closed
    FROM pending`);
  return result.rows[0];
}

export async function queuePage(offset: number, oldestFirst = false, filter: DeadlineFilter = "all", adminId: string | null = null) {
  const where = filter === "all" ? sql``
    : filter === "attention" ? sql`WHERE needs_attention`
    : filter === "mine" ? sql`WHERE owner=${adminId}`
    : sql`WHERE deadline=${filter}`;
  const order = oldestFirst ? sql`opened, id` : filter !== "all" ? sql`due_at, id` : sql`
    CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
    CASE deadline WHEN 'overdue' THEN 0 WHEN 'soon' THEN 1 ELSE 2 END,
    needs_attention DESC, repeated DESC NULLS LAST, opened, id`;
  const result = await db.execute<QueueItem>(sql`${pendingCases},
    eligible AS (${contactCases}), repeated_subjects AS (
      SELECT subject FROM eligible GROUP BY subject HAVING count(DISTINCT peer) >= 2
    ), page AS (
      SELECT *, (kind <> 'post' AND id IN (SELECT id FROM eligible JOIN repeated_subjects USING (subject))) AS repeated
      FROM pending ${where}
      ORDER BY ${order} LIMIT ${oldestFirst ? 1 : 20} OFFSET ${offset}
    ), page_accounts AS (
      SELECT p.id, r.reported_user_id AS user_id FROM page p JOIN user_reports r ON p.id=r.id
      WHERE p.kind NOT IN ('post','pilot')
      UNION ALL
      SELECT p.id, COALESCE(post.user_id, (
        SELECT e.sender_id FROM report_evidence e WHERE e.report_id=r.id AND e.message_id=r.post_id
          AND e.message_type='post' LIMIT 1
      )) FROM page p JOIN post_reports r ON p.id=r.id
      LEFT JOIN posts post ON post.id=r.post_id WHERE p.kind='post'
    ), subjects AS (
      SELECT DISTINCT user_id FROM page_accounts WHERE user_id IS NOT NULL
    ), ${confirmedCases}, history AS (
      SELECT user_id, count(*)::int AS total FROM confirmed GROUP BY user_id HAVING count(*) >= ${repeatCaseThreshold}
    )
    SELECT id, kind, priority, claimed, coalesce(owner=${adminId},false) AS mine, second_review AS "secondReview", needs_attention AS "needsAttention",
      repeated, total AS "confirmedCount", to_char(opened,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS opened,
      deadline, to_char(due_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "dueAt"
    FROM page LEFT JOIN page_accounts USING (id) LEFT JOIN history USING (user_id)
    ORDER BY ${order}`);
  for (const item of result.rows) {
    if (item.confirmedCount == null) delete item.confirmedCount;
  }
  return result.rows;
}

// One explicit assessment per closed automatic case. A moderator may dismiss
// a genuine match without action. Neither that nor a private "No" is a label.
export async function flagQuality(): Promise<FlagQuality> {
  const result = await db.execute<FlagQuality>(sql`
    WITH assessed AS (
      SELECT DISTINCT ON (target_id) target_id, details->>'flagAssessment' AS label
      FROM admin_action_logs
      WHERE target_type = 'report' AND action IN ('dismiss_report','review_report')
        AND created_at >= (now() AT TIME ZONE 'UTC') - interval '30 days'
        AND details->>'flagAssessment' IN ('confirmed','false_positive')
      ORDER BY target_id, created_at DESC, id DESC
    )
    SELECT count(*) FILTER (WHERE label = 'confirmed')::int confirmed,
           count(*) FILTER (WHERE label = 'false_positive')::int AS "falsePositives",
           count(*) FILTER (WHERE label IS NULL)::int unassessed
    FROM user_reports r LEFT JOIN assessed a ON a.target_id = r.id
    WHERE r.context_type = 'auto' AND r.status IN ('reviewed','dismissed')
      AND r.reviewed_at >= (now() AT TIME ZONE 'UTC') - interval '30 days'`);
  return result.rows[0];
}
