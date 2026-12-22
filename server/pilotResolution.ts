import { queueReportReview } from "./qualitySelection";
import { mayDecide, clearWork } from "./caseWork";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  adminActionLogs,
  bannedUsers,
  moderationActions,
  moderationPilotReviews,
  userReports,
} from "@shared/schema";
import { categoryNames, comparisonLabel, isFlag, pilotCategories } from "@shared/moderationPilot";
import { observationLanguages } from "@shared/moderationObservation";
import { db } from "./db";

class ProtectedBan extends Error {}

export const pilotDecision = z.union([
  z.object({ action: z.literal("escalate") }).strict(),
  z
    .object({
      action: z.enum(["dismiss", "warn_user", "restrict_user", "ban_user"]),
      feedback: z
        .object({ category: z.enum(pilotCategories), language: z.enum(observationLanguages) })
        .strict(),
    })
    .strict()
    .refine((d) => d.action === "dismiss" || isFlag(comparisonLabel(d.feedback.category))),
]);

// The authenticated moderator supplies the entire decision. Never select the
// prediction, even to choose a default action or populate an audit entry.
export async function resolvePilot(input: {
  reportId: string;
  adminId: string;
  decision: z.infer<typeof pilotDecision>;
  notes?: string;
  ipAddress?: string;
}) {
  const { reportId, adminId, decision, ipAddress } = input;
  const { action } = decision;
  return db.transaction(async (tx) => {
    const [report] = await tx
      .select({ userId: userReports.reportedUserId, escalatedBy: moderationPilotReviews.escalatedBy })
      .from(userReports)
      .innerJoin(moderationPilotReviews, eq(userReports.id, moderationPilotReviews.reportId))
      .where(
        and(
          eq(userReports.id, reportId),
          eq(userReports.contextType, "pilot"),
          eq(userReports.status, "pending")
        )
      )
      .for("update");
    if (!report) return { error: "This case has already been resolved." } as const;
    if (report.escalatedBy === adminId || (report.escalatedBy && action === "escalate")) {
      return { error: "A different reviewer must complete this case." } as const;
    }
    if (!(await mayDecide(tx,reportId,adminId))) return {error:"Another moderator has claimed this case."} as const;
    const { rows } = await tx.execute(sql`SELECT 1 FROM admin_action_logs
        WHERE admin_id=${adminId} AND target_type='report' AND target_id=${reportId}
          AND action='review_report' AND details->>'viewedEvidence'='true'
          AND (details->>'rows')::int > 0 LIMIT 1`);
    if (!rows.length) return { error: "Open the conversation evidence before reviewing this case." } as const;
    await clearWork(tx,reportId);
    await tx.insert(adminActionLogs).values({
      adminId,
      ipAddress,
      action:
        action === "escalate" ? "escalate_report" : action === "dismiss" ? "dismiss_report" : "review_report",
      targetType: "report",
      targetId: reportId,
      details: { action, pilot: true },
    });
    if (decision.action === "escalate") {
      await tx
        .update(userReports)
        .set({ reasons: ["Second review requested"] })
        .where(eq(userReports.id, reportId));
      await tx
        .update(moderationPilotReviews)
        .set({ escalatedBy: adminId })
        .where(eq(moderationPilotReviews.reportId, reportId));
      return { status: "pending" } as const;
    }

    const now = new Date();
    const status = action === "dismiss" ? "dismissed" : "reviewed";
    await tx
      .update(userReports)
      .set({ status, reviewedBy: adminId, reviewedAt: now, adminNotes: input.notes })
      .where(eq(userReports.id, reportId));
    await tx
      .update(moderationPilotReviews)
      .set({ ...decision.feedback, reviewedAt: now, escalatedBy: null })
      .where(eq(moderationPilotReviews.reportId, reportId));
    const reason = categoryNames[decision.feedback.category];
    const { userId } = report;
    if (action !== "dismiss") {
      const kind = action === "warn_user" ? "warn" : action === "restrict_user" ? "restrict" : "ban";
      if (kind === "ban") {
        const appealPolicy = decision.feedback.category === "age" ? "age"
          : decision.feedback.category === "exploitation" ? "child_safety" : "standard";
        const ban = { appealPolicy, bannedBy: adminId, bannedAt: now, reason, expiresAt: null, isActive: true };
        const [applied] = await tx.insert(bannedUsers)
          .values({ userId, ...ban })
          .onConflictDoUpdate({
            target: bannedUsers.userId, set: ban,
            setWhere: sql`banned_users.appeal_policy <> 'child_safety' OR NOT banned_users.is_active
              OR banned_users.expires_at <= clock_timestamp() AT TIME ZONE 'UTC'`,
          }).returning({id:bannedUsers.id});
        if (!applied) throw new ProtectedBan();
      }
      await tx.insert(moderationActions).values({
        action: kind,
        source: "admin",
        userId,
        reportId,
        createdBy: adminId,
        reason,
        expiresAt: kind === "restrict" ? new Date(now.getTime() + 72 * 3600000) : null,
      });
      await tx
        .insert(adminActionLogs)
        .values({ adminId, ipAddress, action, targetType: "user", targetId: userId, details: { reportId } });
    }
    await queueReportReview(tx,'user',reportId,decision.action);
    return { status, reason } as const;
  }).catch(error => {
    if (error instanceof ProtectedBan) { return {error:"An active child-safety ban already protects this account."} as const; }
    throw error;
  });
}
