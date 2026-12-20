import { describe, it, expect } from "vitest";
import { poolConfigFromEnv } from "../../server/dbPoolConfig";

describe("poolConfigFromEnv", () => {
  it("uses surge-safe defaults in production", () => {
    expect(poolConfigFromEnv({ NODE_ENV: "production" })).toEqual({
      max: 30,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      statement_timeout: 5000,
    });
  });

  it("leaves statements unbounded outside production (scripts, tests, dev)", () => {
    expect(poolConfigFromEnv({ NODE_ENV: "development" }).statement_timeout).toBe(0);
    expect(poolConfigFromEnv({}).statement_timeout).toBe(0);
  });

  it("honours DB_POOL_MAX and DB_STATEMENT_TIMEOUT_MS", () => {
    const cfg = poolConfigFromEnv({ NODE_ENV: "production", DB_POOL_MAX: "50", DB_STATEMENT_TIMEOUT_MS: "0" });
    expect(cfg.max).toBe(50);
    expect(cfg.statement_timeout).toBe(0);
    expect(poolConfigFromEnv({ DB_STATEMENT_TIMEOUT_MS: "8000" }).statement_timeout).toBe(8000);
  });

  it("ignores invalid values and keeps the defaults", () => {
    const cfg = poolConfigFromEnv({ NODE_ENV: "production", DB_POOL_MAX: "lots", DB_STATEMENT_TIMEOUT_MS: "-5" });
    expect(cfg.max).toBe(30);
    expect(cfg.statement_timeout).toBe(5000);
    expect(poolConfigFromEnv({ DB_POOL_MAX: "0" }).max).toBe(30);
    expect(poolConfigFromEnv({ DB_POOL_MAX: "2.5" }).max).toBe(30);
  });
});
