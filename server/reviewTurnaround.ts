import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  longReviewHours,
  reviewTrendWeeks,
  trendLimits,
  turnaroundPeriods,
  type ReviewQueue,
  type ReviewTurnaround,
} from "@shared/incidentFollowUps";
import { adminActionLogs } from "@shared/schema";
import { db } from "./db";
import type { AccessActor } from "./accessRequests";
import { escalatedFor, withoutReviewer } from "./reviewEscalation";
import { coverageJoin, coverageTotals } from "./reviewCoverage";
import { reviewTrends } from "./reviewTrends";
import { readinessTasks, atRisk } from "./reviewerReadiness";

export const reviewDays = z.enum(turnaroundPeriods).default("30");
const query = z.object({ days: reviewDays }).strict();
const threshold = longReviewHours * 3600;
// The earliest displayed week still needs the preceding weeks for the
// longest configurable run of coverage gaps.
const impactWeeks = reviewTrendWeeks + trendLimits.coverageWeeks[1] - 1;

// Each submission starts its own clock. Pending reviews have no lookback limit.
const pending = sql`
  SELECT r.id, r.submitted_at, r.reviewed_at, r.task_id, t.due_at <= statement_timestamp() AS overdue,
    greatest(0,extract(epoch FROM statement_timestamp()-r.submitted_at)) AS seconds
  FROM incident_follow_up_reviews r JOIN incident_follow_ups t ON t.id=r.task_id
  WHERE t.high_risk AND t.completed_at IS NULL AND r.decision IS NULL`;

const decisions = (days: number) => sql`
  SELECT r.id, r.submitted_at, r.reviewed_at, r.task_id, r.decision,
    greatest(0,extract(epoch FROM r.reviewed_at-r.submitted_at)) AS seconds
  FROM incident_follow_up_reviews r JOIN incident_follow_ups t ON t.id=r.task_id
  WHERE t.high_risk AND r.decision IS NOT NULL
    AND r.reviewed_at > statement_timestamp() - ${days * 24} * interval '1 hour'
    AND r.reviewed_at <= statement_timestamp()`;

const repeated = sql`
  SELECT task_id, count(*)::int AS requests FROM decided
  WHERE decision='changes' GROUP BY task_id HAVING count(*) >= 2`;
const slowApproval = sql`decision='approve' AND seconds >= ${threshold}`;

// Reuse the same cohorts for the summary and the paginated task list.
export function reviewQueueRows(
  queue: ReviewQueue,
  days: number,
  actor: AccessActor
) {
  if (queue === "atRisk")
    return sql`WITH ${readinessTasks}
      SELECT task_id, cardinality(candidates) AS "eligibleReviewers"
      FROM work WHERE ${atRisk}`;
  if (queue === "pending" || queue === "escalated" || queue === "uncovered") {
    const condition = {
      pending: sql`true`,
      escalated: escalatedFor(actor),
      uncovered: withoutReviewer,
    }[queue];
    return sql`SELECT task_id, floor(seconds)::int AS "reviewSeconds"
      FROM (${pending} AND ${condition}) waiting`;
  }
  if (queue === "repeated")
    return sql`
    WITH decided AS (${decisions(days)})
    SELECT task_id, requests AS "changeRequests" FROM (${repeated}) returns`;
  return sql`
    SELECT task_id, floor(seconds)::int AS "reviewSeconds"
    FROM (${decisions(days)}) decided WHERE ${slowApproval}`;
}

export async function readReviewTurnaround(req: Request, res: Response) {
  const parsed = query.safeParse(req.query);
  if (!parsed.success)
    return res.status(400).json({ message: "Choose 7, 30 or 90 days." });
  const days = Number(parsed.data.days);
  const actor = req.admin!;
  try {
    const report = await db.transaction(async (tx) => {
      const {
        rows: [row],
      } = await tx.execute<
        Omit<ReviewTurnaround, "days" | "trendBaseline">
      >(sql`
        WITH waiting AS (${pending}), decided AS (${decisions(days)}),
        backlog AS (
          SELECT count(*)::int AS pending,
            (count(*) FILTER (WHERE seconds >= ${threshold}))::int AS "longPending",
            (count(*) FILTER (WHERE overdue))::int AS overdue,
            floor(max(seconds))::int AS "oldestSeconds",
            ${coverageTotals} AS "pendingCoverage"
          FROM waiting r ${coverageJoin}
        ), outcomes AS (
          SELECT (count(*) FILTER (WHERE decision='approve'))::int AS approvals,
            (count(*) FILTER (WHERE ${slowApproval}))::int AS "slowApprovals",
            (count(*) FILTER (WHERE decision='changes'))::int AS changes,
            (SELECT count(*)::int FROM (${repeated}) returned) AS repeated,
            floor(percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds))::int AS "medianSeconds",
            floor(percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds)
              FILTER (WHERE decision='approve'))::int AS "medianApprovalSeconds",
            ${coverageTotals} AS "decisionCoverage"
          FROM decided r ${coverageJoin}
        )
        SELECT statement_timestamp() AS "asOf", backlog.*, outcomes.*, ${reviewTrends(
          impactWeeks
        )} AS weeks
        FROM backlog CROSS JOIN outcomes`);
      await tx.insert(adminActionLogs).values({
        adminId: actor.userId,
        action: "view_incident_review_turnaround",
        targetType: "admin",
        targetId: actor.userId,
        details: { days },
      });
      return {
        ...row,
        days,
        weeks: row.weeks.slice(-reviewTrendWeeks),
        trendBaseline: row.weeks
          .slice(0, -reviewTrendWeeks)
          .map(({ weekStart, decisions, medianSeconds, blockedShare }) => ({
            weekStart,
            decisions,
            medianSeconds,
            blockedShare,
          })),
        asOf: new Date(row.asOf).toISOString(),
      } satisfies ReviewTurnaround;
    });
    res.json(report);
  } catch {
    res.status(503).json({ message: "Unable to load review turnaround." });
  }
}
