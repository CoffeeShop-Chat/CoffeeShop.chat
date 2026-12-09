import { describe, it, expect, afterAll } from "vitest";
import { resetDb, pool } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";

// Why this exists: some routes start work they do not wait for (the DuelBot's
// turn after POST /api/duels is the known one). That work can still be inside a
// transaction when the next test empties the tables. TRUNCATE takes its locks
// one table at a time, so the two can end up waiting for each other; Postgres
// then aborts one of them with 40P01, and when that one is the TRUNCATE the
// next test fails although nothing is wrong with it. This file builds that
// deadlock on purpose and expects resetDb() to get through it.

afterAll(async () => { await resetDb(); });

type Outcome = "not-set-up" | { error: unknown; waitedMs: number };

async function waitingTruncatePid(): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const { rows } = await pool.query(
      `SELECT pid FROM pg_locks
       WHERE locktype = 'relation' AND mode = 'AccessExclusiveLock' AND NOT granted
         AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
    );
    if (rows.length > 0) return rows[0].pid as number;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("the TRUNCATE never started waiting");
}

/**
 * Another connection holds a lock on `firstHeld`, resetDb() starts and blocks on
 * it, and then that connection asks for a table the TRUNCATE has already locked.
 * The TRUNCATE has waited longer, so Postgres picks it as the one to abort.
 */
async function resetWhileDeadlocked(firstHeld: string): Promise<Outcome> {
  const other = await pool.connect();
  try {
    await other.query("BEGIN");
    await other.query(`LOCK TABLE "${firstHeld}" IN ROW EXCLUSIVE MODE`);
    const started = Date.now();
    const reset = resetDb().then(() => null, (error: unknown) => error);
    const pid = await waitingTruncatePid();
    const { rows } = await pool.query(
      `SELECT c.relname FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
       WHERE l.pid = $1 AND l.mode = 'AccessExclusiveLock' AND l.granted
         AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND c.relname <> $2
       LIMIT 1`,
      [pid, firstHeld],
    );
    if (rows.length === 0) {
      // `firstHeld` happened to be the first table the TRUNCATE asked for: no cycle is possible.
      await other.query("COMMIT");
      await reset;
      return "not-set-up";
    }
    // Closes the cycle. It is granted once the TRUNCATE has been aborted.
    await other.query(`LOCK TABLE "${rows[0].relname}" IN ROW SHARE MODE`);
    const waitedMs = Date.now() - started;
    await other.query("COMMIT");
    return { error: await reset, waitedMs };
  } finally {
    await other.query("ROLLBACK").catch(() => {});
    other.release();
  }
}

describe("resetDb()", () => {
  it("gets through a deadlock with work left running by an earlier test", async () => {
    await resetDb();
    await createAuthedUser();
    const { rows: [{ ms }] } = await pool.query(
      "SELECT setting::int AS ms FROM pg_settings WHERE name = 'deadlock_timeout'",
    );

    let outcome = await resetWhileDeadlocked("users");
    if (outcome === "not-set-up") outcome = await resetWhileDeadlocked("duels");
    if (outcome === "not-set-up") throw new Error("could not build the deadlock");

    // Proof that the deadlock really happened: the other connection only got its
    // lock after Postgres's deadlock check ran.
    expect(outcome.waitedMs).toBeGreaterThanOrEqual(ms * 0.9);
    expect(outcome.error).toBeNull();
    const { rows: [{ n }] } = await pool.query("SELECT count(*)::int AS n FROM users");
    expect(n).toBe(0);
  });
});
