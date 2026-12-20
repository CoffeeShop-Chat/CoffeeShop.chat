import { sql } from "drizzle-orm";
import type {
  Accountability,
  AccountabilityWindow,
  DecisionGroup,
  ReviewMetrics,
} from "@shared/accountability";
import { recommendationLabels } from "@shared/enforcement";
import { routineCategories } from "./enforcementGuidance";
import { db } from "./db";

const allowed = (values: string[]) =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`,`
  );
const actions = allowed(Object.keys(recommendationLabels));
const categories = allowed(routineCategories);
const empty = (): ReviewMetrics => ({
  closed: 0,
  dismissed: 0,
  evidenceCases: 0,
  opened: 0,
  guided: 0,
  overrides: 0,
  explained: 0,
  decided: 0,
  lifted: 0,
});

// One row per final report or appeal before grouping. Evidence, claims and
// intermediate actions must never inflate the number of decisions.
export async function moderatorAccountability(
  days: AccountabilityWindow
): Promise<Accountability> {
  const end = new Date();
  const start = new Date(end.getTime() - Number(days) * 86400000);
  // Report timestamps are UTC without an offset. Appeal decisions are timestamptz.
  const from = start.toISOString().slice(0, -1);
  const until = end.toISOString().slice(0, -1);
  const reviewed = sql`r.status IN ('reviewed','dismissed') AND r.reviewed_at BETWEEN
    ${from}::timestamp AND ${until}::timestamp`;
  const { rows } = await db.execute<
    ReviewMetrics &
      Pick<DecisionGroup, "moderator" | "category" | "recommended" | "applied">
  >(sql`
    WITH outcomes AS (
      SELECT r.reviewed_by AS reviewer, r.status AS outcome,
        e.n > 0 AS eligible,
        e.n > 0 AND EXISTS (
          SELECT FROM admin_action_logs l WHERE l.target_type='report' AND l.target_id=r.id
          AND l.admin_id=r.reviewed_by AND l.action='review_report'
          AND l.created_at BETWEEN r.report_timestamp AND r.reviewed_at
          AND l.details @> jsonb_build_object('viewedEvidence',true,'rows',e.n)
        ) AS opened,
        g.category, g.recommended, g.applied, g.explained
      FROM user_reports r
      LEFT JOIN LATERAL (
        SELECT count(*) AS n FROM report_evidence s WHERE s.report_id=r.id
          AND r.context_type IN ('auto','conversation','pilot')
      ) e ON true
      LEFT JOIN LATERAL (
        SELECT l.details->'guidance'->>'category' AS category,
          l.details->'guidance'->>'recommended' AS recommended, l.details->>'action' AS applied,
          length(trim(l.details->>'adminNotes'))>0 AS explained
        FROM admin_action_logs l
        WHERE r.status='reviewed' AND r.context_type<>'pilot'
          AND l.target_id=r.id AND l.target_type='report' AND l.action='review_report'
          AND l.admin_id=r.reviewed_by
          AND l.details->'guidance'->>'category' IN (${categories})
          AND l.details->'guidance'->>'recommended' IN (${actions})
          AND l.details->>'action' IN (${actions})
        ORDER BY l.created_at DESC,l.id DESC LIMIT 1
      ) g ON true
      WHERE ${reviewed}
      UNION ALL
      SELECT r.reviewed_by,r.status,false,false,NULL,NULL,NULL,false
      FROM post_reports r WHERE ${reviewed}
      UNION ALL
      SELECT a.original_moderator_id,a.status,false,false,NULL,NULL,NULL,false
      FROM ban_appeals a WHERE a.status IN ('lifted','upheld')
        AND a.decided_at BETWEEN ${start.toISOString()}::timestamptz AND ${end.toISOString()}::timestamptz
    )
    SELECT u.username AS moderator, category, recommended, applied,
      count(*) FILTER (WHERE outcome IN ('reviewed','dismissed'))::int AS closed,
      count(*) FILTER (WHERE outcome='dismissed')::int AS dismissed,
      count(*) FILTER (WHERE eligible)::int AS "evidenceCases",
      count(*) FILTER (WHERE opened)::int AS opened,
      count(recommended)::int AS guided,
      count(*) FILTER (WHERE recommended<>applied)::int AS overrides,
      count(*) FILTER (WHERE recommended<>applied AND explained)::int AS explained,
      count(*) FILTER (WHERE outcome IN ('lifted','upheld'))::int AS decided,
      count(*) FILTER (WHERE outcome='lifted')::int AS lifted
    FROM outcomes
    LEFT JOIN admins staff ON staff.user_id=reviewer
    LEFT JOIN users u ON u.id=staff.user_id
    GROUP BY u.username,category,recommended,applied
    ORDER BY u.username,category,recommended,applied
  `);

  const totals = empty();
  const moderators = new Map<string | null, ReviewMetrics>();
  const decisions: DecisionGroup[] = [];
  for (const row of rows) {
    const { moderator, category, recommended, applied } = row;
    const metrics = moderators.get(moderator) ?? empty();
    for (const field of Object.keys(totals) as (keyof ReviewMetrics)[]) {
      metrics[field] += row[field];
      totals[field] += row[field];
    }
    moderators.set(moderator, metrics);
    if (row.guided)
      decisions.push({
        moderator,
        category,
        recommended,
        applied,
        count: row.guided,
      });
  }
  return {
    asOf: end.toISOString(),
    days,
    totals,
    moderators: Array.from(moderators, ([moderator, metrics]) => ({
      moderator,
      ...metrics,
    })),
    decisions,
  };
}
