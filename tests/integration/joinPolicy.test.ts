import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { ZodError } from "zod";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { inviteCodes, serverSettings, users } from "@shared/schema";
import { mintCodes } from "../../server/inviteCodes";
import { getJoinPolicy, setJoinPolicy } from "../../server/joinPolicy";
import { createUserLimiter, joinCheckLimiter } from "../../server/security";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  for (const limiter of [createUserLimiter, joinCheckLimiter]) {
    for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) await (limiter as any).resetKey(ip);
  }
});
afterEach(() => { delete process.env.INVITE_GATE_ENABLED; });
afterAll(async () => { await resetDb(); });

const VENUE = { venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 };
const INSIDE = { joinLatitude: 23.8133, joinLongitude: 90.4125 };   // ~333 m away
const OUTSIDE = { joinLatitude: 23.8203, joinLongitude: 90.4125 };  // ~1.1 km away

describe("getJoinPolicy / setJoinPolicy", () => {
  it("falls back to INVITE_GATE_ENABLED when nothing is stored", async () => {
    expect((await getJoinPolicy()).rule).toBe("open");
    process.env.INVITE_GATE_ENABLED = "true";
    expect((await getJoinPolicy()).rule).toBe("code");
  });

  it("a stored rule wins over the environment, and a second save replaces the first", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    expect(await getJoinPolicy()).toEqual({ rule: "nearby", ...VENUE });
    await setJoinPolicy({ rule: "open" }, null);
    expect((await getJoinPolicy()).rule).toBe("open");
    expect((await db.select().from(serverSettings)).length).toBe(1);
  });

  it("rejects an invalid rule without writing", async () => {
    await expect(setJoinPolicy({ rule: "nearby" }, null)).rejects.toBeInstanceOf(ZodError);
    expect((await db.select().from(serverSettings)).length).toBe(0);
  });

  it("an invalid stored row fails closed to code, whatever INVITE_GATE_ENABLED says", async () => {
    await db.insert(serverSettings).values({ key: "join_policy", value: { rule: "nonsense" } });
    expect((await getJoinPolicy()).rule).toBe("code");
    process.env.INVITE_GATE_ENABLED = "false";
    expect((await getJoinPolicy()).rule).toBe("code");
    delete process.env.INVITE_GATE_ENABLED;
    expect((await getJoinPolicy()).rule).toBe("code");
  });

  it("with no row at all and the variable unset the rule is still open", async () => {
    expect((await getJoinPolicy()).rule).toBe("open");
  });
});

async function signup(body: Record<string, unknown>) {
  return request(app).post("/api/users/anonymous").send({ interests: [], ageAttested: true, ...body });
}

describe("GET /api/join/policy", () => {
  it("returns the rule without venue coordinates", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const r = await request(app).get("/api/join/policy");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 });
  });
});

describe("POST /api/join/check", () => {
  it("answers yes inside the radius, no outside, and never a distance", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const inside = await request(app).post("/api/join/check").send({ latitude: INSIDE.joinLatitude, longitude: INSIDE.joinLongitude });
    const outside = await request(app).post("/api/join/check").send({ latitude: OUTSIDE.joinLatitude, longitude: OUTSIDE.joinLongitude });
    expect(inside.body).toEqual({ nearby: true });
    expect(outside.body).toEqual({ nearby: false });
  });
  it("answers no for junk input and for rules without location", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    expect((await request(app).post("/api/join/check").send({ latitude: "x" })).body).toEqual({ nearby: false });
    await setJoinPolicy({ rule: "code" }, null);
    expect((await request(app).post("/api/join/check").send({ latitude: INSIDE.joinLatitude, longitude: INSIDE.joinLongitude })).body).toEqual({ nearby: false });
  });
  it("is rate-limited to 10 per minute", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    for (let i = 0; i < 10; i++) {
      expect((await request(app).post("/api/join/check").send({ latitude: 0, longitude: 0 })).status).toBe(200);
    }
    expect((await request(app).post("/api/join/check").send({ latitude: 0, longitude: 0 })).status).toBe(429);
  });
});

describe("GET /api/invite/required (compatibility for installed apps)", () => {
  it("is true for every rule except open", async () => {
    for (const [policy, required] of [
      [{ rule: "open" }, false],
      [{ rule: "code" }, true],
      [{ rule: "nearby", ...VENUE }, true],
      [{ rule: "nearby_or_code", ...VENUE }, true],
    ] as const) {
      await setJoinPolicy(policy, null);
      expect((await request(app).get("/api/invite/required")).body).toEqual({ required });
    }
  });
});

describe("POST /api/invite/validate", () => {
  it("reports valid:false under nearby even for a real code", async () => {
    const [code] = await mintCodes(1);
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    expect((await request(app).post("/api/invite/validate").send({ code })).body).toEqual({ valid: false });
  });
  it("validates a real code under nearby_or_code and code", async () => {
    const [code] = await mintCodes(1);
    for (const policy of [{ rule: "nearby_or_code", ...VENUE }, { rule: "code" }]) {
      await setJoinPolicy(policy, null);
      expect((await request(app).post("/api/invite/validate").send({ code })).body).toEqual({ valid: true });
    }
  });
  it("accepts any input under open", async () => {
    await setJoinPolicy({ rule: "open" }, null);
    expect((await request(app).post("/api/invite/validate").send({ code: "nope" })).body).toEqual({ valid: true });
  });
});

describe("POST /api/users/anonymous — joining rule", () => {
  it("open: joins with nothing, recorded as open", async () => {
    await setJoinPolicy({ rule: "open" }, null);
    const r = await signup({ username: "open_user" });
    expect(r.status).toBe(200);
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.joinedVia).toBe("open");
  });

  it("code: unchanged message, plus a machine-readable code", async () => {
    await setJoinPolicy({ rule: "code" }, null);
    const r = await signup({ username: "no_code" });
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ message: "A valid invite code is required.", code: "JOIN_CODE_REQUIRED" });
  });

  it("nearby: inside joins; outside and absent are refused; a code does not help", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const [code] = await mintCodes(1);
    const ok = await signup({ username: "visitor", ...INSIDE });
    expect(ok.status).toBe(200);
    const far = await signup({ username: "far_away", ...OUTSIDE, inviteCode: code });
    expect(far.status).toBe(403);
    expect(far.body.code).toBe("JOIN_NOT_NEARBY");
    expect((await signup({ username: "no_location" })).body.code).toBe("JOIN_NOT_NEARBY");
    const [row] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(row.usedByUserId).toBeNull();
  });

  it("nearby: coordinates sent as strings are refused", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const r = await signup({ username: "string_coords", joinLatitude: "23.8133", joinLongitude: "90.4125" });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("JOIN_NOT_NEARBY");
  });

  it("nearby: the proof coordinates are not stored as the profile location", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const r = await signup({ username: "private_visitor", ...INSIDE });
    expect(r.status).toBe(200);
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.latitude).toBeNull();
    expect(row.longitude).toBeNull();
    expect(row.joinedVia).toBe("nearby");
    expect(JSON.stringify(r.body)).not.toContain("joinedVia");
    expect(JSON.stringify(r.body)).not.toContain("joinLatitude");
  });

  it("nearby_or_code: a visitor needs no code and none is consumed", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const [code] = await mintCodes(1);
    const r = await signup({ username: "walk_in", ...INSIDE });
    expect(r.status).toBe(200);
    const [codeRow] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(codeRow.usedByUserId).toBeNull();
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.joinedVia).toBe("nearby");
  });

  it("nearby_or_code: someone far away joins with a code, which is claimed", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const [code] = await mintCodes(1);
    const r = await signup({ username: "invited_friend", ...OUTSIDE, inviteCode: code });
    expect(r.status).toBe(200);
    const [codeRow] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(codeRow.usedByUserId).toBe(r.body.user.id);
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.joinedVia).toBe("code");
  });

  it("nearby_or_code: an invalid code inside the radius still joins, via nearby", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const r = await signup({ username: "bad_code_nearby", ...INSIDE, inviteCode: "ZZZZ-ZZZZ" });
    expect(r.status).toBe(200);
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.joinedVia).toBe("nearby");
  });

  it("nearby_or_code: far away with no code is refused", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const r = await signup({ username: "stranger", ...OUTSIDE });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("JOIN_NEARBY_OR_CODE_REQUIRED");
    expect((await db.select().from(users)).length).toBe(0);
  });

  it("still requires the 18+ confirmation under every rule", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const r = await request(app).post("/api/users/anonymous").send({ username: "minor", interests: [], ...INSIDE });
    expect(r.status).toBe(400);
  });
});
