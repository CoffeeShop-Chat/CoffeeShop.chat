#!/usr/bin/env tsx
/**
 * The deploy's schema step: `drizzle-kit push --force` with a check before it
 * and a check after it (server/schemaGuard.ts explains why).
 *
 *   npm run db:push:guarded        refuse a push that would drop something not
 *                                  named in ALLOW_SCHEMA_DROPS, push, then fail
 *                                  unless the database holds everything the code
 *                                  declares. Exit 0 only when all of that held.
 *   npm run db:check               read-only: say what a push of this code would
 *                                  drop and what it would create. Exit 1 when the
 *                                  push would be refused.
 *
 *   ALLOW_SCHEMA_DROPS=table,table.column   exact names a release removes on
 *                                  purpose. Pass it for one run; never save it.
 *
 * Use plain `npm run db:push` only on a database you can throw away.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import * as schema from "../shared/schema";
import {
  databaseShape,
  explain,
  guardedPush,
  missingFromDatabase,
  parseAllowedDrops,
  refusedDrops,
  schemaShape,
  unknownToCode,
  type DatabaseShape,
} from "../server/schemaGuard";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** One short-lived connection per read, so nothing of ours is open during the push. */
async function readDatabase(connectionString: string): Promise<DatabaseShape> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await databaseShape((text) => client.query(text));
  } finally {
    await client.end();
  }
}

/** Runs drizzle-kit, showing its output as it comes and keeping a copy to scan. */
function push(): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, "node_modules/drizzle-kit/bin.cjs"), "push", "--force"], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
      process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ exitCode: code ?? 1, output }));
  });
}

const list = (items: string[]) => (items.length > 0 ? items.map((item) => `  - ${item}`).join("\n") : "  (nothing)");

async function main(): Promise<number> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("SCHEMA GUARD: DATABASE_URL is not set.");
    return 1;
  }
  const code = schemaShape(schema);
  const allowedDrops = parseAllowedDrops(process.env.ALLOW_SCHEMA_DROPS);

  if (process.argv.includes("--check")) {
    const db = await readDatabase(connectionString);
    const wouldDrop = unknownToCode(code, db);
    const refused = refusedDrops(wouldDrop, allowedDrops);
    console.log("SCHEMA GUARD: check only. Nothing was changed.");
    console.log(`A push of this code would DROP:\n${list(wouldDrop)}`);
    console.log(`A push of this code would create:\n${list(missingFromDatabase(code, db))}`);
    if (refused.length > 0) {
      console.log(`The schema step would refuse to run, because these are not in ALLOW_SCHEMA_DROPS:\n${list(refused)}`);
      return 1;
    }
    return 0;
  }

  const result = await guardedPush({
    code,
    allowedDrops,
    readDatabase: () => readDatabase(connectionString),
    push,
  });
  (result.ok ? console.log : console.error)(`\n${explain(result)}`);
  if (result.ok) {
    const unused = [...allowedDrops].filter((name) => !result.dropped.includes(name));
    if (unused.length > 0) {
      console.log(`ALLOW_SCHEMA_DROPS named things the database did not have. Remove the setting:\n${list(unused)}`);
    }
  }
  return result.ok ? 0 : 1;
}

main().then(
  (exitCode) => process.exit(exitCode),
  (error) => {
    // The message only: a connection error must not print the connection string.
    console.error(`SCHEMA GUARD: could not run: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  },
);
