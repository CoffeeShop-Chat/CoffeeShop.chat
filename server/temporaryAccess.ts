import { queueSensitive } from "./accessRequests";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  needsApproval,
  effectivePermissions,
  permissionInfo,
  type Permission,
} from "@shared/adminPermissions";
import {
  admins,
  adminActionLogs,
  adminSessions,
  moderatorTemporaryGrants as grants,
} from "@shared/schema";
import { db } from "./db";
import { moderatorEligible, inactivityDeadline } from "./inactivityPolicy";
import { releaseWork } from "./moderatorSuspension";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Target = { id: string; userId: string; permissions: string[] | null };
type Input = { revision: string | null; reason: string } & (
  | { action: "grant"; permissions: Permission[]; hours: number }
  | { action: "revoke"; grantId: string }
);
async function openGrants(tx: Tx, id: string) {
  return tx
    .select({
      id: grants.id,
      permission: grants.permission,
      expiresAt: grants.expiresAt,
      expired: sql<boolean>`${grants.expiresAt}<=statement_timestamp()`,
    })
    .from(grants)
    .where(and(eq(grants.adminId, id), isNull(grants.endedAt)))
    .for("update");
}

// Every writer locks the moderator row first. A permanent edit or early
// revocation must also end dependent grants that lost their prerequisite.
export async function reconcileTemporary(
  tx: Tx,
  target: Target,
  permanent: Permission[],
  revokeId?: string,
  locked?: Awaited<ReturnType<typeof openGrants>>
) {
  const open = locked ?? (await openGrants(tx, target.id));
  const before = effectivePermissions(
    "moderator",
    target.permissions,
    open.map((g) => g.permission)
  );
  const retained = open.filter((g) => !g.expired && g.id !== revokeId);
  const after = effectivePermissions(
    "moderator",
    permanent,
    retained.map((g) => g.permission)
  );
  const ended: { id: string; permission: string; reason: string }[] = [];
  for (const g of open) {
    const key = g.permission as Permission;
    const reason = g.expired
      ? "expired"
      : g.id === revokeId
      ? "revoked"
      : permanent.includes(key)
      ? "permanent"
      : !after.includes(key)
      ? "prerequisite"
      : null;
    if (!reason) continue;
    await tx
      .update(grants)
      .set({
        endReason: reason,
        endedAt: g.expired ? sql`${grants.expiresAt}` : sql`clock_timestamp()`,
      })
      .where(eq(grants.id, g.id));
    ended.push({ id: g.id, permission: g.permission, reason });
  }
  const lost = before.filter((p) => !after.includes(p));
  if (lost.length)
    await releaseWork(
      tx,
      target.userId,
      lost.includes("cases"),
      lost.includes("evidence"),
      lost.includes("bans")
    );
  return ended;
}

export async function changeTemporaryAccess(
  tx: Tx,
  id: string,
  actor: { id: string; userId: string },
  input: Input,
  approval?: { id: string; grantUntil: Date }
) {
  const [target] = await tx
    .select({
      id: admins.id,
      userId: admins.userId,
      permissions: admins.permissions,
      revision: admins.permissionRevision,
      eligible: sql<boolean>`${
        admins.suspendedAt
      } IS NULL AND ${moderatorEligible(sql`${admins}`)}`,
    })
    .from(admins)
    .where(and(eq(admins.id, id), eq(admins.role, "moderator")))
    .for("update");
  if (!target || target.id === actor.id || target.revision !== input.revision)
    return;
  const permanent = effectivePermissions("moderator", target.permissions);
  const open = await openGrants(tx, id);
  const active = open.filter((g) => !g.expired);
  const audit = {
    adminId: actor.userId,
    targetId: target.userId,
    targetType: "admin",
  };
  let expiresAt: Date | undefined;
  if (input.action === "grant") {
    if (!target.eligible) return;
    const {
      rows: [time],
    } = await tx.execute<{ deadline: Date }>(sql`
       SELECT least(statement_timestamp()+make_interval(hours=>${
         input.hours
       }::integer),
         a.access_review_due_at,${inactivityDeadline(
           sql`a`
         )}) AS deadline FROM admins a
       WHERE a.id=${id} AND ${moderatorEligible(sql`a`)}`);
    if (!time) return;
    const until = new Date(time.deadline);
    if (approval && until > approval.grantUntil)
      until.setTime(approval.grantUntil.getTime());
    for (const key of input.permissions) {
      if (permanent.includes(key) || active.some((g) => g.permission === key))
        return;
      const required = permissionInfo[key].requires;
      if (
        required &&
        !permanent.includes(required) &&
        !input.permissions.includes(required) &&
        !active.some((g) => g.permission === required && g.expiresAt >= until)
      )
        return;
    }
    if (!approval && needsApproval(input.permissions))
      return queueSensitive(
        tx,
        actor,
        target,
        permanent,
        input.permissions,
        input.reason,
        { hours: input.hours, until }
      );
    await reconcileTemporary(tx, target, permanent, undefined, open);
    const issued = await tx
      .insert(grants)
      .values(
        input.permissions.map((permission) => ({
          adminId: id,
          permission,
          expiresAt: until,
          grantedBy: actor.userId,
        }))
      )
      .returning({ id: grants.id, permission: grants.permission });
    await tx.insert(adminActionLogs).values({
      ...audit,
      action: "grant_temporary_access",
      details: {
        grants: issued,
        ...(approval ? { requestId: approval.id } : {}),
        expiresAt: until,
        hours: input.hours,
        reason: input.reason,
      },
    });
    expiresAt = until;
  } else {
    if (!active.some((g) => g.id === input.grantId)) return;
    const ended = await reconcileTemporary(
      tx,
      target,
      permanent,
      input.grantId,
      open
    );
    await tx.insert(adminActionLogs).values({
      ...audit,
      action: "revoke_temporary_access",
      details: { grantId: input.grantId, ended, reason: input.reason },
    });
  }
  await tx
    .update(admins)
    .set({ permissionRevision: sql`gen_random_uuid()` })
    .where(eq(admins.id, id));
  await tx.delete(adminSessions).where(eq(adminSessions.adminId, id));
  return { action: input.action, expiresAt };
}

// Live authorization already excludes expired rows. Close records and return
// affected work to the queue without ending unrelated, still-valid sessions.
export async function expireTemporaryAccess() {
  const due = await db.execute<{
    id: string;
  }>(sql`SELECT DISTINCT admin_id AS id FROM moderator_temporary_grants
   WHERE ended_at IS NULL AND expires_at<=statement_timestamp()`);
  let count = 0;
  for (const { id } of due.rows) {
    count += await db.transaction(async (tx) => {
      const [target] = await tx
        .select({
          id: admins.id,
          userId: admins.userId,
          permissions: admins.permissions,
          role: admins.role,
        })
        .from(admins)
        .where(eq(admins.id, id))
        .for("update", { skipLocked: true });
      if (!target) return 0;
      const ended = await reconcileTemporary(
        tx,
        target,
        effectivePermissions(target.role, target.permissions)
      );
      if (ended.length)
        await tx
          .update(admins)
          .set({ permissionRevision: sql`gen_random_uuid()` })
          .where(eq(admins.id, id));
      return ended.length;
    });
  }
  return count;
}
export function startTemporaryAccess() {
  const run = () =>
    void expireTemporaryAccess().catch(() =>
      console.error("[moderation] Temporary access cleanup failed")
    );
  run();
  setInterval(run, 60000).unref();
}
