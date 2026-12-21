import { recordBlock } from "./lockdownIncidents";
import { activeIncident } from "./lockdownPolicy";
import {canUse} from "./permissionQueries";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Express, Request, Response } from "express";
import { adminActionLogs, moderationApprovals } from "@shared/schema";
import {
  type ApprovalItem,
  type ApprovalDetail,
  bulkApprovalThreshold,
  conflictMessage,
} from "@shared/moderationSafeguards";
import { db } from "./db";
import { connected, hasConflict, reportConflict } from "./moderationConflicts";
import { queueReversal } from "./qualitySelection";
import { urgentReasons } from "./moderationQueue";
import { apiLimiter, csrfProtection, sanitizeText } from "./security";
import { requireAccess } from "./adminAuth";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Staff = NonNullable<Request["admin"]>;
const uuid = z.string().uuid();
const explanation = z
  .string()
  .trim()
  .max(500)
  .transform((v) => sanitizeText(v, 500).trim())
  .refine((v) => v.length >= 10 && /[\p{L}\p{N}]/u.test(v));
const bulk = z
  .object({
    userIds: z.array(uuid).min(1).max(200),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
const decision = z
  .object({
    viewId: uuid,
    approve: z.boolean(),
    note: explanation,
    confirmed: z.literal(true),
  })
  .strict();
const urgent = z
  .object({ reason: explanation, confirmed: z.literal(true) })
  .strict();
const path = "/api/admin/approvals";
const live = sql`b.is_active AND (b.expires_at IS NULL OR b.expires_at>clock_timestamp() AT TIME ZONE 'UTC')`;
const arr = (ids: string[]) =>
  sql`ARRAY[${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`,`
  )}]`;
const reference = (adminId: string, targetId: string, action: string) => ({
  adminId,
  targetId,
  action,
  targetType: "approval",
});
class Refusal extends Error {}
function failure(res: Response, error: unknown) {
  if (error instanceof Refusal)
    return res.status(409).json({ message: error.message });
  return res.status(503).json({
    message:
      "The operation could not be verified. Refresh and check its status.",
  });
}
const stale = "Request unavailable or changed. Refresh before continuing.";

async function submit(
  tx: Tx,
  staff: string,
  kind: "bulk" | "child_lift" | "emergency",
  targets: string[],
  reason: string,
  reportId?: string
) {
  const [created] = await tx
    .insert(moderationApprovals)
    .values({
      requestedBy: staff,
      kind,
      targets,
      reason,
      reportId,
      expiresAt:
        kind === "emergency"
          ? sql`clock_timestamp()+interval '1 hour'`
          : sql`clock_timestamp()+interval '24 hours'`,
      penaltyVersion:
        kind === "child_lift"
          ? sql`(SELECT banned_at FROM banned_users WHERE user_id=${targets[0]})`
          : null,
    })
    .returning({
      id: moderationApprovals.id,
      expiresAt: moderationApprovals.expiresAt,
    });
  await tx.insert(adminActionLogs).values({
    ...reference(
      staff,
      created.id,
      kind === "emergency" ? "emergency_hold" : "request_approval"
    ),
    details: { kind, count: targets.length, reportId },
  });
  return created;
}

async function eligibleBulk(
  tx: Tx,
  ids: string[],
  actor: string,
  reviewer?: string
) {
  const { rows } = await tx.execute<{ id: string; conflict: boolean }>(sql`
 SELECT u.id,(${connected(actor, sql`u.id`)} OR ${
    reviewer ? connected(reviewer, sql`u.id`) : sql`false`
  }) AS conflict
 FROM users u WHERE u.id=ANY(${arr(
   ids
 )}) AND NOT EXISTS(SELECT FROM admins a WHERE a.user_id=u.id)
   AND NOT EXISTS(SELECT FROM banned_users b WHERE b.user_id=u.id AND ${live})
 ORDER BY u.id FOR SHARE OF u`);
  if (rows.some((r) => r.conflict)) throw new Refusal(conflictMessage);
  return rows.map((r) => r.id);
}

// Locks, history, audit and the approval decision commit together. A changed
// target invalidates the approved set instead of executing a different batch.
async function applyBulk(
  tx: Tx,
  ids: string[],
  actor: string,
  reason: string,
  approvalId?: string
) {
  if (!ids.length) return;
  const { rows } = await tx.execute(sql`
   WITH applied AS (
    INSERT INTO banned_users(user_id,banned_by,reason,is_active,banned_at,expires_at,appeal_policy)
    SELECT target,${actor},${reason},true,clock_timestamp() AT TIME ZONE 'UTC',NULL,'standard'
    FROM unnest(${arr(ids)}) AS target ORDER BY target
    ON CONFLICT(user_id) DO UPDATE SET banned_by=excluded.banned_by,reason=excluded.reason,
      banned_at=excluded.banned_at,expires_at=NULL,appeal_policy='standard',is_active=true
    WHERE NOT banned_users.is_active OR banned_users.expires_at<=clock_timestamp() AT TIME ZONE 'UTC'
    RETURNING user_id,banned_at
   )
   INSERT INTO moderation_actions(user_id,action,source,reason,created_by,created_at)
     SELECT user_id,'ban','admin',${reason},${actor},banned_at FROM applied RETURNING user_id`);
  if (rows.length !== ids.length) throw new Refusal(stale);
  await tx.insert(adminActionLogs).values(
    ids.map((targetId) => ({
      adminId: actor,
      action: "ban_user",
      targetType: "user",
      targetId,
      details: { bulk: true, reason, approvalId },
    }))
  );
}

async function planBulk(actor: string, input: z.infer<typeof bulk>) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(84726,hashtext(${actor}))`
    );
    const ids = await eligibleBulk(tx, input.userIds, actor);
    const skipped = input.userIds.length - ids.length;
    const reason = sanitizeText(input.reason, 500).trim();
    if (!reason) throw new Refusal("Provide a reason for this batch.");
    const {
      rows: [past],
    } = await tx.execute<{ count: number }>(sql`
    SELECT count(DISTINCT target_id)::int AS count FROM admin_action_logs
    WHERE admin_id=${actor} AND action='ban_user' AND target_type='user' AND details @> '{"bulk":true}'::jsonb
    AND created_at>=(now() AT TIME ZONE 'UTC')-interval '15 minutes'`);
    if (ids.length && ids.length + past.count >= bulkApprovalThreshold) {
      const {
        rows: [duplicate],
      } = await tx.execute<{
        id: string;
      }>(sql`SELECT id FROM moderation_approvals
       WHERE kind='bulk' AND status='pending' AND expires_at>clock_timestamp() AND requested_by=${actor} AND targets=${arr(
        ids
      )}`);
      const request =
        duplicate ?? (await submit(tx, actor, "bulk", ids, reason));
      return {
        applied: [],
        body: {
          pending: true,
          requestId: request.id,
          requested: ids.length,
          banned: 0,
          skipped,
        },
      };
    }
    await applyBulk(tx, ids, actor, reason);
    return {
      applied: ids,
      body: { pending: false, banned: ids.length, skipped },
    };
  });
}

async function lift(
  tx: Tx,
  userId: string,
  actor: string,
  approvalId?: string,
  ipAddress?: string
) {
  const reversal = await queueReversal(tx, userId, actor);
  if (!reversal) throw new Refusal(stale);
  await tx.execute(
    sql`UPDATE banned_users SET is_active=false WHERE user_id=${userId}`
  );
  await tx.insert(adminActionLogs).values({
    adminId: actor,
    action: "unban_user",
    targetType: "user",
    targetId: userId,
    ipAddress,
    details: { manualLift: !approvalId, ...reversal, approvalId },
  });
}

async function requestLift(
  userId: string,
  actor: string,
  reason: unknown,
  ipAddress?: string
) {
  return db.transaction(async (tx) => {
    const {
      rows: [ban],
    } = await tx.execute<{ policy: string }>(sql`
    SELECT b.appeal_policy AS policy FROM banned_users b WHERE b.user_id=${userId} AND ${live} FOR UPDATE`);
    if (!ban) return { pending: false };
    if (await hasConflict(actor, userId, false, tx))
      throw new Refusal(conflictMessage);
    if (ban.policy === "child_safety") {
      const parsed = explanation.safeParse(reason);
      if (!parsed.success)
        throw new Refusal(
          "Explain why this child-safety ban should be lifted for super admin approval."
        );
      const {
        rows: [existing],
      } = await tx.execute<{ id: string }>(sql`
       SELECT a.id FROM moderation_approvals a JOIN banned_users b ON a.targets[1]=b.user_id AND a.penalty_version=b.banned_at
       WHERE a.kind='child_lift' AND a.status='pending' AND a.expires_at>clock_timestamp() AND b.user_id=${userId}`);
      if (existing)
        throw new Refusal("This ban already has a pending approval.");
      const item = await submit(tx, actor, "child_lift", [userId], parsed.data);
      return { pending: true, requestId: item.id };
    }
    if (reason !== undefined) throw new Refusal(stale);
    await lift(tx, userId, actor, undefined, ipAddress);
    return { pending: false };
  });
}

async function hold(id: string, actor: string, reason: string) {
  return db.transaction(async (tx) => {
    const {
      rows: [r],
    } = await tx.execute<{ subject: string }>(sql`
    SELECT reported_user_id AS subject FROM user_reports WHERE id=${id} AND status='pending'
    AND reported_user_id<>${actor} AND reporter_id<>${actor}
    AND NOT EXISTS(SELECT FROM admins a WHERE a.user_id=reported_user_id)
    AND id IN (SELECT id FROM (SELECT id,context_type AS kind,reasons FROM user_reports WHERE id=${id}) s WHERE ${urgentReasons})
    FOR UPDATE`);
    if (!r)
      throw new Refusal(
        "A pending urgent report about another member is required."
      );
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(84727,hashtext(${r.subject}))`
    );
    const { rows } = await tx.execute(sql`
    SELECT FROM moderation_approvals WHERE kind='emergency' AND
    (report_id=${id} OR (targets[1]=${r.subject} AND created_at>clock_timestamp()-interval '24 hours'))
    UNION ALL SELECT FROM banned_users b WHERE b.user_id=${r.subject} AND ${live}`);
    if (rows.length)
      throw new Refusal(
        "This case or account already has a recent intervention."
      );
    const item = await submit(tx, actor, "emergency", [r.subject], reason, id);
    return { ...item, subject: r.subject };
  });
}

const allowed = (staff: Staff) => sql`
 a.status='pending' AND a.requested_by IS DISTINCT FROM ${staff.userId}::uuid
 AND (a.kind='bulk' OR ${staff.role === "super_admin"})
 AND (a.kind='emergency' OR (a.expires_at>clock_timestamp() AND EXISTS(SELECT FROM admins requester WHERE requester.user_id=a.requested_by AND ${canUse(sql`requester`,"investigations","bans")})))
 AND NOT EXISTS(SELECT FROM unnest(a.targets) AS t(member_id) WHERE ${connected(
   staff.userId,
   sql`t.member_id`
 )})
 AND (a.report_id IS NULL OR NOT ${reportConflict(
   staff.userId,
   sql`a.report_id`
 )})`;
const summary = sql`a.id,a.kind,coalesce(u.username,'Former staff') AS requester,cardinality(a.targets) AS count,
 a.created_at AS "createdAt",a.expires_at AS "expiresAt"`;
const current = sql`EXISTS(SELECT FROM banned_users b WHERE b.user_id=a.targets[1] AND b.banned_at=a.penalty_version
 AND b.appeal_policy='child_safety' AND ${live})`;
const active = sql`CASE WHEN a.kind='child_lift' THEN ${current} WHEN a.kind='emergency' THEN
 a.expires_at>clock_timestamp() AND EXISTS(SELECT FROM user_reports r WHERE r.id=a.report_id AND r.status='pending')
 ELSE true END`;

async function detail(staff: Staff, id: string) {
  return db.transaction(async (tx) => {
    const {
      rows: [row],
    } = await tx.execute<Omit<ApprovalDetail, "viewId">>(sql`
    SELECT ${summary},a.reason,${active} AS active,
      CASE WHEN a.kind='child_lift' AND ${current} THEN (SELECT reason FROM banned_users b WHERE b.user_id=a.targets[1]) END AS "banReason",
      coalesce((SELECT json_agg(json_build_object('id',member.id,'username',member.username) ORDER BY member.username)
        FROM users member WHERE member.id=ANY(a.targets)),'[]') AS targets
    FROM moderation_approvals a LEFT JOIN users u ON u.id=a.requested_by
    WHERE a.id=${id} AND ${allowed(staff)} FOR SHARE OF a`);
    if (!row) return;
    const [view] = await tx
      .insert(adminActionLogs)
      .values({
        ...reference(staff.userId, id, "view_approval"),
        details: { kind: row.kind },
      })
      .returning({ id: adminActionLogs.id });
    return { ...row, viewId: view.id };
  });
}
async function decide(
  staff: Staff,
  id: string,
  input: z.infer<typeof decision>
) {
  return db.transaction(async (tx) => {
    const {
      rows: [row],
    } = await tx.execute<{
      kind: ApprovalItem["kind"];
      actor: string;
      targets: string[];
      reason: string;
      blocked: string | null;
    }>(sql`
   SELECT a.kind,a.requested_by AS actor,a.targets,a.reason,
     CASE WHEN a.kind<>'emergency' THEN ${activeIncident} END AS blocked FROM moderation_approvals a
   WHERE a.id=${id} AND ${allowed(staff)}
   AND EXISTS(SELECT FROM admin_action_logs v WHERE v.id=${
     input.viewId
   } AND v.admin_id=${staff.userId}
    AND v.target_id=a.id AND v.action='view_approval' AND v.target_type='approval'
    AND v.created_at>(now() AT TIME ZONE 'UTC')-interval '30 minutes') FOR UPDATE OF a`);
    if (!row) throw new Refusal(stale);
    if (row.blocked) return { blocked: row.blocked };
    let applied: string[] = [];
    if (input.approve && row.kind === "bulk") {
      applied = await eligibleBulk(tx, row.targets, row.actor, staff.userId);
      if (applied.length !== row.targets.length)
        throw new Refusal(
          "The batch changed. Decline it and request a fresh batch."
        );
      await applyBulk(tx, applied, row.actor, row.reason, id);
    }
    if (input.approve && row.kind === "child_lift") {
      const target = row.targets[0];
      const { rows } =
        await tx.execute(sql`SELECT FROM banned_users b JOIN moderation_approvals a ON a.id=${id}
     AND a.penalty_version=b.banned_at WHERE b.user_id=${target} AND b.appeal_policy='child_safety' AND ${live}
     FOR UPDATE OF b`);
      if (!rows.length || (await hasConflict(row.actor, target, false, tx)))
        throw new Refusal(stale);
      await lift(tx, target, staff.userId, id);
    }
    const status =
      row.kind === "emergency"
        ? input.approve
          ? "confirmed"
          : "released"
        : input.approve
        ? "approved"
        : "declined";
    await tx.execute(
      sql`UPDATE moderation_approvals SET reviewed_by=${staff.userId},reviewed_at=clock_timestamp(),status=${status},note=${input.note} WHERE id=${id}`
    );
    await tx.insert(adminActionLogs).values({
      ...reference(staff.userId, id, "decide_approval"),
      details: { kind: row.kind, status, count: row.targets.length },
    });
    return { status, applied };
  });
}

export function registerApprovals(
  app: Express,
  disconnect: (id: string) => void,
  pause: (id: string) => void
) {
  app.use(path, (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.post(
    "/api/admin/users/bulk-ban",
    requireAccess("bans"),
    csrfProtection,
    apiLimiter,
    async (req: Request, res: Response) => {
      const parsed = bulk.safeParse(req.body);
      if (!parsed.success)
        return res
          .status(400)
          .json({ message: "Send 1 to 200 accounts and a reason." });
      try {
        const { applied, body } = await planBulk(
          req.admin!.userId,
          parsed.data
        );
        for (const id of applied) disconnect(id);
        res.status(body.pending ? 202 : 200).json(body);
      } catch (error) {
        failure(res, error);
      }
    }
  );
  app.post(
    "/api/admin/users/:id/unban",
    requireAccess("bans"),
    csrfProtection,
    apiLimiter,
    async (req: Request, res: Response) => {
      if (!uuid.safeParse(req.params.id).success) return res.sendStatus(400);
      try {
        const result = await requestLift(
          req.params.id,
          req.admin!.userId,
          req.body?.reason,
          (req as any).hashedIp
        );
        res
          .status(result.pending ? 202 : 200)
          .json({ ...result, success: true });
      } catch (error) {
        failure(res, error);
      }
    }
  );
  app.post(
    "/api/admin/reports/:id/emergency-hold",
    requireAccess("cases"),
    csrfProtection,
    apiLimiter,
    async (req: Request, res: Response) => {
      const input = urgent.safeParse(req.body);
      if (!uuid.safeParse(req.params.id).success || !input.success)
        return res.sendStatus(400);
      try {
        const result = await hold(
          req.params.id,
          req.admin!.userId,
          input.data.reason
        );
        pause(result.subject);
        res
          .status(201)
          .json({ expiresAt: result.expiresAt, reviewId: result.id });
      } catch (error) {
        failure(res, error);
      }
    }
  );
  app.get(
    path,
    requireAccess("bans"),
    apiLimiter,
    async (req: Request, res: Response) => {
      const history = req.query.history === "emergency";
      if (history && req.admin!.role !== "super_admin")
        return res.sendStatus(403);
      const offset = z.coerce
        .number()
        .int()
        .min(0)
        .max(1000000)
        .safeParse(req.query.offset ?? 0);
      if (!offset.success) return res.sendStatus(400);
      try {
        if (history) {
          const { rows } =
            await db.execute(sql`SELECT ${summary},a.status,reviewer.username AS reviewer,a.reviewed_at AS "reviewedAt"
         FROM moderation_approvals a LEFT JOIN users u ON u.id=a.requested_by LEFT JOIN users reviewer ON reviewer.id=a.reviewed_by
         WHERE a.kind='emergency' ORDER BY a.created_at DESC,a.id LIMIT 21 OFFSET ${offset.data}`);
          return res.json({ items: rows.slice(0, 20), more: rows.length > 20 });
        }
        const { rows } = await db.execute<
          ApprovalItem & { total: number }
        >(sql`SELECT ${summary},count(*) OVER()::int AS total
       FROM moderation_approvals a LEFT JOIN users u ON u.id=a.requested_by WHERE ${allowed(
         req.admin!
       )}
       ORDER BY (a.kind='emergency') DESC,a.created_at,a.id LIMIT 21 OFFSET ${
         offset.data
       }`);
        res.json({
          items: rows.slice(0, 20),
          more: rows.length > 20,
          total: rows[0]?.total ?? 0,
        });
      } catch (error) {
        failure(res, error);
      }
    }
  );
  app.get(
    path + "/:id",
    requireAccess("bans"),
    apiLimiter,
    async (req: Request, res: Response) => {
      if (!uuid.safeParse(req.params.id).success) return res.sendStatus(400);
      try {
        const row = await detail(req.admin!, req.params.id);
        if (!row) return res.sendStatus(404);
        res.json(row);
      } catch (error) {
        failure(res, error);
      }
    }
  );
  app.post(
    path + "/:id/decision",
    requireAccess("bans"),
    csrfProtection,
    apiLimiter,
    async (req: Request, res: Response) => {
      const input = decision.safeParse(req.body);
      if (!uuid.safeParse(req.params.id).success || !input.success)
        return res.sendStatus(400);
      try {
        const result = await decide(req.admin!, req.params.id, input.data);
        if (result.blocked !== undefined) {
          await recordBlock(result.blocked, "decisions");
          throw new Refusal(stale);
        }
        for (const id of result.applied) disconnect(id);
        res.json({ status: result.status, banned: result.applied.length });
      } catch (error) {
        failure(res, error);
      }
    }
  );
}
