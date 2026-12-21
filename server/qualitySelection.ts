import { recordExecution } from "./corrections";
import { sql } from "drizzle-orm";
import type { QualityAction } from "@shared/qualityReview";
import type { db } from "./db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// A report is assigned a random UUID on the server. Its final 32 bits are
// random even on a v4 UUID. Retry and refresh cannot change the sample.
export function qualitySample(id: string) {
  return parseInt(id.slice(-8), 16) < 0.05 * 2 ** 32;
}

// Shared with accountability. r is the closed user report and e.n is the
// retained snapshot size. A view of an earlier partial snapshot is insufficient.
export const evidenceOpened = sql`EXISTS (
  SELECT FROM admin_action_logs l WHERE l.target_type='report' AND l.target_id=r.id
  AND l.admin_id=r.reviewed_by AND l.action='review_report'
  AND l.created_at BETWEEN r.report_timestamp AND r.reviewed_at
  AND l.details @> jsonb_build_object('viewedEvidence',true,'rows',e.n)
)`;

export async function queueReportReview(
  tx: Tx,
  kind: "user" | "post",
  id: string,
  action: QualityAction,
  override = false
) {
  const user = kind === "user";
  const from = user ? sql`user_reports` : sql`post_reports`;
  const column = user ? sql`user_report_id` : sql`post_report_id`;
  const opened = user
    ? evidenceOpened
    : sql`EXISTS (
    SELECT FROM admin_action_logs l WHERE l.admin_id=r.reviewed_by
    AND l.target_type='report' AND l.action='review_post_report'
    AND l.created_at BETWEEN r.report_timestamp AND r.reviewed_at
    AND l.details @> jsonb_build_object('viewedEvidence',true,'reportIds',jsonb_build_array(r.id))
  )`;
  await tx.execute(sql`
    INSERT INTO moderation_quality_reviews (${column},original_by,original,selection)
    SELECT id,reviewed_by,${action},selection FROM (
      SELECT r.id,r.reviewed_by, CASE
        WHEN ${action === "ban_user" && override} THEN 'override'
        WHEN e.n>0 AND NOT ${opened} THEN 'evidence'
        WHEN ${qualitySample(id)} THEN 'sample'
      END AS selection
      FROM ${from} r CROSS JOIN LATERAL (
        SELECT count(*) n FROM report_evidence s WHERE s.report_id=r.id
          ${
            user
              ? sql``
              : sql`AND s.message_id=r.post_id AND s.message_type='post'`
          }
      ) e WHERE r.id=${id} AND r.status IN ('reviewed','dismissed')
    ) candidate WHERE selection IS NOT NULL
    ON CONFLICT DO NOTHING`);
}

// Lock the live version before lifting it. Only an exact original decision
// can attach evidence. A direct ban has no report and must not borrow one.
export async function queueReversal(
  tx: Tx,
  userId: string,
  adminId: string,
  appealId?: string
) {
  const {rows:[reversal]}=await tx.execute<{original_by:string}>(sql`
    WITH lifted AS (
      SELECT * FROM banned_users WHERE user_id=${userId} AND is_active
        AND (expires_at IS NULL OR expires_at > statement_timestamp() AT TIME ZONE 'UTC') FOR UPDATE
    )
    INSERT INTO moderation_quality_reviews AS q
      (user_report_id,direct_ban_id,banned_at,original_by,original,selection,reversed_by,appeal_id)
    SELECT r.id, CASE WHEN r.id IS NULL THEN b.id END, CASE WHEN r.id IS NULL THEN b.banned_at END,
      b.banned_by, CASE WHEN b.expires_at IS NULL THEN 'ban_user' ELSE 'suspend_user' END,
      'lifted',${adminId},${appealId ?? null}
    FROM lifted b LEFT JOIN LATERAL (
      SELECT u.id FROM user_reports u WHERE u.reported_user_id=b.user_id
        AND u.reviewed_by=b.banned_by AND u.reviewed_at=b.banned_at AND u.status='reviewed'
        AND EXISTS (SELECT FROM moderation_actions m WHERE m.report_id=u.id AND m.user_id=b.user_id
          AND m.action='ban' AND m.source='admin' AND m.created_by=b.banned_by)
      ORDER BY u.id LIMIT 1
    ) r ON true
    ON CONFLICT (user_report_id) DO UPDATE SET
      selection='lifted',reversed_by=excluded.reversed_by,appeal_id=excluded.appeal_id,
      -- A manual lift can itself be the approved correction. Keep the
      -- instructions until the supervisor records completion. If an already
      -- closed case reopens, retain its earlier disposition separately.
      stage=CASE WHEN q.stage='closed' THEN 'escalated' ELSE q.stage END,
      prior_resolution=CASE WHEN q.stage='closed' AND q.resolution IS NOT NULL
        THEN jsonb_build_object('resolution',q.resolution,'instruction',q.instruction,'completion',q.completion)
        ELSE q.prior_resolution END,
      resolution=CASE WHEN q.stage='approved' THEN q.resolution END,
      instruction=CASE WHEN q.stage='approved' THEN q.instruction END, completion=NULL
    RETURNING original_by`);
  if(!reversal)return;
  const correction=await recordExecution(tx, userId, adminId, "lift");
  return {issuer:reversal.original_by,correction};
}
