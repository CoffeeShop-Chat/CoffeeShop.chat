import { sql } from "drizzle-orm";
import { db } from "../db";

// Leave existing games unversioned. They finish under the old defaults.
export async function addDuelRules() {
  await db.execute(sql`ALTER TABLE duels ADD COLUMN IF NOT EXISTS scoring_rules jsonb`);
}
