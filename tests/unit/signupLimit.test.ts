import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import {
  DEFAULT_SIGNUP_LIMIT_PER_HOUR,
  signupLimitPerHour,
  signupLimitStartupLine,
} from "../../server/security";

describe("signupLimitPerHour", () => {
  it("defaults to 50 when nothing is set", () => {
    expect(DEFAULT_SIGNUP_LIMIT_PER_HOUR).toBe(50);
    expect(signupLimitPerHour(undefined)).toBe(50);
    expect(signupLimitPerHour("")).toBe(50);
    expect(signupLimitPerHour("   ")).toBe(50);
  });

  it("takes a positive whole number", () => {
    expect(signupLimitPerHour("1")).toBe(1);
    expect(signupLimitPerHour("30")).toBe(30);
    expect(signupLimitPerHour(" 30 ")).toBe(30);
  });

  // The limit is a safety control, so a value that cannot be read must never
  // loosen it or switch it off: 0 would block every sign-up, and a typo such
  // as "3O" must not be half-read as 3.
  it.each(["0", "-5", "2.5", "3O", "30/hour", "1e3", "Infinity", "NaN", "off", "true"])(
    "falls back to the default for %j",
    (raw) => {
      expect(signupLimitPerHour(raw)).toBe(50);
    },
  );
});

describe("signupLimitStartupLine", () => {
  it("states the limit in force", () => {
    expect(signupLimitStartupLine(undefined)).toBe("Sign-up limit: 50 attempts per hour per address");
    expect(signupLimitStartupLine("30")).toBe("Sign-up limit: 30 attempts per hour per address");
  });

  it("says so when the setting was ignored", () => {
    const line = signupLimitStartupLine("3O");
    expect(line).toContain("Sign-up limit: 50 attempts per hour per address");
    expect(line).toContain("SIGNUP_LIMIT_PER_HOUR");
    expect(line).toContain("IGNORED");
  });
});

describe("createUserLimiter", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function attemptsAllowed(envValue: string | undefined, tries: number): Promise<number[]> {
    vi.resetModules();
    if (envValue === undefined) {
      vi.stubEnv("SIGNUP_LIMIT_PER_HOUR", "");
    } else {
      vi.stubEnv("SIGNUP_LIMIT_PER_HOUR", envValue);
    }
    const { createUserLimiter } = await import("../../server/security");
    const app = express();
    // A refused attempt (here: always 409) still counts toward the limit.
    app.post("/signup", createUserLimiter, (_req, res) => res.status(409).json({ message: "taken" }));
    const statuses: number[] = [];
    for (let i = 0; i < tries; i++) {
      statuses.push((await request(app).post("/signup")).status);
    }
    return statuses;
  }

  it("allows independent clients up to the shared ceiling, refused attempts included", async () => {
    expect(await attemptsAllowed(undefined, 51)).toEqual([...Array(50).fill(409), 429]);
  });

  it("honours SIGNUP_LIMIT_PER_HOUR", async () => {
    expect(await attemptsAllowed("7", 8)).toEqual([409, 409, 409, 409, 409, 409, 409, 429]);
  });

  it("answers 429 with a code and the same message once the limit is reached", async () => {
    vi.resetModules();
    vi.stubEnv("SIGNUP_LIMIT_PER_HOUR", "1");
    const { createUserLimiter } = await import("../../server/security");
    const app = express();
    app.post("/signup", createUserLimiter, (_req, res) => res.json({}));
    await request(app).post("/signup");
    const refused = await request(app).post("/signup");
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual({
      code: "SIGNUP_NETWORK_LIMIT",
      message: "Too many accounts created from this IP, please try again later.",
    });
  });

  it("keeps the default when SIGNUP_LIMIT_PER_HOUR is unreadable", async () => {
    expect(await attemptsAllowed("lots", 51)).toEqual([...Array(50).fill(409), 429]);
  });
});
