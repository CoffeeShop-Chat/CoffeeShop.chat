import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";
import pg from "pg";

// The deploy's schema step, run for real: scripts/guardedDbPush.ts with the real
// drizzle.config.ts and shared/schema.ts against a database made for this file
// and dropped afterwards (never the shared test database: the step under test
// drops tables).
//
// Two things are pinned, both seen on 2026-12-26:
//   - older code must not delete what a newer release added (a rollback by
//     rebuilding a previous commit did exactly that);
//   - a statement the database refuses must fail the step, although drizzle-kit
//     itself exits 0.

const ROOT = path.resolve(__dirname, "../..");
const TSX = path.join(ROOT, "node_modules/tsx/dist/cli.mjs");
const SCRIPT = path.join(ROOT, "scripts/guardedDbPush.ts");
const RUN_TIMEOUT = 120_000;

function withDatabase(url: string, database: string): string {
  const next = new URL(url);
  next.pathname = `/${database}`;
  return next.toString();
}

const sharedUrl = process.env.DATABASE_URL as string;
const database = `geowhisper_guard_${process.pid}_${Date.now().toString(36)}`;
const url = withDatabase(sharedUrl, database);

async function sql<T extends Record<string, unknown> = Record<string, unknown>>(text: string, target = url): Promise<T[]> {
  const client = new pg.Client({ connectionString: target });
  await client.connect();
  try {
    return (await client.query(text)).rows as T[];
  } finally {
    await client.end();
  }
}

function run(env: Record<string, string> = {}, args: string[] = []) {
  const result = spawnSync(process.execPath, [TSX, SCRIPT, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: RUN_TIMEOUT,
    env: { ...process.env, DATABASE_URL: url, ALLOW_SCHEMA_DROPS: "", ...env },
  });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
}

async function tableExists(name: string): Promise<boolean> {
  const rows = await sql<{ found: string | null }>(`SELECT to_regclass('public.${name}')::text AS found`);
  return rows[0].found !== null;
}

async function columnExists(table: string, column: string): Promise<boolean> {
  const rows = await sql(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' AND column_name = '${column}'`,
  );
  return rows.length === 1;
}

describe("the guarded schema step (scripts/guardedDbPush.ts)", () => {
  beforeAll(async () => {
    await sql(`CREATE DATABASE "${database}"`, withDatabase(sharedUrl, "postgres"));
  });

  afterAll(async () => {
    await sql(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`, withDatabase(sharedUrl, "postgres"));
  });

  it("builds the schema in an empty database and exits 0", async () => {
    const result = run();
    expect(result.output).toContain("the database matches the code");
    expect(result.status).toBe(0);
    expect(await tableExists("users")).toBe(true);
    expect(await tableExists("messages")).toBe(true);
  }, RUN_TIMEOUT);

  it("runs again on the same database without complaint", () => {
    const result = run();
    expect(result.output).toContain("the database matches the code");
    expect(result.status).toBe(0);
  }, RUN_TIMEOUT);

  it("passes on a database that holds ratings and Bean entries, and keeps them", async () => {
    // What production looked like on 2026-12-26: drizzle-kit wanted to add
    // user_ratings_convo_uq again, saw rows, tried to ask "truncate the table?"
    // and, with no terminal, gave up with exit 0 and nothing applied.
    await sql(`INSERT INTO users (username) VALUES ('rater_one'), ('rated_one')`);
    await sql(`INSERT INTO user_ratings (rater_id, rated_user_id, conversation_partner_id, rating, ip_address)
               SELECT a.id, b.id, b.id, 5, 'hash' FROM users a, users b WHERE a.username = 'rater_one' AND b.username = 'rated_one'`);
    await sql(`INSERT INTO bean_transactions (user_id, amount, reason, ref_type, ref_id, balance_after)
               SELECT id, 25, 'duel_earn', 'duel', 'duel-1', 25 FROM users WHERE username = 'rater_one'`);

    const result = run();

    expect(result.output).not.toMatch(/truncate/i);
    expect(result.output).toContain("the database matches the code");
    expect(result.status).toBe(0);
    expect(await sql(`SELECT count(*)::int AS n FROM user_ratings`)).toEqual([{ n: 1 }]);
    expect(await sql(`SELECT count(*)::int AS n FROM bean_transactions`)).toEqual([{ n: 1 }]);
  }, RUN_TIMEOUT);

  it("refuses to run as older code: a table from a newer release keeps its rows", async () => {
    await sql(`CREATE TABLE newer_release_table (id serial PRIMARY KEY, note text)`);
    await sql(`INSERT INTO newer_release_table (note) VALUES ('written after the upgrade')`);

    const result = run();

    expect(result.status).toBe(1);
    expect(result.output).toContain("Nothing was changed");
    expect(result.output).toContain("ALLOW_SCHEMA_DROPS=newer_release_table");
    expect(await sql(`SELECT note FROM newer_release_table`)).toEqual([{ note: "written after the upgrade" }]);
  }, RUN_TIMEOUT);

  it("--check says the same and changes nothing", async () => {
    const result = run({}, ["--check"]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("newer_release_table");
    expect(await tableExists("newer_release_table")).toBe(true);
  }, RUN_TIMEOUT);

  it("drops the table once it is allowed by name", async () => {
    const result = run({ ALLOW_SCHEMA_DROPS: "newer_release_table" });

    expect(result.status).toBe(0);
    expect(result.output).toContain("Dropped, as allowed");
    expect(await tableExists("newer_release_table")).toBe(false);
  }, RUN_TIMEOUT);

  it("fails when the database refuses a statement, although drizzle-kit exits 0", async () => {
    // A column the code does not declare, which a trigger depends on: the
    // database refuses to drop it (2BP01), as it did for admins.suspended_at.
    await sql(`ALTER TABLE users ADD COLUMN zz_guard_probe integer`);
    await sql(`CREATE FUNCTION zz_guard_noop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`);
    await sql(`CREATE TRIGGER zz_guard_probe_trigger AFTER UPDATE OF zz_guard_probe ON users FOR EACH ROW EXECUTE FUNCTION zz_guard_noop()`);

    const result = run({ ALLOW_SCHEMA_DROPS: "users.zz_guard_probe" });

    expect(result.output).toContain("did not finish");
    expect(result.status).toBe(1);
    expect(await columnExists("users", "zz_guard_probe")).toBe(true);
  }, RUN_TIMEOUT);

  it("passes again once the cause is removed and the step is repeated", async () => {
    await sql(`DROP TRIGGER zz_guard_probe_trigger ON users`);

    const result = run({ ALLOW_SCHEMA_DROPS: "users.zz_guard_probe" });

    expect(result.status).toBe(0);
    expect(await columnExists("users", "zz_guard_probe")).toBe(false);
    expect(run({}, ["--check"]).status).toBe(0);
  }, RUN_TIMEOUT);
});
