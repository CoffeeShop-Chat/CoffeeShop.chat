import { createHmac, randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  evasionReason,
  isEvasionCase,
  type EvasionReview,
} from "@shared/moderation";
import {
  botUsers,
  moderationActions,
  signupMarkers,
  userReports,
  type User,
  type UserReport,
} from "@shared/schema";
import { db } from "./db";

const key = process.env.IP_HASH_SECRET || randomBytes(32);
const reasons = {
  session: "A valid session from a banned account was presented at signup.",
  cookie:
    "The same short-lived signup cookie was used by a banned account within the past hour.",
  profile:
    "The signup network and a long profile bio match an account banned within the past seven days.",
};
type Match = keyof typeof reasons;

// Match the original ban instance. A later ban must not revive a restriction
// that ended on appeal. All timestamp-without-zone values here represent UTC.
const liveBan = sql`FROM ban_evasion_reviews e JOIN banned_users b
  ON b.id=e.ban_id AND b.banned_at=e.banned_at
  WHERE b.is_active AND (b.expires_at IS NULL OR b.expires_at > now() AT TIME ZONE 'UTC')`;

export const activeEvasionRestriction = sql`EXISTS (
  SELECT 1 ${liveBan} AND e.report_id = moderation_actions.report_id
)`;

export async function checkSignupForEvasion(
  user: Pick<User, "id" | "bio" | "signupIpHash">,
  budget: string,
  sessionToken?: string
) {
  const digest = createHmac("sha256", key)
    .update("signup-budget/v1:")
    .update(budget)
    .digest("hex");
  const token =
    typeof sessionToken === "string" && sessionToken.length <= 255
      ? sessionToken
      : null;
  // Short, repetitive or empty profiles are common. Never search by network alone.
  const bio = user.bio?.trim() || "";
  const compareProfile =
    !!user.signupIpHash &&
    [...bio].length >= 40 &&
    new Set(bio.toLowerCase().match(/[\p{L}\p{N}]/gu)).size >= 12;

  return db.transaction(async (tx) => {
    // One evaluation per successful signup, even if the handler is retried.
    const [created] = await tx
      .insert(signupMarkers)
      .values({
        userId: user.id,
        digest,
        expiresAt: sql`now() + interval '1 hour'`,
      })
      .onConflictDoNothing()
      .returning({ id: signupMarkers.userId });
    if (!created) return;

    // Use indexed candidates and take only the strongest match. Never accept a
    // prior user ID, an IP or a match label from the signup body.
    const {
      rows: [match],
    } = await tx.execute<{ ban_id: string; kind: Match }>(sql`
      WITH candidates AS (
        SELECT user_id, 'session' AS kind, 1 AS priority FROM anonymous_sessions
          WHERE session_token = ${token} AND expires_at > now() AT TIME ZONE 'UTC'
        UNION ALL
        SELECT user_id, 'cookie', 2 FROM signup_markers
          WHERE digest=${digest} AND expires_at > now()
        ${
          compareProfile
            ? sql`UNION ALL
        SELECT id, 'profile', 3 FROM users
          WHERE signup_ip_hash = ${user.signupIpHash} AND btrim(bio) = ${bio}`
            : sql``
        }
      )
      SELECT b.id AS ban_id, c.kind FROM candidates c JOIN banned_users b ON b.user_id=c.user_id
      WHERE c.user_id <> ${user.id} AND b.is_active
        AND b.banned_at <= now() AT TIME ZONE 'UTC'
        AND (b.expires_at IS NULL OR b.expires_at > now() AT TIME ZONE 'UTC')
        AND (c.kind <> 'profile' OR b.banned_at >= (now() AT TIME ZONE 'UTC') - interval '7 days')
      ORDER BY c.priority, b.banned_at DESC, b.id LIMIT 1 FOR SHARE OF b
    `);
    if (!match) return;
    const [reporter] = await tx
      .select({ id: botUsers.userId })
      .from(botUsers)
      .where(
        and(eq(botUsers.botType, "supportbot"), eq(botUsers.isActive, true))
      )
      .limit(1);
    if (!reporter) {
      console.warn(
        "[banEvasion] SupportBot missing. No case or restriction created."
      );
      return;
    }
    const [report] = await tx
      .insert(userReports)
      .values({
        contextType: "auto",
        reporterId: reporter.id,
        reportedUserId: user.id,
        reasons: [evasionReason],
        customReason: reasons[match.kind],
      })
      .returning({ id: userReports.id });
    await tx.execute(sql`INSERT INTO ban_evasion_reviews (report_id, ban_id, banned_at)
      SELECT ${report.id}, id, banned_at FROM banned_users WHERE id=${match.ban_id}`);
    if (match.kind === "session") {
      await tx.insert(moderationActions).values({
        userId: user.id,
        reportId: report.id,
        action: "restrict",
        source: "auto",
        reason: evasionReason,
        expiresAt: sql`LEAST((now() AT TIME ZONE 'UTC') + interval '1 hour',
          (SELECT expires_at FROM banned_users WHERE id=${match.ban_id}))`,
      });
    }
    return match.kind;
  });
}

// Admin reports only. No cookie, address, token, bio or other matching value.
export async function reportsWithEvasionStatus<T extends UserReport>(
  reports: T[]
) {
  const ids = reports
    .filter((r) => r.status === "pending" && isEvasionCase(r))
    .map((r) => r.id);
  if (!ids.length) return reports;
  const { rows } = await db.execute<EvasionReview & { reportId: string }>(sql`
    SELECT e.report_id AS "reportId", u.username, b.banned_at AT TIME ZONE 'UTC' AS "bannedAt",
      (SELECT max(a.expires_at) AT TIME ZONE 'UTC' FROM moderation_actions a
        WHERE a.report_id=e.report_id AND a.action='restrict' AND a.source='auto'
          AND a.expires_at > now() AT TIME ZONE 'UTC') AS "limitUntil"
    FROM ban_evasion_reviews e JOIN banned_users b ON b.id=e.ban_id AND b.banned_at=e.banned_at
      JOIN users u ON u.id=b.user_id
    WHERE b.is_active AND (b.expires_at IS NULL OR b.expires_at > now() AT TIME ZONE 'UTC')
      AND ${inArray(sql`e.report_id`, ids)}
  `);
  const byReport = new Map(
    rows.map(({ reportId, ...detail }) => [reportId, detail])
  );
  return reports.map((r) =>
    byReport.has(r.id) ? { ...r, evasion: byReport.get(r.id) } : r
  );
}

export async function expireSignupMarkers() {
  await db.delete(signupMarkers).where(sql`expires_at <= now()`);
}
