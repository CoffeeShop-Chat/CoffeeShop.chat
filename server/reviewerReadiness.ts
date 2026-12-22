import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import type { ReviewerReadiness } from "@shared/incidentFollowUps";
import { adminActionLogs } from "@shared/schema";
import { activeSuper } from "./accessRequests";
import { independentReviewer } from "./reviewEscalation";
import { db } from "./db";
import { reviewerEmergencyContact, staffMailEnabled } from "./emailService";
import { emergencyTestHealth } from "./emergencyMailTest";
import { emergencyHistory } from "./reviewerEmergency";

// Only a pending attempt restricts the current submission. Returned tasks
// may have changed owners, so never exclude the previous submitter.
export const readinessTasks = sql`
  roster AS (
    SELECT a.id,a.user_id FROM admins a WHERE ${activeSuper(sql`a`)}
  ), work AS (
    SELECT t.id AS task_id, t.owner_id, r.id IS NOT NULL AS waiting,
      EXISTS(SELECT FROM roster a WHERE a.id=t.owner_id) AS assigned,
      ARRAY(SELECT recipient.id FROM roster recipient WHERE ${independentReviewer}) AS candidates
    FROM incident_follow_ups t
    LEFT JOIN incident_follow_up_reviews r ON r.task_id=t.id AND r.decision IS NULL
    WHERE t.high_risk AND t.completed_at IS NULL
  )`;

// Blocked submissions already have their own queue. An absent owner also
// needs attention even when there are enough reviewers to request changes.
const blocked = sql`(waiting AND cardinality(candidates)=0)`;
export const atRisk = sql`(NOT ${blocked} AND (NOT assigned OR cardinality(candidates)<2))`;

const impact = sql`impacts AS (
  SELECT a.id,a.user_id,
    (SELECT count(*)::int FROM work WHERE waiting AND candidates=ARRAY[a.id]) AS "solePending",
    (SELECT count(*)::int FROM work WHERE NOT waiting AND assigned AND candidates=ARRAY[a.id]) AS "soleUpcoming",
    (SELECT count(*)::int FROM work WHERE owner_id=a.id) AS owned
  FROM roster a
)`;

// Server operators can check one account without printing the roster or task details.
export async function reviewerImpact(email: string) {
  const { rows } = await db.execute<{
    eligible: boolean;
    remaining: number;
    solePending: number | null;
    soleUpcoming: number | null;
    owned: number | null;
  }>(sql`
    WITH ${readinessTasks}, ${impact}
    SELECT i.id IS NOT NULL AS eligible,
      (SELECT count(*)::int FROM roster WHERE id<>a.id) AS remaining,
      i."solePending",i."soleUpcoming",i.owned
    FROM admins a LEFT JOIN impacts i ON i.id=a.id WHERE a.email=${email}`);
  return rows[0];
}

export async function readReviewerReadiness(req: Request, res: Response) {
  if (Object.keys(req.query).length)
    return res
      .status(400)
      .json({ message: "Reviewer readiness does not accept filters." });
  const actor = req.admin!;
  const contact = reviewerEmergencyContact();
  try {
    const report = await db.transaction(async (tx) => {
      const {
        rows: [snapshot],
      } = await tx.execute<ReviewerReadiness>(sql`
        WITH ${readinessTasks}, ${impact}
        SELECT statement_timestamp() AS "asOf",
          ${staffMailEnabled()}::boolean AS "staffMailEnabled",
          ${contact.status}::text AS "emergencyStatus",
          ${emergencyTestHealth(contact.email)} AS "emergencyHealth",
          ${emergencyHistory} AS emergencies,
          (SELECT coalesce(json_agg(json_build_object(
            'level',e.level,'escalated',e.escalated,'startedAt',e.started_at,'occurredAt',e.occurred_at,
            'eligible',e.eligible,'sentAt',e.sent_at
          ) ORDER BY e.id DESC),'[]'::json)
          FROM (SELECT * FROM reviewer_shortage_events ORDER BY id DESC LIMIT 10) e) AS shortages,
          count(*) FILTER (WHERE waiting)::int AS pending,
          count(*) FILTER (WHERE ${blocked})::int AS blocked,
          count(*) FILTER (WHERE ${atRisk})::int AS "atRisk",
          (SELECT coalesce(json_agg(json_build_object(
            'username',u.username, 'mine',a.id=${actor.id},
            'solePending', a."solePending", 'soleUpcoming', a."soleUpcoming", 'owned', a.owned
          ) ORDER BY lower(u.username),a.id),'[]'::json)
          FROM impacts a JOIN users u ON u.id=a.user_id) AS reviewers
        FROM work`);
      await tx.insert(adminActionLogs).values({
        adminId: actor.userId,
        targetType: "admin",
        targetId: actor.userId,
        action: "view_reviewer_readiness",
        details: {
          eligible: snapshot.reviewers.length,
          atRisk: snapshot.atRisk,
          blocked: snapshot.blocked,
          pending: snapshot.pending,
        },
      });
      return snapshot;
    });
    res.set("Cache-Control", "no-store").json(report);
  } catch {
    res.status(503).json({ message: "Unable to check reviewer readiness." });
  }
}
