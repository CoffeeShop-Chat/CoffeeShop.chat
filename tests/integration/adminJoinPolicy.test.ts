import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { storage } from "../../server/storage";
import { adminActionLogs, serverSettings, users } from "@shared/schema";
import { getJoinPolicy } from "../../server/joinPolicy";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });

let adminCookie: string;
let csrf: string;
let adminId: string;
afterAll(async () => { await resetDb(); });
beforeEach(async () => {
  await resetDb();
  const seeded = await seedAdminSession();
  adminId = seeded.admin.userId;
  adminCookie = seeded.adminCookie;
  csrf = await storage.generateCsrfToken(seeded.admin.userId);
});

const VENUE = { venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 };
const put = (body: unknown) =>
  request(app).put("/api/admin/join-policy").set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send(body as object);

describe("authz", () => {
  it("rejects without an admin session", async () => {
    expect((await request(app).get("/api/admin/join-policy")).status).toBe(401);
    expect((await request(app).put("/api/admin/join-policy").send({ rule: "open" })).status).toBe(401);
  });
  it("PUT requires a CSRF token", async () => {
    const r = await request(app).put("/api/admin/join-policy").set("Cookie", adminCookie).send({ rule: "open" });
    expect(r.status).toBe(403);
  });
});

describe("GET /api/admin/join-policy", () => {
  it("returns the effective rule, including coordinates once saved", async () => {
    const before = await request(app).get("/api/admin/join-policy").set("Cookie", adminCookie);
    expect(before.status).toBe(200);
    expect(before.body.rule).toBe("open");
    await put({ rule: "nearby", ...VENUE });
    const after = await request(app).get("/api/admin/join-policy").set("Cookie", adminCookie);
    expect(after.body).toEqual({ rule: "nearby", ...VENUE });
  });
});

describe("PUT /api/admin/join-policy", () => {
  it("saves a valid rule and it takes effect immediately", async () => {
    const r = await put({ rule: "nearby_or_code", ...VENUE });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ rule: "nearby_or_code", ...VENUE });
    expect((await getJoinPolicy()).rule).toBe("nearby_or_code");
    expect((await request(app).get("/api/join/policy")).body.rule).toBe("nearby_or_code");
  });

  it("rejects a nearby rule without a venue, naming the missing fields, and stores nothing", async () => {
    const r = await put({ rule: "nearby" });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Invalid joining rule");
    const paths = r.body.errors.map((e: any) => e.path[0]).sort();
    expect(paths).toEqual(["latitude", "longitude", "radiusMeters", "venueName"]);
    expect((await getJoinPolicy()).rule).toBe("open");
  });

  it("rejects an out-of-range radius", async () => {
    expect((await put({ rule: "nearby", ...VENUE, radiusMeters: 50 })).status).toBe(400);
  });

  it("writes an audit entry that does not contain the venue coordinates", async () => {
    await put({ rule: "nearby", ...VENUE });
    const logs = await db.select().from(adminActionLogs);
    expect(logs.length).toBe(1);
    expect(logs[0].action).toBe("update_join_policy");
    expect(logs[0].targetType).toBe("server_settings");
    expect(logs[0].details).toEqual({ previousRule: "open", rule: "nearby", venueName: "Riverside Café", radiusMeters: 500 });
    expect(JSON.stringify(logs[0])).not.toContain("23.8103");
  });

  it("records the previous rule on a second save", async () => {
    await put({ rule: "nearby", ...VENUE });
    await put({ rule: "code" });
    const logs = await db.select().from(adminActionLogs);
    expect(logs.length).toBe(2);
    expect(logs.map((l: any) => l.details.previousRule).sort()).toEqual(["nearby", "open"]);
    expect(logs.find((l: any) => l.details.rule === "code")!.details).toMatchObject({ previousRule: "nearby" });
  });

  it("stamps the saving admin on the settings row", async () => {
    await put({ rule: "code" });
    const [row] = await db.select().from(serverSettings);
    expect(row.updatedBy).toBe(adminId);
  });
});

describe("GET /api/admin/users", () => {
  it("shows moderators how each account joined", async () => {
    await db.insert(users).values({ username: "walk_in_user", joinedVia: "nearby" });
    const r = await request(app).get("/api/admin/users").set("Cookie", adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.find((u: any) => u.username === "walk_in_user").joinedVia).toBe("nearby");
  });
});
