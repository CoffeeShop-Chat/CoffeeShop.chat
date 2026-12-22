import { sql, type SQL } from "drizzle-orm";
import { adminIdleMinutes } from "@shared/adminSecurity";
import { adminSessions, type AdminSession } from "@shared/schema";

export const idleWindow = sql`make_interval(mins => ${adminIdleMinutes}::integer)`;
// Legacy verified sessions start their idle clock at verification. An API
// poll, including a session-status request, is never proof of interaction.
export const liveSession = (s: SQL) => sql`(
 ${s}.expires_at > (statement_timestamp() AT TIME ZONE 'UTC') AND
 (${s}.second_step_at IS NULL OR
 coalesce(${s}.last_interaction_at,${s}.second_step_at AT TIME ZONE 'UTC') + ${idleWindow} > statement_timestamp())
)`;
export const liveAdminSession = liveSession(sql`${adminSessions}`);
export function adminClock(s: AdminSession) {
  const last = s.lastInteractionAt ?? s.secondStepAt!;
  const deadline = Math.min(
    s.expiresAt.getTime(),
    last.getTime() + adminIdleMinutes * 60000
  );
  return {
    id: s.id,
    absolute: deadline === s.expiresAt.getTime(),
    remainingMs: Math.max(0, deadline - Date.now()),
  };
}
