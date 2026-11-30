import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, deviceTokens } from "@shared/schema";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function seedUser(username: string, registered = true) {
  const [user] = await db.insert(users).values({ username, isRegistered: registered }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  return { user, sessionToken };
}
async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}
async function register(token: string, body: any) {
  return request(app).post("/api/notifications/register")
    .set("Cookie", `sessionToken=${token}`).set("x-csrf-token", await csrf(token))
    .send(body);
}

describe("POST /api/notifications/register", () => {
  it("accepts platform 'web' and stores an active token", async () => {
    const a = await seedUser("np_web");
    const r = await register(a.sessionToken, { fcmToken: "web-tok-1", platform: "web" });
    expect(r.status).toBe(200);
    const rows = await db.select().from(deviceTokens).where(eq(deviceTokens.fcmToken, "web-tok-1"));
    expect(rows).toHaveLength(1);
    expect(rows[0].platform).toBe("web");
    expect(rows[0].isActive).toBe(true);
  });

  it("rejects an unknown platform with 400", async () => {
    const a = await seedUser("np_bad");
    const r = await register(a.sessionToken, { fcmToken: "x", platform: "desktop" });
    expect(r.status).toBe(400);
  });
});

async function unregister(token: string, body: any) {
  return request(app).post("/api/notifications/unregister")
    .set("Cookie", `sessionToken=${token}`).set("x-csrf-token", await csrf(token))
    .send(body);
}

describe("POST /api/notifications/unregister", () => {
  it("deactivates a registered token", async () => {
    const a = await seedUser("nu_a");
    await register(a.sessionToken, { fcmToken: "tok-unreg", platform: "web" });
    const r = await unregister(a.sessionToken, { fcmToken: "tok-unreg" });
    expect(r.status).toBe(200);
    const rows = await db.select().from(deviceTokens).where(eq(deviceTokens.fcmToken, "tok-unreg"));
    expect(rows[0].isActive).toBe(false);
  });

  it("400 when fcmToken is missing", async () => {
    const a = await seedUser("nu_missing");
    const r = await unregister(a.sessionToken, {});
    expect(r.status).toBe(400);
  });

  it("403 without a CSRF token", async () => {
    const a = await seedUser("nu_csrf");
    const r = await request(app).post("/api/notifications/unregister")
      .set("Cookie", `sessionToken=${a.sessionToken}`).send({ fcmToken: "x" });
    expect(r.status).toBe(403);
  });

  it("401 without a session", async () => {
    const r = await request(app).post("/api/notifications/unregister").send({ fcmToken: "x" });
    expect(r.status).toBe(401);
  });
});

describe("cross-user token unregister (F-H03)", () => {
  it("userB cannot deactivate userA's token", async () => {
    const a = await seedUser("fh03_a");
    const b = await seedUser("fh03_b");
    // userA registers a token
    await register(a.sessionToken, { fcmToken: "tok-fh03-a", platform: "web" });
    // userB attempts to unregister userA's token
    const r = await unregister(b.sessionToken, { fcmToken: "tok-fh03-a" });
    expect(r.status).toBe(200); // request succeeds but has no effect
    // userA's token must remain active
    const rows = await db.select().from(deviceTokens).where(eq(deviceTokens.fcmToken, "tok-fh03-a"));
    expect(rows).toHaveLength(1);
    expect(rows[0].isActive).toBe(true);
  });

  it("userA can deactivate their own token", async () => {
    const a = await seedUser("fh03_self");
    await register(a.sessionToken, { fcmToken: "tok-fh03-self", platform: "web" });
    const r = await unregister(a.sessionToken, { fcmToken: "tok-fh03-self" });
    expect(r.status).toBe(200);
    const rows = await db.select().from(deviceTokens).where(eq(deviceTokens.fcmToken, "tok-fh03-self"));
    expect(rows).toHaveLength(1);
    expect(rows[0].isActive).toBe(false);
  });
});
