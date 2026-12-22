import {
  queueSensitive,
  decideRequest,
  PendingRequest,
  listRequests,
  pendingCount,
  accessAlertCounts,
  readRejection,
  type AccessActor,
  type AccessTx,
} from "./accessRequests";
import { temporaryDetails } from "./permissionQueries";
import { changeTemporaryAccess, reconcileTemporary } from "./temporaryAccess";
import { moderatorEligible } from "./inactivityPolicy";
import {
  nextReview,
  reviewSoon,
  recentActivity,
  pauseReviewAccess,
} from "./moderatorReviews";
import {
  inactivityDeadline,
  lastActivity,
  warningKey,
  warningWindow,
} from "./inactivityPolicy";
import { inactivityMailEnabled, staffMailEnabled } from "./emailService";
import { applySessionAction } from "./moderatorSuspension";
import { liveSession } from "./sessionClock";
import type { Express, Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  needsApproval,
  type Permission,
  permissionKeys,
  maxTemporaryHours,
  effectivePermissions,
  type AccessRow,
} from "@shared/adminPermissions";
import { admins, adminSessions, adminActionLogs } from "@shared/schema";
import { db } from "./db";
import {
  sessionActions,
  type ModeratorSessionsRow,
  type SessionEvent,
} from "@shared/moderatorSessions";
import { requireAdmin, requireRole } from "./adminAuth";
import { apiLimiter, csrfProtection, sanitizeText } from "./security";
import { checkCurrentCode } from "./adminTwoStep";
import { storage } from "./storage";

const path = "/api/admin/moderator-access";
const confirmation = {
  revision: z.string().uuid().nullable(),
  reason: z
    .string()
    .trim()
    .max(500)
    .transform((v) => sanitizeText(v, 500).trim())
    .refine((v) => v.length >= 10 && /[\p{L}\p{N}]/u.test(v)),
  code: z.string().regex(/^\d{6}$/),
  confirmed: z.literal(true),
};
const update = z
  .object({
    ...confirmation,
    permissions: z.array(z.enum(permissionKeys)).max(permissionKeys.length),
  })
  .strict();
const temporaryCommand = z.discriminatedUnion("action", [
  z
    .object({
      ...confirmation,
      action: z.literal("grant"),
      permissions: z
        .array(z.enum(permissionKeys))
        .min(1)
        .max(permissionKeys.length)
        .refine((keys) => new Set(keys).size === keys.length),
      hours: z.number().int().min(1).max(maxTemporaryHours),
    })
    .strict(),
  z
    .object({
      ...confirmation,
      action: z.literal("revoke"),
      grantId: z.string().uuid(),
    })
    .strict(),
]);
const command = z
  .object({
    ...confirmation,
    action: z.enum(sessionActions),
    sessionId: z.string().uuid().optional(),
  })
  .strict()
  .refine((body) => (body.action === "revoke") === !!body.sessionId);
const sessionsPath = "/api/admin/moderator-sessions";
export async function verifyChange(id: string, code: string, res: Response) {
  if (!(await storage.checkRateLimit("access:" + id, 5, 60000))) {
    res.status(429).json({ message: "Wait a minute before trying again." });
    return false;
  }
  const staff = await storage.getAdminById(id);
  if (
    !staff?.twoStepEnabledAt ||
    staff.role !== "super_admin" ||
    staff.suspendedAt ||
    !(await checkCurrentCode(staff, code))
  ) {
    res
      .status(403)
      .json({ message: "Use a fresh code from your authenticator app." });
    return false;
  }
  return true;
}

const onlySuper = [requireAdmin, requireRole("super_admin"), apiLimiter];

export function registerAdminAccess(app: Express) {
  registerSessionControls(app);
  registerRequests(app);
  app.get(
    path + "/reviews/count",
    onlySuper,
    async (_req: Request, res: Response) => {
      try {
        const { rows } = await db.execute(sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE a.access_review_due_at<=statement_timestamp())::int AS overdue
        FROM admins a WHERE a.role='moderator' AND a.suspended_at IS NULL AND ${reviewSoon}`);
        res.json(rows[0]);
      } catch {
        res
          .status(503)
          .json({ message: "Unable to load access review counts." });
      }
    }
  );
  app.get(path, onlySuper, async (_req: Request, res: Response) => {
    try {
      const { rows } = await db.execute<AccessRow>(sql`
       SELECT a.id,u.username,a.permissions,a.permission_revision revision,a.suspended_at AS "suspendedAt",
         a.two_step_enabled_at IS NOT NULL AS enrolled,a.last_login AT TIME ZONE 'UTC' AS "lastLogin",
         ${temporaryDetails} AS temporary,
         (a.suspended_at IS NULL AND ${moderatorEligible(
           sql`a`
         )}) AS "mayGrantTemporary",
         least(a.access_review_due_at,${inactivityDeadline(
           sql`a`
         )}) AS "temporaryLimit",
         a.access_review_due_at AS "dueAt", ${recentActivity} AS "recentActivity",
         CASE WHEN a.access_review_due_at<=statement_timestamp() THEN 'overdue'
            WHEN ${reviewSoon} THEN 'due' ELSE 'current' END AS "reviewState",
         last_review.created_at AT TIME ZONE 'UTC' AS "reviewedAt",reviewer.username AS reviewer,
         last_change.created_at AT TIME ZONE 'UTC' AS "changedAt",actor.username AS "changedBy"
       FROM admins a JOIN users u ON u.id=a.user_id
       LEFT JOIN LATERAL (
        SELECT admin_id,created_at FROM admin_action_logs WHERE target_type='admin' AND target_id=a.user_id
          AND action='change_moderator_access' ORDER BY created_at DESC LIMIT 1
       ) last_change ON true LEFT JOIN users actor ON actor.id=last_change.admin_id
       LEFT JOIN LATERAL (
        SELECT admin_id,created_at FROM admin_action_logs WHERE target_type='admin' AND target_id=a.user_id
          AND action='review_moderator_access' ORDER BY created_at DESC LIMIT 1
       ) last_review ON true LEFT JOIN users reviewer ON reviewer.id=last_review.admin_id
       WHERE a.role='moderator' ORDER BY a.suspended_at IS NOT NULL,a.access_review_due_at,lower(u.username),a.id`);
      res.json({
        items: rows.map((row) => ({
          ...row,
          dueAt: new Date(row.dueAt).toISOString(),
          temporaryLimit: new Date(row.temporaryLimit).toISOString(),
          reviewedAt: row.reviewedAt && new Date(row.reviewedAt).toISOString(),
          permissions: effectivePermissions("moderator", row.permissions),
        })),
      });
    } catch {
      res.status(503).json({ message: "Unable to load moderator access." });
    }
  });
  app.post(
    path + "/:id/temporary",
    onlySuper,
    csrfProtection,
    async (req: Request, res: Response) => {
      const input = temporaryCommand.safeParse(req.body);
      if (!input.success || !z.string().uuid().safeParse(req.params.id).success)
        return res.status(400).json({
          message: "Check the tools, duration, reason and authenticator code.",
        });
      try {
        if (!(await verifyChange(req.admin!.id, input.data.code, res))) return;
        const result = await db.transaction((tx) =>
          changeTemporaryAccess(tx, req.params.id, req.admin!, input.data)
        );
        if (!result)
          return res.status(409).json({
            message:
              "Access changed or a prerequisite ends too early. Refresh and check the selected tools.",
          });
        res.status("pending" in result ? 202 : 200).json(result);
      } catch (error) {
        if (error instanceof PendingRequest)
          return res.status(409).json({ message: error.message });
        res.status(503).json({
          message:
            "Could not confirm temporary access. Refresh before trying again.",
        });
      }
    }
  );
  app.put(path + "/:id", onlySuper, csrfProtection, saveAccess(false));
  app.post(path + "/:id/review", onlySuper, csrfProtection, saveAccess(true));
}

async function applyPermanent(
  tx: AccessTx,
  id: string,
  actor: AccessActor,
  grants: Permission[],
  revision: string | null,
  reason: string,
  review: boolean,
  requestId?: string
) {
  const [target] = await tx
    .select({
      id: admins.id,
      userId: admins.userId,
      permissions: admins.permissions,
      previousDueAt: admins.accessReviewDueAt,
      eligible: sql<boolean>`${
        admins.suspendedAt
      } IS NULL AND ${moderatorEligible(sql`${admins}`)}`,
      pausedAt: admins.accessReviewPausedAt,
      overdue: sql<boolean>`${admins.accessReviewDueAt}<=statement_timestamp()`,
      revision: admins.permissionRevision,
    })
    .from(admins)
    .where(and(eq(admins.id, id), eq(admins.role, "moderator")))
    .for("update");
  if (!target || target.id === actor.id || target.revision !== revision)
    return false;
  const previous = effectivePermissions("moderator", target.permissions);
  const changed = previous.join() !== grants.join();
  if (review ? grants.some((p) => !previous.includes(p)) : !changed)
    return false;
  if (needsApproval(grants.filter((p) => !previous.includes(p)))) {
    if (!target.eligible) return false;
    if (!requestId)
      return queueSensitive(tx, actor, target, previous, grants, reason);
  }
  const overdue = review && target.overdue;
  if (overdue && !target.pausedAt) await pauseReviewAccess(tx, target);
  else if (changed) {
    await tx.delete(adminSessions).where(eq(adminSessions.adminId, target.id));
  }
  const ended =
    changed || overdue ? await reconcileTemporary(tx, target, grants) : [];
  const [updated] = await tx
    .update(admins)
    .set({
      permissions: grants,
      permissionRevision: sql`gen_random_uuid()`,
      ...(review
        ? { accessReviewDueAt: nextReview, accessReviewPausedAt: null }
        : {}),
    })
    .where(eq(admins.id, target.id))
    .returning({ dueAt: admins.accessReviewDueAt });
  const audit = {
    adminId: actor.userId,
    targetId: target.userId,
    targetType: "admin",
  };
  const details = {
    ...(requestId ? { requestId } : {}),
    previous,
    permissions: grants,
    reason,
    ...(ended.length ? { endedTemporary: ended } : {}),
  };
  if (changed)
    await tx
      .insert(adminActionLogs)
      .values({ ...audit, action: "change_moderator_access", details });
  if (review)
    await tx.insert(adminActionLogs).values({
      ...audit,
      action: "review_moderator_access",
      details: {
        ...details,
        previousDueAt: target.previousDueAt,
        dueAt: updated.dueAt,
        overdue,
      },
    });
  return updated;
}

function saveAccess(review: boolean) {
  return async (req: Request, res: Response) => {
    const parsed = update.safeParse(req.body);
    if (!z.string().uuid().safeParse(req.params.id).success || !parsed.success)
      return res.status(400).json({
        message: "Check the access selection, reason and authenticator code.",
      });
    const { permissions, revision, reason, code } = parsed.data;
    const grants = effectivePermissions("moderator", permissions);
    if (grants.length !== permissions.length)
      return res.status(400).json({
        message: "Select the required tools and remove duplicates.",
      });
    const actor = req.admin!;
    try {
      if (!(await verifyChange(actor.id, code, res))) return;
      const saved = await db.transaction((tx) =>
        applyPermanent(
          tx,
          req.params.id,
          actor,
          grants,
          revision,
          reason,
          review
        )
      );
      if (!saved)
        return res.status(409).json({
          message: review
            ? "Access changed or the review tried to add a permission. Refresh before reviewing."
            : "Access has changed or is already set. Refresh before editing.",
        });
      if ("pending" in saved) return res.status(202).json(saved);
      res.json({
        permissions: grants,
        ...(review ? { dueAt: saved.dueAt } : {}),
      });
    } catch (error) {
      if (error instanceof PendingRequest)
        return res.status(409).json({ message: error.message });
      res.status(503).json({
        message: "Unable to verify the change. Refresh before trying again.",
      });
    }
  };
}

const deadline = inactivityDeadline(sql`a`);
const warning = sql`(a.suspended_at IS NULL AND ${deadline}<=statement_timestamp()+${warningWindow})`;

function registerSessionControls(app: Express) {
  app.get(
    sessionsPath + "/warnings",
    onlySuper,
    async (_req: Request, res: Response) => {
      try {
        const { rows } =
          await db.execute(sql`SELECT count(*)::int AS total FROM admins a
        WHERE a.role='moderator' AND ${warning}`);
        res.json(rows[0]);
      } catch {
        res.status(503).json({ message: "Unable to load moderator warnings." });
      }
    }
  );
  app.get(sessionsPath, onlySuper, async (_req: Request, res: Response) => {
    try {
      const { rows: items } = await db.execute<ModeratorSessionsRow>(sql`
    SELECT a.id,u.username,a.suspended_at AS "suspendedAt",a.permission_revision AS revision,
      a.access_review_due_at<=statement_timestamp() AS "reviewOverdue",
      ${lastActivity(sql`a`)} AS "lastActivity",
      CASE WHEN a.suspended_at IS NULL THEN ${deadline} END AS "inactivityDeadline",
      ${warning} AS warning,
      EXISTS(SELECT FROM moderation_deliveries d WHERE d.key=${warningKey} AND d.sent_at IS NOT NULL) AS "warningSent",
      EXISTS(SELECT FROM moderator_inactivity_suspensions m WHERE m.admin_id=a.id AND m.suspended_at=a.suspended_at) AS "suspendedForInactivity",
      coalesce((SELECT json_agg(json_build_object(
        'id',s.id,'device',s.device,'createdAt',s.created_at AT TIME ZONE 'UTC',
        'verifiedAt',s.second_step_at AT TIME ZONE 'UTC','lastSeenAt',s.last_seen_at,
        'lastInteractionAt',s.last_interaction_at,
        'expiresAt',s.expires_at AT TIME ZONE 'UTC') ORDER BY coalesce(s.last_seen_at,s.created_at AT TIME ZONE 'UTC') DESC,s.id)
        FROM admin_sessions s WHERE s.admin_id=a.id AND a.suspended_at IS NULL
        AND a.access_review_due_at>statement_timestamp() AND ${deadline}>statement_timestamp() AND ${liveSession(
        sql`s`
      )}),'[]'::json) AS sessions
    FROM admins a JOIN users u ON u.id=a.user_id
    WHERE a.role='moderator' ORDER BY lower(u.username),a.id`);
      const { rows: events } = await db.execute<SessionEvent>(sql`
    SELECT l.id,u.username,actor.username AS actor,l.created_at AT TIME ZONE 'UTC' AS at,
       l.details->>'action' AS action,l.details->>'reason' AS reason,(l.details->>'count')::int AS count
    FROM admin_action_logs l JOIN users actor ON actor.id=l.admin_id JOIN users u ON u.id=l.target_id
    WHERE l.action='manage_moderator_sessions' AND l.target_type='admin'
    UNION ALL
    SELECT m.id,u.username,'Inactivity policy',m.suspended_at,'suspend',
      'Moderator access suspended automatically after 60 days of inactivity.',m.sessions_ended
    FROM moderator_inactivity_suspensions m JOIN admins a ON a.id=m.admin_id JOIN users u ON u.id=a.user_id
    ORDER BY at DESC,id DESC LIMIT 25`);
      res.json({ items, events, warningMailEnabled: inactivityMailEnabled() });
    } catch {
      res.status(503).json({ message: "Unable to load moderator sessions." });
    }
  });
  app.post(
    sessionsPath + "/:id",
    onlySuper,
    csrfProtection,
    async (req: Request, res: Response) => {
      const parsed = command.safeParse(req.body);
      if (
        !parsed.success ||
        !z.string().uuid().safeParse(req.params.id).success
      )
        return res.status(400).json({
          message:
            "Check the session selection, reason and authenticator code.",
        });
      const actor = req.admin!;
      const { action, revision, sessionId, code, reason } = parsed.data;
      try {
        if (!(await verifyChange(actor.id, code, res))) return;
        const result = await db.transaction(async (tx) => {
          const [target] = await tx
            .select({
              id: admins.id,
              userId: admins.userId,
              suspendedAt: admins.suspendedAt,
              revision: admins.permissionRevision,
            })
            .from(admins)
            .where(
              and(eq(admins.id, req.params.id), eq(admins.role, "moderator"))
            )
            .for("update");
          if (
            !target ||
            target.id === actor.id ||
            revision !== target.revision ||
            !!target.suspendedAt !== (action === "restore")
          )
            return;
          const count = await applySessionAction(tx, target, action, sessionId);
          if (count === undefined) return;
          await tx.insert(adminActionLogs).values({
            adminId: actor.userId,
            targetId: target.userId,
            targetType: "admin",
            action: "manage_moderator_sessions",
            details: { action, count, reason, sessionId },
          });
          return { action, count };
        });
        if (!result)
          return res.status(409).json({
            message:
              "This session or account changed. Refresh the list before trying again.",
          });
        res.json(result);
      } catch {
        res.status(503).json({
          message: "Unable to verify the result. Refresh the session list.",
        });
      }
    }
  );
}

const decisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected", "withdrawn"]),
    reason: confirmation.reason,
    code: confirmation.code,
    confirmed: confirmation.confirmed,
  })
  .strict();

function registerRequests(app: Express) {
  app.get(
    path + "/requests/alerts",
    onlySuper,
    async (req: Request, res: Response) => {
      try {
        res.json({
          ...(await accessAlertCounts(req.admin!.id)),
          mailEnabled: staffMailEnabled(),
        });
      } catch {
        res.status(503).json({ message: "Unable to load access alerts." });
      }
    }
  );
  app.post(
    path + "/requests/:id/read",
    onlySuper,
    csrfProtection,
    async (req: Request, res: Response) => {
      if (!z.string().uuid().safeParse(req.params.id).success)
        return res.status(400).json({ message: "Invalid request ID." });
      try {
        if (!(await readRejection(req.admin!.id, req.params.id)))
          return res
            .status(404)
            .json({ message: "Rejection alert unavailable." });
        res.json({ read: true });
      } catch {
        res
          .status(503)
          .json({ message: "Could not mark this rejection as read." });
      }
    }
  );
  app.get(
    path + "/requests/count",
    onlySuper,
    async (_req: Request, res: Response) => {
      try {
        res.json(await pendingCount());
      } catch {
        res.status(503).json({ message: "Unable to count pending requests." });
      }
    }
  );
  app.get(
    path + "/requests",
    onlySuper,
    async (req: Request, res: Response) => {
      const query = z
        .object({
          history: z.enum(["true", "false"]).optional(),
          unread: z.enum(["true", "false"]).optional(),
          offset: z.coerce.number().int().min(0).max(1000000).default(0),
        })
        .safeParse(req.query);
      if (!query.success)
        return res.status(400).json({ message: "Invalid request page." });
      try {
        res.json(
          await listRequests(
            req.admin!.id,
            query.data.history === "true",
            query.data.offset,
            query.data.unread === "true"
          )
        );
      } catch {
        res.status(503).json({ message: "Unable to load access requests." });
      }
    }
  );
  app.post(
    path + "/requests/:id/decision",
    onlySuper,
    csrfProtection,
    async (req: Request, res: Response) => {
      const parsed = decisionSchema.safeParse(req.body);
      if (
        !parsed.success ||
        !z.string().uuid().safeParse(req.params.id).success
      )
        return res.status(400).json({
          message: "Check the decision, reason and authenticator code.",
        });
      const { decision, code, reason } = parsed.data;
      const actor = req.admin!;
      try {
        if (!(await verifyChange(actor.id, code, res))) return;
        const status = await decideRequest(
          req.params.id,
          actor,
          decision,
          reason,
          async (tx, r) => {
            // Replay only the immutable proposal through the same validation and grant paths.
            const selection = update.shape.permissions.safeParse(r.permissions);
            if (
              !selection.success ||
              new Set(selection.data).size !== selection.data.length
            )
              return false;
            const permissions = selection.data;
            if (
              !needsApproval(permissions.filter((p) => !r.previous.includes(p)))
            )
              return false;
            if (r.hours !== null) {
              if (!r.grantUntil || r.hours < 1 || r.hours > maxTemporaryHours)
                return false;
              const result = await changeTemporaryAccess(
                tx,
                r.adminId,
                actor,
                {
                  action: "grant",
                  permissions,
                  hours: r.hours,
                  reason,
                  revision: r.revision,
                },
                { id: r.id, grantUntil: r.grantUntil }
              );
              return !!result && "action" in result;
            }
            const grants = effectivePermissions("moderator", permissions);
            if (r.grantUntil || grants.length !== permissions.length)
              return false;
            const saved = await applyPermanent(
              tx,
              r.adminId,
              actor,
              grants,
              r.revision,
              reason,
              false,
              r.id
            );
            return !!saved && "dueAt" in saved;
          }
        );
        if (status === 403)
          return res.status(403).json({
            message:
              "Only the requester may withdraw. A different super admin must approve or reject.",
          });
        if (status !== 200)
          return res.status(409).json({
            message:
              "This request expired, changed or was already decided. Refresh the list.",
          });
        res.json({ decision });
      } catch {
        res.status(503).json({
          message:
            "Unable to confirm the decision. Refresh before trying again.",
        });
      }
    }
  );
}
