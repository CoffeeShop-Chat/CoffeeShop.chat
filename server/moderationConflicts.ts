import { sql, type SQL } from "drizzle-orm";
import { db } from "./db";

type Actor = string | SQL;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Only relationship metadata. One-way unsolicited messages cannot disqualify staff.
export function connected(actor: Actor, target: Actor) {
  const a = sql`${actor}::uuid`,
    b = sql`${target}::uuid`;
  return sql`(${b} IS NOT NULL AND (
   ${a}=${b} OR EXISTS(SELECT FROM friendships fr WHERE fr.status='accepted'
     AND ((fr.requester_id=${a} AND fr.addressee_id=${b}) OR (fr.addressee_id=${a} AND fr.requester_id=${b})))
   OR (EXISTS(SELECT FROM messages dm WHERE dm.sender_id=${a} AND dm.receiver_id=${b}
      AND dm.created_at >= (now() AT TIME ZONE 'UTC')-interval '30 days')
    AND EXISTS(SELECT FROM messages dm WHERE dm.sender_id=${b} AND dm.receiver_id=${a}
      AND dm.created_at >= (now() AT TIME ZONE 'UTC')-interval '30 days'))
 ))`;
}
// Automated reports can be filed by a service account. Check actual
// participants from the retained snapshot as well as the named parties.
export function participantConflict(actor: Actor, id: Actor) {
  return sql`EXISTS(SELECT FROM report_evidence participant
    WHERE participant.report_id=${id} AND participant.message_type<>'post'
      AND ${connected(actor, sql`participant.sender_id`)})`;
}
export function reportConflict(actor: Actor, id: Actor) {
  return sql`(${participantConflict(
    actor,
    id
  )} OR EXISTS(SELECT FROM user_reports ur WHERE ur.id=${id}
   AND (${connected(actor, sql`ur.reported_user_id`)} OR ${connected(
    actor,
    sql`ur.reporter_id`
  )}))
   OR EXISTS(SELECT FROM post_reports pr LEFT JOIN posts live_post ON live_post.id=pr.post_id
     WHERE pr.id=${id} AND (${connected(actor, sql`pr.reporter_id`)} OR
       ${connected(
         actor,
         sql`coalesce(live_post.user_id,(SELECT pe.sender_id FROM report_evidence pe WHERE pe.report_id=pr.id AND pe.message_id=pr.post_id AND pe.message_type='post' LIMIT 1))`
       )})))`;
}
export async function hasConflict(
  actor: string,
  id: string,
  report = false,
  tx: Tx | typeof db = db
) {
  const {
    rows: [row],
  } = await tx.execute<{ conflict: boolean }>(
    sql`SELECT ${
      report ? reportConflict(actor, id) : connected(actor, id)
    } AS conflict`
  );
  return row.conflict;
}
