import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  reviewPageSize,
  reviewerUnavailable,
  reviewQueues,
  type FollowUpPage,
  type FollowUpReview,
  type FollowUpReviewPage,
  type IncidentFollowUp,
} from "@shared/incidentFollowUps";
import { adminActionLogs } from "@shared/schema";
import { activeSuper, type AccessActor } from "./accessRequests";
import { canReview, escalatedFor, withoutReviewer } from "./reviewEscalation";
import { db } from "./db";
import { sanitizeText } from "./security";
import { reviewDays, reviewQueueRows } from "./reviewTurnaround";
import { coverageJoin, coverageHistory } from "./reviewCoverage";

const eligibleOwner = activeSuper(sql`owner`);
export const followUpCounts = (actor: AccessActor) => sql`(
  SELECT json_build_object('open',count(*),
    'overdue',count(*) FILTER (WHERE t.due_at<=statement_timestamp()),
    'unassigned',count(*) FILTER (WHERE NOT ${eligibleOwner}),
    'awaitingReview',count(r.id),
    'withoutReviewer',count(r.id) FILTER (WHERE ${withoutReviewer}),
    'escalatedForYou',count(r.id) FILTER (WHERE ${escalatedFor(actor)}))
  FROM incident_follow_ups t LEFT JOIN admins owner ON owner.id=t.owner_id
  LEFT JOIN incident_follow_up_reviews r ON r.task_id=t.id AND r.decision IS NULL
  WHERE t.completed_at IS NULL
)`;

const uuid = z.string().uuid();
const pageOffset = z
  .string()
  .regex(/^(0|[1-9]\d{0,5})$/)
  .optional();
const query = z.union([
  z.object({ incidentId: uuid.optional(), offset: pageOffset }).strict(),
  z
    .object({
      queue: z.enum(reviewQueues),
      days: reviewDays,
      offset: pageOffset,
    })
    .strict(),
]);
const reviewQuery = z.object({ revision: uuid, offset: pageOffset }).strict();
const note = z
  .string()
  .trim()
  .max(500)
  .transform((v) => sanitizeText(v, 500).trim())
  .refine((v) => v.length >= 10 && /[\p{L}\p{N}]/u.test(v));
const assignment = {
  highRisk: z.boolean().optional(),
  acknowledgeNoReviewer: z.literal(true).optional(),
  action: note,
  ownerId: uuid,
  dueAt: z.iso.datetime().transform((value) => new Date(value)),
};
const existing = { id: uuid, revision: uuid };
const command = z.discriminatedUnion("operation", [
  z
    .object({ operation: z.literal("create"), incidentId: uuid, ...assignment })
    .strict(),
  z
    .object({ operation: z.literal("update"), ...existing, ...assignment })
    .strict(),
  z
    .object({
      operation: z.literal("review"),
      ...existing,
      reviewId: uuid,
      decision: z.enum(["approve", "changes"]),
      note,
      confirmed: z.literal(true),
    })
    .strict(),
  z
    .object({
      operation: z.literal("submit"),
      ...existing,
      outcome: note,
      acknowledgeNoReviewer: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({ operation: z.literal("complete"), ...existing, outcome: note })
    .strict(),
]);

function reviewDates<T extends FollowUpReview>(review: T) {
  return {
    ...review,
    submittedAt: new Date(review.submittedAt).toISOString(),
    reviewedAt: review.reviewedAt && new Date(review.reviewedAt).toISOString(),
  };
}

export async function listFollowUps(req: Request, res: Response) {
  const parsed = query.safeParse(req.query);
  if (!parsed.success)
    return res.status(400).json({ message: "Invalid task filters or page." });
  const { offset } = parsed.data;
  const incidentId =
    "incidentId" in parsed.data ? parsed.data.incidentId : undefined;
  const filter = "queue" in parsed.data ? parsed.data : undefined;
  const metric =
    filter?.queue === "atRisk"
      ? sql`q."eligibleReviewers"`
      : filter?.queue === "repeated"
      ? sql`q."changeRequests"`
      : sql`q."reviewSeconds"`;
  const actor = req.admin!;
  try {
    const page = await db.transaction(
      async (tx): Promise<FollowUpPage | null> => {
        if (
          incidentId &&
          !(
            await tx.execute(
              sql`SELECT 1 FROM admin_lockdown_incidents WHERE id=${incidentId}`
            )
          ).rows.length
        )
          return null;
        const { rows: owners } = await tx.execute<
          FollowUpPage["owners"][number]
        >(sql`
        SELECT a.id,u.username,a.id=${
          actor.id
        } AS mine FROM admins a JOIN users u ON u.id=a.user_id
        WHERE ${activeSuper(sql`a`)} ORDER BY u.username,a.id`);
        const { rows } = await tx.execute<IncidentFollowUp>(sql`
        SELECT t.id,t.revision,t.incident_id AS "incidentId",i.started_at AS "incidentAt",
          t.action,t.high_risk AS "highRisk",
          ${filter ? sql`${metric},` : sql``}
          CASE WHEN r.id IS NOT NULL THEN json_build_object(
            'id',r.id,'submittedAt',r.submitted_at,'submittedBy',submitter.username,'outcome',r.outcome,
            'decision',r.decision,'reviewedAt',r.reviewed_at,'reviewedBy',reviewer.username,'note',r.note,
            'withoutReviewer',${withoutReviewer},
            'canReview',${canReview(actor)}
          ) END AS review,
          t.owner_id AS "ownerId",assigned.username AS owner,${eligibleOwner} AS "ownerEligible",
          t.owner_id IS NOT DISTINCT FROM ${
            actor.id
          }::uuid AS mine,t.due_at AS "dueAt",
          t.completed_at IS NULL AND t.due_at<=statement_timestamp() AS overdue,
          creator.username AS "createdBy",t.completed_at AS "completedAt",closer.username AS "completedBy",t.outcome
        FROM incident_follow_ups t JOIN admin_lockdown_incidents i ON i.id=t.incident_id
        ${
          filter
            ? sql`JOIN (${reviewQueueRows(
                filter.queue,
                Number(filter.days),
                actor
              )}) q ON q.task_id=t.id`
            : sql``
        }
        LEFT JOIN admins owner ON owner.id=t.owner_id LEFT JOIN users assigned ON assigned.id=owner.user_id
        LEFT JOIN LATERAL (
          SELECT * FROM incident_follow_up_reviews rev WHERE rev.task_id=t.id
          ORDER BY (rev.decision IS NULL) DESC,rev.submitted_at DESC,rev.id DESC LIMIT 1
        ) r ON true
        LEFT JOIN users submitter ON submitter.id=r.submitted_by
        LEFT JOIN users reviewer ON reviewer.id=r.reviewed_by
        LEFT JOIN users creator ON creator.id=t.created_by LEFT JOIN users closer ON closer.id=t.completed_by
        ${
          filter?.queue === "atRisk"
            ? sql`ORDER BY t.due_at, t.id`
            : filter
            ? sql`ORDER BY ${metric} DESC, t.id`
            : sql`WHERE ${
                incidentId
                  ? sql`t.incident_id=${incidentId}`
                  : sql`t.completed_at IS NULL`
              }
          ORDER BY (t.completed_at IS NOT NULL),t.due_at,t.id`
        }
        LIMIT 11 OFFSET ${Number(offset ?? 0)}`);
        await tx.insert(adminActionLogs).values({
          adminId: actor.userId,
          action: "view_incident_follow_ups",
          targetType: incidentId ? "lockdown" : "admin",
          targetId: incidentId ?? actor.userId,
          details: {
            count: Math.min(rows.length, 10),
            ...(filter && { queue: filter.queue, days: Number(filter.days) }),
          },
        });
        return {
          owners,
          more: rows.length > 10,
          items: rows.slice(0, 10).map((t) => ({
            ...t,
            review: t.review && reviewDates(t.review),
            incidentAt: new Date(t.incidentAt).toISOString(),
            dueAt: new Date(t.dueAt).toISOString(),
            completedAt: t.completedAt && new Date(t.completedAt).toISOString(),
          })),
        };
      }
    );
    if (!page)
      return res.status(404).json({ message: "Incident unavailable." });
    res.json(page);
  } catch {
    res.status(503).json({ message: "Unable to load incident follow-ups." });
  }
}

export async function listFollowUpReviews(req: Request, res: Response) {
  const id = uuid.safeParse(req.params.id);
  const parsed = reviewQuery.safeParse(req.query);
  if (!id.success || !parsed.success)
    return res.status(400).json({ message: "Invalid task, revision or page." });
  const taskId = id.data;
  const { revision, offset = "0" } = parsed.data;
  try {
    const page = await db.transaction(
      async (tx): Promise<FollowUpReviewPage | "stale" | null> => {
        // Submissions and decisions lock this same row and rotate its revision.
        // Keep every page consistent with the task the admin opened.
        const {
          rows: [task],
        } = await tx.execute<{ current: boolean }>(sql`
          SELECT revision=${revision} AS current FROM incident_follow_ups
          WHERE id=${taskId} AND high_risk FOR SHARE`);
        if (!task) return null;
        if (!task.current) return "stale";
        const { rows } = await tx.execute<
          FollowUpReviewPage["items"][number]
        >(sql`
          SELECT r.id, r.submitted_at AS "submittedAt", submitter.username AS "submittedBy",
            r.outcome, r.decision, r.reviewed_at AS "reviewedAt",
            reviewer.username AS "reviewedBy", r.note, ${coverageHistory} AS coverage
          FROM incident_follow_up_reviews r
          ${coverageJoin}
          LEFT JOIN users submitter ON submitter.id=r.submitted_by
          LEFT JOIN users reviewer ON reviewer.id=r.reviewed_by
          WHERE r.task_id=${taskId}
          ORDER BY r.submitted_at, r.id LIMIT ${
            reviewPageSize + 1
          } OFFSET ${Number(offset)}`);
        const items = rows.slice(0, reviewPageSize).map(reviewDates);
        await tx.insert(adminActionLogs).values({
          adminId: req.admin!.userId,
          action: "view_incident_follow_up_reviews",
          targetType: "incident_follow_up",
          targetId: taskId,
          details: { revision, offset: Number(offset), count: items.length },
        });
        return { items, more: rows.length > reviewPageSize };
      }
    );
    if (!page) return res.status(404).json({ message: "Task unavailable." });
    if (page === "stale")
      return res
        .status(409)
        .json({ message: "Task changed. Refresh the task list." });
    res.json(page);
  } catch {
    res.status(503).json({ message: "Unable to load review history." });
  }
}

type Task = {
  id: string;
  incident_id: string;
  owner_id: string | null;
  high_risk: boolean;
  due_at: string;
  action: string;
  revision: string;
};
export async function changeFollowUp(req: Request, res: Response) {
  const parsed = command.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({
      message:
        "Check the task details and confirmation. Notes must be 10–500 characters.",
    });
  const input = parsed.data;
  const actor = req.admin!;
  try {
    const result = await db.transaction(async (tx) => {
      const ownerId = "ownerId" in input ? input.ownerId : actor.id;
      const reviewingTask = input.operation === "review" ? input.id : null;
      // An eligible assigner can review another owner's work. For a self-
      // assignment or submission, also lock the eligible peer roster. An
      // update may inherit high risk even when the field is omitted.
      const checkPeers =
        ownerId === actor.id &&
        (input.operation === "submit" ||
          input.operation === "update" ||
          (input.operation === "create" && input.highRisk === true));
      // Hold the staff rows through commit so a concurrent suspension cannot
      // assign a task to an ineligible account. Keep lock order deterministic.
      const { rows: staff } = await tx.execute<{
        id: string;
        user_id: string;
      }>(sql`
        SELECT a.id,a.user_id FROM admins a WHERE (${checkPeers}::boolean OR a.id IN (${
        actor.id
      },${ownerId}) OR a.id=(SELECT owner_id FROM incident_follow_ups WHERE id=${reviewingTask}::uuid))
        AND ${activeSuper(sql`a`)}
        ORDER BY a.id FOR SHARE`);
      if (
        !staff.some((a) => a.id === actor.id && a.user_id === actor.userId) ||
        !staff.some((a) => a.id === ownerId)
      )
        return;
      let previous: Task | undefined;
      if (input.operation !== "create") {
        const { rows } = await tx.execute<Task>(sql`
          SELECT * FROM incident_follow_ups WHERE id=${input.id} AND revision=${input.revision}
          AND completed_at IS NULL FOR UPDATE`);
        previous = rows[0];
        if (!previous) return;
      }
      // All transitions hold the same task lock. Pending submissions freeze
      // the assignment and action until an independent decision is recorded.
      // NO KEY UPDATE lets concurrent coverage inserts check their review FK
      // while this transaction waits for the coverage advisory lock.
      const pending = previous?.high_risk
        ? (
            await tx.execute<{
              id: string;
              submitted_by: string | null;
              outcome: string;
            }>(sql`
        SELECT id,submitted_by,outcome FROM incident_follow_up_reviews
        WHERE task_id=${previous.id} AND decision IS NULL FOR NO KEY UPDATE`)
          ).rows[0]
        : undefined;
      let task: Task;
      let reviewId = pending?.id;
      const noReviewer = checkPeers && !staff.some((a) => a.id !== ownerId);
      if (input.operation === "review") {
        if (
          !previous ||
          !pending ||
          pending.id !== input.reviewId ||
          pending.submitted_by === actor.userId ||
          previous.owner_id === actor.id
        )
          return;
        const approve = input.decision === "approve";
        // An unavailable submitter's work must go back for reassignment.
        if (
          approve &&
          !staff.some(
            (a) =>
              a.id === previous.owner_id && a.user_id === pending.submitted_by
          )
        )
          return;
        await tx.execute(sql`UPDATE incident_follow_up_reviews SET decision=${input.decision},
          reviewed_by=${actor.userId},reviewed_at=clock_timestamp(),note=${input.note} WHERE id=${pending.id}`);
        const { rows } = await tx.execute<Task>(sql`
          UPDATE incident_follow_ups SET revision=gen_random_uuid(),
            completed_by=${approve ? pending.submitted_by : null},outcome=${
          approve ? pending.outcome : null
        },
            completed_at=CASE WHEN ${approve} THEN clock_timestamp() END
          WHERE id=${input.id} RETURNING *`);
        task = rows[0];
      } else if (pending) return;
      else if (input.operation === "complete" || input.operation === "submit") {
        if (
          previous?.owner_id !== actor.id ||
          previous.high_risk !== (input.operation === "submit")
        )
          return;
        if (input.operation === "submit") {
          if (noReviewer && !input.acknowledgeNoReviewer)
            return reviewerUnavailable;
          const {
            rows: [submission],
          } = await tx.execute<{ id: string }>(sql`
            INSERT INTO incident_follow_up_reviews(task_id,submitted_by,submitted_at,outcome)
            VALUES (${input.id},${actor.userId},clock_timestamp(),${input.outcome}) RETURNING id`);
          reviewId = submission.id;
          const { rows } =
            await tx.execute<Task>(sql`UPDATE incident_follow_ups SET revision=gen_random_uuid()
            WHERE id=${input.id} RETURNING *`);
          task = rows[0];
        } else {
          const { rows } = await tx.execute<Task>(sql`
            UPDATE incident_follow_ups SET outcome=${input.outcome},completed_by=${actor.userId},
              completed_at=clock_timestamp(),revision=gen_random_uuid()
            WHERE id=${input.id} RETURNING *`);
          task = rows[0];
        }
      } else {
        if (previous?.high_risk && input.highRisk === false) return;
        const highRisk = input.highRisk ?? previous?.high_risk ?? false;
        if (highRisk && noReviewer && !input.acknowledgeNoReviewer)
          return reviewerUnavailable;
        const due = input.dueAt.toISOString();
        const unchanged =
          previous && new Date(previous.due_at).toISOString() === due;
        // Reassign overdue work without forcing an extension.
        if (
          !unchanged &&
          !(
            await tx.execute(
              sql`SELECT 1 WHERE ${due}::timestamptz>clock_timestamp()`
            )
          ).rows.length
        )
          return "deadline";
        if (input.operation === "create") {
          const { rows } = await tx.execute<Task>(sql`
            INSERT INTO incident_follow_ups(incident_id,action,owner_id,due_at,created_by,high_risk)
            SELECT i.id,${input.action},${ownerId}::uuid,${due}::timestamptz,${actor.userId}::uuid,${highRisk}::boolean
            FROM admin_lockdown_incidents i WHERE i.id=${input.incidentId}
            ON CONFLICT DO NOTHING RETURNING *`);
          task = rows[0];
        } else {
          if (
            unchanged &&
            previous?.action === input.action &&
            previous.owner_id === ownerId &&
            previous.high_risk === highRisk
          )
            return;
          const { rows } = await tx.execute<Task>(sql`
            UPDATE incident_follow_ups SET high_risk=${highRisk},action=${input.action},owner_id=${ownerId},due_at=${due},
              revision=gen_random_uuid() WHERE id=${input.id} RETURNING *`);
          task = rows[0];
        }
      }
      if (!task) return;
      await tx.insert(adminActionLogs).values({
        adminId: actor.userId,
        action: input.operation + "_incident_follow_up",
        targetType: "incident_follow_up",
        targetId: task.id,
        details: {
          incidentId: task.incident_id,
          revision: task.revision,
          highRisk: task.high_risk,
          ...(task.high_risk && noReviewer && { acknowledgedNoReviewer: true }),
          reviewId,
          decision: input.operation === "review" ? input.decision : undefined,
          ownerId: task.owner_id,
          dueAt: task.due_at,
          previousOwnerId: previous?.owner_id,
          previousDueAt: previous?.due_at,
          actionChanged: !!previous && previous.action !== task.action,
        },
      });
      return { id: task.id, revision: task.revision };
    });
    if (result === reviewerUnavailable)
      return res.status(409).json({
        code: reviewerUnavailable,
        message:
          "No independent reviewer is eligible. Check availability before continuing.",
      });
    if (result === "deadline")
      return res.status(400).json({ message: "Choose a future deadline." });
    if (!result)
      return res.status(409).json({
        message:
          "The task changed, is unavailable or does not allow this action. Refresh and review.",
      });
    res.status(input.operation === "create" ? 201 : 200).json(result);
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      return res
        .status(409)
        .json({ message: "This corrective action is already open." });
    res.status(503).json({
      message: "Could not confirm the change. Refresh before trying again.",
    });
  }
}
