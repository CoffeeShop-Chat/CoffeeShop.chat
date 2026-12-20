import { pool, db } from "../../server/db";
import { sessionCache } from "../../server/sessionCache";

/**
 * Truncate every table in the public schema. GUARDED: refuses to run unless the
 * connection string names a test database, to prevent wiping a real DB.
 *
 * PostGIS's `spatial_ref_sys` catalog also lives in `public` — truncating it
 * breaks every `::geography` cast ("Cannot find SRID (4326)"), silently sending
 * the GPS feed queries down their fallback path in tests. Skip it (and any
 * other extension-owned table).
 */
export async function resetDb(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  if (!/test/i.test(url)) {
    throw new Error(`resetDb() refused: DATABASE_URL is not a test database: ${url}`);
  }
  const { rows } = (await pool.query(
    `SELECT tablename FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename NOT IN (
         SELECT c.relname FROM pg_class c
         JOIN pg_depend d ON d.objid = c.oid AND d.deptype = 'e'
       )`,
  )) as { rows: Array<{ tablename: string }> };
  const tables = rows.map((r) => `"${r.tablename}"`);
  if (tables.length === 0) return;
  // Some routes start work they do not wait for (the DuelBot's turn after
  // POST /api/duels). If that work is inside a transaction when this runs, the
  // two can deadlock: TRUNCATE takes its locks table by table. Postgres aborts
  // one side with 40P01; when it picks this statement, run it again — by then
  // the other side has its locks and finishes first. Without this the test
  // after such a route failed about once in fifty CI runs.
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query(`TRUNCATE TABLE ${tables.join(", ")} RESTART IDENTITY CASCADE`);
      // Every user and session is gone; so must be the cached copies.
      sessionCache.clear();
      return;
    } catch (error) {
      const deadlock = (error as { code?: string } | null)?.code === PG_DEADLOCK_DETECTED;
      if (!deadlock || attempt >= MAX_TRUNCATE_ATTEMPTS) throw error;
    }
  }
}

const PG_DEADLOCK_DETECTED = "40P01";
const MAX_TRUNCATE_ATTEMPTS = 5;

export { pool, db };
