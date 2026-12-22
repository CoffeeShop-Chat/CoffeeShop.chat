import { queueReportReview } from "./qualitySelection";
import { reportAppealPolicy } from "@shared/banAppeals";
import { mayDecide, clearWork } from "./caseWork";
import { and, eq, sql } from "drizzle-orm";
import {
  ageChecks,
  adminActionLogs,
  banEvasionReviews,
  bannedUsers,
  moderationActions,
  userReports,
} from "@shared/schema";
import {
  isEvasionCase,
  isAgeConcern,
  isHoldCase,
  type FlagAssessment,
} from "@shared/moderation";
import { db } from "./db";

class ProtectedBan extends Error {}

// Called only from the authenticated admin action route. Lock the specific
// case before any side effects so a concurrent dismissal cannot race a ban.
export async function resolveSafetyHold(input: {
  reportId: string;
  adminId: string;
  action: "dismiss" | "ban_user";
  notes?: string;
  assessment?: FlagAssessment;
  ipAddress?: string;
}) {
  const { reportId, adminId, action, ipAddress } = input;
  return db.transaction(async (tx) => {
    const [report] = await tx
      .select()
      .from(userReports)
      .where(
        and(eq(userReports.id, reportId), eq(userReports.status, "pending"))
      )
      .for("update");
    if (!report || (!isHoldCase(report) && !isAgeConcern(report) && !isEvasionCase(report))) return;
    if (!(await mayDecide(tx,reportId,adminId))) return;
    if (isEvasionCase(report)) {
      if (action === "ban_user") {
        if (input.assessment !== "confirmed" || !input.notes?.trim()) return;
        const source = await tx.execute(sql`SELECT 1 FROM ban_evasion_reviews e
          JOIN banned_users b ON b.id=e.ban_id AND b.banned_at=e.banned_at
          WHERE e.report_id=${reportId} AND b.is_active
            AND (b.expires_at IS NULL OR b.expires_at > now() AT TIME ZONE 'UTC')
          FOR SHARE OF b`);
        if (!source.rows.length) return;
      }
      await tx.delete(banEvasionReviews).where(eq(banEvasionReviews.reportId,reportId));
    }
    await clearWork(tx,reportId);
    const [closedCheck] = await tx
      .delete(ageChecks)
      .where(eq(ageChecks.reportId, reportId))
      .returning({ reportId: ageChecks.reportId });
    const userId = report.reportedUserId;
    const now = new Date();
    const status = action === "dismiss" ? "dismissed" : "reviewed";
    await tx
      .update(userReports)
      .set({
        status,
        reviewedBy: adminId,
        reviewedAt: now,
        adminNotes: input.notes,
      })
      .where(eq(userReports.id, reportId));
    await tx
      .update(moderationActions)
      .set({ expiresAt: now })
      .where(
        and(
          eq(moderationActions.reportId, reportId),
          eq(moderationActions.userId, userId),
          eq(moderationActions.action, "restrict"),
          eq(moderationActions.source, "auto"),
          sql`(${moderationActions.expiresAt} IS NULL OR ${moderationActions.expiresAt} > (now() AT TIME ZONE 'UTC'))`
        )
      );
    if (action === "ban_user") {
      const ban = {
        appealPolicy: reportAppealPolicy(report),
        bannedBy: adminId,
        bannedAt: now,
        reason: isEvasionCase(report) ? "Ban evasion confirmed by a moderator" : "Safety policy violation confirmed by a moderator",
        expiresAt: null,
        isActive: true,
      };
      const [applied] = await tx.insert(bannedUsers)
          .values({ userId, ...ban })
          .onConflictDoUpdate({
            target: bannedUsers.userId, set: ban,
            setWhere: sql`banned_users.appeal_policy <> 'child_safety' OR NOT banned_users.is_active
              OR banned_users.expires_at <= clock_timestamp() AT TIME ZONE 'UTC'`,
          }).returning({id:bannedUsers.id});
        if (!applied) throw new ProtectedBan();
      await tx.insert(moderationActions).values({
        action: "ban",
        userId,
        reportId,
        createdBy: adminId,
        reason: report.reasons[0],
        source: "admin",
      });
      await tx.insert(adminActionLogs).values({
        adminId,
        ipAddress,
        action,
        targetType: "user",
        targetId: userId,
        details: { reportId },
      });
    }
    await tx.insert(adminActionLogs).values({
      adminId,
      ipAddress,
      action: action === "dismiss" ? "dismiss_report" : "review_report",
      targetType: "report",
      targetId: reportId,
      details: {
        action,
        flagAssessment: input.assessment,
        resolvedSafetyHold: isHoldCase(report) || !!closedCheck,
      },
    });
    await queueReportReview(tx,'user',reportId,action);
    return status;
  }).catch(error => {
    if (error instanceof ProtectedBan) { return; }
    throw error;
  });
}
