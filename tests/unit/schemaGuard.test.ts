import { describe, it, expect } from "vitest";
import { SQL, is } from "drizzle-orm";
import { PgTable, getTableConfig, index, integer, pgTable, serial, text, unique } from "drizzle-orm/pg-core";
import * as realSchema from "../../shared/schema";
import {
  explain,
  guardedPush,
  missingFromDatabase,
  parseAllowedDrops,
  pgName,
  pushOutputHasError,
  refusedDrops,
  schemaShape,
  unknownToCode,
  type DatabaseShape,
  type GuardedPushDeps,
} from "../../server/schemaGuard";

// The schema step of a deploy (`drizzle-kit push --force`) drops whatever the
// code does not declare and exits 0 even when the database refuses a statement
// (reproduced 2026-12-26). server/schemaGuard.ts stands on both sides of it.

const authors = pgTable("authors", {
  id: serial("id").primaryKey(),
  handle: text("handle").unique(),
});
const notes = pgTable(
  "notes",
  {
    id: serial("id").primaryKey(),
    authorId: integer("author_id").references(() => authors.id),
    body: text("body"),
  },
  (t) => [index("notes_author_idx").on(t.authorId), unique("notes_author_body_uq").on(t.authorId, t.body)],
);
const code = schemaShape({ authors, notes, somethingElse: 42, aHelper: () => 1 });

/** A database that holds exactly what `code` declares. */
function matchingDatabase(): DatabaseShape {
  return {
    tables: new Map([
      ["authors", new Set(["id", "handle"])],
      ["notes", new Set(["id", "author_id", "body"])],
    ]),
    indexes: new Set(["authors_pkey", "notes_pkey", "notes_author_idx", "authors_handle_unique", "notes_author_body_uq"]),
    constraints: new Set(["authors_pkey", "notes_pkey", "authors_handle_unique", "notes_author_body_uq", "notes_author_id_authors_id_fk"]),
  };
}

describe("pgName", () => {
  it("cuts a name to the 63 bytes Postgres keeps", () => {
    const long = "incident_review_coverage_review_id_incident_follow_up_reviews_id_fk";
    expect(pgName(long)).toBe("incident_review_coverage_review_id_incident_follow_up_reviews_i");
    expect(pgName("short_name")).toBe("short_name");
  });
});

describe("schemaShape", () => {
  it("reads tables and columns from the schema's exports and ignores everything else", () => {
    expect([...code.keys()].sort()).toEqual(["authors", "notes"]);
    expect([...code.get("notes")!.columns].sort()).toEqual(["author_id", "body", "id"]);
  });

  it("reads the names of indexes, unique rules and foreign keys", () => {
    expect(code.get("notes")!.indexes).toEqual(["notes_author_idx"]);
    expect(code.get("notes")!.uniques).toEqual(["notes_author_body_uq"]);
    expect(code.get("notes")!.foreignKeys).toEqual(["notes_author_id_authors_id_fk"]);
    expect(code.get("authors")!.uniques).toEqual(["authors_handle_unique"]);
  });
});

describe("unknownToCode: what a push would drop", () => {
  it("finds nothing when the database matches the code", () => {
    expect(unknownToCode(code, matchingDatabase())).toEqual([]);
  });

  it("names a table the code does not declare, without listing its columns", () => {
    const db = matchingDatabase();
    db.tables.set("closed_inboxes", new Set(["id", "user_id"]));
    expect(unknownToCode(code, db)).toEqual(["closed_inboxes"]);
  });

  it("names a column the code does not declare as table.column", () => {
    const db = matchingDatabase();
    db.tables.get("notes")!.add("pinned_at");
    db.tables.set("appeals", new Set(["id"]));
    expect(unknownToCode(code, db)).toEqual(["appeals", "notes.pinned_at"]);
  });
});

describe("missingFromDatabase: what a push should have created", () => {
  it("finds nothing when the database matches the code", () => {
    expect(missingFromDatabase(code, matchingDatabase())).toEqual([]);
  });

  it("names a missing table once, not each thing in it", () => {
    const db = matchingDatabase();
    db.tables.delete("notes");
    db.indexes.delete("notes_author_idx");
    db.constraints.delete("notes_author_body_uq");
    expect(missingFromDatabase(code, db)).toEqual(["table notes"]);
  });

  it("names a missing column, index, unique rule and foreign key", () => {
    const db = matchingDatabase();
    db.tables.get("notes")!.delete("body");
    db.indexes.delete("notes_author_idx");
    db.indexes.delete("notes_author_body_uq");
    db.constraints.delete("notes_author_body_uq");
    db.constraints.delete("notes_author_id_authors_id_fk");
    expect(missingFromDatabase(code, db)).toEqual([
      "column notes.body",
      "index notes_author_idx",
      "unique rule notes_author_body_uq",
      "foreign key notes_author_id_authors_id_fk",
    ]);
  });

  it("accepts a unique rule kept as an index only", () => {
    const db = matchingDatabase();
    db.constraints.delete("notes_author_body_uq");
    expect(missingFromDatabase(code, db)).toEqual([]);
  });

  it("matches a long declared name against the 63 bytes the database kept", () => {
    const parent = pgTable("incident_follow_up_reviews", { id: serial("id").primaryKey() });
    const child = pgTable("incident_review_coverage", {
      id: serial("id").primaryKey(),
      reviewId: integer("review_id").references(() => parent.id),
    });
    const shape = schemaShape({ parent, child });
    const db: DatabaseShape = {
      tables: new Map([
        ["incident_follow_up_reviews", new Set(["id"])],
        ["incident_review_coverage", new Set(["id", "review_id"])],
      ]),
      indexes: new Set(),
      constraints: new Set(["incident_review_coverage_review_id_incident_follow_up_reviews_i"]),
    };
    expect(missingFromDatabase(shape, db)).toEqual([]);
  });
});

describe("ALLOW_SCHEMA_DROPS", () => {
  it("reads a comma-separated list, ignoring spaces and empty entries", () => {
    expect([...parseAllowedDrops(" closed_inboxes, notes.pinned_at ,, ")]).toEqual(["closed_inboxes", "notes.pinned_at"]);
    expect(parseAllowedDrops(undefined).size).toBe(0);
    expect(parseAllowedDrops("").size).toBe(0);
  });

  it("refuses every drop that is not named exactly", () => {
    const allowed = parseAllowedDrops("closed_inboxes,notes");
    expect(refusedDrops(["closed_inboxes", "notes.pinned_at"], allowed)).toEqual(["notes.pinned_at"]);
  });
});

describe("pushOutputHasError", () => {
  it("is false for a clean run", () => {
    const clean = [
      "Using 'pg' driver for database querying",
      "\u001b[2K\u001b[1G[⣷] Pulling schema from database...",
      "\u001b[2K\u001b[1G[✓] Pulling schema from database...",
      "[✓] Changes applied",
    ].join("\n");
    expect(pushOutputHasError(clean)).toBe(false);
  });

  it("is true for the error drizzle-kit prints before it exits 0", () => {
    const failed = [
      "[✓] Pulling schema from database...",
      "error: cannot drop column suspended_at of table admins because other objects depend on it",
      "    at /app/node_modules/pg-pool/index.js:45:11 {",
      "  length: 280,",
      "  severity: 'ERROR',",
      "  code: '2BP01',",
      "}",
    ].join("\n");
    expect(pushOutputHasError(failed)).toBe(true);
  });

  it("is true for an error line behind terminal colour codes", () => {
    expect(pushOutputHasError("\u001b[31mError: connect ECONNREFUSED 127.0.0.1:5432\u001b[39m")).toBe(true);
  });
});

describe("guardedPush", () => {
  /** Deps whose database reads come from `reads` in order, and that count pushes. */
  function deps(reads: DatabaseShape[], over: Partial<GuardedPushDeps> = {}) {
    const calls = { push: 0 };
    const built: GuardedPushDeps = {
      code,
      allowedDrops: new Set(),
      readDatabase: async () => {
        const next = reads.shift();
        if (!next) throw new Error("test read the database more often than expected");
        return next;
      },
      push: async () => {
        calls.push += 1;
        return { exitCode: 0, output: "[✓] Changes applied" };
      },
      ...over,
    };
    return { built, calls };
  }

  it("pushes and reports success when the database ends up as declared", async () => {
    const { built, calls } = deps([matchingDatabase(), matchingDatabase()]);
    await expect(guardedPush(built)).resolves.toEqual({ ok: true, dropped: [] });
    expect(calls.push).toBe(1);
  });

  it("refuses older code before anything is pushed", async () => {
    const newer = matchingDatabase();
    newer.tables.set("closed_inboxes", new Set(["id"]));
    newer.tables.get("authors")!.add("suspended_at");
    const { built, calls } = deps([newer]);
    await expect(guardedPush(built)).resolves.toEqual({
      ok: false,
      stage: "before",
      problems: ["authors.suspended_at", "closed_inboxes"],
    });
    expect(calls.push).toBe(0);
  });

  it("pushes when every drop is allowed by name, and says what went", async () => {
    const before = matchingDatabase();
    before.tables.set("closed_inboxes", new Set(["id"]));
    const { built, calls } = deps([before, matchingDatabase()], { allowedDrops: new Set(["closed_inboxes"]) });
    await expect(guardedPush(built)).resolves.toEqual({ ok: true, dropped: ["closed_inboxes"] });
    expect(calls.push).toBe(1);
  });

  it("fails when the push exits with an error code", async () => {
    const { built } = deps([matchingDatabase()], { push: async () => ({ exitCode: 1, output: "" }) });
    const result = await guardedPush(built);
    expect(result).toMatchObject({ ok: false, stage: "push" });
  });

  it("fails when the push exits 0 but printed a database error", async () => {
    const { built } = deps([matchingDatabase()], {
      push: async () => ({ exitCode: 0, output: "error: cannot drop column\n  severity: 'ERROR',\n  code: '2BP01'," }),
    });
    const result = await guardedPush(built);
    expect(result).toMatchObject({ ok: false, stage: "push" });
  });

  it("says which question drizzle-kit could not ask when it gave up for want of a terminal", async () => {
    const output = [
      "[✓] Pulling schema from database...",
      "· You're about to add user_ratings_convo_uq unique constraint to the table, which contains 3 items. If this statement fails, you will receive an error from the database. Do you want to truncate user_ratings table?",
      "",
      "Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).",
    ].join("\n");
    const { built } = deps([matchingDatabase()], { push: async () => ({ exitCode: 0, output }) });
    const result = await guardedPush(built);

    expect(result).toMatchObject({ ok: false, stage: "push" });
    const problems = (result as { problems: string[] }).problems.join("\n");
    expect(problems).toContain("could not ask");
    expect(problems).toContain("You're about to add user_ratings_convo_uq unique constraint");
    expect(explain(result)).toMatch(/table's column order/);
  });

  it("fails when the push exits 0 with clean output but left something missing", async () => {
    const after = matchingDatabase();
    after.indexes.delete("notes_author_body_uq");
    after.constraints.delete("notes_author_body_uq");
    const { built } = deps([matchingDatabase(), after]);
    await expect(guardedPush(built)).resolves.toEqual({
      ok: false,
      stage: "after",
      problems: ["missing: unique rule notes_author_body_uq"],
    });
  });

  it("fails when an allowed drop is still there afterwards", async () => {
    const stuck = matchingDatabase();
    stuck.tables.get("authors")!.add("suspended_at");
    const again = matchingDatabase();
    again.tables.get("authors")!.add("suspended_at");
    const { built } = deps([stuck, again], { allowedDrops: new Set(["authors.suspended_at"]) });
    await expect(guardedPush(built)).resolves.toEqual({
      ok: false,
      stage: "after",
      problems: ["not dropped: authors.suspended_at"],
    });
  });
});

describe("explain", () => {
  it("tells the operator nothing changed and gives the exact setting that would allow the drops", () => {
    const text = explain({ ok: false, stage: "before", problems: ["closed_inboxes", "authors.suspended_at"] });
    expect(text).toContain("Nothing was changed");
    expect(text).toContain("closed_inboxes");
    expect(text).toContain("ALLOW_SCHEMA_DROPS=closed_inboxes,authors.suspended_at");
    expect(text).toMatch(/roll(ing)? back/i);
  });

  it("says the schema step did not finish when the push failed", () => {
    expect(explain({ ok: false, stage: "push", problems: ["drizzle-kit printed a database error"] })).toContain("did not finish");
    expect(explain({ ok: false, stage: "after", problems: ["missing: index notes_author_idx"] })).toContain("missing: index notes_author_idx");
  });

  it("lists what an allowed push dropped", () => {
    expect(explain({ ok: true, dropped: ["closed_inboxes"] })).toContain("closed_inboxes");
    expect(explain({ ok: true, dropped: [] })).toMatch(/matches the code/);
  });
});

// drizzle-kit reads a unique rule's columns back from the database in the
// table's column order, whatever order the rule was created with. A rule
// declared in another order therefore looks changed on every push and is
// dropped and added again. Adding a unique rule to a table that has rows makes
// drizzle-kit ask "truncate the table?" — a question `--force` does not answer:
// without a terminal the push gives up, prints an error and exits 0, having
// applied nothing. On production that silently disabled the schema step from
// the day `user_ratings` got its first row until the guard's first run
// (2026-12-26).
describe("the real schema", () => {
  const tables = Object.values(realSchema).filter((value): value is PgTable => is(value, PgTable)).map((t) => getTableConfig(t));

  it("declares every multi-column unique rule in the table's column order", () => {
    const outOfOrder: string[] = [];
    for (const table of tables) {
      const position = new Map(table.columns.map((column, i) => [column.name, i]));
      for (const rule of table.uniqueConstraints) {
        const places = rule.columns.map((column) => position.get(column.name) ?? -1);
        if (places.some((place, i) => i > 0 && place < places[i - 1])) {
          outOfOrder.push(`${table.name}.${rule.name}: (${rule.columns.map((c) => c.name).join(", ")})`);
        }
      }
    }
    expect(outOfOrder).toEqual([]);
  });

  it("has such rules to check", () => {
    expect(tables.flatMap((t) => t.uniqueConstraints).filter((rule) => rule.columns.length > 1).length).toBeGreaterThan(5);
  });

  // Postgres keeps the first 63 bytes of a name. A foreign key whose name in
  // the code is longer never matches the one in the database, so every push
  // drops it and adds it again (three did, until 2026-12-26).
  it("gives every foreign key a name Postgres keeps whole", () => {
    const tooLong = tables.flatMap((table) => table.foreignKeys
      .map((key) => key.getName())
      .filter((name) => Buffer.byteLength(name, "utf8") > 63)
      .map((name) => `${table.name}: ${name} (${Buffer.byteLength(name, "utf8")} bytes) — declare it with foreignKey({ name })`));
    expect(tooLong).toEqual([]);
  });

  it("names the three long foreign keys as existing databases already hold them", () => {
    const names = Object.values(realSchema.LONG_FOREIGN_KEY_NAMES);
    expect(names.map((name) => name.length)).toEqual([63, 63, 63]);
    const declared = new Set(tables.flatMap((table) => table.foreignKeys.map((key) => key.getName())));
    expect(names.filter((name) => !declared.has(name))).toEqual([]);
  });

  // drizzle-kit reads an index that has any expression back with every column
  // marked as an expression. Next to a plain column in the code, that never
  // matches, and every push drops the index and makes it again (two did).
  it("writes every column of an expression index as SQL", () => {
    const mixed = tables.flatMap((table) => table.indexes
      .filter((idx) => {
        const expressions = idx.config.columns.filter((column) => is(column, SQL)).length;
        return expressions > 0 && expressions < idx.config.columns.length;
      })
      .map((idx) => `${table.name}.${idx.config.name}`));
    expect(mixed).toEqual([]);
  });

  it("has foreign keys and expression indexes to check", () => {
    expect(tables.flatMap((t) => t.foreignKeys).length).toBeGreaterThan(100);
    expect(tables.flatMap((t) => t.indexes).filter((idx) => idx.config.columns.some((column) => is(column, SQL))).length).toBeGreaterThanOrEqual(2);
  });
});
