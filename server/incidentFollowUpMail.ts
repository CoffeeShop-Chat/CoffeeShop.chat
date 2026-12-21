import { sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { refreshReviewerEmergency } from "./reviewerEmergency";
import {
  recordReviewerShortage,
  shortageCandidates,
} from "./reviewerShortages";
import type { ShortageNotice } from "@shared/incidentFollowUps";
import { activeSuper } from "./accessRequests";
import {
  reviewTrendAlert,
  trendThresholds,
  type ReviewWeek,
} from "@shared/incidentFollowUps";
import { reviewTrends } from "./reviewTrends";
import { readTrendSettings, trendSettingValue } from "./reviewTrendSettings";
import {
  sendFollowUpReminder,
  sendReviewerCoverageAlert,
  sendReviewerShortageAlert,
  sendReviewTrendAlert,
  staffMailEnabled,
} from "./emailService";
import {
  escalationAt,
  independentReviewer,
  withoutReviewer,
} from "./reviewEscalation";

// Each review attempt starts a new reminder cycle. Text-only edits preserve the key.
const eligibleOwner = activeSuper(sql`owner`);
const pending = sql`(r.id IS NOT NULL AND r.decision IS NULL)`;
// Review deadlines are frozen until a decision. Keep the existing review key
// for both triggers so a second threshold (or a restart) cannot repeat a send.
// The earlier trigger also fixes the email content across delivery retries.
const notifyAt = sql`CASE WHEN t.high_risk AND ${pending}
  THEN least(t.due_at, ${escalationAt}) ELSE t.due_at END`;
const reminders = sql`
  SELECT t.id, t.due_at, recipient.id AS recipient_id,recipient.email,
    ${notifyAt} AS notify_at,
    NOT ${eligibleOwner} AS unassigned, ${pending} AS reviewing,
    'lockdown/followup/' || t.id || '/' ||
      coalesce(r.id::text || '/', '') ||
      CASE WHEN ${pending} THEN 'review/' WHEN ${eligibleOwner} THEN 'owner/' ELSE 'reassign/' END ||
      extract(epoch FROM t.due_at)::text || '/' || recipient.id AS key
  FROM incident_follow_ups t LEFT JOIN admins owner ON owner.id=t.owner_id
  LEFT JOIN LATERAL (SELECT id,decision,submitted_by,submitted_at FROM incident_follow_up_reviews
    WHERE task_id=t.id ORDER BY (decision IS NULL) DESC,submitted_at DESC,id DESC LIMIT 1) r ON true
  JOIN admins recipient ON ${activeSuper(sql`recipient`)}
    AND CASE WHEN ${pending} THEN ${independentReviewer}
      ELSE recipient.id=t.owner_id OR NOT ${eligibleOwner} END
  WHERE t.completed_at IS NULL AND ${notifyAt} <= statement_timestamp()`;

// Coverage notices ask staff to arrange independent review.
// A submitter can arrange coverage but remains excluded from review reminders.
const coverage = sql`
  SELECT t.id, r.submitted_at AS notify_at, contact.id AS recipient_id, contact.email,
    'lockdown/followup/' || t.id || '/' || r.id || '/coverage/' || contact.id AS key
  FROM incident_follow_up_reviews r
  JOIN incident_follow_ups t ON t.id=r.task_id
  JOIN admins contact ON ${activeSuper(sql`contact`)}
  WHERE ${withoutReviewer}`;

async function deliver(
  candidates: SQL,
  sendIfCurrent: (current: SQL) => Promise<boolean | Date>,
  auditShortage = false
) {
  const { rows } = await db.execute<{
    id: string | number;
    key: string;
    recipient_id: string;
  }>(sql`
    WITH candidates AS (${candidates}), claimed AS (
      INSERT INTO moderation_deliveries(key)
      SELECT c.key FROM candidates c LEFT JOIN moderation_deliveries d USING(key)
      WHERE d.sent_at IS NULL AND (d.claimed_at IS NULL OR d.claimed_at<now()-interval '5 minutes')
      ORDER BY c.notify_at,c.key LIMIT 50
      ON CONFLICT(key) DO UPDATE SET claimed_at=now()
      WHERE moderation_deliveries.sent_at IS NULL AND moderation_deliveries.claimed_at<now()-interval '5 minutes'
      RETURNING key
    )
    SELECT c.id,c.key,c.recipient_id FROM candidates c JOIN claimed USING(key)
    ORDER BY c.notify_at,c.key`);
  let failed = false;
  for (const claim of rows) {
    // Recheck eligibility and the notification window before each send.
    const current = sql`SELECT * FROM (${candidates}) current_task
      WHERE id=${claim.id} AND recipient_id=${claim.recipient_id} AND key=${claim.key}`;
    try {
      const sent = await sendIfCurrent(current);
      if (!sent) continue;
      const stamp = sql`UPDATE moderation_deliveries
        SET sent_at=${sent instanceof Date ? sent : sql`now()`}
        WHERE key=${claim.key} AND sent_at IS NULL`;
      await db.execute(
        auditShortage
          ? sql`WITH delivered AS (${stamp} RETURNING sent_at)
            UPDATE reviewer_shortage_events SET sent_at=array_append(reviewer_shortage_events.sent_at,delivered.sent_at::timestamptz)
            FROM delivered WHERE id=${claim.id}`
          : stamp
      );
    } catch {
      failed = true;
    }
  }
  if (failed) throw new Error("Incident follow-up delivery failed");
}

export function deliverFollowUpReminders(send: typeof sendFollowUpReminder) {
  return deliver(reminders, async (current) => {
    const {
      rows: [row],
    } = await db.execute<{
      key: string;
      email: string;
      due_at: string;
      unassigned: boolean;
      reviewing: boolean;
      escalated: boolean;
    }>(sql`SELECT *, notify_at < due_at AS escalated FROM (${current}) timed`);
    if (!row) return false;
    const due = new Date(row.due_at);
    if (row.reviewing)
      await send(
        row.email,
        due,
        row.unassigned,
        row.key,
        row.escalated ? "escalated" : true
      );
    else await send(row.email, due, row.unassigned, row.key);
    return true;
  });
}

export function deliverReviewerCoverageAlerts(
  send: typeof sendReviewerCoverageAlert
) {
  return deliver(coverage, async (current) => {
    const {
      rows: [row],
    } = await db.execute<{ key: string; email: string }>(current);
    if (!row) return false;
    await send(row.email, row.key);
    return true;
  });
}

export async function refreshReviewerShortages(
  send?: typeof sendReviewerShortageAlert,
  sendBlocked?: typeof sendReviewerCoverageAlert
) {
  // Finish per-submission sends before crediting them to this transition.
  // Both checks must run even if one of the two fails.
  const [recorded, blocked] = await Promise.allSettled([
    recordReviewerShortage(),
    sendBlocked && deliverReviewerCoverageAlerts(sendBlocked),
  ]);
  if (recorded.status === "rejected") throw recorded.reason;
  if (blocked.status === "rejected")
    console.error(
      "[moderation] Blocked review notification failed, will retry"
    );
  if (!send) return;
  return deliver(
    shortageCandidates,
    async (current) => {
      // A newly blocked submission already tells its recipients to arrange
      // coverage. Credit that notice instead of sending a second critical email.
      const {
        rows: [row],
      } = await db.execute<{
        key: string;
        email: string;
        stage: ShortageNotice;
        covered_at: string | null;
        outstanding: boolean;
      }>(sql`SELECT c.*, recent.* FROM (${current}) c
      LEFT JOIN LATERAL (
        SELECT max(d.sent_at) FILTER (WHERE d.sent_at >= c.notify_at - interval '1 minute') AS covered_at,
          bool_or(d.sent_at IS NULL) AS outstanding
        FROM (${coverage}) b LEFT JOIN moderation_deliveries d USING(key)
        WHERE c.stage='critical' AND b.recipient_id=c.recipient_id
      ) recent ON true`);
      if (!row) return false;
      if (row.covered_at) return new Date(row.covered_at);
      if (row.outstanding) return false;
      await send(row.email, row.stage, row.key);
      return true;
    },
    true
  );
}

// Cache the eight aggregate rows, so a threshold edit can take effect on
// the next status read without scanning review history on each poll.
let recentWeeks: ReviewWeek[] = [];
export function currentReviewTrend(
  now = Date.now(),
  thresholds = trendThresholds
) {
  const alert = reviewTrendAlert(recentWeeks, thresholds);
  if (!alert) return null;
  const age = now - Date.parse(alert.weekStart);
  return age >= 7 * 86400000 && age < 14 * 86400000 ? alert : null;
}

export async function refreshReviewTrends(send?: typeof sendReviewTrendAlert) {
  const {
    rows: [row],
  } = await db.execute<{ weeks: ReviewWeek[]; setting: unknown }>(
    sql`SELECT ${reviewTrends()} AS weeks, ${trendSettingValue} AS setting`
  );
  recentWeeks = row.weeks;
  const settings = readTrendSettings(row.setting);
  const alert = reviewTrendAlert(row.weeks, settings.thresholds);
  if (!alert || !send) return;

  // Both reasons share a single delivery per recipient per completed week.
  // Stop a batch if another admin edits the settings before delivery.
  const snapshot = row.setting == null ? null : JSON.stringify(row.setting);
  const { weekStart } = alert;
  const candidates = sql`
    SELECT ${weekStart}::text AS id, ${weekStart}::date AS notify_at,
      a.id AS recipient_id, a.email,
      'lockdown/review-trend/' || ${weekStart}::text || '/' || a.id AS key
    FROM admins a WHERE ${activeSuper(sql`a`)}
      AND ${trendSettingValue} IS NOT DISTINCT FROM ${snapshot}::jsonb
      AND (date_trunc('week',statement_timestamp() AT TIME ZONE 'UTC')::date - 7) = ${weekStart}::date`;
  return deliver(candidates, async (current) => {
    const {
      rows: [recipient],
    } = await db.execute<{ key: string; email: string }>(current);
    if (!recipient) return false;
    await send(recipient.email, alert, recipient.key);
    return true;
  });
}

function startReviewTrends() {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await refreshReviewTrends(
        staffMailEnabled() ? sendReviewTrendAlert : undefined
      );
    } catch {
      console.error(
        "[moderation] Weekly review trend check failed, will retry"
      );
    } finally {
      busy = false;
    }
  };
  void run();
  setInterval(run, 5 * 60000).unref();
}

export function startFollowUpReminders() {
  startReviewTrends();
  const enabled = staffMailEnabled();
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      const runs = await Promise.allSettled([
        refreshReviewerEmergency(),
        enabled && deliverFollowUpReminders(sendFollowUpReminder),
        refreshReviewerShortages(
          enabled ? sendReviewerShortageAlert : undefined,
          enabled ? sendReviewerCoverageAlert : undefined
        ),
      ]);
      if (runs.some((result) => result.status === "rejected"))
        console.error(
          "[moderation] Incident follow-up notification failed, will retry"
        );
    } finally {
      busy = false;
    }
  };
  void run();
  setInterval(run, 60000).unref();
}
