import { sql } from "drizzle-orm";
import { db } from "./db";
import { readinessTasks } from "./reviewerReadiness";

// Reserve one eligible admin for ownership even with an empty queue.
// An existing submission can independently exclude both owner and submitter.
const availability = sql`
  ${readinessTasks}, capacity AS (
    SELECT count(*)::int AS eligible,
      least(count(*) - 1, (SELECT min(cardinality(candidates)) FROM work)) AS available
    FROM roster
  ), live AS (
    SELECT eligible, CASE WHEN available < 1 THEN 'critical'
      WHEN available = 1 THEN 'warning' ELSE 'recovered' END AS level
    FROM capacity
  ), previous AS (SELECT * FROM reviewer_shortage_events ORDER BY id DESC LIMIT 1)`;

// One clock per continuous shortage. Changes in severity never postpone escalation.
// Record transitions even if email is disabled or nobody can receive a notice.
export async function recordReviewerShortage() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(8472013015)`);
    await tx.execute(sql`
      WITH ${availability}, observation AS (
        SELECT l.*, p.level AS prior, p.escalated AS was_escalated,
          CASE WHEN p.level IS NULL OR p.level='recovered' THEN gen_random_uuid() ELSE p.episode END AS episode,
          CASE WHEN p.level IS NULL OR p.level='recovered' THEN statement_timestamp() ELSE p.started_at END AS started_at
        FROM live l LEFT JOIN previous p ON true
      ), state AS (
        SELECT *, level <> 'recovered' AND started_at <= statement_timestamp()-interval '24 hours' AS escalated
        FROM observation
      )
      INSERT INTO reviewer_shortage_events(episode,started_at,occurred_at,level,eligible,escalated)
      SELECT episode,started_at,statement_timestamp(),level,eligible,escalated FROM state
      WHERE level <> coalesce(prior,'recovered') OR (escalated AND NOT was_escalated)`);
  });
}

// The delivery worker runs this again immediately before each send. Stop stale
// batches after a roster change, even if another poll has not run yet.
export const shortageCandidates = sql`
  WITH ${availability}, active AS (
    -- A new loss of the last reviewer still needs a critical notice after
    -- an earlier warning has been escalated.
    SELECT p.*, CASE WHEN p.escalated AND (p.level='warning' OR NOT EXISTS (
      SELECT FROM reviewer_shortage_events old
      WHERE old.episode=p.episode AND old.escalated AND old.id<p.id
    )) THEN 'escalation' ELSE p.level END AS stage
    FROM previous p JOIN live l ON l.level=p.level
    WHERE p.level <> 'recovered' OR p.occurred_at > statement_timestamp()-interval '24 hours'
  )
  SELECT e.id,e.stage,e.occurred_at AS notify_at, a.id AS recipient_id,a.email,
    'lockdown/shortage/' || e.episode || '/' || e.stage || '/' || a.id AS key
  FROM active e CROSS JOIN roster r JOIN admins a ON a.id=r.id
  WHERE e.level <> 'recovered' OR EXISTS (
    SELECT FROM moderation_deliveries d
    WHERE d.key IN (
      'lockdown/shortage/' || e.episode || '/warning/' || a.id,
      'lockdown/shortage/' || e.episode || '/critical/' || a.id,
      'lockdown/shortage/' || e.episode || '/escalation/' || a.id
    ) AND d.sent_at IS NOT NULL
  )`;
