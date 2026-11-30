import { pool, db } from "../../server/db";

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
  await pool.query(`TRUNCATE TABLE ${tables.join(", ")} RESTART IDENTITY CASCADE`);
}

export { pool, db };
