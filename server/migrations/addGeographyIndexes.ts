/**
 * Migration: GiST indexes that the PostGIS distance queries can actually use.
 *
 * The local feed (storage.ts getLocalPosts and the paged local feed) and
 * storage.getMatchCandidates filter with
 *   ST_DWithin(ST_Point(longitude, latitude)::geography, <point>::geography, <m>)
 * Postgres only uses an index for that when one is built on the SAME
 * expression, `ST_Point(longitude, latitude)::geography`. The B-tree on
 * (latitude, longitude) does not help, and the old db/migrations/enable_postgis.sql
 * index is on the geometry (no ::geography), so every such query read every row.
 *
 * Why not the Drizzle schema / `db:push`: drizzle-kit cannot express this
 * expression index reliably and would re-diff it on every push. It lives here
 * instead, created by name with IF NOT EXISTS, so it self-heals if anything
 * ever drops it.
 *
 * Idempotent + race-safe — runs at startup on every boot (server/index.ts):
 *  - a transaction-scoped advisory lock (key 8472013007, distinct from the
 *    other startup migrations) serialises concurrent boots;
 *  - `statement_timeout` is lifted for this transaction only, so the first
 *    build on a large table is not cut off by the app's per-statement limit;
 *  - without the PostGIS extension it does nothing (the queries that need the
 *    index cannot run there either).
 */

import { db } from '../db';
import { sql } from 'drizzle-orm';

export const GEOGRAPHY_INDEX_ADVISORY_KEY = 8472013007;

export async function addGeographyIndexes(): Promise<{ created: boolean }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = 0`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${GEOGRAPHY_INDEX_ADVISORY_KEY})`);

    const ext = await tx.execute(sql`SELECT 1 FROM pg_extension WHERE extname = 'postgis'`);
    if (ext.rows.length === 0) return { created: false };

    await tx.execute(sql`
      CREATE INDEX IF NOT EXISTS posts_location_geog_gist_idx
      ON posts USING GIST ((ST_Point(longitude, latitude)::geography))
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL
    `);
    await tx.execute(sql`
      CREATE INDEX IF NOT EXISTS users_location_geog_gist_idx
      ON users USING GIST ((ST_Point(longitude, latitude)::geography))
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL
    `);
    return { created: true };
  });
}

// Run migration if executed directly
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  addGeographyIndexes()
    .then(({ created }) => {
      console.log(created ? '\n✓ geography GiST indexes ensured' : '\n- PostGIS not installed; geography indexes skipped');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n✗ geography index migration failed:', error);
      process.exit(1);
    });
}
