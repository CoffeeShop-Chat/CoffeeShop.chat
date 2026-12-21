import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  admins,
  adminActionLogs,
  moderatorAccessRequests as requests,
} from "@shared/schema";
import {
  effectivePermissions,
  type Permission,
  type AccessRequest,
} from "@shared/adminPermissions";
import { moderatorEligible } from "./inactivityPolicy";
import { db } from "./db";

export type AccessTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type AccessActor = { id: string; userId: string };
export class PendingRequest extends Error {}

// The caller holds the moderator row lock. Serializing proposals with all other
// edits keeps an old request from blocking a new revision.
export async function queueSensitive(
  tx: AccessTx,
  actor: AccessActor,
  target: AccessActor & { revision: string | null },
  previous: Permission[],
  permissions: Permission[],
  reason: string,
  temporary?: { hours: number; until: Date }
) {
  const other = await tx.execute(sql`SELECT 1 FROM moderator_access_requests r
 JOIN admins proposer ON proposer.id=r.requested_by
 WHERE r.admin_id=${
   target.id
 } AND r.decision IS NULL AND r.expires_at>clock_timestamp()
 AND r.revision IS NOT DISTINCT FROM ${target.revision}::uuid AND ${activeSuper(
    sql`proposer`
  )} LIMIT 1`);
  if (other.rows.length)
    throw new PendingRequest(
      "This moderator already has a pending request. Review it before requesting another grant."
    );
  const [queued] = await tx
    .insert(requests)
    .values({
      adminId: target.id,
      requestedBy: actor.id,
      revision: target.revision,
      previous,
      permissions,
      reason,
      hours: temporary?.hours,
      grantUntil: temporary?.until,
      expiresAt: sql`least(clock_timestamp()+interval '24 hours',${
        temporary?.until.toISOString() ?? null
      }::timestamptz)`,
    })
    .returning({ requestId: requests.id, expiresAt: requests.expiresAt });
  await tx.insert(adminActionLogs).values({
    adminId: actor.userId,
    targetId: target.userId,
    targetType: "admin",
    action: "request_sensitive_access",
    details: {
      ...queued,
      previous,
      permissions,
      reason,
      hours: temporary?.hours,
      grantUntil: temporary?.until,
    },
  });
  return { pending: true as const, ...queued };
}

export const activeSuper = (a: ReturnType<typeof sql>) =>
  sql`(${a}.role='super_admin' AND ${a}.suspended_at IS NULL AND ${a}.two_step_enabled_at IS NOT NULL)`;
const state = sql`coalesce(r.decision,CASE WHEN r.expires_at<=statement_timestamp() THEN 'expired'
 WHEN t.role<>'moderator' OR t.suspended_at IS NOT NULL OR NOT ${moderatorEligible(
   sql`t`
 )}
 OR t.permission_revision IS DISTINCT FROM r.revision OR ${activeSuper(
   sql`proposer`
 )} IS NOT TRUE
 THEN 'stale' ELSE 'pending' END)`;
export const fromRequests = sql`FROM moderator_access_requests r JOIN admins t ON t.id=r.admin_id
 LEFT JOIN admins proposer ON proposer.id=r.requested_by`;
export const pending = sql`r.decision IS NULL AND r.expires_at>statement_timestamp() AND ${state}='pending'`;
// Keep a reminder distinct from the initial alert even on a one-hour grant.
export const expiringSoon = sql`r.expires_at <= statement_timestamp() +
 least(interval '2 hours', (r.expires_at-r.requested_at)/4)`;
export const unreadRejection = sql`r.decision='rejected' AND r.rejection_read_at IS NULL`;
const unreadFor = (actorId: string) =>
  sql`(${unreadRejection} AND r.requested_by=${actorId}) IS TRUE`;
export async function accessAlertCounts(actorId: string) {
  const reviewable = sql`r.requested_by<>${actorId}`;
  const { rows } = await db.execute(sql`
 SELECT count(*) FILTER (WHERE r.decision IS NULL)::int AS total,
 count(*) FILTER (WHERE r.decision IS NULL AND ${reviewable})::int AS reviewable,
 count(*) FILTER (WHERE r.decision IS NULL AND ${reviewable} AND ${expiringSoon})::int AS soon,
 count(*) FILTER (WHERE r.decision='rejected')::int AS unread
 ${fromRequests} WHERE (${pending}) OR ${unreadFor(actorId)}`);
  return rows[0];
}

export async function readRejection(actorId: string, id: string) {
  const { rows } = await db.execute(sql`UPDATE moderator_access_requests
 SET rejection_read_at=coalesce(rejection_read_at,clock_timestamp())
 WHERE id=${id} AND requested_by=${actorId} AND decision='rejected' RETURNING id`);
  return !!rows.length;
}

export async function pendingCount() {
  const { rows } = await db.execute(
    sql`SELECT count(*)::int AS total ${fromRequests} WHERE ${pending}`
  );
  return rows[0];
}
export async function listRequests(
  actorId: string,
  history: boolean,
  offset: number,
  unread = false
) {
  const { rows } = await db.execute<AccessRequest>(sql`
 SELECT r.id,member.username,sender.username AS requester,coalesce(r.requested_by=${actorId},false) AS own,
 (${pending} AND ${expiringSoon}) AS "expiringSoon",${unreadFor(
    actorId
  )} AS unread,
 r.previous,r.permissions,r.hours,r.grant_until AS "grantUntil",r.reason,r.requested_at AS "requestedAt",
 r.expires_at AS "expiresAt",${state} AS state, reviewer.username AS reviewer,
 r.decided_at AS "decidedAt",r.decision_reason AS "decisionReason"
 ${fromRequests}
 JOIN users member ON member.id=t.user_id
 LEFT JOIN users sender ON sender.id=proposer.user_id
 LEFT JOIN admins decider ON decider.id=r.decided_by
 LEFT JOIN users reviewer ON reviewer.id=decider.user_id
 WHERE ${
   unread ? unreadFor(actorId) : history ? sql`${state}<>'pending'` : pending
 }
 ORDER BY ${
   unread
     ? sql`r.decided_at DESC`
     : history
     ? sql`r.requested_at DESC`
     : sql`r.expires_at ASC`
 },r.id LIMIT 21 OFFSET ${offset}`);
  return {
    requests: rows.slice(0, 20).map((row) => ({
      ...row,
      requestedAt: new Date(row.requestedAt).toISOString(),
      expiresAt: new Date(row.expiresAt).toISOString(),
      grantUntil: row.grantUntil && new Date(row.grantUntil).toISOString(),
      decidedAt: row.decidedAt && new Date(row.decidedAt).toISOString(),
    })),
    more: rows.length > 20,
  };
}

type Proposal = typeof requests.$inferSelect;
class Conflict extends Error {}
export async function decideRequest(
  id: string,
  actor: AccessActor,
  decision: "approved" | "rejected" | "withdrawn",
  reason: string,
  apply: (tx: AccessTx, proposal: Proposal) => Promise<boolean>
) {
  try {
    return await db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(requests)
        .where(and(eq(requests.id, id), isNull(requests.decision)))
        .for("update");
      if (!r?.requestedBy) return 409;
      if ((decision === "withdrawn") !== (r.requestedBy === actor.id))
        return 403;
      // Lock both signers and the target in a consistent order before checking the
      // snapshot again. A concurrent role change or decision cannot race the grant.
      const staff = await tx
        .select({
          id: admins.id,
          userId: admins.userId,
          permissions: admins.permissions,
        })
        .from(admins)
        .where(inArray(admins.id, [r.adminId, r.requestedBy, actor.id]))
        .orderBy(admins.id)
        .for("update");
      const target = staff.find((a) => a.id === r.adminId);
      const valid = await tx.execute(sql`SELECT 1 ${fromRequests}
 JOIN admins signer ON signer.id=${actor.id} AND signer.user_id=${actor.userId}
 WHERE r.id=${id} AND ${pending} AND ${activeSuper(sql`signer`)}`);
      if (
        !target ||
        !valid.rows.length ||
        effectivePermissions("moderator", target.permissions).join() !==
          r.previous.join()
      )
        return 409;
      if (decision === "approved" && !(await apply(tx, r)))
        throw new Conflict();
      const updated = await tx
        .update(requests)
        .set({
          decision,
          decidedBy: actor.id,
          decidedAt: sql`clock_timestamp()`,
          decisionReason: reason,
        })
        .where(
          and(
            eq(requests.id, id),
            isNull(requests.decision),
            sql`${requests.expiresAt}>clock_timestamp()`
          )
        )
        .returning({ id: requests.id });
      if (!updated.length) throw new Conflict();
      await tx.insert(adminActionLogs).values({
        adminId: actor.userId,
        targetId: target.userId,
        targetType: "admin",
        action: "decide_sensitive_access",
        details: {
          requestId: id,
          requestedBy: staff.find((a) => a.id === r.requestedBy)?.userId,
          decision,
          reason,
          previous: r.previous,
          permissions: r.permissions,
          hours: r.hours,
          grantUntil: r.grantUntil,
        },
      });
      return 200;
    });
  } catch (error) {
    if (error instanceof Conflict) return 409;
    throw error;
  }
}
