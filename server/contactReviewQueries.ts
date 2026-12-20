import { sql } from "drizzle-orm";

// The peer is the human reporter for a conversation report, or the other
// speaker captured by our pair-specific safety check. Never trust a client ID
// or group by SupportBot, which filed every automatic report.
export const contactCases = sql`
  SELECT matched.* FROM (
    SELECT r.id, r.reported_user_id AS subject, r.report_timestamp AS opened,
      r.context_type = 'auto' AS automatic, count(*)::int AS evidence_count,
      CASE WHEN r.context_type = 'conversation' THEN r.reporter_id
           ELSE (min(e.sender_id::text) FILTER (WHERE e.sender_id <> r.reported_user_id))::uuid
      END AS peer
    FROM user_reports r JOIN report_evidence e ON e.report_id = r.id
    WHERE r.status='pending'
      AND r.report_timestamp >= (now() AT TIME ZONE 'UTC') - interval '30 days'
      AND ((r.context_type='auto' AND r.reasons->>0 IN
          ('safety: grooming_review','safety: grooming','safety: exploitation'))
        OR (r.context_type='conversation' AND r.reasons ? 'Inappropriate contact with minors'))
    GROUP BY r.id
    HAVING bool_or(e.sender_id=r.reported_user_id AND e.message_type='text'
        AND e.message_created_at >= (now() AT TIME ZONE 'UTC') - interval '30 days')
      AND count(DISTINCT e.sender_id) FILTER (WHERE e.sender_id <> r.reported_user_id) <= 1
  ) matched JOIN users peer_account ON peer_account.id=matched.peer
  WHERE matched.peer <> matched.subject AND NOT EXISTS (
    SELECT FROM bot_users bot WHERE bot.user_id IN (matched.subject,matched.peer))
`;

// Both cases must still be open. Deleting or resolving either ends only
// this limit immediately, even for a socket that predates the decision.
export const bothContactCasesOpen = sql`(SELECT count(*) FROM contact_review_limits l
  JOIN user_reports r ON r.id=l.report_id AND r.reported_user_id=moderation_actions.user_id
  WHERE l.action_id=moderation_actions.id AND r.status='pending') = 2`;
