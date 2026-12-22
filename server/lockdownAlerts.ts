import { sql } from "drizzle-orm";
import type { LockdownAlert } from "@shared/adminLockdown";
import { db } from "./db";
import { activeSuper } from "./accessRequests";
import { sendLockdownAlert, staffMailEnabled } from "./emailService";

// Expiry is scheduled in the same transaction as activation. Future rows
// remain invisible until the database clock reaches the current deadline.
export const recentLockdownAlerts = sql`coalesce((
  SELECT json_agg(item ORDER BY item."occurredAt" DESC,item.id DESC) FROM (
    SELECT e.id,e.kind,e.occurred_at AS "occurredAt",e.deadline,
      e.acknowledged_at AS "acknowledgedAt",u.username AS "acknowledgedBy"
    FROM admin_lockdown_alerts e LEFT JOIN users u ON u.id=e.acknowledged_by
    WHERE e.occurred_at BETWEEN statement_timestamp()-interval '24 hours' AND statement_timestamp()
    ORDER BY e.occurred_at DESC,e.id DESC LIMIT 5
  ) item
),'[]'::json)`;

// Keep the oldest outstanding alerts visible even after the incident closes
// or the five most recent notices have changed.
export const pendingCondition = sql`ack_due_at IS NOT NULL AND acknowledged_at IS NULL
  AND occurred_at<=statement_timestamp() AND kind IN ('start','spike')`;
export const pendingLockdownAlerts = sql`(
  SELECT json_build_object('total',coalesce(max(item.total),0),
    'items',coalesce(json_agg(to_jsonb(item)-'total' ORDER BY item."dueAt",item.id),'[]'::json))
  FROM (
    SELECT id,kind,occurred_at AS "occurredAt",ack_due_at AS "dueAt",
      ack_due_at<=statement_timestamp() AS overdue,count(*) OVER ()::int AS total
    FROM admin_lockdown_alerts WHERE ${pendingCondition}
    ORDER BY ack_due_at,id LIMIT 5
  ) item
)`;

// Advance overdue mail to the reminder stage instead of replaying an old
// initial notice after downtime. The same predicate runs before each send.
const reminder = sql`coalesce(e.ack_due_at<=statement_timestamp(),false)`;
const eligible = sql`
  FROM admin_lockdown_alerts e JOIN admins a ON ${activeSuper(sql`a`)}
  AND (a.two_step_enabled_at AT TIME ZONE 'UTC') <=
    CASE WHEN ${reminder} THEN e.ack_due_at ELSE e.occurred_at END
  WHERE e.occurred_at BETWEEN statement_timestamp()-interval '1 hour' AND statement_timestamp()
    AND (NOT ${reminder} OR (e.acknowledged_at IS NULL AND e.kind IN ('start','spike')))`;

export async function deliverLockdownAlerts(send: typeof sendLockdownAlert) {
  const { rows } = await db.execute<{
    key: string;
    event: string;
    recipient: string;
    reminder: boolean;
  }>(sql`
    WITH candidates AS (
      SELECT e.id AS event,a.id AS recipient,e.occurred_at,
        ${reminder} AS reminder,
        'lockdown/' || e.id || '/' || a.id || CASE WHEN ${reminder} THEN '/reminder' ELSE '' END AS key ${eligible}
    ), claimed AS (
      INSERT INTO moderation_deliveries(key)
      SELECT c.key FROM candidates c LEFT JOIN moderation_deliveries d USING(key)
      WHERE d.sent_at IS NULL AND (d.claimed_at IS NULL OR d.claimed_at<now()-interval '5 minutes')
      ORDER BY c.occurred_at,c.key LIMIT 50
      ON CONFLICT(key) DO UPDATE SET claimed_at=now()
      WHERE moderation_deliveries.sent_at IS NULL AND moderation_deliveries.claimed_at<now()-interval '5 minutes'
      RETURNING key
    )
    SELECT c.key,c.event,c.recipient,c.reminder FROM candidates c JOIN claimed USING(key)
    ORDER BY c.occurred_at,c.key`);
  let failed = false;
  for (const claim of rows) {
    // Check eligibility and the address again after waiting behind earlier sends.
    const {
      rows: [row],
    } = await db.execute<
      LockdownAlert & { email: string; ackDueAt: string | null }
    >(sql`
      SELECT e.id,e.kind,e.occurred_at AS "occurredAt",e.deadline,e.ack_due_at AS "ackDueAt",a.email ${eligible}
        AND e.id=${claim.event} AND a.id=${claim.recipient} AND ${reminder}=${claim.reminder}`);
    if (!row) continue;
    const { email, ...event } = row;
    try {
      await send(email, event, claim.key, claim.reminder);
      await db.execute(
        sql`UPDATE moderation_deliveries SET sent_at=now() WHERE key=${claim.key}`
      );
    } catch {
      failed = true;
    }
  }
  if (failed) throw new Error("Lockdown alert delivery failed");
}

let wake: (() => void) | undefined;
export function requestLockdownAlerts() {
  wake?.();
}

export function startLockdownAlerts() {
  if (!staffMailEnabled() || wake) return;
  let running = false;
  let pending = false;
  const run = async () => {
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      await deliverLockdownAlerts(sendLockdownAlert);
    } catch {
      console.error("[moderation] Lockdown email delivery failed, will retry");
    } finally {
      running = false;
      if (pending) {
        pending = false;
        void run();
      }
    }
  };
  wake = () => void run();
  wake();
  setInterval(wake, 15000).unref();
}
