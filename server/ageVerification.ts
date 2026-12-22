import { mayDecide } from "./caseWork";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  ageChecks,
  adminActionLogs,
  userReports,
  type UserReport,
} from "@shared/schema";
import { isAgeConcern, type AgeCheckStatus } from "@shared/moderation";
import { db } from "./db";
import { ageProvider } from "./veriffAge";

type Check = typeof ageChecks.$inferSelect;
const MAX_ATTEMPTS = 2;
const clearSession = {
  sessionId: null,
  challenge: null,
  expiresAt: null,
  lastPoll: null,
};
const active = sql`EXISTS (SELECT 1 FROM user_reports r WHERE r.id = age_checks.report_id
  AND r.reported_user_id = age_checks.user_id AND r.status = 'pending')`;

export async function requestAgeCheck(reportId: string, adminId: string) {
  if (!ageProvider()) return;
  return db.transaction(async (tx) => {
    const [report] = await tx
      .select()
      .from(userReports)
      .where(
        and(eq(userReports.id, reportId), eq(userReports.status, "pending"))
      )
      .for("update");
    if (!report || !isAgeConcern(report) || report.reportedUserId === adminId)
      return;
    if (!(await mayDecide(tx,reportId,adminId))) return;
    const userId = report.reportedUserId;
    const [created] = await tx
      .insert(ageChecks)
      .values({ reportId, userId })
      .onConflictDoNothing()
      .returning();
    if (!created) return;
    await tx.insert(adminActionLogs).values({
      adminId,
      action: "request_age_check",
      targetType: "report",
      targetId: reportId,
      details: { reviewedAgeEvidence: true },
    });
    return userId;
  });
}

function describe(check: Check): AgeCheckStatus {
  const expired = check.expiresAt && check.expiresAt.getTime() <= Date.now();
  const state = expired ? "retry" : check.state;
  const enabled = !!ageProvider();
  const canStart =
    enabled &&
    ["requested", "retry"].includes(state) &&
    check.attempts < MAX_ATTEMPTS;
  const canRefresh = enabled && state === "pending";
  let message = "A moderator requested confirmation that you’re 18 or older.";
  if (state === "verified")
    message =
      "Veriff confirmed 18+. A moderator will review the result before access changes.";
  else if (!enabled)
    message =
      "Online age checks are unavailable. Contact the safety team for a manual review.";
  else if (state === "starting")
    message = "Preparing your age check. Check status again shortly.";
  else if (canRefresh)
    message =
      "Finish the check in Veriff, then return here to check the result. If you lost the link, try again after 30 minutes.";
  else if (state === "retry" && canStart)
    message = "The check didn’t finish. You can start a new one.";
  else if (!canStart)
    message =
      "Your age wasn’t confirmed. Contact the safety team for a manual review.";
  return { state, canStart, canRefresh, message };
}

export async function getAgeCheck(userId: string) {
  const [row] = await db
    .select()
    .from(ageChecks)
    .where(and(eq(ageChecks.userId, userId), active));
  return row ? describe(row) : null;
}

export async function reportsWithAgeStatus<T extends UserReport>(reports: T[]) {
  const ids = reports
    .filter((r) => r.status === "pending" && isAgeConcern(r))
    .map((r) => r.id);
  if (!ids.length) return reports;
  const rows = await db
    .select()
    .from(ageChecks)
    .where(inArray(ageChecks.reportId, ids));
  const checks = new Map(rows.map((row) => [row.reportId, describe(row)]));
  return reports.map((r) =>
    ids.includes(r.id)
      ? {
          ...r,
          ageCheck: checks.get(r.id),
          canRequestAgeCheck: !!ageProvider() && !checks.has(r.id),
        }
      : r
  );
}

// Claim before contacting Veriff, without holding a database connection over the network.
// A slow response cannot apply to a replacement session or a closed report.
export async function startAgeCheck(userId: string) {
  const provider = ageProvider();
  if (!provider) return;
  const challenge = randomUUID();
  const [claimed] = await db
    .update(ageChecks)
    .set({
      ...clearSession,
      state: "starting",
      challenge,
      attempts: sql`attempts + 1`,
      expiresAt: sql`now() + interval '30 seconds'`,
    })
    .where(
      and(
        eq(ageChecks.userId, userId),
        active,
        sql`attempts < ${MAX_ATTEMPTS} AND (state IN ('requested','retry') OR expires_at <= now())`
      )
    )
    .returning();
  if (!claimed) return;
  const current = and(
    eq(ageChecks.reportId, claimed.reportId),
    eq(ageChecks.challenge, challenge),
    eq(ageChecks.state, "starting"),
    active,
    sql`expires_at > now()`
  );
  try {
    const { id, url } = await provider.start(challenge);
    const [saved] = await db
      .update(ageChecks)
      .set({
        state: "pending",
        sessionId: id,
        expiresAt: sql`now() + interval '30 minutes'`,
      })
      .where(current)
      .returning();
    if (saved) return { check: describe(saved), url };
  } catch {
    await db
      .update(ageChecks)
      .set({ ...clearSession, state: "retry" })
      .where(current);
    throw Error("Age check unavailable");
  }
}

export async function refreshAgeCheck(
  owner: { userId: string } | { reportId: string }
) {
  const provider = ageProvider();
  if (!provider) return;
  const scope =
    "userId" in owner
      ? eq(ageChecks.userId, owner.userId)
      : eq(ageChecks.reportId, owner.reportId);
  const pending = and(
    scope,
    active,
    eq(ageChecks.state, "pending"),
    sql`expires_at > now()`
  );
  const [row] = await db
    .update(ageChecks)
    .set({ lastPoll: sql`now()` })
    .where(
      and(
        pending,
        sql`(last_poll IS NULL OR last_poll < now() - interval '5 seconds')`
      )
    )
    .returning();
  if (!row?.sessionId || !row.challenge) return;
  const state = await provider.decision(row.sessionId, row.challenge);
  const [updated] = await db
    .update(ageChecks)
    .set(state === "pending" ? { state } : { ...clearSession, state })
    .where(and(pending, eq(ageChecks.challenge, row.challenge)))
    .returning();
  return updated && describe(updated);
}

export async function expireAgeSessions() {
  await db
    .update(ageChecks)
    .set({ ...clearSession, state: "retry" })
    .where(sql`expires_at <= now()`);
}
