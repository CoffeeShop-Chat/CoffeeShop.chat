import { and, count, desc, eq, inArray, lt } from "drizzle-orm";
import { db } from "./db";
import { inviteRequests, inviteCodes } from "../shared/schema";
import { generateCode, formatCode } from "./inviteCodes";
import { describeDbError } from "./pgErrors";
import { sanitizeText } from "./security";

export type InviteRequestStatus = "pending" | "approved" | "denied";

/** Insert a pending request; duplicate email (any status) is a silent no-op. */
export async function createInviteRequest(email: string, message?: string): Promise<"created" | "duplicate"> {
  const inserted = await db
    .insert(inviteRequests)
    .values({
      email: email.trim().toLowerCase(),
      message: message ? sanitizeText(message, 500) || null : null,
    })
    .onConflictDoNothing({ target: inviteRequests.email })
    .returning({ id: inviteRequests.id });
  return inserted.length > 0 ? "created" : "duplicate";
}

/** Newest rows shown per status tab; the feeding endpoint is public, so the view must be bounded. */
const QUEUE_VIEW_LIMIT = 200;

/**
 * Queue view for the admin panel; code in XXXX-XXXX display form where minted.
 * `codeStatus` tells the operator whether a code is still safe to hand out on
 * the manual-delivery path: 'unused' | 'used' (already claimed) | 'revoked'.
 * Capped at QUEUE_VIEW_LIMIT newest rows per status.
 */
export async function listInviteRequests(status: InviteRequestStatus) {
  const rows = await db
    .select({
      id: inviteRequests.id,
      email: inviteRequests.email,
      message: inviteRequests.message,
      status: inviteRequests.status,
      emailSent: inviteRequests.emailSent,
      createdAt: inviteRequests.createdAt,
      reviewedAt: inviteRequests.reviewedAt,
      code: inviteCodes.code,
      codeUsedAt: inviteCodes.usedAt,
      codeRevoked: inviteCodes.revoked,
    })
    .from(inviteRequests)
    .leftJoin(inviteCodes, eq(inviteCodes.id, inviteRequests.inviteCodeId))
    .where(eq(inviteRequests.status, status))
    .orderBy(desc(inviteRequests.createdAt))
    .limit(QUEUE_VIEW_LIMIT);
  return rows.map(({ codeUsedAt, codeRevoked, ...r }) => ({
    ...r,
    code: r.code ? formatCode(r.code) : null,
    codeStatus: r.code ? (codeRevoked ? ("revoked" as const) : codeUsedAt ? ("used" as const) : ("unused" as const)) : null,
  }));
}

/**
 * Approve a pending request: mint + link a single-use code atomically.
 * The approval email is the CALLER's job (fail-soft, after commit) — see markInviteEmailSent.
 */
export async function approveInviteRequest(
  id: string,
): Promise<{ outcome: "approved"; email: string; code: string } | { outcome: "not_found" } | { outcome: "conflict" }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(inviteRequests).where(eq(inviteRequests.id, id)).for("update");
    if (!row) return { outcome: "not_found" as const };
    if (row.status !== "pending") return { outcome: "conflict" as const };
    // mintCodes() can't join a tx (module-level db), so insert directly — same semantics.
    const code = generateCode();
    const [codeRow] = await tx.insert(inviteCodes).values({ code, label: "invite-request" }).returning({ id: inviteCodes.id });
    await tx
      .update(inviteRequests)
      .set({ status: "approved", inviteCodeId: codeRow.id, reviewedAt: new Date() })
      .where(eq(inviteRequests.id, id));
    return { outcome: "approved" as const, email: row.email, code };
  });
}

export async function denyInviteRequest(id: string): Promise<"denied" | "not_found" | "conflict"> {
  const updated = await db
    .update(inviteRequests)
    .set({ status: "denied", reviewedAt: new Date() })
    .where(and(eq(inviteRequests.id, id), eq(inviteRequests.status, "pending")))
    .returning({ id: inviteRequests.id });
  if (updated.length > 0) return "denied";
  const [exists] = await db.select({ id: inviteRequests.id }).from(inviteRequests).where(eq(inviteRequests.id, id)).limit(1);
  return exists ? "conflict" : "not_found";
}

/** Erase the row (GDPR / allow re-application). Does NOT revoke an already-minted code. */
export async function deleteInviteRequest(id: string): Promise<boolean> {
  const deleted = await db.delete(inviteRequests).where(eq(inviteRequests.id, id)).returning({ id: inviteRequests.id });
  return deleted.length > 0;
}

/** For the daily staff email, which carries counts only. */
export async function countPendingInviteRequests(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(inviteRequests).where(eq(inviteRequests.status, "pending"));
  return row.n;
}

/** The Privacy Policy (Section 6) gives this number; change both together. */
const INVITE_REQUEST_RETENTION_DAYS = 90;

/**
 * Delete requests decided more than INVITE_REQUEST_RETENTION_DAYS ago. Requests
 * nobody has decided on stay. Like deleteInviteRequest, it does NOT revoke a minted code.
 */
export async function purgeDecidedInviteRequests(): Promise<number> {
  const cutoff = new Date(Date.now() - INVITE_REQUEST_RETENTION_DAYS * 24 * 3600 * 1000);
  const deleted = await db
    .delete(inviteRequests)
    .where(and(inArray(inviteRequests.status, ["approved", "denied"]), lt(inviteRequests.reviewedAt, cutoff)))
    .returning({ id: inviteRequests.id });
  return deleted.length;
}

/** Runs at startup too: a timer alone starts again at every deploy. */
export function startInviteRequestCleanup(): void {
  const run = async () => {
    try {
      const deleted = await purgeDecidedInviteRequests();
      if (deleted > 0) console.log(`Deleted ${deleted} old invitation request(s)`);
    } catch (error) {
      console.error("Invitation request cleanup failed:", describeDbError(error));
    }
  };
  void run();
  setInterval(run, 3_600_000).unref();
}

export async function markInviteEmailSent(id: string): Promise<void> {
  await db.update(inviteRequests).set({ emailSent: true }).where(eq(inviteRequests.id, id));
}
