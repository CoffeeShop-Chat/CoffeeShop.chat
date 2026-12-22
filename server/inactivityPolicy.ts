import { lockdownActive } from "./lockdownPolicy";
import { sql, type SQL } from "drizzle-orm";
import { admins } from "@shared/schema";
import {
  inactivityDays,
  inactivityWarningDays,
} from "@shared/moderatorSessions";

// Durations are elapsed hours even across a daylight saving transition.
// Existing sign-in and creation timestamps are stored as UTC without zone.
export const inactivityWindow = sql`make_interval(hours => ${
  inactivityDays * 24
}::integer)`;
export const warningWindow = sql`make_interval(hours => ${
  inactivityWarningDays * 24
}::integer)`;
export const lastActivity = (a: SQL) =>
  sql`greatest(${a}.last_login AT TIME ZONE 'UTC', ${a}.last_panel_activity_at)`;
export const inactivityDeadline = (a: SQL) => sql`greatest(
  coalesce(${lastActivity(
    a
  )},${a}.created_at AT TIME ZONE 'UTC') + ${inactivityWindow},
  ${a}.inactivity_protected_until
)`;
// Enforce both deadlines between sweeps, including on pending two-step sign-in.
export const moderatorEligible = (a: SQL) => sql`(${inactivityDeadline(
  a
)}>statement_timestamp()
  AND ${a}.access_review_due_at>statement_timestamp() AND NOT ${lockdownActive})`;
export const withinModeratorDeadlines = sql`(${admins.role} <> 'moderator' OR
  ${moderatorEligible(sql`${admins}`)})`;
export const warningKey = sql`'inactivity/' || a.id || '/' || extract(epoch FROM ${inactivityDeadline(
  sql`a`
)})::text
   || CASE WHEN ${inactivityDeadline(
     sql`a`
   )} <= statement_timestamp()+interval '24 hours' THEN '/1' ELSE '/7' END`;
