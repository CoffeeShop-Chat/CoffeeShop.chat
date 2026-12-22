import { sql } from "drizzle-orm";
import { coverageGapLimit } from "@shared/incidentFollowUps";

// r is one review attempt, not the full task. Use one database clock for
// open periods and stop at the decision even when the task was returned.
const end = sql`coalesce(r.reviewed_at, statement_timestamp())`;
export const coverageJoin = sql`
  CROSS JOIN LATERAL (
    SELECT min(started_at) AS tracked_from,
      count(*) FILTER (WHERE NOT covered) AS gap_count,
      coalesce(sum(duration) FILTER (WHERE covered),0) AS staffed,
      coalesce(sum(duration) FILTER (WHERE NOT covered),0) AS blocked,
      greatest(0,extract(epoch FROM ${end}-r.submitted_at) - coalesce(sum(duration),0)) AS unknown_time
    FROM (
      SELECT covered, started_at,
        greatest(0,extract(epoch FROM least(ended_at,${end})-greatest(started_at,r.submitted_at))) AS duration
      FROM incident_review_coverage WHERE review_id=r.id
    ) periods
  ) cov`;

export const coverageTotals = sql`json_build_object(
  'coveredSeconds', floor(coalesce(sum(cov.staffed),0)),
  'blockedSeconds', floor(coalesce(sum(cov.blocked),0)),
  'untrackedSeconds', floor(coalesce(sum(cov.unknown_time),0)),
  'gapCount', coalesce(sum(cov.gap_count),0)
)`;

// Bound the timeline payload independently of the full duration totals.
export const coverageHistory = sql`json_build_object(
  'trackedFrom', cov.tracked_from,
  'coveredSeconds', floor(cov.staffed),
  'blockedSeconds', floor(cov.blocked),
  'untrackedSeconds', floor(cov.unknown_time),
  'gapCount', cov.gap_count,
  'gaps', (SELECT coalesce(json_agg(json_build_object(
      'startedAt', g.started_at, 'endedAt', g.ended_at
    ) ORDER BY g.started_at, g.id), '[]'::json)
    FROM (SELECT id,started_at,ended_at FROM incident_review_coverage
      WHERE review_id=r.id AND NOT covered
      ORDER BY started_at DESC,id DESC LIMIT ${coverageGapLimit}) g)
)`;
