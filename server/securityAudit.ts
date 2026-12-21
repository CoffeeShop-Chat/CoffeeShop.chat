import { sql, type SQL } from "drizzle-orm";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { adminActionLogs } from "@shared/schema";
import {
  auditMaxDays,
  auditMaxRows,
  auditRangeValid,
  auditFileName,
  auditSources,
  type AuditFilters,
  type AuditSummary,
} from "@shared/securityAudit";
import { requireAdmin, requireRole } from "./adminAuth";
import { verifyChange } from "./adminAccess";
import { apiLimiter, csrfProtection } from "./security";
import { db } from "./db";

const path = "/api/admin/security-audit";
const onlySuper = [requireAdmin, requireRole("super_admin"), apiLimiter];
const dates = { from: z.iso.date(), to: z.iso.date() };
const range = z.object(dates).strict().refine(auditRangeValid);
const download = z
  .object({
    ...dates,
    administrator: z.string().uuid().optional(),
    source: z.enum(auditSources),
    code: z.string().regex(/^\d{6}$/),
    confirmed: z.literal(true),
  })
  .strict()
  .refine(auditRangeValid);

// Actions use UTC timestamps without an offset. Filter each source in its
// native type, then normalize timestamps and map staff references to users.id.
function events({ from, to, administrator, source }: AuditFilters) {
  const start = sql`${from}::date::timestamp`,
    end = sql`(${to}::date+1)::timestamp`;
  const during = (column: SQL) =>
    sql`${column}>= (${start} AT TIME ZONE 'UTC') AND ${column}< (${end} AT TIME ZONE 'UTC')`;
  const actor = (column: SQL) =>
    administrator ? sql`AND ${column}=${administrator}::uuid` : sql``;
  const queries: SQL[] = [];
  if (source === "all" || source === "actions")
    queries.push(sql`
 SELECT l.id,l.created_at AT TIME ZONE 'UTC' AS occurred,l.admin_id AS user_id,
 'actions' AS source,l.action,l.target_type,l.target_id,
 CASE
  WHEN l.action='manage_moderator_sessions' AND l.details->>'action' IN ('revoke','revoke_all','suspend','restore') THEN l.details->>'action'
  WHEN l.action='confirm_reviewer_emergency_mail' AND l.details->>'outcome' IN ('confirmed','incorrect','locked') THEN l.details->>'outcome'
  WHEN l.action='test_reviewer_emergency_mail' THEN (SELECT outcome FROM reviewer_emergency_tests WHERE id=l.id)
  WHEN l.action='review_admin_sign_in' AND l.details->>'outcome' IN ('expected','concern') THEN l.details->>'outcome'
  WHEN l.action='decide_sensitive_access' AND l.details->>'decision' IN ('approved','rejected','withdrawn') THEN l.details->>'decision'
 END AS outcome,
 CASE WHEN l.action IN ('request_sensitive_access','decide_sensitive_access','change_moderator_access','grant_temporary_access')
   AND l.details->>'requestId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   THEN l.details->>'requestId' END AS access_request
 FROM admin_action_logs l WHERE l.created_at>=${start} AND l.created_at<${end} ${actor(
      sql`l.admin_id`
    )}`);
  if (source === "all" || source === "signIns")
    queries.push(sql`
 SELECT s.id,s.signed_in_at AS occurred,a.user_id,'signIns' AS source,'sign_in_alert' AS action,
 'admin' AS target_type,a.user_id AS target_id,NULL::text AS outcome,NULL::text AS access_request
 FROM admin_sign_in_alerts s JOIN admins a ON a.id=s.admin_id
 WHERE ${during(sql`s.signed_in_at`)} ${actor(sql`a.user_id`)}`);
  if (source === "all" || source === "suspensions")
    queries.push(sql`
 SELECT m.id,m.suspended_at AS occurred,a.user_id,'suspensions' AS source,'automatic_inactivity_suspension' AS action,
 'admin' AS target_type,a.user_id AS target_id,NULL::text AS outcome,NULL::text AS access_request
 FROM moderator_inactivity_suspensions m JOIN admins a ON a.id=m.admin_id
 WHERE ${during(sql`m.suspended_at`)} ${actor(sql`a.user_id`)}`);
  return sql.join(queries, sql` UNION ALL `);
}
const fields = [
  "occurred_at_utc",
  "event_id",
  "source",
  "administrator_user_id",
  "administrator_username",
  "action",
  "target_type",
  "target_id",
  "outcome",
  "access_request_id",
] as const;
type RecordRow = Record<(typeof fields)[number], string | null>;
function cell(value: string | null) {
  // Quoting alone does not prevent a spreadsheet from interpreting a formula.
  const plain = (value ?? "").replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " ");
  const safe = /^[\s\u200b-\u200f]*[=+@\-＝＋－＠]/u.test(plain)
    ? "'" + plain
    : plain;
  return '"' + safe.replace(/"/g, '""') + '"';
}
function csv(rows: RecordRow[]) {
  return (
    "\ufeff" +
    fields.join(",") +
    "\r\n" +
    rows
      .map((row) => fields.map((field) => cell(row[field])).join(","))
      .join("\r\n") +
    "\r\n"
  );
}

export function registerSecurityAudit(app: Express) {
  app.get(path, onlySuper, async (req: Request, res: Response) => {
    const input = range.safeParse(req.query);
    if (!input.success)
      return res
        .status(400)
        .json({
          message:
            "Choose up to " +
            auditMaxDays +
            " UTC days ending today or earlier.",
        });
    const userId = req.admin!.userId;
    try {
      const administrators = await db.transaction(async (tx) => {
        await tx
          .insert(adminActionLogs)
          .values({
            adminId: userId,
            action: "view_security_audit",
            targetType: "admin",
            targetId: userId,
            details: input.data,
          });
        const { rows } = await tx.execute<AuditSummary>(sql`
 WITH events AS (${events({ ...input.data, source: "all" })}),
 counts AS (SELECT user_id,count(*) FILTER (WHERE source='actions')::int AS actions,
 count(*) FILTER (WHERE source='signIns')::int AS signins,
 count(*) FILTER (WHERE source='suspensions')::int AS suspensions
 FROM events GROUP BY user_id)
 SELECT u.id AS "userId",u.username,coalesce(c.actions,0) AS actions,
 coalesce(c.signins,0) AS "signIns",coalesce(c.suspensions,0) AS suspensions
 FROM admins a FULL JOIN counts c ON a.user_id=c.user_id
 JOIN users u ON u.id=coalesce(a.user_id,c.user_id)
 ORDER BY lower(u.username),u.id`);
        return rows;
      });
      res.json({ administrators });
    } catch {
      res.status(503).json({ message: "Unable to load the audit summary." });
    }
  });
  app.post(
    path + "/export",
    onlySuper,
    csrfProtection,
    async (req: Request, res: Response) => {
      const input = download.safeParse(req.body);
      if (!input.success)
        return res
          .status(400)
          .json({
            message:
              "Check the dates, administrator, event type and confirmation.",
          });
      const { code, confirmed, ...filters } = input.data;
      const actor = req.admin!;
      try {
        if (!(await verifyChange(actor.id, code, res))) return;
        const rows = await db.transaction(async (tx) => {
          const result = await tx.execute<RecordRow>(sql`
 WITH events AS (${events(filters)})
 SELECT to_char(e.occurred AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at_utc,
 e.id AS event_id,e.source,e.user_id AS administrator_user_id,u.username AS administrator_username,
 e.action,e.target_type,e.target_id,e.outcome,e.access_request AS access_request_id
 FROM events e JOIN users u ON u.id=e.user_id
 ORDER BY e.occurred DESC,e.source,e.id DESC LIMIT ${auditMaxRows + 1}`);
          if (result.rows.length && result.rows.length <= auditMaxRows) {
            // The export's own log entry belongs to subsequent reports. Never release
            // a download if this insert or its commit fails.
            await tx
              .insert(adminActionLogs)
              .values({
                adminId: actor.userId,
                action: "export_security_audit",
                targetType: "admin",
                targetId: filters.administrator ?? actor.userId,
                details: { ...filters, rows: result.rows.length },
              });
          }
          return result.rows;
        });
        if (!rows.length)
          return res
            .status(409)
            .json({
              message:
                "No matching events. Refresh the summary and check the filters.",
            });
        if (rows.length > auditMaxRows)
          return res
            .status(413)
            .json({
              message:
                "Too many events. Narrow the date range, administrator or event type.",
            });
        res
          .set({
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition":
              'attachment; filename="' + auditFileName(filters) + '"',
            "X-Content-Type-Options": "nosniff",
            "X-Audit-Row-Count": String(rows.length),
            "Cache-Control": "private, no-store",
          })
          .send(csv(rows));
      } catch {
        res
          .status(503)
          .json({
            message:
              "The audit export could not be completed. Try again with a fresh code.",
          });
      }
    }
  );
}
