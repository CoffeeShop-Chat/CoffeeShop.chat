import { describe, it, expect } from "vitest";
import { pgError, isUniqueViolation, describeDbError } from "../../server/pgErrors";

// The shape drizzle-orm >= 0.44 throws: no `code` on top, the driver error on `.cause`.
const wrapped = (cause: object) =>
  Object.assign(new Error('Failed query: insert into "users" (…)\nparams: abc,TakenName,23.81,90.41'), {
    name: "DrizzleQueryError",
    cause,
  });
const duplicateUsername = {
  code: "23505",
  constraint: "users_username_unique",
  detail: "Key (username)=(TakenName) already exists.",
  message: 'duplicate key value violates unique constraint "users_username_unique"',
};

describe("pgError", () => {
  it("finds the driver error under a Drizzle wrapper, and a bare driver error", () => {
    expect(pgError(wrapped(duplicateUsername))?.code).toBe("23505");
    expect(pgError(duplicateUsername)?.code).toBe("23505");
  });
  it("returns undefined for anything that is not a Postgres error", () => {
    for (const notPg of [null, undefined, "boom", new Error("boom"), { code: 23505 }, { code: "ECONNRESET" }]) {
      expect(pgError(notPg)).toBeUndefined();
    }
  });
});

describe("isUniqueViolation", () => {
  it("recognises a wrapped unique violation (the case that used to return 500)", () => {
    expect(isUniqueViolation(wrapped(duplicateUsername))).toBe(true);
    expect(isUniqueViolation(wrapped(duplicateUsername), "username")).toBe(true);
  });
  it("respects the `about` filter", () => {
    expect(isUniqueViolation(wrapped(duplicateUsername), "email")).toBe(false);
  });
  it("is false for other Postgres errors and for non-database errors", () => {
    expect(isUniqueViolation(wrapped({ code: "23503", constraint: "x_fk" }))).toBe(false);
    expect(isUniqueViolation(new Error("unique"))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
  });
});

describe("describeDbError", () => {
  it("never carries the query text or its parameters", () => {
    const described = describeDbError(wrapped(duplicateUsername));
    expect(described).toEqual({ name: "DrizzleQueryError", code: "23505", constraint: "users_username_unique" });
    expect(JSON.stringify(described)).not.toMatch(/TakenName|23\.81|90\.41|insert into/);
  });
});
