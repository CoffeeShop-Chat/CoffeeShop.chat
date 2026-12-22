import {canUse} from "./permissionQueries";
import {connected,participantConflict} from "./moderationConflicts";
import {
  activeCorrection,
  due,
  readCorrection,
  ownersFor,
  optionsFor,
  correctionFields,
  resolveCorrection,
} from "./corrections";
import { createHash } from "node:crypto";
import { eq, sql, type SQL } from "drizzle-orm";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { adminActionLogs, moderationQualityReviews } from "@shared/schema";
import {
  choicesFor,
  qualityStages,
  qualityActions,
  type QualityDetail,
  type QualityEvidence,
  type QualityItem,
  type QualityPage,
} from "@shared/qualityReview";
import { requireAccess, requireRole } from "./adminAuth";
import { apiLimiter, csrfProtection, sanitizeText } from "./security";
import { db } from "./db";

type Staff = NonNullable<Request["admin"]>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const path = "/api/admin/quality-reviews";
const item = sql`q.id,q.stage,CASE WHEN q.post_report_id IS NULL THEN 'user' ELSE 'post' END AS kind`;
const subject = sql`coalesce(u.reported_user_id,b.user_id,p.author)`;

const sources = sql`
    FROM moderation_quality_reviews q
    LEFT JOIN moderation_corrections c ON c.review_id=q.id AND ${activeCorrection}
    LEFT JOIN user_reports u ON u.id=q.user_report_id
    LEFT JOIN banned_users b ON b.id=q.direct_ban_id
    LEFT JOIN LATERAL (
      SELECT r.id,r.reasons,r.custom_reason,r.reporter_id,r.post_id,
        coalesce(live.user_id,(SELECT e.sender_id FROM report_evidence e
          WHERE e.report_id=r.id AND e.message_type='post' AND e.message_id=r.post_id LIMIT 1)) AS author
      FROM post_reports r LEFT JOIN posts live ON live.id=r.post_id WHERE r.id=q.post_report_id
    ) p ON true`;
const outsideCase = (id: string | SQL) => sql`
    NOT ${participantConflict(id,sql`q.user_report_id`)} AND NOT ${connected(id,subject)} AND NOT ${connected(id,sql`coalesce(u.reporter_id,p.reporter_id)`)}`;

// The reversal reviewer and anyone who opened the appeal know the outcome.
const independent = (id: string | SQL) => sql`
            q.original_by IS DISTINCT FROM ${id}::uuid
            AND q.reversed_by IS DISTINCT FROM ${id}::uuid
            AND NOT EXISTS (SELECT FROM admin_action_logs a WHERE a.target_type='appeal'
              AND a.admin_id=${id} AND a.action='view_ban_appeal'
              AND (a.target_id=q.appeal_id OR EXISTS (
                SELECT FROM ban_appeals ba JOIN banned_users ban ON ban.id=ba.ban_id
                WHERE ba.id=a.target_id AND ban.user_id=${subject}
                  AND ba.banned_at=coalesce(u.reviewed_at,q.banned_at)
                  AND q.original IN ('ban_user','suspend_user'))))`;

function visible(admin: Staff) {
  return sql`${sources} WHERE ${outsideCase(admin.userId)}
      AND ((q.stage='pending' AND ${independent(admin.userId)})
        OR (q.stage='approved' AND c.owner_id=${admin.userId})
        OR (q.stage<>'pending' AND ${admin.role === "super_admin"}))`;
}
const filters = z
  .object({
    stage: z.enum(qualityStages).default("pending"),
    offset: z.coerce.number().int().min(0).max(1000000).default(0),
  })
  .strict();
async function list(
  admin: Staff,
  { stage, offset }: z.infer<typeof filters>
): Promise<QualityPage> {
  const {
    rows: [row],
  } = await db.execute<Pick<QualityPage, "items" | "counts">>(sql`
    WITH available AS (SELECT ${item},coalesce(c.approved_at,q.queued_at) queued_at,
      CASE WHEN q.stage='approved' THEN json_build_object('owner',(SELECT username FROM users WHERE id=c.owner_id),
        'mine',coalesce(c.owner_id=${
          admin.userId
        },false),'dueAt',${due},'overdue',now()>=${due}) END AS follow
      ${visible(admin)}),
      page AS (SELECT * FROM available WHERE stage=${stage}
        ORDER BY queued_at,id LIMIT 21 OFFSET ${offset})
    SELECT json_build_object(
      'pending',count(*) FILTER (WHERE stage='pending'),
      'escalated',count(*) FILTER (WHERE stage='escalated'),
      'approved',count(*) FILTER (WHERE stage='approved'),
      'closed',count(*) FILTER (WHERE stage='closed')
    ) AS counts,coalesce((SELECT json_agg(jsonb_build_object('id',id,'kind',kind,'stage',stage) || CASE WHEN follow IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('followUp',follow) END
       ORDER BY queued_at,id) FROM page),'[]') AS items FROM available`);
  return { ...row, items: row.items.slice(0, 20), more: row.items.length > 20 };
}

type Source = QualityItem &
  Pick<QualityDetail, "comment" | "reasons"> &
  NonNullable<QualityDetail["result"]> & {
    subject: string | null;
    postId: string | null;
    lastWithdrawal: string | null;
  };
async function readCase(tx: Tx, admin: Staff, id: string) {
  const {
    rows: [row],
  } = await tx.execute<Source>(sql`
    SELECT ${item},q.original,q.selection,q.assessment,q.rationale,q.resolution,q.instruction,q.completion,
      q.prior_resolution AS "priorResolution",
      (SELECT id FROM moderation_corrections past WHERE past.review_id=q.id AND past.withdrawn_at IS NOT NULL
        ORDER BY past.withdrawn_at DESC LIMIT 1) AS "lastWithdrawal",
      coalesce(u.id,p.id) AS "reportId",${subject} AS subject,p.post_id AS "postId",
      coalesce(u.reasons,p.reasons,'[]') AS reasons,
      CASE WHEN u.context_type IN ('auto','pilot') THEN NULL ELSE coalesce(u.custom_reason,p.custom_reason) END AS comment
    ${visible(admin)} AND q.id=${id} FOR UPDATE OF q`);
  if (!row) return;
  const task = await readCorrection(tx, row, admin);
  if (row.stage === "approved" && !task) return;
  const { rows } = await tx.execute<QualityEvidence & { id: string }>(sql`
    SELECT id, sender_id=${
      row.subject
    }::uuid AS subject,message_type AS type,content
    FROM report_evidence WHERE report_id=${row.reportId}
      AND (${row.kind === "user"} OR (message_type='post' AND message_id=${
    row.postId
  }))
    ORDER BY message_created_at,id FOR SHARE`);
  // Evidence is immutable. Only a server-side digest of the version is logged.
  const version = createHash("sha256")
    .update(
      JSON.stringify([
        row.stage,
        admin.role,
        row.lastWithdrawal,
        task?.revision,
        task?.ownerId,
        task?.matches,
        task?.outdated,
        row.selection,
        row.reasons,
        row.comment,
        rows.map((e) => e.id),
      ])
    )
    .digest("hex");
  return {
    row,
    task,
    version,
    evidence: rows.map(({ subject, type, content }) => ({
      subject,
      type,
      content,
    })),
  };
}

async function open(
  admin: Staff,
  id: string
): Promise<QualityDetail | undefined> {
  return db.transaction(async (tx) => {
    const source = await readCase(tx, admin, id);
    if (!source) return;
    const { row, version, evidence, task } = source;
    const [view] = await tx
      .insert(adminActionLogs)
      .values({
        adminId: admin.userId,
        action: "view_quality_review",
        targetType: "quality_review",
        targetId: id,
        details: { version },
      })
      .returning({ id: adminActionLogs.id });
    // Explicit allowlist. Never serialize the source, selection flags, IDs
    // of the underlying case or moderator, notes or current enforcement.
    const detail: QualityDetail = {
      id: row.id,
      kind: row.kind,
      stage: row.stage,
      reasons: row.reasons,
      comment: row.comment,
      evidence,
      viewId: view.id,
    };
    if (row.stage !== "pending") {
      const {
        rows: [account],
      } = await tx.execute<{ id: string; username: string }>(
        sql`SELECT id,username FROM users WHERE id=${row.subject}`
      );
      if (task) {
        const { revision, id, ...correction } = task;
        detail.correction = correction;
      }
      if (admin.role !== "super_admin") {
        return {
          ...detail,
          reasons: [],
          comment: null,
          evidence: [],
          task: {
            instruction: task?.outdated ? "" : row.instruction!,
            username: account?.username ?? null,
          },
        };
      }
      detail.changes = (
        await tx.execute<NonNullable<QualityDetail["changes"]>[number]>(sql`
        SELECT entry->>'at' AS at,entry->>'event' AS event,actor.username AS actor,owner.username AS owner,
          entry->>'note' AS note,entry->>'instruction' AS instruction
        FROM moderation_corrections c CROSS JOIN LATERAL jsonb_array_elements(c.changes) AS entry
        LEFT JOIN users actor ON actor.id=(entry->>'actor')::uuid LEFT JOIN users owner ON owner.id=(entry->>'owner')::uuid
        WHERE c.review_id=${row.id} ORDER BY (entry->>'at')::timestamptz`)
      ).rows;
      if (
        row.stage === "escalated" ||
        (row.stage === "approved" && !task?.executedAt)
      ) {
        detail.owners = await ownersFor(tx, row);
        if (!task?.kind) detail.options = await optionsFor(tx, row);
      }
      const {
        original,
        selection,
        assessment,
        rationale,
        reportId,
        resolution,
        instruction,
        completion,
        priorResolution,
      } = row;
      detail.result = {
        original,
        selection,
        assessment,
        rationale,
        reportId,
        resolution,
        instruction,
        completion,
        priorResolution,
        account: account ?? null,
      };
    }
    return detail;
  });
}

const note = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .transform((value) => sanitizeText(value, 500))
  .refine((value) => /[\p{L}\p{N}]/u.test(value));
const fields = { viewId: z.string().uuid(), note, confirmed: z.literal(true) };
const assessment = z
  .object({ ...fields, assessment: z.enum(qualityActions) })
  .strict();
const resolution = z
  .object({
    ...fields,
    ...correctionFields,
  })
  .strict();
type Decision = z.infer<typeof assessment> | z.infer<typeof resolution>;

async function decide(admin: Staff, id: string, input: Decision) {
  return db.transaction(async (tx) => {
    const source = await readCase(tx, admin, id);
    if (!source) return;
    const { row, version, evidence, task } = source;
    const { rows } = await tx.execute(sql`
      SELECT 1 FROM admin_action_logs WHERE id=${input.viewId} AND target_id=${id}
        AND action='view_quality_review' AND target_type='quality_review' AND admin_id=${admin.userId}
        AND details->>'version'=${version} AND created_at >= (statement_timestamp() AT TIME ZONE 'UTC')-interval '30 minutes'`);
    if (!rows.length) return;
    const audit = {
      adminId: admin.userId,
      targetType: "quality_review",
      targetId: id,
    };
    if ("assessment" in input) {
      if (
        row.stage !== "pending" ||
        !choicesFor(
          row.kind,
          !!(evidence.length || row.reasons.length || row.comment)
        ).includes(input.assessment)
      )
        return;
      const stage = input.assessment === row.original ? "closed" : "escalated";
      await tx
        .update(moderationQualityReviews)
        .set({
          stage,
          assessedBy: admin.userId,
          assessment: input.assessment,
          rationale: input.note,
        })
        .where(eq(moderationQualityReviews.id, id));
      await tx.insert(adminActionLogs).values({
        ...audit,
        action: "assess_quality_review",
        details: { stage, assessment: input.assessment },
      });
      return { stage, original: row.original, selection: row.selection };
    }
    return resolveCorrection(tx, admin, row, task, input);
  });
}

export function registerQualityReviews(app: Express) {
  app.use(path, (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get(
    path,
    requireAccess("evidence"),
    apiLimiter,
    async (req: Request, res: Response) => {
      const parsed = filters.safeParse(req.query);
      if (!parsed.success)
        return res.status(400).json({ message: "Invalid queue filter." });
      if (
        !["pending", "approved"].includes(parsed.data.stage) &&
        req.admin!.role !== "super_admin"
      )
        return res.sendStatus(403);
      try {
        res.json(await list(req.admin!, parsed.data));
      } catch {
        res.status(503).json({ message: "Unable to load quality reviews." });
      }
    }
  );
  app.get(
    path + "/alerts",
    requireAccess("evidence"),
    requireRole("super_admin"),
    apiLimiter,
    async (req: Request, res: Response) => {
      try {
        const {
          rows: [counts],
        } = await db.execute(sql`
        SELECT count(*) FILTER (WHERE q.stage='escalated')::int escalated,
          count(*) FILTER (WHERE q.stage='approved')::int approved,
          count(*) FILTER (WHERE q.stage='approved' AND now()>=${due})::int overdue,
          count(*) FILTER (WHERE q.stage='approved' AND c.owner_id IS NULL AND c.executed_at IS NULL)::int unassigned,
          count(*) FILTER (WHERE q.stage='pending' AND NOT EXISTS (
            SELECT FROM admins candidate WHERE ${canUse(sql`candidate`,"cases","evidence")} AND ${outsideCase(
              sql`candidate.user_id`
            )}
              AND ${independent(sql`candidate.user_id`)}
          ))::int blocked
        ${sources} WHERE ${outsideCase(req.admin!.userId)}
          AND q.stage IN ('pending','escalated','approved')`);
        res.json(counts);
      } catch {
        res.status(503).json({ message: "Quality alerts unavailable." });
      }
    }
  );
  const uuid = z.string().uuid();
  app.get(
    path + "/:id",
    requireAccess("evidence"),
    apiLimiter,
    async (req: Request, res: Response) => {
      const id = uuid.safeParse(req.params.id);
      if (!id.success) return res.sendStatus(400);
      try {
        const detail = await open(req.admin!, id.data);
        if (!detail) return res.sendStatus(404);
        res.json(detail);
      } catch {
        res.status(503).json({ message: "Unable to open this review." });
      }
    }
  );
  const save =
    (schema: typeof assessment | typeof resolution) =>
    async (req: Request, res: Response) => {
      const id = uuid.safeParse(req.params.id);
      const input = schema.safeParse(req.body);
      if (!id.success || !input.success)
        return res.status(400).json({
          message: "Check your decision, explanation and confirmation.",
        });
      try {
        const result = await decide(req.admin!, id.data, input.data);
        if (!result)
          return res.status(409).json({
            message:
              "The review changed or is no longer available. Reopen it before deciding.",
          });
        res.json(result);
      } catch {
        res.status(503).json({
          message: "Review unavailable. Refresh to check its status.",
        });
      }
    };
  app.post(
    path + "/:id/assessment",
    requireAccess("evidence"),
    csrfProtection,
    apiLimiter,
    save(assessment)
  );
  app.post(
    path + "/:id/resolution",
    requireAccess("evidence"),
    (req: Request, res: Response, next: import("express").NextFunction) => {
      if (
        req.admin!.role !== "super_admin" &&
        req.body?.resolution !== "addendum"
      )
        return res.sendStatus(403);
      next();
    },
    csrfProtection,
    apiLimiter,
    save(resolution)
  );
}
