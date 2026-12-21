import { and, eq, sql } from "drizzle-orm";
import { admins, adminSessions } from "@shared/schema";
import type { SessionAction } from "@shared/moderatorSessions";
import { inactivityWindow } from "./inactivityPolicy";
import { liveAdminSession } from "./sessionClock";
import type { db } from "./db";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Release only incompatible work. Keep independent-review requests and emergency
// interventions so an account change cannot erase required oversight.
export async function releaseWork(
  tx: Tx,
  id: string,
  cases: boolean,
  evidence: boolean,
  bans: boolean
) {
  if (cases || evidence)
    await tx.execute(
      sql`UPDATE moderation_case_work SET owner_id=NULL,claim_until=NULL WHERE owner_id=${id}`
    );
  if (bans)
    await tx.execute(sql`UPDATE moderation_approvals SET status='cancelled' WHERE requested_by=${id}
    AND kind IN ('child_lift','bulk') AND status='pending'`);
  if (evidence || bans)
    await tx.execute(sql`UPDATE moderation_corrections SET owner_id=NULL,revision=gen_random_uuid()
    WHERE owner_id=${id} AND (${evidence} OR kind IN ('ban','suspend','lift')) AND withdrawn_at IS NULL AND executed_at IS NULL`);
}

// Caller locks the moderator row first and records the actor or automated event
// in this same transaction. Manual and automatic suspensions release identical work.
export async function applySessionAction(
  tx: Tx,
  target: { id: string; userId: string },
  action: SessionAction,
  sessionId?: string
) {
  const ended = await tx
    .delete(adminSessions)
    .where(
      and(
        eq(adminSessions.adminId, target.id),
        sessionId ? eq(adminSessions.id, sessionId) : undefined,
        action === "revoke" || action === "revoke_all"
          ? liveAdminSession
          : undefined
      )
    )
    .returning({
      id: adminSessions.id,
      live: sql<boolean>`${liveAdminSession}`,
    });
  if (!ended.length && (action === "revoke" || action === "revoke_all")) return;
  await tx.execute(sql`UPDATE admin_sign_in_alerts SET browser_hash=NULL
            WHERE admin_id=${target.id} AND browser_hash IS NOT NULL`);
  const count = ended.filter((s) => s.live).length;
  await tx
    .update(admins)
    .set({
      permissionRevision: sql`gen_random_uuid()`,
      ...(action === "suspend"
        ? { suspendedAt: new Date(), twoStepPendingSecret: null }
        : {}),
      ...(action === "restore"
        ? {
            suspendedAt: null,
            inactivityProtectedUntil: sql`clock_timestamp() + ${inactivityWindow}`,
          }
        : {}),
    })
    .where(eq(admins.id, target.id));
  if (action === "suspend") {
    await tx.execute(sql`UPDATE moderator_temporary_grants SET ended_at=least(expires_at,statement_timestamp()),
      end_reason=CASE WHEN expires_at<=statement_timestamp() THEN 'expired' ELSE 'suspended' END
      WHERE admin_id=${target.id} AND ended_at IS NULL`);
    await releaseWork(tx, target.userId, true, true, true);
  }
  return count;
}
