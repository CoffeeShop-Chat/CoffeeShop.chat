import { browserRecognitionDays } from "@shared/adminSecurity";
import {storage} from "./storage";
import { activeCorrection, due } from "./corrections";
import { closeInactiveAppeals } from "./banAppeals";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { moderationMailStatus, sendModerationEmail } from "./emailService";
import { countPendingInviteRequests } from "./inviteRequests";
import { moderationCounts, pendingCases } from "./moderationQueue";

export function mailEnabled() {
  return moderationMailStatus().enabled;
}

export async function lastDelivery() {
  const result = await db.execute<{last: string | null}>(sql`
    SELECT to_char(max(sent_at)::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last
    FROM moderation_deliveries WHERE key NOT LIKE 'inactivity/%' AND key NOT LIKE 'access/%' AND key NOT LIKE 'lockdown/%'`);
  return result.rows[0].last;
}

// One atomic claim across all workers. A failed send or a crash leaves an
// unsent lease that another sweep can retry after five minutes.
const claim = sql`
  ON CONFLICT (key) DO UPDATE SET claimed_at = now()
  WHERE moderation_deliveries.sent_at IS NULL
    AND moderation_deliveries.claimed_at < now() - interval '5 minutes'
  RETURNING key
`;
async function markSent(keys: string[]) {
  await db.execute(sql`UPDATE moderation_deliveries SET sent_at = now()
    WHERE key IN (${sql.join(keys.map(k => sql`${k}`), sql`, `)})`);
}

type Mailer = (subject: string, body: string) => Promise<void>;
export async function deliverUrgentAlerts() {
  if (mailEnabled()) await alertUrgent(sendModerationEmail);
}

// A reminder belongs to an approval, so changing owners cannot cause
// another alert. Notify the configured moderation inbox with counts only.
export async function alertOverdueCorrections(deliver: Mailer) {
  const {rows} = await db.execute<{key:string}>(sql`
    INSERT INTO moderation_deliveries (key)
    SELECT 'correction/' || c.id FROM moderation_corrections c
    LEFT JOIN moderation_deliveries d ON d.key='correction/' || c.id
    WHERE ${activeCorrection} AND now()>=${due} AND d.sent_at IS NULL
      AND (d.claimed_at IS NULL OR d.claimed_at < now() - interval '5 minutes')
    ORDER BY c.approved_at,c.id LIMIT 100
    ${claim}`);
  if (!rows.length) return;
  await deliver("Overdue moderation corrections",
    `Approved corrections awaiting verification after 24 hours — ${rows.length}. Open Quality reviews → Approved follow-up.`);
  await markSent(rows.map(r=>r.key));
}

// One claim for the current stage, including after a restart or priority
// change. Never send a missed earlier warning for an already overdue case.
export async function alertUrgent(deliver: Mailer) {
  const { rows } = await db.execute<{key:string; priority:string; deadline:string}>(sql`${pendingCases},
    candidates AS (
      SELECT *, (CASE deadline WHEN 'overdue' THEN 'overdue/' WHEN 'soon' THEN 'soon/'
                   ELSE 'urgent/' END) || id AS delivery_key
      FROM pending WHERE priority='urgent' OR deadline <> 'on_track'
    ), claimed AS (
      INSERT INTO moderation_deliveries (key)
      SELECT c.delivery_key FROM candidates c
      LEFT JOIN moderation_deliveries d ON d.key=c.delivery_key
      WHERE d.sent_at IS NULL AND (d.claimed_at IS NULL OR d.claimed_at < now() - interval '5 minutes')
      ORDER BY (c.priority='urgent') DESC, c.due_at, c.id LIMIT 100
      ${claim}
    )
    SELECT claimed.key, priority, deadline FROM claimed JOIN candidates ON delivery_key=claimed.key`);
  if (!rows.length) return;
  const lines: string[] = [];
  const fresh = rows.filter(r=>r.deadline==="on_track").length;
  if (fresh) lines.push(`New urgent cases awaiting review — ${fresh}.`);
  const deadlines = [["overdue","Overdue"],["soon","Due soon"]] as const;
  for (const [stage,label] of deadlines) {
    const batch = rows.filter(r=>r.deadline===stage);
    if (batch.length) {
      lines.push(`${label} — ${batch.length} ${batch.length === 1 ? "case" : "cases"} (${batch.filter(r=>r.priority==="urgent").length} urgent).`);
    }
  }
  const subject = rows.some(r=>r.deadline==="overdue") ? "Overdue moderation cases"
    : fresh ? "Urgent safety reports need review" : "Moderation deadlines approaching";
  await deliver(subject,lines.join("\n"));
  await markSent(rows.map(r => r.key));
}

// Dhaka is UTC+6. After 09:00 local time send the previous calendar day once,
// including after a restart. Use only server time, independent of the host TZ.
export async function dailySummary(deliver: Mailer, now = new Date()) {
  const dhaka = new Date(now.getTime() + 6 * 3600_000);
  if (dhaka.getUTCHours() < 9) return;
  dhaka.setUTCHours(0, 0, 0, 0);
  const end = new Date(dhaka.getTime() - 6 * 3600_000);
  const start = new Date(end.getTime() - 86_400_000);
  const date = new Date(dhaka.getTime() - 86_400_000).toISOString().slice(0, 10);
  const key = "summary/" + date;
  const result = await db.execute(sql`INSERT INTO moderation_deliveries (key) VALUES (${key}) ${claim}`);
  if (!result.rows.length) return;
  const counts = await moderationCounts(start, end);
  const invites = await countPendingInviteRequests();
  const lines = [
    `Dhaka day ${date} — ${counts.opened} opened, ${counts.closed} closed.`,
    `Now pending — ${counts.pending} total, ${counts.urgent} urgent, ${counts.high} high priority.`,
    `Review deadlines — ${counts.overdue} overdue, ${counts.soon} due soon.`,
  ];
  // Nothing else tells staff about these. Once a day, not per request: the form is public.
  if (invites) lines.push(`Invitation requests waiting — ${invites}. Decide on them in the Invites tab.`);
  await deliver("Daily moderation summary", lines.join("\n"));
  await markSent([key]);
}

export async function cleanupSafetyState() {
  await closeInactiveAppeals();
  await storage.deleteExpiredAdminSessions();
  await db.execute(sql`UPDATE admin_sign_in_alerts SET browser_hash=NULL
    WHERE browser_hash IS NOT NULL AND signed_in_at <= now() - make_interval(days => ${browserRecognitionDays}::integer)`);
  await db.execute(sql`UPDATE reviewer_emergency_tests SET receipt_hash=NULL
    WHERE receipt_hash IS NOT NULL AND receipt_expires_at<=now()`);
  await db.execute(sql`DELETE FROM chat_dismissals WHERE dismissed_at < now() - interval '7 days'`);
  await db.execute(sql`DELETE FROM moderation_deliveries d
    WHERE claimed_at < now() - interval '30 days'
      AND NOT EXISTS (SELECT FROM (SELECT episode,level,occurred_at FROM reviewer_shortage_events ORDER BY id DESC LIMIT 1) latest
        WHERE d.key LIKE 'lockdown/shortage/%' AND latest.episode::text=split_part(d.key,'/',3)
          AND (latest.level<>'recovered' OR latest.occurred_at>now()-interval '24 hours'))
      AND NOT EXISTS (SELECT FROM incident_follow_ups t WHERE t.completed_at IS NULL
        AND d.key LIKE 'lockdown/followup/%' AND t.id::text=split_part(d.key,'/',3))
      AND NOT EXISTS (SELECT FROM moderation_corrections c WHERE ${activeCorrection} AND d.key='correction/' || c.id)
      AND NOT EXISTS (SELECT FROM user_reports WHERE status = 'pending' AND id::text = split_part(d.key, '/', 2))
      AND NOT EXISTS (SELECT FROM post_reports WHERE status = 'pending' AND id::text = split_part(d.key, '/', 2))`);
}

// Publishing a new report wakes the running worker promptly. The periodic
// sweep also finds reports committed on other instances or before a crash.
let wakeWorker: (() => void) | undefined;
export function requestAlertCheck() {
  wakeWorker?.();
}

export function startModerationAlerts() {
  const sweep = () => cleanupSafetyState().catch(() => console.error("[moderation] Cleanup failed"));
  void sweep();
  const cleanup = setInterval(sweep, 3600_000).unref();
  if (!mailEnabled()) return () => clearInterval(cleanup);
  const urgent = () => deliverUrgentAlerts().catch(() => console.error("[moderation] Urgent alert failed, will retry"));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wake = () => {
    if (timer) return;
    timer = setTimeout(() => { timer = undefined; void urgent(); }, 1000);
    timer.unref();
  };
  const check = () => {
    void urgent();
    void alertOverdueCorrections(sendModerationEmail).catch(() => console.error("[moderation] Correction alert failed, will retry"));
    void dailySummary(sendModerationEmail).catch(() => console.error("[moderation] Summary failed, will retry"));
  };
  wakeWorker = wake;
  check();
  const periodic = setInterval(check, 30_000).unref();
  return () => {
    if (wakeWorker === wake) wakeWorker = undefined;
    if (timer) clearTimeout(timer);
    clearInterval(periodic);
    clearInterval(cleanup);
  };
}
