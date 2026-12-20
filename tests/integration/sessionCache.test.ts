/**
 * The short-lived session cache must never let a request through that the
 * database would refuse, and must never hand a route a stale user row after a
 * write through the app (load-test follow-up, 2026-12-16).
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

const me = (u: { sessionToken: string }) =>
  request(app).get("/api/users/me").set("Cookie", `sessionToken=${u.sessionToken}`);

describe("session cache", () => {
  it("serves repeat requests from the cache (a write that bypasses the app is not seen at once)", async () => {
    const u = await createAuthedUser();
    expect((await me(u)).status).toBe(200);
    await db.update(users).set({ bio: "changed behind the app's back" }).where(eq(users.id, u.id));
    const res = await me(u);
    expect(res.body.bio ?? null).not.toBe("changed behind the app's back");
  });

  it("logout takes effect immediately", async () => {
    const u = await createAuthedUser();
    expect((await me(u)).status).toBe(200);
    const out = await request(app).post("/api/logout").set("Cookie", cookie(u));
    expect(out.status).toBe(200);
    expect((await me(u)).status).toBe(401);
  });

  it("revoking all of a user's sessions takes effect immediately", async () => {
    const u = await createAuthedUser();
    expect((await me(u)).status).toBe(200);
    await storage.deleteUserSessions(u.id);
    expect((await me(u)).status).toBe(401);
  });

  it("account deletion takes effect immediately", async () => {
    const u = await createAuthedUser();
    expect((await me(u)).status).toBe(200);
    await storage.deleteUserCompletely(u.id);
    expect((await me(u)).status).toBe(401);
  });

  it("a ban takes effect immediately", async () => {
    const u = await createAuthedUser();
    expect((await me(u)).status).toBe(200);
    const moderator = await createAuthedUser();
    await storage.banUser({ userId: u.id, reason: "test", bannedBy: moderator.id } as any);
    expect((await me(u)).status).toBe(403);
  });

  it("a profile update is seen by the very next request", async () => {
    const u = await createAuthedUser();
    expect((await me(u)).status).toBe(200);
    await storage.updateUser(u.id, { bio: "new bio" } as any);
    expect((await me(u)).body.bio).toBe("new bio");
  });

  it("ghost mode and Pro changes are seen by the very next request", async () => {
    const u = await createAuthedUser();
    expect((await me(u)).status).toBe(200);
    await storage.grantPro(u.id, 30);
    await storage.setGhostMode(u.id, true);
    const res = await me(u);
    expect(res.body.ghostMode).toBe(true);
    await storage.revokePro(u.id);
    expect((await me(u)).body.ghostMode).toBe(false);
  });
});
