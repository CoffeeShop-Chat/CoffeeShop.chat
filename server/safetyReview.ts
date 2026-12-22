import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import { bannedUsers, messages, moderationActions, reportEvidence, userReports } from "@shared/schema";
import { db } from "./db";
import { storage } from "./storage";
import { normalizeForScan } from "./contentFlagger";
import { assessAge, needsAgeContext, requiresHold, type SafetyFinding } from "./ageAssessment";
import { requestAlertCheck } from "./moderationAlerts";
import type { FlaggedKind } from "./contentFlagReports";

export const heldResponse = {
  code: "SAFETY_REVIEW",
  message:
    "Account access is paused for a safety review. If this is a mistake, contact safety@coffeeshop.chat.",
} as const;
const unavailable = {
  code: "SAFETY_UNAVAILABLE",
  message: "We couldn't complete a safety check. Please try again later.",
} as const;
type Refusal = typeof heldResponse | typeof unavailable;

const explanations: Record<SafetyFinding, string> = {
  age_disclosure:
    "Possible current underage self-disclosure. Verify who is speaking and their current age. This does not allege exploitation.",
  age_review:
    "Ambiguous age reference. Check the speaker, dates and surrounding exchange. No automatic hold.",
  exploitation:
    "Possible direct solicitation involving a minor. Check attribution and intent before deciding.",
  grooming: "Possible solicitation following an age exchange. Check each speaker and the order of messages.",
  grooming_review:
    "Possible inappropriate contact following an age reference. Review the conversation. No automatic hold.",
};

// Consult durable state even on warm sessions. Only a server-authored
// restriction tied to its own pending safety case can pause account access.
export function safetyHoldQuery(userId: string | SQL) {
  return sql`
    SELECT 1 FROM moderation_actions a JOIN user_reports r ON r.id = a.report_id
    WHERE a.user_id = ${userId} AND r.reported_user_id = a.user_id
      AND a.action = 'restrict' AND a.source = 'auto'
      AND r.context_type = 'auto' AND r.status = 'pending'
      AND r.reasons->>0 IN ('safety: age_disclosure','safety: exploitation','safety: grooming')
      AND (a.expires_at IS NULL OR a.expires_at > (now() AT TIME ZONE 'UTC'))
    UNION ALL
    SELECT 1 FROM age_checks c JOIN user_reports r ON r.id = c.report_id
    WHERE c.user_id = ${userId} AND r.reported_user_id = c.user_id AND r.status = 'pending'
    UNION ALL
    SELECT 1 FROM moderation_approvals h JOIN user_reports r ON r.id=h.report_id
    WHERE h.kind='emergency' AND h.targets[1]=${userId} AND r.reported_user_id=h.targets[1]
      AND r.status='pending' AND h.status IN ('pending','confirmed') AND h.expires_at>clock_timestamp()
    LIMIT 1`;
}

// Read both decisions from one fresh database snapshot, even on warm sessions.
// Prepare the statement once. Never cache its result. The single-row source
// keeps the hold check independent of whether the account has a ban record.
const accountId = sql`${sql.placeholder("userId")}::uuid`;
const sessionAccess = db.select({
  held: sql<boolean>`EXISTS (${safetyHoldQuery(accountId)})`,
  ban: { reason: bannedUsers.reason, expiresAt: bannedUsers.expiresAt },
}).from(sql`(SELECT 1) AS request`)
  .leftJoin(bannedUsers, and(
    eq(bannedUsers.userId, accountId),
    eq(bannedUsers.isActive, true),
    or(isNull(bannedUsers.expiresAt), gt(bannedUsers.expiresAt, sql.placeholder("now")))
  )).prepare("session_access");

export async function getSessionAccess(userId: string) {
  const [access] = await sessionAccess.execute({userId, now: new Date().toISOString()});
  return access;
}

export async function hasSafetyHold(userId: string) {
  const result = await db.execute(safetyHoldQuery(userId));
  return result.rows.length > 0;
}

// Keep the reason private. A confirmed ban must not reopen inbound contact.
export function contactPausedQuery(userId: string) {
  return sql`(EXISTS (${safetyHoldQuery(userId)}) OR EXISTS (
    SELECT 1 FROM banned_users WHERE user_id = ${userId} AND is_active
      AND (expires_at IS NULL OR expires_at > (now() AT TIME ZONE 'UTC'))
  ))`;
}

export async function contactPaused(userId: string) {
  const { rows } = await db.execute<{paused: boolean}>(sql`SELECT ${contactPausedQuery(userId)} AS paused`);
  return rows[0].paused;
}

async function priorTurns(sender: string, peer: string) {
  return db
    .select({
      id: messages.id,
      content: messages.content,
      senderId: messages.senderId,
      createdAt: messages.createdAt,
      type: messages.messageType,
    })
    .from(messages)
    .where(
      and(
        gt(messages.createdAt, new Date(Date.now() - 30 * 60_000)),
        or(
          and(eq(messages.senderId, sender), eq(messages.receiverId, peer)),
          and(eq(messages.senderId, peer), eq(messages.receiverId, sender))
        )
      )
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(4);
}

// A short-lived hold for suspected exploitation, an explicit review decision
// before re-entry for a current age disclosure. A human alone can ban.
const DAY = 86_400_000;
export async function checkBeforePublish(
  userId: string,
  kind: FlaggedKind,
  content: string,
  peer?: string
): Promise<Refusal | undefined> {
  const plain = normalizeForScan(content).plain;
  try {
    const turns = peer && needsAgeContext(plain) ? await priorTurns(userId, peer) : [];
    const finding = assessAge(
      plain,
      turns.map((t) => ({
        own: t.senderId === userId,
        text: t.type === "text" ? normalizeForScan(t.content).plain : "",
      }))
    );
    if (!finding) return;

    const hold = requiresHold(finding);
    const reporter = await storage.getBotUser("supportbot");
    if (!reporter) throw new Error("Safety reviewer unavailable");
    const reason = "safety: " + finding;
    const now = new Date();
    await db.transaction(async (tx) => {
      // Concurrent attempts must not multiply evidence or extend a hold.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(84720, hashtext(${userId}))`);
      const [open] = await tx
        .select({ id: userReports.id })
        .from(userReports)
        .where(
          and(
            eq(userReports.reportedUserId, userId),
            eq(userReports.contextType, "auto"),
            eq(userReports.status, "pending"),
            sql`${userReports.reasons}->>0 = ${reason}`,
            // A stale case outside the comparison window must not suppress a new alert.
            finding === "grooming_review" ? gt(userReports.reportTimestamp, new Date(now.getTime() - 30 * DAY)) : undefined,
            // Do not merge distinct conversations into a single weak signal.
            finding === "grooming_review" && peer
              ? sql`EXISTS (SELECT FROM report_evidence e WHERE e.report_id = ${userReports.id} AND e.sender_id = ${peer})`
              : undefined,
            hold && finding !== "age_disclosure"
              ? gt(userReports.reportTimestamp, new Date(now.getTime() - DAY))
              : undefined
          )
        )
        .limit(1)
        .for("update");
      if (open) return;

      const reportId = randomUUID();
      await tx.insert(userReports).values({
        id: reportId,
        reporterId: reporter.id,
        reportedUserId: userId,
        contextType: "auto",
        reasons: [reason],
        customReason: explanations[finding],
        reportTimestamp: now,
      });
      // A withheld submission has no public message id. Its private evidence
      // id is generated here, and cannot be supplied by a client.
      const context = turns
        .slice(0, finding.startsWith("age_") ? 1 : 4)
        .reverse()
        .filter((t) => t.type === "text" && (finding !== "age_disclosure" || t.senderId === userId));
      await tx.insert(reportEvidence).values([
        ...context.map((t) => ({
          reportId,
          messageId: t.id,
          senderId: t.senderId,
          content: t.content,
          messageType: t.type,
          messageCreatedAt: t.createdAt ?? now,
        })),
        {
          reportId,
          messageId: randomUUID(),
          senderId: userId,
          content,
          messageType: kind,
          messageCreatedAt: now,
        },
      ]);
      if (hold) {
        await tx.insert(moderationActions).values({
          userId,
          reportId,
          createdAt: now,
          source: "auto",
          action: "restrict",
          reason,
          expiresAt: finding === "age_disclosure" ? null : new Date(now.getTime() + DAY),
        });
      }
    });
    requestAlertCheck();
    if (hold) return heldResponse;
  } catch {
    // Never fall through to publication, or log private text/SQL parameters.
    console.error("[safety] Could not complete pre-publication review");
    return unavailable;
  }
}
