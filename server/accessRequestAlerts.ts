import { sql } from "drizzle-orm";
import { db } from "./db";
import {
  activeSuper,
  expiringSoon,
  fromRequests,
  pending,
  unreadRejection,
} from "./accessRequests";
import {
  sendAccessAlert,
  staffMailEnabled,
  type AccessAlertStage,
} from "./emailService";

// Use the same eligibility and clock as the approval queue. After downtime
// only the current stage matters. Old rejections stay visible in the panel.
const candidates = sql`
 SELECT r.id AS request_id, recipient.id AS recipient_id,recipient.email,r.expires_at,
   CASE WHEN r.decision='rejected' THEN 'rejected'
        WHEN ${expiringSoon} THEN 'soon' ELSE 'pending' END AS stage
 ${fromRequests}
 JOIN admins recipient ON ${activeSuper(sql`recipient`)}
 WHERE ((${pending}) AND recipient.id<>r.requested_by)
    OR (${unreadRejection} AND recipient.id=r.requested_by
        AND r.decided_at>statement_timestamp()-interval '24 hours')`;

type Claim = {
  key: string;
  request_id: string;
  recipient_id: string;
  stage: AccessAlertStage;
};

export async function deliverAccessAlerts(deliver: typeof sendAccessAlert) {
  const { rows } = await db.execute<Claim>(sql`
 WITH candidates AS (${candidates}),
 messages AS (
   SELECT request_id, recipient_id, stage, expires_at,
     'access/' || request_id || '/' || recipient_id || '/' || stage AS key
   FROM candidates
 ), claimed AS (
   INSERT INTO moderation_deliveries (key)
   SELECT m.key FROM messages m LEFT JOIN moderation_deliveries d USING(key)
   WHERE d.sent_at IS NULL AND (d.claimed_at IS NULL OR d.claimed_at<now()-interval '5 minutes')
   ORDER BY m.expires_at,m.key LIMIT 50
   ON CONFLICT (key) DO UPDATE SET claimed_at=now()
   WHERE moderation_deliveries.sent_at IS NULL AND moderation_deliveries.claimed_at<now()-interval '5 minutes'
   RETURNING key
 )
 SELECT m.* FROM messages m JOIN claimed USING(key) ORDER BY m.expires_at,m.key`);
  let failed = 0;
  for (const item of rows) {
    // A queued request may have been decided, read, or expired while sending
    // other messages. Also recheck roles and fetch the current staff address.
    const {
      rows: [current],
    } = await db.execute<{ email: string; expires_at: string }>(sql`
 SELECT email,expires_at FROM (${candidates}) eligible
 WHERE request_id=${item.request_id} AND recipient_id=${item.recipient_id} AND stage=${item.stage}`);
    if (!current) continue;
    try {
      await deliver(
        current.email,
        item.stage,
        new Date(current.expires_at),
        item.key
      );
      await db.execute(
        sql`UPDATE moderation_deliveries SET sent_at=now() WHERE key=${item.key}`
      );
    } catch {
      failed++;
    }
  }
  if (failed) throw new Error("Some access alerts could not be sent");
}

export function startAccessRequestAlerts() {
  if (!staffMailEnabled()) return;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await deliverAccessAlerts(sendAccessAlert);
    } catch {
      console.error("[moderation] Access alert delivery failed, will retry");
    } finally {
      busy = false;
    }
  };
  void run();
  setInterval(run, 60000).unref();
}
