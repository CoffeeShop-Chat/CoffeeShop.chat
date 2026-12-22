import type { Request } from "express";
import { sql } from "drizzle-orm";

export const lockdownKey = "admin_lockdown";
// Evaluate on the database clock, including after restarts and between UI polls.
// An older server may have activated lockdown before incident reports existed.
// Preserve enforcement for that case without fabricating a partial report.
export const activeIncident = sql<
  string | null
>`(SELECT coalesce(nullif(lockdown.value->>'incidentId',''),'legacy') FROM server_settings lockdown
 WHERE lockdown.key=${lockdownKey} AND (lockdown.value->>'until')::timestamptz>statement_timestamp())`;
export const lockdownActive = sql<boolean>`(${activeIncident} IS NOT NULL)`;

// Default to freezing authenticated writes, including routes outside adminRoutes.
// Match Express's registered route, never a client-supplied path prefix.
const recoveryPosts = new Set([
  "/api/admin/lockdown",
  "/api/admin/lockdown/follow-ups",
  "/api/admin/lockdown/alerts/:id/acknowledge",
  "/api/admin/session/activity",
  "/api/admin/auth/logout",
  "/api/admin/auth/change-password",
  "/api/admin/two-step/backup-codes",
  "/api/admin/two-step/move",
  "/api/admin/two-step/move/confirm",
  "/api/admin/sign-in-alerts/:id/review",
  "/api/admin/reports/:id/emergency-hold",
  // The approval transaction independently restricts this to emergency reviews.
  "/api/admin/approvals/:id/decision",
]);

export function permittedDuringLockdown(req: Request) {
  if (req.method === "GET" || req.method === "HEAD") return true;
  const route = req.route?.path;
  if (req.method === "PUT" && route === "/api/admin/moderation/pauses")
    return req.body?.minutes > 0;
  if (req.method !== "POST") return false;
  if (route === "/api/admin/moderator-sessions/:id")
    return ["suspend", "revoke", "revoke_all"].includes(req.body?.action);
  return recoveryPosts.has(route);
}
