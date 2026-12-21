import { sql } from "drizzle-orm";
import { longReviewHours } from "@shared/incidentFollowUps";
import { activeSuper, type AccessActor } from "./accessRequests";

// t is the task and r is the submission. Use elapsed hours even across DST.
export const escalationAt = sql`(r.submitted_at + ${longReviewHours} * interval '1 hour')`;
export const independentReviewer = sql`recipient.user_id IS DISTINCT FROM r.submitted_by
  AND recipient.id IS DISTINCT FROM t.owner_id`;

// Coverage depends on the whole roster, independently of who opened the panel.
export const withoutReviewer = sql`(
  t.high_risk AND t.completed_at IS NULL AND r.id IS NOT NULL AND r.decision IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM admins recipient
    WHERE ${activeSuper(sql`recipient`)} AND ${independentReviewer}
  )
)`;

export const canReview = (actor: AccessActor) => sql`(
  t.high_risk AND t.completed_at IS NULL AND r.decision IS NULL
  AND EXISTS (
    SELECT 1 FROM admins recipient
    WHERE recipient.id=${actor.id} AND recipient.user_id=${actor.userId}
      AND ${activeSuper(sql`recipient`)} AND ${independentReviewer}
  )
)`;

export const escalatedFor = (actor: AccessActor) => sql`(
  ${canReview(actor)} AND ${escalationAt} <= statement_timestamp()
)`;
