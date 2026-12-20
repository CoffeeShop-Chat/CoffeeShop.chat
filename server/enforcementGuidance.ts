import { sql } from "drizzle-orm";
import { db } from "./db";
import { confirmedCases } from "./confirmedCases";
import type { Guidance } from "@shared/enforcement";
import type { UserReport } from "@shared/schema";

type Report = Pick<
  UserReport,
  "status" | "reportedUserId" | "contextType" | "reasons"
>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Map only known, routine reasons. Member text can never supply a new
// category, impersonate a system flag, or merge unrelated types of harm.
const categories = new Map<string, string>([
  ["Spam", "Spam"],
  ["Spam or excessive messaging", "Spam"],
  ["Spam or unwanted advertising", "Spam"],
  ["Bot or automated messaging", "Automation"],
  ["Harassment", "Harassment"],
  ["Bullying or harassment", "Harassment"],
  ["Targeted harassment", "Harassment"],
  ["Scams or fraudulent activity", "Fraud"],
  ["Scams or fraudulent content", "Fraud"],
  ["Impersonation", "Impersonation"],
  ["Impersonation or fake profiles", "Impersonation"],
  ["Catfishing or false identity", "Impersonation"],
  ["Misinformation or false claims", "Misinformation"],
  ["False information or fake news", "Misinformation"],
  ["Misleading or deceptive claims", "Misinformation"],
  ["Copyright infringement", "Copyright"],
]);

export const routineCategories = [...new Set(categories.values())];

export function routineCategory({
  contextType,
  reasons,
}: Pick<Report, "contextType" | "reasons">) {
  if (contextType === "auto" && reasons.length === 1) {
    if (reasons[0] === "auto: scam") return "Fraud";
    if (reasons[0] === "auto: harassment_slur") return "Harassment";
  }
  if (!["conversation", "profile", "post"].includes(contextType)) return;
  const category = categories.get(reasons[0]);
  if (
    category &&
    reasons.every((reason) => categories.get(reason) === category)
  )
    return category;
}

// Batch the visible subjects. Do not read pilot feedback, evidence bodies,
// custom reasons or staff notes. A single confirmed case contributes at most once.
export async function withGuidance<T extends Report>(
  reports: T[],
  connection: Tx | typeof db = db
) {
  const pending = reports.map((r) =>
    r.status === "pending" ? routineCategory(r) : undefined
  );
  const ids = [
    ...new Set(
      reports.filter((_, i) => pending[i]).map((r) => r.reportedUserId)
    ),
  ];
  const counts = new Map<string, number>();
  if (ids.length) {
    const { rows } = await connection.execute<
      Pick<Report, "contextType" | "reasons"> & { subject: string }
    >(sql`
      WITH subjects AS (
        SELECT unnest(ARRAY[${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`,`
        )}]) AS user_id
      ), ${confirmedCases}
      SELECT c.user_id AS subject, r.context_type AS "contextType", r.reasons
      FROM confirmed c JOIN user_reports r ON r.id=c.id WHERE c.action<>'delete_post'
      UNION ALL
      SELECT c.user_id, 'post', p.reasons
      FROM confirmed c JOIN post_reports p ON p.id=c.id WHERE c.action='delete_post'
    `);
    for (const row of rows) {
      const category = routineCategory(row);
      if (!category) continue;
      const key = row.subject + "/" + category;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return reports.map((report, i): T & { guidance?: Guidance } => {
    const category = pending[i];
    if (!category) return report;
    const prior = counts.get(report.reportedUserId + "/" + category) ?? 0;
    const recommended =
      prior === 0
        ? "warn_user"
        : prior === 1
        ? "restrict_user"
        : prior === 2
        ? "suspend_user"
        : "ban_user";
    return { ...report, guidance: { category, prior, recommended } };
  });
}
