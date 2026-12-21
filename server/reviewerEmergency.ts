import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { EmergencyStage } from "@shared/incidentFollowUps";
import { activeSuper } from "./accessRequests";
import { db } from "./db";
import {
  reviewerEmergencyContact,
  sendReviewerEmergencyAlert,
} from "./emailService";

const available = sql`EXISTS (SELECT FROM admins a WHERE ${activeSuper(
  sql`a`
)})`;
const latest = sql`SELECT * FROM reviewer_emergencies ORDER BY started_at DESC,id DESC LIMIT 1`;
const stage = sql`CASE
  WHEN restored_at IS NOT NULL THEN 'recovery'
  WHEN started_at <= statement_timestamp()-interval '24 hours' THEN 'reminder'
  ELSE 'alert' END`;

// A team with one admin still has a critical reviewer shortage, but an operator
// is only needed while there are no eligible admins. Keep the clocks separate.
async function observe() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(8472013016)`);
    const {
      rows: [state],
    } = await tx.execute<{ available: boolean }>(
      sql`SELECT ${available} AS available`
    );
    if (state.available) {
      await tx.execute(
        sql`UPDATE reviewer_emergencies SET restored_at=statement_timestamp() WHERE restored_at IS NULL`
      );
    } else {
      await tx.execute(sql`INSERT INTO reviewer_emergencies(started_at)
        SELECT statement_timestamp() WHERE NOT EXISTS (SELECT FROM reviewer_emergencies WHERE restored_at IS NULL)
        ON CONFLICT DO NOTHING`);
    }
    const {
      rows: [row],
    } = await tx.execute<{ id: string; stage: EmergencyStage }>(sql`
      SELECT id,${stage} AS stage FROM (${latest}) e
      WHERE restored_at IS NULL OR restored_at>statement_timestamp()-interval '24 hours'`);
    return row;
  });
}

export async function refreshReviewerEmergency(
  send = sendReviewerEmergencyAlert
) {
  const event = await observe();
  const { email } = reviewerEmergencyContact();
  if (!event || !email) return;
  // Scope the contact fingerprint to one outage. A changed mailbox gets its
  // own alert and cannot receive another recipient's recovery message.
  const hash = createHash("sha256")
    .update(event.id + "/" + email)
    .digest("hex");
  const key = "lockdown/operator/" + event.id + "/" + event.stage + "/" + hash;
  const current = sql`SELECT FROM (${latest}) e
    WHERE id=${event.id} AND ${stage}=${event.stage}
      AND (restored_at IS NOT NULL)=${available}
      AND (restored_at IS NULL OR (restored_at>statement_timestamp()-interval '24 hours' AND EXISTS (
        SELECT FROM reviewer_emergency_mail m WHERE m.emergency_id=e.id AND m.recipient_hash=${hash}
          AND m.stage IN ('alert','reminder') AND m.sent_at IS NOT NULL)))`;
  const { rows } = await db.execute(sql`
    INSERT INTO reviewer_emergency_mail(emergency_id,stage,recipient_hash)
      SELECT ${event.id},${event.stage},${hash} WHERE EXISTS (${current})
    ON CONFLICT (emergency_id,stage,recipient_hash) DO UPDATE SET claimed_at=now()
      WHERE reviewer_emergency_mail.sent_at IS NULL AND reviewer_emergency_mail.claimed_at < now()-interval '5 minutes'
    RETURNING emergency_id`);
  if (!rows.length) return;
  const target = sql`emergency_id=${event.id} AND stage=${event.stage} AND recipient_hash=${hash} AND sent_at IS NULL`;
  // Release all database locks before external delivery. Recheck the roster
  // and stage in case another worker already observed recovery or a new outage.
  if (
    !(await db.execute(current)).rows.length ||
    reviewerEmergencyContact().email !== email
  )
    return;
  try {
    await send(email, event.stage, key);
  } catch {
    await db.execute(
      sql`UPDATE reviewer_emergency_mail SET failures=failures+1,last_failed_at=now() WHERE ${target}`
    );
    throw new Error("Emergency operator email failed");
  }
  await db.execute(
    sql`UPDATE reviewer_emergency_mail SET sent_at=now() WHERE ${target}`
  );
}

export const emergencyHistory = sql`(
  SELECT coalesce(json_agg(json_build_object(
    'startedAt',e.started_at,'restoredAt',e.restored_at,
    'notices',(SELECT coalesce(json_agg(json_build_object(
       'stage',m.stage,'sentAt',m.sent_at,'failures',m.failures,'lastFailedAt',m.last_failed_at
    ) ORDER BY m.claimed_at DESC),'[]'::json) FROM reviewer_emergency_mail m
       WHERE m.emergency_id=e.id AND (m.sent_at IS NOT NULL OR m.failures>0))
  ) ORDER BY e.started_at DESC,e.id DESC),'[]'::json)
  FROM (SELECT * FROM reviewer_emergencies ORDER BY started_at DESC,id DESC LIMIT 10) e)`;
