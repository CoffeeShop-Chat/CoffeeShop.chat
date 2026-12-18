import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import {
  DEFAULT_INVITE_REQUEST_LIMIT_PER_HOUR,
  inviteRequestLimitPerHour,
  inviteRequestLimitStartupLine,
} from "../../server/security";

describe("inviteRequestLimitPerHour", () => {
  it("defaults to 20 when nothing is set", () => {
    expect(DEFAULT_INVITE_REQUEST_LIMIT_PER_HOUR).toBe(20);
    expect(inviteRequestLimitPerHour(undefined)).toBe(20);
    expect(inviteRequestLimitPerHour("")).toBe(20);
  });

  it("takes a positive whole number", () => {
    expect(inviteRequestLimitPerHour("3")).toBe(3);
    expect(inviteRequestLimitPerHour(" 50 ")).toBe(50);
  });

  // Same rule as the sign-up limit: an unreadable value must never loosen or
  // switch off the limit, so it keeps the default.
  it.each(["0", "-5", "2.5", "3O", "Infinity", "off"])("falls back to the default for %j", (raw) => {
    expect(inviteRequestLimitPerHour(raw)).toBe(20);
  });
});

describe("inviteRequestLimitStartupLine", () => {
  it("states the limit in force", () => {
    expect(inviteRequestLimitStartupLine(undefined)).toBe("Invite-request limit: 20 requests per hour per address");
    expect(inviteRequestLimitStartupLine("8")).toBe("Invite-request limit: 8 requests per hour per address");
  });

  it("says so when the setting was ignored", () => {
    const line = inviteRequestLimitStartupLine("lots");
    expect(line).toContain("Invite-request limit: 20 requests per hour per address");
    expect(line).toContain("INVITE_REQUEST_LIMIT_PER_HOUR");
    expect(line).toContain("IGNORED");
  });
});

describe("inviteRequestLimiter", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("honours INVITE_REQUEST_LIMIT_PER_HOUR", async () => {
    vi.resetModules();
    vi.stubEnv("INVITE_REQUEST_LIMIT_PER_HOUR", "2");
    const { inviteRequestLimiter } = await import("../../server/security");
    const app = express();
    app.post("/request", inviteRequestLimiter, (_req, res) => res.json({}));
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await request(app).post("/request")).status);
    expect(statuses).toEqual([200, 200, 429]);
  });
});
