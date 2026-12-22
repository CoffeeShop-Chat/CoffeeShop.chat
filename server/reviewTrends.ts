import { sql } from "drizzle-orm";
import { reviewTrendWeeks } from "@shared/incidentFollowUps";
import { coverageJoin } from "./reviewCoverage";

// Use complete Monday-to-Monday weeks, independent of the decision filter.
// Clip each submission to the week for coverageJoin. Only the decision week
// gets its full turnaround, even if the wait began outside the chart.
export const reviewWeekSlices = (
  weekStart?: string,
  count = reviewTrendWeeks
) => sql`
  WITH boundary AS (
    SELECT date_trunc('week', statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS cutoff
  ), calendar AS (
    SELECT cutoff - n * interval '168 hours' AS start_at,
           cutoff - (n-1) * interval '168 hours' AS end_at
    FROM boundary, generate_series(1, ${count}::int) n
  ), weeks AS (
    SELECT * FROM calendar
    ${
      weekStart
        ? sql`WHERE to_char(start_at AT TIME ZONE 'UTC','YYYY-MM-DD')=${weekStart}`
        : sql``
    }
  ), slices AS (
    SELECT w.start_at, a.id, a.task_id,
      greatest(a.submitted_at,w.start_at) AS submitted_at,
      least(a.reviewed_at,w.end_at) AS reviewed_at,
      CASE WHEN a.decision IS NOT NULL AND a.reviewed_at < w.end_at
        THEN greatest(0,extract(epoch FROM a.reviewed_at-a.submitted_at)) END AS decision_seconds
    FROM incident_follow_up_reviews a
    JOIN incident_follow_ups t ON t.id=a.task_id
    JOIN weeks w ON a.submitted_at < w.end_at AND (a.reviewed_at IS NULL OR a.reviewed_at >= w.start_at)
    WHERE t.high_risk AND (a.decision IS NOT NULL OR t.completed_at IS NULL)
  ), measured AS (
    SELECT r.start_at, r.id, r.task_id, r.decision_seconds, cov.staffed, cov.blocked, cov.unknown_time
    FROM slices r ${coverageJoin}
  )`;

export const reviewTrends = (count = reviewTrendWeeks) => sql`(
  ${reviewWeekSlices(undefined, count)}, totals AS (
    SELECT start_at, count(decision_seconds) AS decisions,
      floor(percentile_cont(0.5) WITHIN GROUP (ORDER BY decision_seconds)) AS median_seconds,
      sum(staffed) AS staffed, sum(blocked) AS blocked, sum(unknown_time) AS untracked
    FROM measured GROUP BY start_at
  )
  SELECT json_agg(json_build_object(
    'weekStart', to_char(w.start_at AT TIME ZONE 'UTC','YYYY-MM-DD'),
    'decisions', coalesce(decisions,0), 'medianSeconds', median_seconds,
    'coveredSeconds', floor(coalesce(staffed,0)), 'blockedSeconds', floor(coalesce(blocked,0)),
    'untrackedSeconds', floor(coalesce(untracked,0)),
    'blockedShare', blocked / nullif(staffed + blocked,0)
  ) ORDER BY w.start_at)
  FROM weeks w LEFT JOIN totals USING(start_at)
)`;
