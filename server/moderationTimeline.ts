import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  contactLimitReason,
  evasionReason,
  type AccountTimeline,
} from "@shared/moderation";
import { reportDeadlines } from "./moderationQueue";
import { confirmedCases } from "./confirmedCases";
import { db } from "./db";
import { hasSafetyHold } from "./safetyReview";
import { storage } from "./storage";

export const timelineQuery = z.object({
  caseId: z.string().uuid().optional(),
  scope: z.enum(["all", "reports", "actions", "confirmed"]).default("all"),
  cursor: z
    .string()
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z\|[1-6]-[0-9a-f-]{36}$/)
    .refine((value) => Number.isFinite(Date.parse(value.split("|")[0])))
    .optional(),
});
const pageSize = 25;

// Member-selected reasons are free-form. Emit only fixed category names.
// Never use a submitted reason as a timeline label.
const concern = sql`CASE
  WHEN reasons ?| array['Child abuse or exploitation','Inappropriate contact with minors'] THEN ' · Child safety'
  WHEN reasons ? 'Suspected underage account' THEN ' · Age concern'
  WHEN reasons ? 'Threats of violence or harm' THEN ' · Threat'
  WHEN reasons ? 'Self-harm or suicide content' THEN ' · Self-harm concern'
  WHEN reasons ?| array['Doxxing','Doxxing (sharing personal information)','Sharing private conversations without consent','Location tracking or surveillance','Sharing private information without consent'] THEN ' · Privacy'
  WHEN reasons ?| array['Bullying or harassment','Targeted harassment','Stalking or unwanted contact','Hate speech or discrimination'] THEN ' · Harassment'
  WHEN reasons ?| array['Sexual content or solicitation','Sexual content'] THEN ' · Sexual content'
  WHEN reasons ?| array['Spam','Spam or excessive messaging','Scams or fraudulent activity','Scams or fraudulent content'] THEN ' · Spam or scam'
  WHEN reasons ? 'Circumventing blocks or bans' THEN ' · Possible evasion'
  ELSE '' END`;

// A timeline is an index into the moderation record. Never select report
// bodies, free-text reasons, admin notes, identities of reporters or model output.
export async function moderationTimeline(
  userId: string,
  query: z.infer<typeof timelineQuery>
): Promise<AccountTimeline> {
  const [at, key] = query.cursor?.split("|") ?? [];
  const before = at
    ? sql`AND (occurred, event_key) < (${at}::timestamptz AT TIME ZONE 'UTC', ${key})`
    : sql``;
  const focus = query.caseId ? sql`AND case_id = ${query.caseId}` : sql``;
  const scope =
    query.scope === "all"
      ? sql``
      : query.scope === "confirmed"
      ? sql`AND confirmed.id IS NOT NULL`
      : sql`AND is_report = ${query.scope === "reports"}`;
  const [ban, restriction, paused, result] = await Promise.all([
    storage.getActiveBan(userId),
    storage.getActiveRestriction(userId),
    hasSafetyHold(userId),
    db.execute<Pick<AccountTimeline, "events" | "confirmedCount">>(sql`
      WITH subjects AS (SELECT ${userId}::uuid AS user_id), ${confirmedCases}, cases AS (
        SELECT id, report_timestamp, reviewed_at, status, context_type IN ('auto','pilot') AS automatic,
          context_type AS kind, reasons,
          CASE WHEN context_type='conversation' THEN 'Conversation'||${concern}
            WHEN context_type='profile' THEN 'Profile'||${concern}
            WHEN context_type='pilot' THEN 'Context review'
            WHEN reasons->>0 = ${evasionReason} THEN 'Possible ban evasion'
            WHEN reasons->>0 IN ('safety: age_review','safety: age_disclosure') THEN 'Age concern'
            WHEN reasons->>0 = 'safety: exploitation_review' THEN 'Child safety'
            WHEN reasons->>0 IN ('safety: exploitation','safety: grooming','safety: grooming_review') THEN 'Contact safety'
            ELSE 'Automatic flag' END AS category
        FROM user_reports WHERE reported_user_id=${userId}
          ${query.caseId ? sql`AND id=${query.caseId}` : sql``}
        UNION ALL
        SELECT r.id,r.report_timestamp,r.reviewed_at,r.status,false,'post',r.reasons,'Post'||${concern}
        FROM post_reports r LEFT JOIN posts p ON p.id=r.post_id
        WHERE (p.user_id=${userId} OR (p.id IS NULL AND EXISTS (
          SELECT 1 FROM report_evidence e WHERE e.report_id=r.id AND e.message_id=r.post_id
            AND e.message_type='post' AND e.sender_id=${userId})))
          ${query.caseId ? sql`AND r.id=${query.caseId}` : sql``}
      ), reports AS (
        SELECT id,kind,reasons,report_timestamp AS opened FROM cases WHERE status='pending'
      ), ${reportDeadlines}, actions AS (
        SELECT id, action, report_id, source, created_at, expires_at,
          CASE WHEN reason=${contactLimitReason} THEN 'Multiple conversations'
            WHEN reason=${evasionReason} THEN 'Possible ban evasion' END AS label
        FROM moderation_actions WHERE user_id=${userId} AND action IN ('warn','restrict','ban')
      ), events AS (
        SELECT '1-'||id AS event_key, report_timestamp AS occurred, 'opened' AS event,
          id AS case_id, category, automatic, status, NULL::timestamp AS expires_at, true AS is_report
        FROM cases
        UNION ALL
        SELECT '2-'||id,reviewed_at,status,id,category,false,status,NULL,true
        FROM cases WHERE reviewed_at IS NOT NULL AND status IN ('reviewed','dismissed')
        UNION ALL
        SELECT '3-'||a.id,a.created_at,a.action,c.id,COALESCE(a.label,c.category),
          a.source='auto',NULL,a.expires_at,false
        FROM actions a LEFT JOIN cases c ON c.id=a.report_id
        UNION ALL
        SELECT '4-'||b.id,b.banned_at,'ban',NULL,NULL,false,NULL,b.expires_at,false
        FROM banned_users b WHERE b.user_id=${userId} AND NOT EXISTS (SELECT FROM actions WHERE action='ban')
        UNION ALL
        SELECT '5-'||id,created_at,'unban',NULL,NULL,false,NULL,NULL,false
        FROM admin_action_logs WHERE target_type='user' AND target_id=${userId} AND action='unban_user'
        UNION ALL
        SELECT '6-'||l.id,l.created_at,CASE WHEN l.action='request_age_check' THEN 'age_review' ELSE 'escalate' END,
          c.id,c.category,false,NULL,NULL,true
        FROM admin_action_logs l JOIN cases c ON l.target_id=c.id
        WHERE l.target_type='report' AND l.action IN ('request_age_check','escalate_report')
      ), page AS (
      SELECT event_key AS key, to_char(occurred,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
        confirmed.action AS "confirmedAction",
        event,case_id AS "caseId",category,automatic,status,to_char(expires_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "expiresAt",
        priority,deadline,to_char(due_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "dueAt"
      FROM events LEFT JOIN pending ON pending.id=events.case_id
      LEFT JOIN confirmed ON events.event='reviewed' AND confirmed.id=events.case_id
      WHERE occurred IS NOT NULL ${focus} ${scope} ${before}
      ORDER BY occurred DESC,event_key DESC LIMIT ${pageSize + 1}
      )
      SELECT (SELECT count(*)::int FROM confirmed) AS "confirmedCount",
        COALESCE(json_agg(page ORDER BY page.at DESC, page.key DESC),'[]') AS events FROM page
    `),
  ]);
  const { events: page, confirmedCount } = result.rows[0];
  const events = page.slice(0, pageSize);
  const last = events[events.length - 1];
  return {
    confirmedCount,
    current: {
      banned: !!ban,
      banUntil: ban?.expiresAt?.toISOString() ?? null,
      paused,
      restrictedUntil: restriction?.expiresAt?.toISOString() ?? null,
    },
    events,
    next: page.length > pageSize ? last.at + "|" + last.key : null,
  };
}
