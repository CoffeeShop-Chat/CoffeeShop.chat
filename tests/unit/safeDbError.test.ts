import { describe, it, expect } from "vitest";
import { safeDbError } from "../../server/logger";

// Mimics drizzle-orm's DrizzleQueryError: message embeds the failed query AND
// its bind params (PII); cause is the underlying driver error (param-free).
function drizzleLikeError() {
  const err = new Error(
    'Failed query: insert into "invite_requests" ("email") values ($1)\nparams: person@example.com',
  );
  err.name = "DrizzleQueryError";
  (err as any).cause = new Error("connection terminated unexpectedly");
  return err;
}

describe("safeDbError", () => {
  it("keeps the name + driver cause, drops the param-bearing message", () => {
    const out = safeDbError(drizzleLikeError());
    expect(out).toBe("DrizzleQueryError: connection terminated unexpectedly");
    expect(out).not.toContain("person@example.com");
  });
  it("falls back to the error name when there is no cause", () => {
    const err = new Error("params: person@example.com");
    err.name = "SomeError";
    expect(safeDbError(err)).toBe("SomeError");
  });
  it("handles non-Error values", () => {
    expect(safeDbError("boom")).toBe("UnknownError");
    expect(safeDbError(undefined)).toBe("UnknownError");
  });
});
