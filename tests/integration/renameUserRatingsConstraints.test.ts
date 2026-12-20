import { describe, it, expect } from "vitest";
import { pool } from "../helpers/testDb";
import { renameUserRatingsConstraints } from "../../server/migrations/renameUserRatingsConstraints";

const OLD_IP = "user_ratings_ip_address_rated_user_id_unique";
const OLD_CONVO = "user_ratings_conversation_partner_id_rater_id_rated_user_id_uni"; // 63-char truncation
const NEW_IP = "user_ratings_ip_user_uq";
const NEW_CONVO = "user_ratings_convo_uq";

async function uniqueConstraintNames(): Promise<string[]> {
  const { rows } = await pool.query<{ conname: string }>(
    `SELECT conname FROM pg_constraint
     WHERE conrelid = 'user_ratings'::regclass AND contype = 'u'
     ORDER BY conname`,
  );
  return rows.map((r) => r.conname);
}

describe("renameUserRatingsConstraints", () => {
  it("renames the old/truncated names in place and is idempotent", async () => {
    // Normalize to the new names first (handles a test DB created before the rename),
    // then simulate a pre-rename (prod) DB by renaming back to the old names.
    // The IP constraint is no longer in the schema (dropped 2026-12-16, see
    // shared/schema.ts), so the simulated old DB gets it added back here.
    await renameUserRatingsConstraints();
    await pool.query(`ALTER TABLE user_ratings DROP CONSTRAINT IF EXISTS "${NEW_IP}"`);
    await pool.query(`ALTER TABLE user_ratings ADD CONSTRAINT "${OLD_IP}" UNIQUE (ip_address, rated_user_id)`);
    await pool.query(`ALTER TABLE user_ratings RENAME CONSTRAINT "${NEW_CONVO}" TO "${OLD_CONVO}"`);

    let names = await uniqueConstraintNames();
    expect(names).toContain(OLD_IP);
    expect(names).toContain(OLD_CONVO);

    // Apply: old names → short names.
    await renameUserRatingsConstraints();
    names = await uniqueConstraintNames();
    expect(names).toContain(NEW_IP);
    expect(names).toContain(NEW_CONVO);
    expect(names).not.toContain(OLD_IP);
    expect(names).not.toContain(OLD_CONVO);

    // Idempotent: a second run is a clean no-op (no throw, same names).
    await renameUserRatingsConstraints();
    expect(await uniqueConstraintNames()).toEqual(names);

    // Back to the current schema, which has no IP constraint.
    await pool.query(`ALTER TABLE user_ratings DROP CONSTRAINT "${NEW_IP}"`);
  });
});
