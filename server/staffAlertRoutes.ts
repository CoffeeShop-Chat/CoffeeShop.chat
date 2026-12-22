import type { Express, Request, Response, NextFunction } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { adminActionLogs, serverSettings } from "@shared/schema";
import {
  thresholdSchema,
  type StaffAlert,
  type StaffAlertDetail,
} from "@shared/staffAlerts";
import { db } from "./db";
import { readThresholds, scanStaffAlerts, staffAlertLock, thresholdKey } from "./staffSignals";
import { requireAdmin, requireRole } from "./adminAuth";
import { apiLimiter, csrfProtection, sanitizeText } from "./security";

const path = "/api/admin/staff-alerts";
const uuid = z.string().uuid();
const listInput = z
  .object({
    stage: z.enum(["open", "closed"]).default("open"),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();
const disposition = z
  .object({
    viewId: uuid,
    confirmed: z.literal(true),
    outcome: z.enum(["expected", "inconclusive", "addressed"]),
    note: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .transform((s) => sanitizeText(s, 500))
      .refine((s) => /[\p{L}\p{N}]/u.test(s)),
  })
  .strict();
const summary = sql`a.id,COALESCE(u.username,'(deleted account)') AS moderator,a.rule,a.hits AS count,a.total,a.threshold,
 a.opened_at AS "openedAt",a.last_at AS "lastAt",a.closed_at AS "closedAt"`;
const visible = (actor: string) =>
  // LEFT JOIN: an alert outlives the staff account it is about (2026-12-22).
  sql`FROM staff_alerts a LEFT JOIN users u ON u.id=a.moderator_id WHERE a.moderator_id IS DISTINCT FROM ${actor}`;
const unavailable = (res: Response) =>
  res
    .status(503)
    .json({ message: "Staff alert review unavailable. Refresh to retry." });

export function registerStaffAlertRoutes(app: Express) {
  app.use(
    path,
    (_req: Request, res: Response, next: NextFunction) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireAdmin,
    requireRole("super_admin"),
    apiLimiter
  );
  app.get(path + "/count", async (req: Request, res: Response) => {
    try {
      const {
        rows: [counts],
      } = await db.execute(
        sql`SELECT count(*)::int AS open ${visible(
          req.admin!.userId
        )} AND a.closed_at IS NULL`
      );
      res.json(counts);
    } catch {
      unavailable(res);
    }
  });
  app.get(path, async (req: Request, res: Response) => {
    const parsed = listInput.safeParse(req.query);
    if (!parsed.success) return res.sendStatus(400);
    const { stage, offset } = parsed.data;
    const adminId = req.admin!.userId;
    try {
      await scanStaffAlerts();
      const data = await db.transaction(async (tx) => {
        await tx.insert(adminActionLogs).values({
          adminId,
          action: "view_staff_alerts",
          targetType: "admin",
          targetId: adminId,
          details: { stage, offset },
        });
        const { rows } =
          await tx.execute<StaffAlert>(sql`SELECT ${summary} ${visible(adminId)}
         AND (a.closed_at IS NULL)=${stage === "open"}
         ORDER BY coalesce(a.closed_at,a.last_at) DESC,a.id LIMIT 21 OFFSET ${offset}`);
        const {
          rows: [counts],
        } = await tx.execute(
          sql`SELECT count(*)::int AS open ${visible(
            adminId
          )} AND a.closed_at IS NULL`
        );
        return {
          items: rows.slice(0, 20),
          more: rows.length > 20,
          open: counts.open,
          thresholds: await readThresholds(tx),
        };
      });
      res.json(data);
    } catch {
      unavailable(res);
    }
  });
  app.post(
    path + "/thresholds",
    csrfProtection,
    async (req: Request, res: Response) => {
      const input = z
        .object({
          thresholds: thresholdSchema,
          previous: thresholdSchema,
          confirmed: z.literal(true),
        })
        .strict()
        .safeParse(req.body);
      if (!input.success)
        return res
          .status(400)
          .json({ message: "Check all thresholds and confirm the changes." });
      const adminId = req.admin!.userId;
      try {
        const saved = await db.transaction(async (tx) => {
          await tx.execute(staffAlertLock);
          const old = await readThresholds(tx);
          if (JSON.stringify(old) !== JSON.stringify(input.data.previous))
            return false;
          const next = input.data.thresholds;
          const setting = {
            key: thresholdKey,
            value: next,
            updatedAt: new Date(),
            updatedBy: adminId,
          };
          await tx
            .insert(serverSettings)
            .values(setting)
            .onConflictDoUpdate({ target: serverSettings.key, set: setting });
          await tx.insert(adminActionLogs).values({
            adminId,
            action: "set_staff_thresholds",
            targetType: "server_settings",
            targetId: adminId,
            details: { old, next },
          });
          return true;
        });
        if (!saved)
          return res
            .status(409)
            .json({ message: "Thresholds changed. Refresh before saving." });
        res.json({ saved: true });
      } catch {
        unavailable(res);
      }
    }
  );
  app.get(path + "/:id", async (req: Request, res: Response) => {
    const id = req.params.id;
    if (!uuid.safeParse(id).success) return res.sendStatus(400);
    const adminId = req.admin!.userId;
    try {
      const data = await db.transaction(async (tx) => {
        const {
          rows: [row],
        } = await tx.execute<
          StaffAlert &
            Pick<StaffAlertDetail, "outcome" | "note" | "reviewedBy"> & {
              revision: string;
            }
        >(sql`
         SELECT ${summary},a.outcome,a.note,a.revision,(SELECT username FROM users WHERE id=a.reviewed_by) AS "reviewedBy"
         ${visible(adminId)} AND a.id=${id} FOR SHARE OF a`);
        if (!row) return;
        const { revision, ...detail } = row;
        const [view] = await tx
          .insert(adminActionLogs)
          .values({
            adminId,
            action: "view_staff_alert",
            targetType: "staff_alert",
            targetId: id,
            details: { revision },
          })
          .returning({ id: adminActionLogs.id });
        // Only fixed labels, references, names and numeric export counts leave the audit log.
        const { rows: events } = await tx.execute<
          StaffAlertDetail["events"][number]
        >(sql`
         SELECT l.created_at AT TIME ZONE 'UTC' AS at,e->>'label' AS label,
            account.username AS account,account.id AS "accountId",coalesce(r.id,p.id) AS "caseId",
            l.id AS source,issuer.username AS issuer,staff_target.username AS "staffTarget",
            CASE WHEN a.rule='exports' AND l.action='export_security_audit'
               AND l.details->>'rows' ~ '^[1-9][0-9]{0,8}$' THEN (l.details->>'rows')::int END AS "exportRows"
         FROM staff_alerts a CROSS JOIN LATERAL jsonb_array_elements(a.events) e
         JOIN admin_action_logs l ON l.id=(e->>'id')::uuid
         LEFT JOIN user_reports r ON l.target_type='report' AND r.id=l.target_id
         LEFT JOIN post_reports p ON l.target_type='report' AND p.id=l.target_id
         LEFT JOIN posts live ON live.id=p.post_id
         LEFT JOIN users account ON account.id=CASE WHEN l.target_type='user' THEN l.target_id
           ELSE coalesce(r.reported_user_id,live.user_id,(SELECT sender_id FROM report_evidence pe
             WHERE pe.report_id=p.id AND pe.message_id=p.post_id AND pe.message_type='post' LIMIT 1)) END
         LEFT JOIN users staff_target ON a.rule IN ('requests','permissions')
           AND l.target_type='admin' AND staff_target.id=l.target_id
         LEFT JOIN users issuer ON l.action='unban_user' AND issuer.id::text=l.details->>'issuer'
         WHERE a.id=${id} AND l.admin_id=a.moderator_id ORDER BY l.created_at DESC,l.id DESC`);
        return { ...detail, viewId: view.id, events };
      });
      if (!data) return res.sendStatus(404);
      res.json(data);
    } catch {
      unavailable(res);
    }
  });
  app.post(
    path + "/:id/resolve",
    csrfProtection,
    async (req: Request, res: Response) => {
      const id = req.params.id;
      const parsed = disposition.safeParse(req.body);
      if (!uuid.safeParse(id).success || !parsed.success)
        return res.sendStatus(400);
      const { viewId, note, outcome } = parsed.data;
      const adminId = req.admin!.userId;
      try {
        await scanStaffAlerts();
        const saved = await db.transaction(async (tx) => {
          // Serialize closing with background scans so an older snapshot
          // cannot reinsert an alert just after its open slot is released.
          await tx.execute(staffAlertLock);
          const { rows } = await tx.execute(sql`
         UPDATE staff_alerts a SET closed_at=clock_timestamp(),reviewed_by=${adminId},note=${note},outcome=${outcome}
         WHERE a.id=${id} AND a.moderator_id IS DISTINCT FROM ${adminId} AND a.closed_at IS NULL
         AND EXISTS(SELECT FROM admin_action_logs v WHERE v.id=${viewId} AND v.admin_id=${adminId}
           AND v.target_id=a.id AND v.target_type='staff_alert' AND v.action='view_staff_alert'
           AND v.details->>'revision'=a.revision::text AND v.created_at>=(now() AT TIME ZONE 'UTC')-interval '30 minutes')
         RETURNING a.id`);
          if (!rows.length) return false;
          await tx.insert(adminActionLogs).values({
            adminId,
            action: "resolve_staff_alert",
            targetType: "staff_alert",
            targetId: id,
            details: { outcome },
          });
          return true;
        });
        if (!saved)
          return res.status(409).json({
            message: "Reopen the alert to review its current timeline.",
          });
        res.json({ closed: true });
      } catch {
        unavailable(res);
      }
    }
  );
}
