import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  reviewPageSize,
  weeklyReviewMetrics,
  type WeeklyReview,
  type WeeklyReviewPage,
} from "@shared/incidentFollowUps";
import { adminActionLogs } from "@shared/schema";
import { db } from "./db";
import { reviewWeekSlices } from "./reviewTrends";

const query = z
  .object({
    weekStart: z.iso.date(),
    metric: z.enum(weeklyReviewMetrics),
    offset: z
      .string()
      .regex(/^(0|[1-9]\d{0,5})$/)
      .default("0")
      .transform(Number),
  })
  .strict();

const ranking = {
  decisions: sql`decision_seconds`,
  blocked: sql`blocked`,
  waits: sql`staffed + blocked + unknown_time`,
};

export async function listWeeklyReviews(req: Request, res: Response) {
  const parsed = query.safeParse(req.query);
  if (!parsed.success)
    return res
      .status(400)
      .json({ message: "Invalid review week, metric or page." });
  const { weekStart, metric, offset } = parsed.data;
  const score = ranking[metric];
  const actor = req.admin!;
  try {
    const page = await db.transaction(
      async (tx): Promise<WeeklyReviewPage | null> => {
        // An empty week is valid. A date outside the chart has no row in weeks.
        // Rank before rounding durations or looking up the history position.
        const {
          rows: [row],
        } = await tx.execute<{ items: WeeklyReview[] }>(sql`
        ${reviewWeekSlices(weekStart)}, ranked AS (
          SELECT *, ${score} AS score FROM measured
          WHERE ${
            metric === "decisions"
              ? sql`decision_seconds IS NOT NULL`
              : sql`(${score}) > 0`
          }
          ORDER BY score DESC, id LIMIT ${reviewPageSize + 1} OFFSET ${offset}
        )
        SELECT coalesce((
          SELECT json_agg(json_build_object(
            'id', r.id, 'taskId', t.id, 'revision', t.revision, 'action', t.action,
            'submissionNumber', (SELECT count(*) FROM incident_follow_up_reviews earlier
              WHERE earlier.task_id=t.id AND (earlier.submitted_at,earlier.id) <= (r.submitted_at,r.id)),
            'submittedAt', r.submitted_at,
            'decision', CASE WHEN q.decision_seconds IS NOT NULL THEN r.decision END,
            'decisionSeconds', floor(q.decision_seconds), 'coveredSeconds', floor(q.staffed),
            'blockedSeconds', floor(q.blocked), 'untrackedSeconds', floor(q.unknown_time)
          ) ORDER BY q.score DESC, q.id)
          FROM ranked q JOIN incident_follow_up_reviews r ON r.id=q.id
          JOIN incident_follow_ups t ON t.id=q.task_id
        ), '[]'::json) AS items FROM weeks`);
        if (!row) return null;
        const items = row.items.slice(0, reviewPageSize);
        await tx.insert(adminActionLogs).values({
          adminId: actor.userId,
          action: "view_incident_weekly_reviews",
          targetType: "admin",
          targetId: actor.userId,
          details: { weekStart, metric, offset, count: items.length },
        });
        return { items, more: row.items.length > reviewPageSize };
      }
    );
    if (!page)
      return res
        .status(400)
        .json({ message: "Choose a complete week shown in the report." });
    res.json(page);
  } catch {
    res.status(503).json({ message: "Unable to load weekly reviews." });
  }
}
