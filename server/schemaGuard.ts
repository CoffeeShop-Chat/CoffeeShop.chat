/**
 * Checks on both sides of the deploy's schema step (`drizzle-kit push --force`).
 *
 * Why it exists (both reproduced on 2026-12-26 with drizzle-kit 0.31.10):
 *   1. `push --force` drops every table and column the code does not declare.
 *      Run from OLDER code — a rollback by rebuilding a previous commit — it
 *      deletes whatever newer releases added, data included.
 *   2. When the database refuses a statement, drizzle-kit prints the error and
 *      still exits 0, with the statements before the failed one left applied.
 *      Until that day every run also dropped and re-added three long-named
 *      foreign keys and two expression indexes (shared/schema.ts no longer
 *      declares them that way), so a failure in between could leave them
 *      missing without anyone noticing. And a question drizzle-kit cannot ask
 *      without a terminal ("truncate the table?", when it adds a unique rule
 *      to a table that has rows) ends the push the same way: exit 0, nothing
 *      applied.
 *
 * So: before the push, refuse when it would drop something that was not named
 * in ALLOW_SCHEMA_DROPS; after it, fail unless the database holds everything
 * the code declares. Everything here is pure except `databaseShape`, which
 * only reads. scripts/guardedDbPush.ts is the command that uses it.
 */
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";

/** What the code declares for one table. Names are as Postgres stores them. */
export interface DeclaredTable {
  columns: Set<string>;
  indexes: string[];
  uniques: string[];
  foreignKeys: string[];
}
/** Every table the code declares, by name. */
export type SchemaShape = Map<string, DeclaredTable>;

/** What the database holds in the `public` schema (extension-owned tables left out). */
export interface DatabaseShape {
  tables: Map<string, Set<string>>;
  indexes: Set<string>;
  constraints: Set<string>;
}

export type Query = (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;

/** Postgres keeps the first 63 bytes of a name; drizzle declares the long form. */
export function pgName(name: string): string {
  return Buffer.from(name, "utf8").subarray(0, 63).toString("utf8");
}

/** The tables among a schema module's exports (pass `import * as schema`). */
export function schemaShape(exports: Record<string, unknown>): SchemaShape {
  const shape: SchemaShape = new Map();
  for (const value of Object.values(exports)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    if (config.schema && config.schema !== "public") continue;
    const uniques = [
      ...config.columns.filter((c) => c.isUnique && c.uniqueName).map((c) => c.uniqueName as string),
      ...config.uniqueConstraints.map((u) => u.name).filter((n): n is string => !!n),
    ];
    shape.set(config.name, {
      columns: new Set(config.columns.map((c) => c.name)),
      indexes: config.indexes.map((i) => i.config.name).filter((n): n is string => !!n).map(pgName),
      uniques: uniques.map(pgName),
      foreignKeys: config.foreignKeys.map((f) => pgName(f.getName())),
    });
  }
  return shape;
}

/**
 * Reads the tables, columns, indexes and constraints of the `public` schema.
 * Tables that belong to an extension (PostGIS's spatial_ref_sys) are left out:
 * drizzle.config.ts tells drizzle-kit to ignore them too.
 */
export async function databaseShape(query: Query): Promise<DatabaseShape> {
  const columns = await query(`
    SELECT c.relname AS table_name, a.attname AS column_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relkind IN ('r', 'p')
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
      )`);
  const tables = new Map<string, Set<string>>();
  for (const row of columns.rows) {
    const table = String(row.table_name);
    if (!tables.has(table)) tables.set(table, new Set());
    if (row.column_name != null) tables.get(table)!.add(String(row.column_name));
  }
  const indexes = await query(`SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public'`);
  const constraints = await query(
    `SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace`,
  );
  return {
    tables,
    indexes: new Set(indexes.rows.map((r) => String(r.name))),
    constraints: new Set(constraints.rows.map((r) => String(r.name))),
  };
}

/**
 * Tables (`name`) and columns (`table.column`) the database has and the code
 * does not declare — exactly what `push --force` would drop. Sorted.
 */
export function unknownToCode(code: SchemaShape, db: DatabaseShape): string[] {
  const unknown: string[] = [];
  for (const [table, columns] of db.tables) {
    const declared = code.get(table);
    if (!declared) {
      unknown.push(table);
      continue;
    }
    for (const column of columns) {
      if (!declared.columns.has(column)) unknown.push(`${table}.${column}`);
    }
  }
  return unknown.sort();
}

/** Declared things the database lacks, in the order the code declares them. */
export function missingFromDatabase(code: SchemaShape, db: DatabaseShape): string[] {
  const missing: string[] = [];
  for (const [table, declared] of code) {
    const columns = db.tables.get(table);
    if (!columns) {
      missing.push(`table ${table}`);
      continue;
    }
    for (const column of declared.columns) {
      if (!columns.has(column)) missing.push(`column ${table}.${column}`);
    }
    for (const name of declared.indexes) {
      if (!db.indexes.has(name)) missing.push(`index ${name}`);
    }
    for (const name of declared.uniques) {
      if (!db.constraints.has(name) && !db.indexes.has(name)) missing.push(`unique rule ${name}`);
    }
    for (const name of declared.foreignKeys) {
      if (!db.constraints.has(name)) missing.push(`foreign key ${name}`);
    }
  }
  return missing;
}

/** ALLOW_SCHEMA_DROPS: a comma-separated list of exact `table` / `table.column` names. */
export function parseAllowedDrops(raw: string | undefined): Set<string> {
  return new Set((raw ?? "").split(",").map((s) => s.trim()).filter(Boolean));
}

/** The drops that were not allowed by name. */
export function refusedDrops(unknown: string[], allowed: Set<string>): string[] {
  return unknown.filter((name) => !allowed.has(name));
}

/** True when drizzle-kit's output holds an error, whatever its exit code says. */
export function pushOutputHasError(output: string): boolean {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
  return /^\s*error:/im.test(plain) || /severity: 'ERROR'/.test(plain) || /^\s*code: '[0-9A-Z]{5}'/m.test(plain);
}

/**
 * The question drizzle-kit wanted to ask when it stopped for want of a
 * terminal, or null. `--force` answers the data-loss confirmation only; adding
 * a unique rule to a table that has rows still asks "truncate the table?".
 */
export function unaskedQuestion(output: string): string | null {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
  if (!/Interactive prompts require a TTY/i.test(plain)) return null;
  const asked = plain.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("·"));
  return asked.length > 0 ? asked[asked.length - 1].replace(/^·\s*/, "") : "(the question was not printed)";
}

export interface GuardedPushDeps {
  code: SchemaShape;
  allowedDrops: Set<string>;
  readDatabase: () => Promise<DatabaseShape>;
  push: () => Promise<{ exitCode: number; output: string }>;
}

export type GuardedPushResult =
  | { ok: true; dropped: string[] }
  | { ok: false; stage: "before" | "push" | "after"; problems: string[] };

/** The schema step with a check before it and a check after it. */
export async function guardedPush(deps: GuardedPushDeps): Promise<GuardedPushResult> {
  const toDrop = unknownToCode(deps.code, await deps.readDatabase());
  const refused = refusedDrops(toDrop, deps.allowedDrops);
  if (refused.length > 0) return { ok: false, stage: "before", problems: refused };

  const { exitCode, output } = await deps.push();
  const question = unaskedQuestion(output);
  if (question) {
    return {
      ok: false,
      stage: "push",
      problems: [`drizzle-kit could not ask a question (no terminal) and gave up without applying anything: ${question}`],
    };
  }
  if (exitCode !== 0) return { ok: false, stage: "push", problems: [`drizzle-kit exited with code ${exitCode}`] };
  if (pushOutputHasError(output)) {
    return { ok: false, stage: "push", problems: ["drizzle-kit printed an error and still exited 0"] };
  }

  const after = await deps.readDatabase();
  const problems = [
    ...missingFromDatabase(deps.code, after).map((m) => `missing: ${m}`),
    ...unknownToCode(deps.code, after).map((u) => `not dropped: ${u}`),
  ];
  if (problems.length > 0) return { ok: false, stage: "after", problems };
  return { ok: true, dropped: toDrop };
}

const list = (items: string[]) => items.map((item) => `  - ${item}`).join("\n");

/** What to print for the operator. */
export function explain(result: GuardedPushResult): string {
  if (result.ok) {
    return result.dropped.length > 0
      ? `SCHEMA GUARD: the database matches the code. Dropped, as allowed:\n${list(result.dropped)}`
      : "SCHEMA GUARD: the database matches the code.";
  }
  if (result.stage === "before") {
    return [
      "SCHEMA GUARD: stopped before the schema step. Nothing was changed.",
      "",
      "The database has tables or columns that this version of the code does not declare:",
      list(result.problems),
      "Pushing this schema would DROP them, with the data in them.",
      "",
      "This is what rolling back by rebuilding older code looks like. Do not do that:",
      "roll back by switching the app image and leave the database as it is",
      '(docs/03_hosting/06_hetzner_deployment.md, "Rolling back").',
      "",
      "If this release removes them on purpose, take a backup, then run the schema step",
      "once with exactly this setting (never save it in .env.production):",
      `  ALLOW_SCHEMA_DROPS=${result.problems.join(",")}`,
    ].join("\n");
  }
  if (result.stage === "push") {
    return [
      "SCHEMA GUARD: the schema step did not finish.",
      list(result.problems),
      "drizzle-kit can exit 0 after an error. When the database refused a statement, the",
      "statements before it stay applied. When it could not ask a question, nothing was",
      "applied; a question about a unique rule usually means the rule's columns are not",
      "declared in the table's column order, so every push tries to add it again",
      "(shared/schema.ts, note on user_ratings_convo_uq). Read the output above, fix the",
      "cause and run the schema step again. Do not start the new app until it passes.",
    ].join("\n");
  }
  return [
    "SCHEMA GUARD: the schema step ran, but the database does not match the code.",
    list(result.problems),
    "Run the schema step again. If the same lines come back, read its output for the",
    "statement the database refused. Do not start the new app until it passes.",
  ].join("\n");
}
