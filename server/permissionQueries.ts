import { moderatorEligible } from "./inactivityPolicy";
import { sql, type SQL } from "drizzle-orm";
import {
  defaultModeratorPermissions,
  type Permission,
  type TemporaryTool,
} from "@shared/adminPermissions";

// Always enforce the exact deadline in the query, independently of the cleanup worker.
const liveTemporary = (
  alias: SQL
) => sql`g.admin_id=${alias}.id AND g.ended_at IS NULL
  AND g.expires_at>statement_timestamp() AND ${alias}.role='moderator'`;

export const sessionTools = (alias: SQL) => sql<TemporaryTool[]>`coalesce((
  SELECT json_agg(json_build_object('permission',g.permission,'expiresAt',g.expires_at) ORDER BY g.expires_at,g.id)
  FROM moderator_temporary_grants g WHERE ${liveTemporary(alias)}
),'[]'::json)`;

export const temporaryDetails = sql`coalesce((
  SELECT json_agg(json_build_object('id',g.id,'permission',g.permission,'expiresAt',g.expires_at,
    'grantedBy',u.username,'grantedAt',g.granted_at) ORDER BY g.expires_at,g.id)
  FROM moderator_temporary_grants g LEFT JOIN users u ON u.id=g.granted_by WHERE ${liveTemporary(
    sql`a`
  )}
),'[]'::json)`;

// Candidate lists and delegated actions must use the same grants as requests.
export const canUse = (alias: SQL, ...needs: Permission[]) => sql`(
 ${alias}.suspended_at IS NULL AND (${alias}.role='super_admin' OR
 (${alias}.role='moderator' AND ${moderatorEligible(alias)}
 AND (coalesce(${alias}.permissions,ARRAY[${sql.join(
  defaultModeratorPermissions.map((key) => sql`${key}`),
  sql`,`
)}]::text[])
   || ARRAY(SELECT g.permission FROM moderator_temporary_grants g WHERE ${liveTemporary(
     alias
   )}))
 @> ARRAY[${sql.join(
   needs.map((key) => sql`${key}`),
   sql`,`
 )}]::text[])))`;
