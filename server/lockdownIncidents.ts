import {
  acknowledgmentMinutes,
  spikeCooldownMinutes,
  spikeLimit,
  spikeWindowSeconds,
} from "@shared/adminLockdown";
import { requestLockdownAlerts } from "./lockdownAlerts";
import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type {
  BlockedAction,
  IncidentPage,
  IncidentReport,
} from "@shared/adminLockdown";
import { adminActionLogs } from "@shared/schema";
import { db } from "./db";

// Only use registered templates. Never persist paths, request data or identities
// from a rejected request, which may not have passed CSRF validation.
export function blockedCategory(req: Request): BlockedAction {
  const route = req.route?.path;
  if (route === "/api/admin/security-audit/export") return "export";
  if (typeof route !== "string") return "other";
  if (/^\/api\/admin\/moderator-(access|sessions)(\/|$)/.test(route))
    return "access";
  if (
    /^\/api\/admin\/(users|reports|posts|post-reports|ip-bans|moderation)(\/|$)/.test(
      route
    )
  )
    return "users";
  return "other";
}

export async function recordBlock(id: string, category: BlockedAction) {
  if (id === "legacy") return;
  // Bind to the incident observed at authorization, even if a new lockdown
  // starts before this write. Counter failure must never authorize a request.
  try {
    // Serialize counters and the rolling window on the incident row. The
    // previous nine timestamps suffice to test a ten-request threshold.
    const { rows } = await db.execute(sql`
      WITH locked AS MATERIALIZED (
        SELECT id,recent_blocks,last_spike_at,until,ended_at
        FROM admin_lockdown_incidents WHERE id=${id} FOR UPDATE
      ), sample AS MATERIALIZED (
        SELECT *,clock_timestamp() AS at FROM locked
      ), measured AS (
        SELECT *,ended_at IS NULL AND until>at
          AND recent_blocks[${
            spikeLimit - 1
          }]>at-make_interval(secs=>${spikeWindowSeconds}::int)
          AND (last_spike_at IS NULL OR last_spike_at<=at-make_interval(mins=>${spikeCooldownMinutes}::int))
          AS spike FROM sample
      ), updated AS (
        UPDATE admin_lockdown_incidents i
        SET blocked=jsonb_set(i.blocked,ARRAY[${category}::text],
              to_jsonb(coalesce((i.blocked->>${category}::text)::bigint,0)+1)),
            recent_blocks=array_prepend(m.at,m.recent_blocks[1:${
              spikeLimit - 2
            }]),
            last_spike_at=CASE WHEN m.spike THEN m.at ELSE i.last_spike_at END
        FROM measured m WHERE i.id=m.id RETURNING i.id,m.spike,m.at
      )
      INSERT INTO admin_lockdown_alerts(incident_id,kind,occurred_at,ack_due_at)
      SELECT id,'spike',at,at+make_interval(mins=>${acknowledgmentMinutes}::int) FROM updated WHERE spike RETURNING id`);
    if (rows.length) requestLockdownAlerts();
  } catch {
    console.error("Failed to count a blocked lockdown request.");
  }
}

const page = z
  .object({
    offset: z
      .string()
      .regex(/^(0|[1-9]\d{0,5})$/)
      .optional(),
  })
  .strict();

export async function readIncident(req: Request, res: Response) {
  const parsed = page.safeParse(req.query);
  if (!parsed.success)
    return res.status(400).json({ message: "Invalid report offset." });
  const offset = Number(parsed.data.offset ?? 0);
  try {
    const result = await db.transaction(async (tx): Promise<IncidentPage> => {
      // The timestamp on admin_action_logs is UTC without zone. Keep the
      // half-open window on its indexed column and exclude unrelated actions.
      const {
        rows: [row],
      } = await tx.execute<IncidentReport & { more: boolean }>(sql`
        WITH recent AS (
          SELECT * FROM admin_lockdown_incidents
          ORDER BY started_at DESC,id DESC LIMIT 2 OFFSET ${offset}
        ), incident AS (SELECT * FROM recent ORDER BY started_at DESC,id DESC LIMIT 1)
        SELECT i.id,i.started_at AS "startedAt",starter.username AS "startedBy",
          i.until,i.ended_at AS "endedAt",ender.username AS "endedBy",
          CASE WHEN i.ended_at IS NOT NULL THEN 'released'
            WHEN i.until<=statement_timestamp() THEN 'expired' ELSE 'active' END AS state,
          i.extensions,i.moderators,i.sessions,i.pending,i.blocked,
          (SELECT count(*)>1 FROM recent) AS more,
          coalesce((
            SELECT jsonb_object_agg(category,n) FROM (
              SELECT CASE
                WHEN action='manage_moderator_sessions' AND details->>'action'='suspend' THEN 'suspend'
                WHEN action='manage_moderator_sessions' AND details->>'action' IN ('revoke','revoke_all') THEN 'revoke'
                WHEN action='review_admin_sign_in' AND details->>'outcome' IN ('expected','concern') THEN details->>'outcome'
                WHEN action IN ('change_password','reset_password','enable_two_step','regenerate_backup_codes','move_two_step') THEN 'credentials'
                WHEN action='pause_feature' THEN 'pause'
                WHEN action='emergency_hold' THEN 'hold'
                WHEN action='decide_approval' AND details->>'kind'='emergency'
                  AND details->>'status' IN ('confirmed','released') THEN details->>'status'
              END AS category,count(*)::int AS n
              FROM admin_action_logs
              WHERE created_at >= (i.started_at AT TIME ZONE 'UTC')
                AND created_at < (least(i.until,i.ended_at,statement_timestamp()) AT TIME ZONE 'UTC')
                AND action IN ('manage_moderator_sessions','review_admin_sign_in','change_password','reset_password',
                  'enable_two_step','regenerate_backup_codes','move_two_step','pause_feature','emergency_hold','decide_approval')
              GROUP BY 1
            ) counts WHERE category IS NOT NULL
          ),'{}'::jsonb) AS recovery
        FROM incident i LEFT JOIN users starter ON starter.id=i.started_by
          LEFT JOIN users ender ON ender.id=i.ended_by`);
      if (!row) return { report: null, more: false };
      const { more, ...report } = row;
      report.startedAt = new Date(report.startedAt).toISOString();
      report.until = new Date(report.until).toISOString();
      if (report.endedAt)
        report.endedAt = new Date(report.endedAt).toISOString();
      await tx.insert(adminActionLogs).values({
        action: "view_lockdown_incident",
        adminId: req.admin!.userId,
        targetType: "lockdown",
        targetId: report.id,
      });
      return { report, more };
    });
    res.json(result);
  } catch {
    res.status(503).json({ message: "Unable to load the lockdown report." });
  }
}
