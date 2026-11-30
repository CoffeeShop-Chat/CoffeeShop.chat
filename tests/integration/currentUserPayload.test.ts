import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

// Same bypass-the-HTTP-endpoint seeding pattern used by pro-tier.test.ts / beans.test.ts:
// POST /api/users/anonymous is guarded by createUserLimiter (5/hour/IP), so seed directly.
async function createAnonUser(username: string, registered = false) {
  const [user] = await db.insert(users).values({ username, isRegistered: registered }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({
    userId: user.id,
    sessionToken,
    expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
  });
  return { user, sessionToken };
}

describe("GET /api/users/me — current-user payload", () => {
  it("includes isRegistered reflecting the account's registration state", async () => {
    const reg = await createAnonUser("cur_payload_reg", true);
    const anon = await createAnonUser("cur_payload_anon", false);

    const regRes = await request(app).get("/api/users/me").set("Cookie", `sessionToken=${reg.sessionToken}`);
    const anonRes = await request(app).get("/api/users/me").set("Cookie", `sessionToken=${anon.sessionToken}`);

    expect(regRes.status).toBe(200);
    expect(typeof regRes.body.isRegistered).toBe("boolean");
    expect(regRes.body.isRegistered).toBe(true);

    expect(anonRes.status).toBe(200);
    expect(typeof anonRes.body.isRegistered).toBe("boolean");
    expect(anonRes.body.isRegistered).toBe(false);
  });

  it("carries no purchase flag — Beans are earn-only and never sold", async () => {
    const { sessionToken } = await createAnonUser("cur_payload_nobuy", true);
    const res = await request(app).get("/api/users/me").set("Cookie", `sessionToken=${sessionToken}`);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("beansPurchaseEnabled");
    expect(typeof res.body.beanBalance).toBe("number");
  });
});
