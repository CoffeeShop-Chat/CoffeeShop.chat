import { mayDecide } from "./caseWork";
import { eq, inArray, sql } from "drizzle-orm";
import {
  adminActionLogs,
  contactReviewLimits,
  moderationActions,
  userReports,
} from "@shared/schema";
import { contactLimitReason, type ContactReview } from "@shared/moderation";
import { isAgeQuestion } from "./ageAssessment";
import { normalizeForScan } from "./contentFlagger";
import { bothContactCasesOpen, contactCases } from "./contactReviewQueries";
import { db } from "./db";

// Only compute this count when staff explicitly inspect an eligible case.
// No new message log. No text or recipient identifiers are returned to staff.
async function ageQuestionCount(subject: string) {
  const { rows } = await db.execute<{ peer: string; content: string }>(sql`
    WITH recent AS (
      SELECT receiver_id, content FROM messages WHERE sender_id=${subject}
        AND message_type='text' AND created_at >= (now() AT TIME ZONE 'UTC') - interval '30 days'
      ORDER BY created_at DESC, id DESC LIMIT 500
    )
    SELECT receiver_id AS peer, content FROM recent
    WHERE length(content) <= 120 AND receiver_id <> ${subject}
      AND NOT EXISTS (SELECT FROM bot_users WHERE user_id=receiver_id)
      AND NOT EXISTS (SELECT FROM friendships WHERE status='accepted'
        AND ((requester_id=${subject} AND addressee_id=receiver_id)
          OR (addressee_id=${subject} AND requester_id=receiver_id)))
  `);
  return new Set(
    rows
      .filter((r) => isAgeQuestion(normalizeForScan(r.content).plain))
      .map((r) => r.peer)
  ).size;
}

function activeLimit(subject: string) {
  return sql`SELECT expires_at AT TIME ZONE 'UTC' AS until FROM moderation_actions
    WHERE user_id=${subject} AND action='restrict' AND reason=${contactLimitReason}
      AND expires_at > now() AT TIME ZONE 'UTC' AND ${bothContactCasesOpen} LIMIT 1`;
}

// Require the same reviewer to have opened the current evidence recently.
// A later append to a member report invalidates the prior view.
function viewed(adminId: string) {
  return sql`EXISTS (SELECT FROM admin_action_logs a WHERE a.admin_id=${adminId}
    AND a.target_type='report' AND a.target_id=c.id AND a.action='review_report'
    AND a.created_at >= (now() AT TIME ZONE 'UTC') - interval '30 minutes'
    AND a.details @> jsonb_build_object('viewedEvidence',true,'rows',c.evidence_count))`;
}

export async function compareContactCases(
  reportId: string,
  adminId: string
): Promise<ContactReview | undefined> {
  const { rows } = await db.execute<{
    id: string;
    subject: string;
    peer: string;
    opened: string;
    automatic: boolean;
    used: boolean;
  }>(sql`
    WITH cases AS (${contactCases})
    SELECT d.id, d.subject, d.peer, d.opened AT TIME ZONE 'UTC' AS opened, d.automatic,
      EXISTS (SELECT FROM contact_review_limits l WHERE l.report_id=d.id) AS used
    FROM cases c JOIN cases d ON d.subject=c.subject
    WHERE c.id=${reportId} AND ${viewed(adminId)}
    ORDER BY used, d.opened DESC, d.id
  `);
  const current = rows.find((r) => r.id === reportId);
  if (!current) return;
  await db.insert(adminActionLogs).values({
    adminId,
    action: "compare_contact_reports",
    targetType: "report",
    targetId: reportId,
  });
  const {
    rows: [limit],
  } = await db.execute<{ until: string }>(activeLimit(current.subject));
  const seen = new Set([current.peer]);
  const related: ContactReview["related"] = [];
  for (const row of rows) {
    if (seen.has(row.peer)) continue;
    seen.add(row.peer);
    if (related.length < 20) {
      const { id, opened, automatic, used } = row;
      related.push({ id, opened, automatic, used });
    }
  }
  return {
    conversations: seen.size,
    ageQuestions: await ageQuestionCount(current.subject),
    limitedUntil: limit?.until ?? null,
    used: current.used,
    related,
  };
}

// A moderator must affirm both cases. Alert counts, keywords and report
// volume cannot initiate this restriction. Keep both reports open for review.
export async function limitContact(
  reportId: string,
  otherId: string,
  adminId: string
) {
  if (reportId === otherId) return;
  return db.transaction(async (tx) => {
    const [anchor] = await tx
      .select({ subject: userReports.reportedUserId })
      .from(userReports)
      .where(eq(userReports.id, reportId));
    if (!anchor || anchor.subject === adminId) return;
    const subject = anchor.subject;
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(84724,hashtext(${subject}))`
    );
    const ids = [reportId, otherId];
    await tx
      .select({ id: userReports.id })
      .from(userReports)
      .where(inArray(userReports.id, ids))
      .orderBy(userReports.id)
      .for("update");
    const { rows } = await tx.execute<{ peer: string }>(sql`
      WITH cases AS (${contactCases})
      SELECT c.peer FROM cases c WHERE c.subject=${subject} AND c.id IN (${reportId},${otherId})
        AND ${viewed(adminId)} AND c.peer <> ${adminId}
        AND NOT EXISTS (SELECT FROM contact_review_limits l WHERE l.report_id=c.id)
        AND NOT EXISTS (${activeLimit(subject)})
        AND NOT EXISTS (SELECT FROM banned_users WHERE user_id=${subject} AND is_active
          AND (expires_at IS NULL OR expires_at > now() AT TIME ZONE 'UTC'))
    `);
    if (rows.length !== 2 || rows[0].peer === rows[1].peer) return;
    for (const id of ids) if (!(await mayDecide(tx,id,adminId))) return;
    const [action] = await tx
      .insert(moderationActions)
      .values({
        userId: subject,
        action: "restrict",
        reason: contactLimitReason,
        source: "admin",
        reportId,
        createdBy: adminId,
        expiresAt: sql`(now() AT TIME ZONE 'UTC') + interval '24 hours'`,
      })
      .returning();
    await tx
      .insert(contactReviewLimits)
      .values(ids.map((id) => ({ reportId: id, actionId: action.id })));
    await tx.insert(adminActionLogs).values({
      adminId,
      action: "restrict_user",
      targetType: "user",
      targetId: subject,
      details: { reportIds: ids, confirmedSeparateConcerns: true, hours: 24 },
    });
    return { subject, until: action.expiresAt };
  });
}
