import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { inviteCodes } from "@shared/schema";
import { mintCodes } from "../../server/inviteCodes";
import { eq } from "drizzle-orm";
import { createUserLimiter } from "../../server/security";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });
afterEach(() => { delete process.env.INVITE_GATE_ENABLED; });

describe("GET /api/invite/required", () => {
  it("reflects INVITE_GATE_ENABLED", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    expect((await request(app).get("/api/invite/required")).body).toEqual({ required: true });
    process.env.INVITE_GATE_ENABLED = "false";
    expect((await request(app).get("/api/invite/required")).body).toEqual({ required: false });
  });
});

describe("POST /api/invite/validate", () => {
  it("valid unused code -> {valid:true}; unknown -> {valid:false}", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1, "t");
    expect((await request(app).post("/api/invite/validate").send({ code })).body).toEqual({ valid: true });
    expect((await request(app).post("/api/invite/validate").send({ code: "ZZZZ9999" })).body).toEqual({ valid: false });
  });
  it("accepts the hyphenated display form", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1);
    const display = `${code.slice(0,4)}-${code.slice(4)}`;
    expect((await request(app).post("/api/invite/validate").send({ code: display })).body).toEqual({ valid: true });
  });
});

async function signup(body: any) {
  return request(app).post("/api/users/anonymous").send(body);
}

describe("POST /api/users/anonymous — invite gate", () => {
  // Reset the in-memory createUserLimiter (5/hr/IP) before each test so the
  // loopback IP doesn't accumulate across this describe block's calls.
  beforeEach(async () => {
    await (createUserLimiter as any).resetKey("::1");
    await (createUserLimiter as any).resetKey("::ffff:127.0.0.1");
    await (createUserLimiter as any).resetKey("127.0.0.1");
  });

  it("gate OFF: no code required (unchanged behavior)", async () => {
    const r = await signup({ username: "nogate_user", interests: [], ageAttested: true });
    expect(r.status).toBe(200);
  });

  it("gate ON: valid code -> 200 and the code is claimed by the new user", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1, "alice");
    const r = await signup({ username: "gated_user", interests: [], inviteCode: code, ageAttested: true });
    expect(r.status).toBe(200);
    const userId = r.body.user.id;
    const [row] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(row.usedByUserId).toBe(userId);
    expect(row.usedAt).not.toBeNull();
  });

  it("gate ON: missing code -> 403, no account", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    expect((await signup({ username: "nocode", interests: [], ageAttested: true })).status).toBe(403);
  });

  it("gate ON: already-used code -> 403", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1);
    expect((await signup({ username: "first", interests: [], inviteCode: code, ageAttested: true })).status).toBe(200);
    expect((await signup({ username: "second", interests: [], inviteCode: code, ageAttested: true })).status).toBe(403);
  });

  it("gate ON: revoked code -> 403", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1);
    await db.update(inviteCodes).set({ revoked: true }).where(eq(inviteCodes.code, code));
    expect((await signup({ username: "revuser", interests: [], inviteCode: code, ageAttested: true })).status).toBe(403);
  });

  it("gate ON: concurrent signups with one code -> exactly one wins", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    const [code] = await mintCodes(1);
    const results = await Promise.all([
      signup({ username: "race_a", interests: [], inviteCode: code, ageAttested: true }),
      signup({ username: "race_b", interests: [], inviteCode: code, ageAttested: true }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 403]);
    const [row] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(row.usedByUserId).not.toBeNull();
  });
});
