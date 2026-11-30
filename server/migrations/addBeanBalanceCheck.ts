/**
 * Migration: add the `bean_balance >= 0` CHECK constraint to `users`.
 *
 * Why not the Drizzle schema / `db:push`: the constraint historically lived only
 * in the test DB (scripts/setup-test-db.sh), so prod had no DB-level backstop
 * against a negative balance (audit B9). The app-layer guard in
 * beanLedger.ts#applyBeanDelta is the primary defense; this is defense-in-depth.
 *
 * Idempotent + race-safe — runs at startup on every boot (server/index.ts) and is
 * a no-op once applied:
 *  - a transaction-scoped advisory lock (a DISTINCT key from the other startup
 *    migrations) serialises concurrent boots;
 *  - guarded by `IF NOT EXISTS (constraint)`, so it no-ops after the first apply
 *    and on the test DB (which already has the same-named constraint).
 *
 * If any existing row somehow has a negative balance the ALTER will throw; the
 * caller in server/index.ts wraps this in try/catch so a failure logs and never
 * blocks startup.
 *
 * SAFE TO REMOVE (this file + its server/index.ts call) once every data-bearing
 * environment is confirmed to carry `users_bean_balance_nonneg`.
 */

import { db } from '../db';
import { sql } from 'drizzle-orm';

export async function addBeanBalanceCheck(): Promise<void> {
  await db.execute(sql`
    DO $$
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013004);

      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_bean_balance_nonneg') THEN
        ALTER TABLE users ADD CONSTRAINT users_bean_balance_nonneg CHECK (bean_balance >= 0);
      END IF;
    END $$;
  `);
}

// Run migration if executed directly
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  addBeanBalanceCheck()
    .then(() => {
      console.log('\n✓ users bean_balance CHECK constraint ensured');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n✗ bean_balance CHECK migration failed:', error);
      process.exit(1);
    });
}
