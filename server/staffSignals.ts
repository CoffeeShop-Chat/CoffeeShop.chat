import { sql } from "drizzle-orm";
import { thresholdSchema, defaultThresholds } from "@shared/staffAlerts";
import { db } from "./db";
import { urgentReasons } from "./moderationQueue";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const thresholdKey = "staff_alert_thresholds";

// Classify at access time. Assignments expire and are removed on resolution.
// Ordinary queue browsing, second reviews, earlier work and assigned QA are exempt.
export async function evidenceAccess(
  id: string,
  actor: string,
  connection: Tx | typeof db = db
) {
  const {
    rows: [row],
  } = await connection.execute<{ reason: string }>(sql`
   SELECT CASE WHEN r.status='pending' THEN 'other_claim' ELSE 'closed_elsewhere' END AS reason
   FROM user_reports r
   LEFT JOIN moderation_case_work w ON w.report_id=r.id
   LEFT JOIN admins owner ON owner.user_id=w.owner_id AND w.claim_until>clock_timestamp()
   WHERE r.id=${id} AND (
     (r.status='pending' AND owner.id IS NOT NULL AND owner.user_id<>${actor}
       AND w.requested_by IS NULL AND NOT EXISTS(SELECT FROM moderation_pilot_reviews p WHERE p.report_id=r.id AND p.escalated_by IS NOT NULL))
     OR (r.status IN ('reviewed','dismissed') AND r.reviewed_by<>${actor}))
   AND NOT EXISTS(SELECT FROM admin_action_logs a WHERE a.target_type='report' AND a.target_id=r.id AND a.admin_id=${actor}
     AND a.action IN ('claim_report','renew_report','escalate_report','request_age_check'))
   AND NOT EXISTS(SELECT FROM moderation_quality_reviews q LEFT JOIN moderation_corrections c ON c.review_id=q.id
     WHERE q.user_report_id=r.id AND ${actor}::uuid IN (q.assessed_by,q.reversed_by,c.owner_id,c.approved_by,c.verified_by))
   AND NOT EXISTS(SELECT FROM moderation_case_work owned JOIN user_reports related ON related.id=owned.report_id
     WHERE related.reported_user_id=r.reported_user_id AND owned.owner_id=${actor} AND owned.claim_until>clock_timestamp())`);
  return row?.reason;
}

export async function readThresholds(tx: Tx) {
  const {
    rows: [setting],
  } = await tx.execute<{ value: unknown }>(
    sql`SELECT value FROM server_settings WHERE key=${thresholdKey}`
  );
  // Saved settings can predate new rules. Keep the explicit thresholds and
  // fill missing keys in canonical order for the settings revision check.
  const parsed = thresholdSchema.partial().safeParse(setting?.value);
  return parsed.success
    ? { ...defaultThresholds, ...parsed.data }
    : defaultThresholds;
}

// The staff-alert scan's own advisory lock. It used to share the moderation
// pilot's key, so the pilot's try-lock failed while a scan ran and
// silently dropped samples (2026-12-22). Every key has one owner
// (tests/unit/advisoryLockKeys.test.ts).
export const staffAlertLock = sql`SELECT pg_advisory_xact_lock(8472013018)`;

// The worker and on-demand scans share the same transaction lock and clock.
// Store a bounded set of original audit references, never chat text or audit payloads.
export async function scanStaffAlerts() {
  return db.transaction(async (tx) => {
    await tx.execute(staffAlertLock);
    const t = await readThresholds(tx);
    await tx.execute(sql`
   WITH recent AS MATERIALIZED (
     SELECT l.id,l.admin_id AS actor,l.target_id AS target,l.target_type,l.action,l.created_at AS at,
       l.details ? 'reportId' AS from_report,l.details->>'issuer' AS issuer,l.details->>'access' AS access,l.details->>'purpose' AS purpose,
       l.details @> '{"viewedEvidence":true}'::jsonb AS viewed,
       l.details @> '{"manualLift":true,"correction":false}'::jsonb AS manual
     FROM admin_action_logs l
     WHERE l.created_at BETWEEN (now() AT TIME ZONE 'UTC') - interval '7 days' AND (now() AT TIME ZONE 'UTC')
       AND l.action IN ('ban_user','suspend_user','restrict_user','warn_user','unban_user','review_report',
         'review_post_report','dismiss_report','dismiss_post_report')
       AND NOT coalesce(l.details @> '{"bulk":true}'::jsonb,false)
   ), enforcement AS (
     SELECT *,CASE action WHEN 'ban_user' THEN 'Banned account' WHEN 'suspend_user' THEN 'Suspended account'
       WHEN 'restrict_user' THEN 'Restricted account' WHEN 'warn_user' THEN 'Warned account'
       WHEN 'unban_user' THEN 'Manually lifted penalty' END AS label
     FROM recent WHERE target_type='user' AND (action IN ('ban_user','suspend_user','restrict_user','warn_user')
       OR (action='unban_user' AND manual))
   ), reports AS (
     SELECT id,reported_user_id AS subject,reviewed_by,status,context_type AS kind,reasons
     FROM user_reports WHERE reviewed_at >= (now() AT TIME ZONE 'UTC') - interval '7 days'
     UNION ALL
     SELECT p.id,coalesce(live.user_id,(SELECT sender_id FROM report_evidence e WHERE e.report_id=p.id
       AND e.message_id=p.post_id AND e.message_type='post' LIMIT 1)),p.reviewed_by,p.status,'post',p.reasons
     FROM post_reports p LEFT JOIN posts live ON live.id=p.post_id
     WHERE p.reviewed_at >= (now() AT TIME ZONE 'UTC') - interval '7 days'
   ), decisions AS (
     SELECT DISTINCT ON (r.id) a.id,a.actor,a.at,r.subject,r.status='dismissed' AS dismissed,
       (${urgentReasons}) AS urgent
     FROM reports r JOIN recent a ON a.target=r.id AND a.actor=r.reviewed_by AND a.target_type='report'
       AND a.viewed IS NOT TRUE AND a.action IN ('review_report','dismiss_report','review_post_report','dismiss_post_report')
     WHERE r.status IN ('dismissed','reviewed') ORDER BY r.id,a.at DESC,a.id DESC
   ), connections AS (
     SELECT d.*,CASE
       WHEN EXISTS(SELECT FROM friendships f WHERE f.status='accepted' AND f.responded_at<=d.at
          AND ((f.requester_id=d.actor AND f.addressee_id=d.subject) OR (f.requester_id=d.subject AND f.addressee_id=d.actor)))
         THEN 'accepted friendship'
       WHEN EXISTS(SELECT FROM messages m WHERE m.sender_id=d.actor AND m.receiver_id=d.subject AND m.created_at>=d.at-interval '30 days' AND m.created_at<d.at)
        AND EXISTS(SELECT FROM messages m WHERE m.receiver_id=d.actor AND m.sender_id=d.subject AND m.created_at>=d.at-interval '30 days' AND m.created_at<d.at)
         THEN 'prior two-way chat' END AS connection
     FROM (
       SELECT id,actor,at,subject,CASE WHEN dismissed THEN 'Dismissed report' ELSE 'Reviewed report' END AS label FROM decisions
       UNION ALL
       SELECT e.id,e.actor,e.at,e.target,e.label FROM enforcement e
         WHERE e.from_report IS NOT TRUE
     ) d WHERE d.at>=(now() AT TIME ZONE 'UTC')-interval '24 hours' AND d.subject<>d.actor
   ), administrative AS (
     -- Attribute events to the signer in the audit record, even if their role
     -- has since changed. A decision and its applied grant must not count twice.
     SELECT l.id,l.admin_id AS actor,l.created_at AS at,l.target_id AS target,l.action,
       CASE WHEN l.action='request_sensitive_access' AND
         l.details->>'requestId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN (l.details->>'requestId')::uuid ELSE l.id END AS request_id
     FROM admin_action_logs l
     WHERE l.target_type='admin'
       AND l.action IN ('export_security_audit','change_moderator_access','grant_temporary_access',
                        'revoke_temporary_access','request_sensitive_access')
       AND l.created_at BETWEEN (now() AT TIME ZONE 'UTC')-interval '24 hours' AND (now() AT TIME ZONE 'UTC')
   ), events AS (
     SELECT id,actor,at,'evidence' AS rule,'' AS scope,target AS entity,
       CASE access WHEN 'retained' THEN 'Opened evidence after report removal' WHEN 'other_claim' THEN 'Opened evidence claimed by another moderator' ELSE 'Opened evidence closed by another moderator' END ||
         CASE purpose WHEN 'handoff' THEN ' · Handoff' WHEN 'safety' THEN ' · Related safety incident'
          WHEN 'appeal' THEN ' · Appeal investigation' WHEN 'audit' THEN ' · Decision audit' ELSE '' END AS label
     FROM recent WHERE action='review_report' AND target_type='report' AND viewed AND access IN ('other_claim','closed_elsewhere','retained')
       AND at>=(now() AT TIME ZONE 'UTC')-interval '1 hour'
     UNION ALL
     SELECT id,actor,at,'volume','',target,label FROM enforcement WHERE action IN ('ban_user','suspend_user')
       AND at>=(now() AT TIME ZONE 'UTC')-interval '15 minutes'
     UNION ALL
     SELECT id,actor,at,'reversals',issuer,target,label FROM enforcement WHERE action='unban_user' AND issuer<>actor::text
       AND at>=(now() AT TIME ZONE 'UTC')-interval '24 hours'
     UNION ALL
     SELECT id,actor,at,'repeated',target::text,id,label FROM enforcement WHERE action<>'unban_user'
     UNION ALL
     SELECT id,actor,at,'dismissals','',id,'Dismissed urgent report' FROM decisions WHERE urgent AND dismissed
     UNION ALL
     SELECT id,actor,at,'conflict','',id,label||' · '||connection FROM connections WHERE connection IS NOT NULL
     UNION ALL
     SELECT id,actor,at,'exports','',id,'Generated security audit CSV'
     FROM administrative WHERE action='export_security_audit'
       AND at>=(now() AT TIME ZONE 'UTC')-interval '1 hour'
     UNION ALL
     SELECT id,actor,at,'permissions','',target,
       CASE action WHEN 'change_moderator_access' THEN 'Changed permanent permissions'
         WHEN 'grant_temporary_access' THEN 'Granted temporary access'
         WHEN 'revoke_temporary_access' THEN 'Revoked temporary access' END
     FROM administrative WHERE action IN ('change_moderator_access','grant_temporary_access','revoke_temporary_access')
       AND at>=(now() AT TIME ZONE 'UTC')-interval '30 minutes'
     UNION ALL
     SELECT id,actor,at,'requests','',request_id,'Requested sensitive access'
     FROM administrative WHERE action='request_sensitive_access'
   ), fresh AS (
     SELECT DISTINCT ON (actor,rule,scope,entity) e.*
     FROM events e WHERE NOT EXISTS (SELECT FROM staff_alerts a WHERE a.moderator_id=e.actor AND a.rule=e.rule
       AND a.scope=e.scope AND a.closed_at IS NOT NULL AND a.last_at>=e.at AT TIME ZONE 'UTC')
     ORDER BY actor,rule,scope,entity,at DESC,id DESC
   ), ranked AS (
     SELECT *,row_number() OVER(PARTITION BY actor,rule,scope ORDER BY at DESC,id DESC) AS position FROM fresh
   ), grouped AS (
     SELECT actor,rule,scope,count(*)::int AS hits,max(at) AT TIME ZONE 'UTC' AS last_at,
       jsonb_agg(jsonb_build_object('id',id,'label',label) ORDER BY position) FILTER(WHERE position<=50) AS refs
     FROM ranked GROUP BY actor,rule,scope
     HAVING rule<>'repeated' OR count(*)>=${t.repeated}
   ), qualified AS (
     SELECT g.*,CASE rule
       WHEN 'dismissals' THEN (SELECT count(*)::int FROM decisions d WHERE d.actor=g.actor AND urgent
         AND d.at>coalesce((SELECT max(h.last_at) AT TIME ZONE 'UTC' FROM staff_alerts h
           WHERE h.moderator_id=g.actor AND h.rule=g.rule AND h.scope=g.scope AND h.closed_at IS NOT NULL),'-infinity'::timestamp))
       WHEN 'repeated' THEN (SELECT count(*)::int FROM enforcement e WHERE e.actor=g.actor AND e.action<>'unban_user'
         AND e.at>coalesce((SELECT max(h.last_at) AT TIME ZONE 'UTC' FROM staff_alerts h
           WHERE h.moderator_id=g.actor AND h.rule=g.rule AND h.scope=g.scope AND h.closed_at IS NOT NULL),'-infinity'::timestamp)) END AS total,
       CASE rule WHEN 'evidence' THEN ${t.evidence}::int WHEN 'volume' THEN ${
      t.volume
    }::int
         WHEN 'reversals' THEN ${t.reversals}::int WHEN 'conflict' THEN ${
      t.conflict
    }::int
         WHEN 'exports' THEN ${t.exports}::int
         WHEN 'permissions' THEN ${t.permissions}::int
         WHEN 'requests' THEN ${t.requests}::int
         WHEN 'repeated' THEN ${t.repeated}::int ELSE 1 END AS minimum
     FROM grouped g
   )
   INSERT INTO staff_alerts AS current_alert (moderator_id,rule,scope,hits,total,last_at,events,threshold)
   SELECT actor,rule,scope,hits,total,last_at,refs,
     CASE rule WHEN 'dismissals' THEN ${
       t.dismissals + "% of at least " + t.minimum + " urgent decisions"
     }
       WHEN 'repeated' THEN ${
         t.repeated +
         " or more actions and at least " +
         t.share +
         "% of all actions"
       }
       ELSE minimum::text||' or more' END
   FROM qualified WHERE hits>=minimum AND CASE rule
     WHEN 'dismissals' THEN total>=${t.minimum} AND hits*100.0>=total*${
      t.dismissals
    }
     WHEN 'repeated' THEN hits*100.0>=total*${t.share}
     ELSE true END
   ON CONFLICT (moderator_id,rule,scope) WHERE closed_at IS NULL DO UPDATE
     SET hits=excluded.hits,total=excluded.total,events=excluded.events,last_at=excluded.last_at,
         threshold=excluded.threshold,revision=gen_random_uuid()
     WHERE excluded.last_at>current_alert.last_at OR (excluded.last_at=current_alert.last_at AND excluded.hits>current_alert.hits)
   `);
  });
}

export function startStaffAlerts() {
  let running = false;
  async function scan() {
    if (running) return;
    running = true;
    try {
      await scanStaffAlerts();
    } catch {
      console.error("[moderation] Staff alert scan failed. Will retry.");
    } finally {
      running = false;
    }
  }
  void scan();
  setInterval(scan, 60_000).unref();
}
