import {recordExecution} from "./corrections";
import { queueReportReview } from "./qualitySelection";
import { reportAppealPolicy } from "@shared/banAppeals";
import {
  guidanceKey,
  needsOverride,
  type EnforcementAction,
  type Guidance,
} from "@shared/enforcement";
import { withGuidance } from "./enforcementGuidance";
import { and, eq, sql } from "drizzle-orm";
import {
  adminActionLogs,
  bannedUsers,
  moderationActions,
  posts,
  postReports,
  userReports,
} from "@shared/schema";
import {
  isAgeConcern,
  isEvasionCase,
  isHoldCase,
  type FlagAssessment,
} from "@shared/moderation";
import { db } from "./db";
import { clearWork, mayDecide } from "./caseWork";

type Decision = {
  id: string;
  adminId: string;
  notes?: string;
  ipAddress?: string;
} & (
  | { kind: "post"; action: "dismiss" | "review" | "delete_post" }
  | {
      kind: "user";
      action: "dismiss" | EnforcementAction;
      expectedGuidance?: string | null;
      assessment?: FlagAssessment;
    }
);

// One transaction for the decision, enforcement, assignment and audit.
// Notifications and socket changes are performed only after commit.
export async function resolveReport(input: Decision) {
  const { id, adminId, ipAddress, notes, action } = input;
  return db.transaction(async (tx) => {
    const source = input.kind === "user" ? userReports : postReports;
    const [report] = await tx
      .select()
      .from(source)
      .where(and(eq(source.id, id), eq(source.status, "pending")))
      .for("update");
    if (!report || !(await mayDecide(tx, id, adminId))) return;
    const audit = { adminId, ipAddress };
    let removedPost: { userId: string; postedAt: Date | null; reasons: string[] } | undefined;
    let guidance: Guidance | undefined;
    if ("reportedUserId" in report) {
      // An open case may have acquired a safety reason after the first read.
      if (
        input.kind !== "user" ||
        report.contextType === "pilot" ||
        isAgeConcern(report) ||
        isHoldCase(report) ||
        isEvasionCase(report)
      )
        return;
      if (action !== "dismiss") {
        // Decisions on separate cases for the same account must see each other.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(84725, hashtext(${report.reportedUserId}))`
        );
        guidance = (await withGuidance([report], tx))[0].guidance;
        if (
          input.expectedGuidance !== undefined &&
          input.expectedGuidance !== guidanceKey(guidance)
        )
          return {
            error:
              "Guidance changed. Refresh the case and review the new decision.",
            code: 409,
          } as const;
        if (action === "suspend_user" && !guidance)
          return {
            error: "Seven-day suspension is available only for routine cases.",
            code: 400,
          } as const;
        if (needsOverride(guidance, action) && !notes?.match(/[\p{L}\p{N}]/u))
          return {
            error: "Explain why a different action is appropriate.",
            code: 400,
          } as const;
      }
    }
    const now = new Date();
    const reason = "Report: " + report.reasons.join(", ");
    const status = action === "dismiss" ? "dismissed" : "reviewed";
    const resolution = {
      status,
      reviewedBy: adminId,
      reviewedAt: now,
      adminNotes: notes,
    };
    if ("reportedUserId" in report) {
      const userId = report.reportedUserId;
      const isBan = action === "ban_user" || action === "suspend_user";
      if (action !== "dismiss") {
        const step = isBan
          ? "ban"
          : action === "restrict_user"
          ? "restrict"
          : "warn";
        if (step === "ban") {
          const ban = {
            userId,
            bannedBy: adminId,
            appealPolicy: reportAppealPolicy(report),
            bannedAt: sql`statement_timestamp() AT TIME ZONE 'UTC'`,
            isActive: true,
            expiresAt:
              action === "suspend_user"
                ? sql`(statement_timestamp() AT TIME ZONE 'UTC') + interval '7 days'`
                : null,
            reason:
              (action === "suspend_user"
                ? "Seven-day suspension: "
                : "Banned based on user report: ") +
              report.reasons.join(", ") +
              (report.customReason ? " - " + report.customReason : ""),
          };
          const [applied] = await tx
            .insert(bannedUsers)
            .values(ban)
            .onConflictDoUpdate({
              target: bannedUsers.userId,
              set: ban,
              setWhere: sql`NOT banned_users.is_active OR banned_users.expires_at <= statement_timestamp() AT TIME ZONE 'UTC'`,
            })
            .returning({ id: bannedUsers.id });
          if (!applied)
            return {
              error: "This account is already banned. Refresh the case.",
              code: 409,
            } as const;
        }
        await tx.insert(moderationActions).values({
          userId,
          action: step,
          reason,
          source: "admin",
          reportId: id,
          createdBy: adminId,
          createdAt: now,
          expiresAt:
            step === "restrict"
              ? new Date(now.getTime() + 72 * 3600000)
              : action === "suspend_user"
              ? sql`(SELECT expires_at FROM banned_users WHERE user_id=${userId})`
              : null,
        });
        await tx.insert(adminActionLogs).values({
          ...audit,
          action,
          targetType: "user",
          targetId: userId,
          details: { reportId: id, reasons: report.reasons },
        });
      }
      await tx
        .update(userReports)
        .set({
          ...resolution,
          // Keep the exact ban version, including microseconds on a re-ban.
          // The row is locked by this transaction's upsert.
          reviewedAt: isBan
            ? sql`(SELECT banned_at FROM banned_users WHERE user_id=${userId})`
            : now,
        })
        .where(eq(userReports.id, id));
    } else {
      if (input.kind !== "post") return;
      if (action === "delete_post") {
        const removed = await tx
          .delete(posts)
          .where(eq(posts.id, report.postId))
          .returning({ userId: posts.userId, createdAt: posts.createdAt });
        if (!removed.length) return { missing: true } as const;
        removedPost = { userId: removed[0].userId, postedAt: removed[0].createdAt, reasons: report.reasons };
        await recordExecution(tx,report.postId,adminId,"remove");
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(84725, hashtext(${removed[0].userId}))`
        );
        await tx.insert(adminActionLogs).values({
          ...audit,
          action,
          targetType: "post",
          targetId: report.postId,
          details: { reportId: id, reasons: report.reasons },
        });
      }
      await tx
        .update(postReports)
        .set(resolution)
        .where(eq(postReports.id, id));
    }
    await clearWork(tx, id);
    await tx.insert(adminActionLogs).values({
      ...audit,
      action:
        (action === "dismiss" ? "dismiss_" : "review_") +
        (input.kind === "post" ? "post_report" : "report"),
      targetType: "report",
      targetId: id,
      details: {
        action,
        adminNotes: notes,
        guidance: guidance && {
          ...guidance,
          overridden: needsOverride(guidance, action),
        },
        flagAssessment: input.kind === "user" ? input.assessment : undefined,
      },
    });
    await queueReportReview(tx,input.kind,id,action,needsOverride(guidance,action));
    // `removedPost` is for the caller to tell the author after this commits.
    return { status, reason, removedPost };
  });
}
