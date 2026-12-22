import {canUse} from "./permissionQueries";
import {urgentReasons} from "./moderationQueue";
import {reportConflict} from "./moderationConflicts";
import { eq, sql } from "drizzle-orm";
import { adminActionLogs, moderationCaseWork } from "@shared/schema";
import type {
  CaseActivity,
  CaseWork,
  CaseWorkAction,
} from "@shared/moderation";
import { db } from "./db";
import { withGuidance } from "./enforcementGuidance";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Kind = "user" | "post";
const source = (kind: Kind) =>
  kind === "user" ? sql`user_reports` : sql`post_reports`;

// A claim is valid only while its owner still has an admin account.
// All writers lock the report first. Read the lease in a separate statement
// after acquiring that lock, so a waiting reviewer sees the latest commit.
async function readWork(
  ids: string[],
  adminId: string,
  connection: Tx | typeof db = db
) {
  if (!ids.length) return new Map<string, CaseWork>();
  const { rows } = await connection.execute<CaseWork & { id: string }>(sql`
    WITH selected AS (SELECT unnest(ARRAY[${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`,`
    )}]) AS id)
    SELECT s.id, ${reportConflict(adminId,sql`s.id`)} AS conflict, u.username AS owner, coalesce(a.user_id=${adminId},false) AS mine,
      EXISTS(SELECT FROM (SELECT context_type AS kind,reasons FROM user_reports
        WHERE id=s.id AND status='pending' AND reporter_id<>${adminId} AND reported_user_id<>${adminId}
        AND NOT EXISTS(SELECT FROM admins staff WHERE staff.user_id=reported_user_id)
        AND NOT EXISTS(SELECT FROM banned_users b WHERE b.user_id=reported_user_id AND b.is_active
          AND (b.expires_at IS NULL OR b.expires_at>clock_timestamp() AT TIME ZONE 'UTC'))
        AND NOT EXISTS(SELECT FROM moderation_approvals h WHERE h.kind='emergency' AND
          (h.report_id=s.id OR (h.targets[1]=reported_user_id AND h.created_at>clock_timestamp()-interval '24 hours')))
        ) er WHERE ${urgentReasons}) AS "emergencyEligible",
      CASE WHEN a.id IS NOT NULL THEN to_char(w.claim_until AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS until,
      coalesce(w.requested_by,p.escalated_by) IS NOT NULL AS "secondReview",
      coalesce(coalesce(w.requested_by,p.escalated_by)=${adminId},false) AS "requestedByMe",
      EXISTS(SELECT FROM admins candidate WHERE candidate.user_id<>${adminId} AND ${canUse(sql`candidate`,"cases")} AND NOT ${reportConflict(sql`candidate.user_id`,sql`s.id`)}) AS "canEscalate"
    FROM selected s
    LEFT JOIN moderation_case_work w ON w.report_id=s.id
    LEFT JOIN moderation_pilot_reviews p ON p.report_id=s.id
    LEFT JOIN admins a ON a.user_id=w.owner_id AND ${canUse(sql`a`,"cases")} AND w.claim_until>clock_timestamp() AND NOT ${reportConflict(sql`w.owner_id`,sql`s.id`)}
    LEFT JOIN users u ON u.id=a.user_id`);
  return new Map(rows.map(({ id, ...work }) => [id, work]));
}

export async function withCaseWork<T extends { id: string; status?: string }>(
  reports: T[],
  adminId: string
) {
  const work = await readWork(
    reports.filter((r) => !r.status || r.status === "pending").map((r) => r.id),
    adminId
  );
  return reports.map((r) => ({ ...r, work: work.get(r.id) }));
}

export async function pendingWork(kind: Kind, ids: string[], adminId: string) {
  const filter = sql`status='pending' AND id IN (${sql.join(
    ids.map((id) => sql`${id}`),
    sql`,`
  )})`;
  if (kind === "user") {
    const { rows } = await db.execute<{
      id: string;
      status: string;
      reasons: string[];
      contextType: string;
      reportedUserId: string;
    }>(sql`
      SELECT id, status, reasons, context_type AS "contextType", reported_user_id AS "reportedUserId"
      FROM user_reports WHERE ${filter}`);
    const refreshed = await withGuidance(rows);
    return withCaseWork(
      refreshed.map(({ id, guidance }) => ({ id, guidance })),
      adminId
    );
  }
  const { rows } = await db.execute<{ id: string }>(
    sql`SELECT id FROM post_reports WHERE ${filter}`
  );
  return withCaseWork(rows, adminId);
}

export async function mayDecide(tx: Tx, id: string, adminId: string) {
  const work = (await readWork([id], adminId, tx)).get(id.toLowerCase());
  return !!work && !work.conflict && !work.requestedByMe && (work.owner === null || work.mine);
}

export async function clearWork(tx: Tx, id: string) {
  await tx
    .delete(moderationCaseWork)
    .where(eq(moderationCaseWork.reportId, id));
}

export async function changeWork(
  kind: Kind,
  id: string,
  adminId: string,
  action: CaseWorkAction
) {
  return db.transaction(async (tx) => {
    const {
      rows: [report],
    } = await tx.execute<{ pilot: boolean }>(sql`
      SELECT ${
        kind === "user" ? sql`context_type='pilot'` : sql`false`
      } AS pilot
      FROM ${source(kind)} WHERE id=${id} AND status='pending' FOR UPDATE`);
    if (!report) return { error: "Case no longer pending." } as const;
    const work = (await readWork([id], adminId, tx)).get(id.toLowerCase())!;
    if (work.conflict && action !== "escalate") return {error:"A different moderator must handle this case."} as const;
    if (work.requestedByMe)
      return { error: "Another moderator must complete this review." } as const;
    if (work.owner !== null && !work.mine)
      return { error: "Another moderator has claimed this case." } as const;
    if ((action === "renew" || action === "release") && !work.mine)
      return { error: "Your claim is no longer active." } as const;
    if (action === "claim" && work.mine)
      return { error: "Already claimed. Renew to extend your time." } as const;
    if (
      action === "escalate" &&
      ((report.pilot && !work.conflict) || work.secondReview || !work.canEscalate)
    )
      return {
        error:
          "Second review is unavailable. Check reviewer availability and case status.",
      } as const;
    const take = action === "claim" || action === "renew";
    const change = {
      ownerId: take ? adminId : null,
      claimUntil: take ? sql`clock_timestamp()+interval '30 minutes'` : null,
      ...(action === "escalate" && { requestedBy: adminId }),
    };
    await tx
      .insert(moderationCaseWork)
      .values({
        reportId: id,
        ...(kind === "user" ? { userReportId: id } : { postReportId: id }),
        ...change,
      })
      .onConflictDoUpdate({ target: moderationCaseWork.reportId, set: change });
    const updated = (await readWork([id], adminId, tx)).get(id.toLowerCase())!;
    await tx.insert(adminActionLogs).values({
      adminId,
      action: action + "_report",
      targetType: "report",
      targetId: id,
      details: { kind, until: updated.until },
    });
    return { work: updated } as const;
  });
}

// Return only fixed labels and staff display names. Do not return the audit
// payload, which can include evidence metadata, private notes or IP hashes.
export async function caseActivity(kind: Kind, id: string) {
  const { rows } = await db.execute<CaseActivity>(sql`
    SELECT u.username AS actor, to_char(l.created_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at,
      CASE l.action
        WHEN 'claim_report' THEN 'Claimed case'
        WHEN 'renew_report' THEN 'Renewed claim'
        WHEN 'release_report' THEN 'Released case'
        WHEN 'escalate_report' THEN 'Requested second review'
        WHEN 'request_age_check' THEN 'Requested age review'
        WHEN 'dismiss_report' THEN 'Dismissed report'
        WHEN 'dismiss_post_report' THEN 'Dismissed report'
        WHEN 'restrict_user' THEN 'Applied restriction'
        WHEN 'suspend_user' THEN 'Suspended account for 7 days'
        WHEN 'review_report' THEN CASE
          WHEN l.details->'guidance'->>'overridden'='true' THEN 'Overrode guidance'
          WHEN l.details->>'viewedEvidence'='true' THEN 'Viewed evidence'
          ELSE 'Completed review' END
        WHEN 'warn_user' THEN 'Issued warning'
        WHEN 'ban_user' THEN 'Banned account'
        WHEN 'delete_post' THEN 'Deleted post'
        ELSE CASE WHEN l.details->>'viewedEvidence'='true' THEN 'Viewed evidence' ELSE 'Completed review' END
      END AS event
    FROM admin_action_logs l JOIN users u ON u.id=l.admin_id
    WHERE EXISTS(SELECT FROM ${source(kind)} WHERE id=${id})
      AND ((l.target_type='report' AND l.target_id=${id} AND l.action IN
        ('claim_report','renew_report','release_report','escalate_report','request_age_check',
         'dismiss_report','dismiss_post_report','review_report','review_post_report'))
      OR (l.action IN ('restrict_user','warn_user','suspend_user','ban_user','delete_post') AND l.details->>'reportId'=${id}::text)
      OR (l.action IN ('review_post_report','restrict_user') AND l.details->'reportIds' ? ${id}::text))
    ORDER BY l.created_at DESC,l.id DESC LIMIT 50`);
  return rows;
}
