import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

// Production's schema step must go through scripts/guardedDbPush.ts. A bare
// `drizzle-kit push --force` deletes what the code does not declare (a rollback
// by rebuilding older code) and exits 0 when the database refuses a statement.
// tests/integration/guardedDbPush.test.ts shows the guard doing its job; this
// file pins that the deploy still calls it.

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

/** The text of one top-level service in a compose file. */
function service(compose: string, name: string): string {
  const lines = compose.split("\n");
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {0,2}\S/.test(line) && !line.startsWith("   "));
  return rest.slice(0, end === -1 ? undefined : end).join("\n");
}

describe("the production schema step", () => {
  const migrate = service(read("docker-compose.prod.yml"), "migrate");
  const command = migrate.split("\n").find((line) => line.trim().startsWith("command:")) ?? "";

  it("runs the guarded push", () => {
    expect(command).toContain("npm run db:push:guarded");
  });

  it("never calls drizzle-kit push directly", () => {
    expect(command).not.toMatch(/db:push(?!:guarded)/);
    expect(command).not.toContain("--force");
    expect(command).not.toContain("drizzle-kit");
  });

  it("still seeds trivia only after the schema step passed", () => {
    expect(command).toMatch(/db:push:guarded\s*&&\s*npm run ensure:trivia/);
  });

  it("passes ALLOW_SCHEMA_DROPS through from the command line, empty by default", () => {
    expect(migrate).toContain("ALLOW_SCHEMA_DROPS: ${ALLOW_SCHEMA_DROPS:-}");
  });

  it("has the two scripts the deploy and the runbook use", () => {
    const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
    expect(scripts["db:push:guarded"]).toBe("tsx scripts/guardedDbPush.ts");
    expect(scripts["db:check"]).toBe("tsx scripts/guardedDbPush.ts --check");
  });

  it("keeps the example env file free of a saved ALLOW_SCHEMA_DROPS", () => {
    expect(read(".env.production.example")).not.toMatch(/^\s*ALLOW_SCHEMA_DROPS=/m);
  });
});
