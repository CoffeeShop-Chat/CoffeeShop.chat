import { describe, it, expect } from "vitest";
import { pool } from "../helpers/testDb";
import { addGeographyIndexes } from "../../server/migrations/addGeographyIndexes";

async function hasPostgis(): Promise<boolean> {
  const { rows } = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'postgis'`);
  return rows.length > 0;
}

async function indexNames(table: string): Promise<string[]> {
  const { rows } = await pool.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE tablename = $1`,
    [table],
  );
  return rows.map((r) => r.indexname);
}

describe("addGeographyIndexes", () => {
  it("creates the geography GiST indexes, idempotently, and the feed query can use them", async () => {
    if (!(await hasPostgis())) {
      // Without PostGIS the migration is a no-op by design.
      expect(await addGeographyIndexes()).toEqual({ created: false });
      return;
    }

    await pool.query(`DROP INDEX IF EXISTS posts_location_geog_gist_idx`);
    await pool.query(`DROP INDEX IF EXISTS users_location_geog_gist_idx`);

    expect(await addGeographyIndexes()).toEqual({ created: true });
    expect(await addGeographyIndexes()).toEqual({ created: true }); // second run is a no-op

    expect(await indexNames("posts")).toContain("posts_location_geog_gist_idx");
    expect(await indexNames("users")).toContain("users_location_geog_gist_idx");

    // The planner must be able to match the feed's exact expression to the
    // index (it is useless otherwise). On a near-empty table the planner is
    // indifferent between indexes, so inside a rolled-back transaction the
    // (latitude, longitude) B-tree is dropped and seq scans are switched off:
    // the only way left to serve the query is the GiST index's `&&` condition.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DROP INDEX IF EXISTS posts_location_idx");
      await client.query("SET LOCAL enable_seqscan = off");
      const { rows } = await client.query(`
        EXPLAIN SELECT id FROM posts
        WHERE "posts"."latitude" IS NOT NULL AND "posts"."longitude" IS NOT NULL
          AND ST_DWithin(ST_Point("posts"."longitude", "posts"."latitude")::geography,
                         ST_Point(90.41, 23.81)::geography, 50000)
      `);
      await client.query("ROLLBACK");
      const plan = rows.map((r: Record<string, string>) => r["QUERY PLAN"]).join("\n");
      expect(plan).toContain("posts_location_geog_gist_idx");
    } finally {
      client.release();
    }
  });
});
