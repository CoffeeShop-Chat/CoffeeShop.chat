import {
  followUpCounts,
  listFollowUps,
  listFollowUpReviews,
  changeFollowUp,
} from "./incidentFollowUps";
import { randomUUID } from "node:crypto";
import { readReviewTurnaround } from "./reviewTurnaround";
import { currentReviewTrend } from "./incidentFollowUpMail";
import { confirmEmergencyReceipt, testEmergencyMail } from "./emergencyMailTest";
import { readReviewerReadiness } from "./reviewerReadiness";
import {
  readTrendSettings,
  listTrendHistory,
  rollbackTrendSettings,
  saveTrendSettings,
  trendSettingValue,
} from "./reviewTrendSettings";
import { listWeeklyReviews } from "./weeklyReviews";
import { eq, sql } from "drizzle-orm";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import {
  adminActionLogs,
  adminLockdownAlerts,
  adminLockdownIncidents,
  serverSettings,
} from "@shared/schema";
import {
  acknowledgmentMinutes,
  lockdownMinutes,
  type LockdownStatus,
} from "@shared/adminLockdown";
import { requireAdmin, requireRole } from "./adminAuth";
import { verifyChange } from "./adminAccess";
import { db } from "./db";
import { activeSuper, type AccessActor } from "./accessRequests";
import {
  pendingLockdownAlerts,
  recentLockdownAlerts,
  requestLockdownAlerts,
} from "./lockdownAlerts";
import { streamLockdown } from "./lockdownStream";
import { staffMailEnabled } from "./emailService";
import { readIncident } from "./lockdownIncidents";
import { activeIncident, lockdownActive, lockdownKey } from "./lockdownPolicy";
import { apiLimiter, csrfProtection, sanitizeText } from "./security";
import { liveSession } from "./sessionClock";

const path = "/api/admin/lockdown";
const onlySuper = [requireAdmin, requireRole("super_admin"), apiLimiter];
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
const input = z.discriminatedUnion("action", [
  z
    .object({
      ...confirmation,
      action: z.enum(["start", "extend"]),
      minutes: z.literal(lockdownMinutes),
    })
    .strict(),
  z.object({ ...confirmation, action: z.literal("end") }).strict(),
]);
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function currentLockdown() {
  return (
    await db.execute<{ active: string | null }>(
      sql`SELECT ${activeIncident} AS active`
    )
  ).rows[0].active;
}

async function status(
  tx: Tx | typeof db,
  actor: AccessActor
): Promise<LockdownStatus> {
  const {
    rows: [row],
  } = await tx.execute<LockdownStatus>(sql`
 SELECT ${lockdownActive} AS active,s.value->>'incidentId' AS "incidentId",s.value->>'revision' AS revision,s.value->>'until' AS until,
 s.updated_at AT TIME ZONE 'UTC' AS "changedAt",u.username AS "changedBy",
 coalesce((s.value->>'sessionsEnded')::int,0) AS "sessionsEnded",
 ${trendSettingValue} AS "trendSettings",
 ${followUpCounts(
   actor
 )} AS "followUps", totals.sessions, totals.pending, ${recentLockdownAlerts} AS alerts, ${pendingLockdownAlerts} AS "pendingAlerts"
 FROM (SELECT count(*) FILTER(WHERE sess.second_step_at IS NOT NULL)::int AS sessions,
              count(*) FILTER(WHERE sess.second_step_at IS NULL)::int AS pending
   FROM admin_sessions sess JOIN admins a ON a.id=sess.admin_id
   WHERE a.role='moderator' AND ${liveSession(sql`sess`)}) totals
 LEFT JOIN server_settings s ON s.key=${lockdownKey}
 LEFT JOIN users u ON u.id=s.updated_by`);
  const trendSettings = readTrendSettings(row.trendSettings);
  return {
    ...row,
    trendSettings,
    mailEnabled: staffMailEnabled(),
    reviewTrendAlert: currentReviewTrend(Date.now(), trendSettings.thresholds),
    pendingAlerts: {
      total: row.pendingAlerts.total,
      items: row.pendingAlerts.items.map((item) => ({
        ...item,
        occurredAt: new Date(item.occurredAt).toISOString(),
        dueAt: new Date(item.dueAt).toISOString(),
      })),
    },
    alerts: row.alerts.map((alert) => ({
      ...alert,
      acknowledgedAt:
        alert.acknowledgedAt && new Date(alert.acknowledgedAt).toISOString(),
      occurredAt: new Date(alert.occurredAt).toISOString(),
      deadline: alert.deadline && new Date(alert.deadline).toISOString(),
    })),
    changedAt: row.changedAt && new Date(row.changedAt).toISOString(),
  };
}

async function change(
  actor: { id: string; userId: string },
  command: z.infer<typeof input>
) {
  return db.transaction(async (tx) => {
    // Serialize start, extension and release, including the first ever activation.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(8472013012)`);
    const previous = await status(tx, actor);
    const { action, revision, reason } = command;
    if (
      previous.revision !== revision ||
      previous.active !== (action !== "start")
    )
      return;
    const signer =
      await tx.execute(sql`SELECT 1 FROM admins WHERE id=${actor.id} AND user_id=${actor.userId}
   AND role='super_admin' AND suspended_at IS NULL AND two_step_enabled_at IS NOT NULL`);
    if (!signer.rows.length) return;
    let impact:
      | { sessions: number; pending: number; moderators: number }
      | undefined;
    if (action === "start") {
      // Lock in the same order as permission decisions. Rotate revisions to
      // invalidate outstanding access proposals and password checks in flight.
      await tx.execute(
        sql`SELECT id FROM admins WHERE role='moderator' ORDER BY id FOR UPDATE`
      );
      await tx.execute(
        sql`UPDATE admins SET permission_revision=gen_random_uuid() WHERE role='moderator'`
      );
      const {
        rows: [removed],
      } = await tx.execute<NonNullable<typeof impact>>(sql`
   WITH revoked AS (
    DELETE FROM admin_sessions sess USING admins a
    WHERE a.id=sess.admin_id AND a.role='moderator'
    RETURNING sess.admin_id,sess.second_step_at,${liveSession(
      sql`sess`
    )} AS live
    ) SELECT count(*) FILTER (WHERE second_step_at IS NOT NULL)::int AS sessions,
              count(*) FILTER (WHERE second_step_at IS NULL)::int AS pending,
              count(DISTINCT admin_id)::int AS moderators FROM revoked WHERE live`);
      impact = removed;
    }
    const {
      rows: [clock],
    } = await tx.execute<{ now: string }>(sql`SELECT clock_timestamp() AS now`);
    const now = new Date(clock.now);
    const start =
      action === "extend" ? Date.parse(previous.until!) : now.getTime();
    const until =
      action === "end"
        ? null
        : new Date(start + command.minutes * 60_000).toISOString();
    const incidentId = impact ? randomUUID() : previous.incidentId;
    const sessionsEnded = impact
      ? impact.sessions + impact.pending
      : previous.sessionsEnded;
    if (impact) {
      await tx.insert(adminLockdownIncidents).values({
        id: incidentId!,
        startedAt: now,
        startedBy: actor.userId,
        until: new Date(until!),
        ...impact,
      });
    } else if (incidentId) {
      await tx
        .update(adminLockdownIncidents)
        .set(
          until
            ? { until: new Date(until), extensions: sql`extensions + 1` }
            : { endedAt: now, endedBy: actor.userId }
        )
        .where(eq(adminLockdownIncidents.id, incidentId));
    }
    if (incidentId) {
      // Move or cancel a scheduled expiration before it can be delivered.
      await tx.execute(sql`DELETE FROM admin_lockdown_alerts
        WHERE incident_id=${incidentId} AND kind='expired'`);
      await tx.insert(adminLockdownAlerts).values({
        incidentId,
        kind: action,
        occurredAt: now,
        ackDueAt:
          action === "start"
            ? new Date(now.getTime() + acknowledgmentMinutes * 60_000)
            : null,
        deadline: until ? new Date(until) : null,
      });
      if (until)
        await tx.insert(adminLockdownAlerts).values({
          incidentId,
          kind: "expired",
          occurredAt: new Date(until),
        });
    }
    const value = { revision: randomUUID(), until, sessionsEnded, incidentId };
    const record = {
      key: lockdownKey,
      value,
      updatedBy: actor.userId,
      updatedAt: now,
    };
    await tx
      .insert(serverSettings)
      .values(record)
      .onConflictDoUpdate({ target: serverSettings.key, set: record });
    await tx.insert(adminActionLogs).values({
      adminId: actor.userId,
      action:
        action === "start"
          ? "start_admin_lockdown"
          : action === "extend"
          ? "extend_admin_lockdown"
          : "end_admin_lockdown",
      targetType: "server_settings",
      targetId: "00000000-0000-0000-0000-000000000000",
      details: {
        incidentId,
        reason,
        previousUntil: previous.until,
        until,
        revision: value.revision,
        sessionsEnded: action === "start" ? sessionsEnded : 0,
      },
    });
    return status(tx, actor);
  });
}

const acknowledgment = z.object({ confirmed: z.literal(true) }).strict();

async function acknowledge(req: Request, res: Response) {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success || !acknowledgment.safeParse(req.body).success)
    return res.status(400).json({ message: "Confirm the alert you reviewed." });
  const actor = req.admin!;
  try {
    const updated = await db.transaction(async (tx) => {
      // First acknowledgment wins across all admin sessions and servers.
      const {
        rows: [alert],
      } = await tx.execute<{
        kind: string;
        incident_id: string;
        overdue: boolean;
      }>(sql`
        UPDATE admin_lockdown_alerts e
        SET acknowledged_by=${actor.userId}, acknowledged_at=clock_timestamp()
        WHERE e.id=${id.data} AND e.kind IN ('start','spike')
          AND e.ack_due_at IS NOT NULL AND e.acknowledged_at IS NULL
          AND e.occurred_at<=statement_timestamp()
          AND EXISTS(SELECT FROM admins a WHERE a.id=${
            actor.id
          } AND a.user_id=${actor.userId}
            AND ${activeSuper(sql`a`)})
        RETURNING kind,incident_id,acknowledged_at>=ack_due_at AS overdue`);
      if (!alert) return false;
      await tx.insert(adminActionLogs).values({
        adminId: actor.userId,
        action: "acknowledge_lockdown_alert",
        targetType: "lockdown_alert",
        targetId: id.data,
        details: {
          kind: alert.kind,
          incidentId: alert.incident_id,
          overdue: alert.overdue,
        },
      });
      return true;
    });
    if (!updated)
      return res.status(409).json({
        message:
          "This alert is no longer available for acknowledgment. Refresh the list.",
      });
    res.json({ acknowledged: true });
  } catch {
    res.status(503).json({
      message:
        "Could not confirm acknowledgment. Refresh the list before trying again.",
    });
  }
}

export function registerAdminLockdown(app: Express) {
  app.get(path + "/follow-ups", onlySuper, listFollowUps);
  app.get(path + "/follow-ups/readiness", onlySuper, readReviewerReadiness);
  app.post(
    path + "/follow-ups/readiness/test-email",
    onlySuper,
    csrfProtection,
    testEmergencyMail
  );
  app.post(
    path + "/follow-ups/readiness/confirm-receipt",
    onlySuper,
    csrfProtection,
    confirmEmergencyReceipt
  );
  app.get(path + "/follow-ups/turnaround", onlySuper, readReviewTurnaround);
  app.get(path + "/follow-ups/weekly-reviews", onlySuper, listWeeklyReviews);
  app.get(path + "/follow-ups/:id/reviews", onlySuper, listFollowUpReviews);
  app.post(path + "/follow-ups", onlySuper, csrfProtection, changeFollowUp);
  app.get(
    path + "/follow-ups/trend-thresholds/history",
    onlySuper,
    listTrendHistory
  );
  app.post(
    path + "/follow-ups/trend-thresholds/rollback",
    onlySuper,
    csrfProtection,
    rollbackTrendSettings
  );
  app.post(
    path + "/follow-ups/trend-thresholds",
    onlySuper,
    csrfProtection,
    saveTrendSettings
  );
  app.post(
    path + "/alerts/:id/acknowledge",
    onlySuper,
    csrfProtection,
    acknowledge
  );
  app.get(path + "/events", onlySuper, streamLockdown);
  app.get(path + "/incidents", onlySuper, readIncident);
  app.get(path, onlySuper, async (req: Request, res: Response) => {
    try {
      res.json(await status(db, req.admin!));
    } catch {
      res.status(503).json({ message: "Unable to check lockdown status." });
    }
  });
  app.post(
    path,
    onlySuper,
    csrfProtection,
    async (req: Request, res: Response) => {
      const parsed = input.safeParse(req.body);
      if (!parsed.success)
        return res.status(400).json({
          message:
            "Check the action, duration, reason, confirmation and authenticator code.",
        });
      try {
        if (!(await verifyChange(req.admin!.id, parsed.data.code, res))) return;
        const result = await change(req.admin!, parsed.data);
        if (!result)
          return res.status(409).json({
            message:
              "Lockdown status changed. Refresh and review it before trying again.",
          });
        requestLockdownAlerts();
        res.json(result);
      } catch {
        res.status(503).json({
          message:
            "Could not confirm the lockdown change. Refresh before trying again.",
        });
      }
    }
  );
}
