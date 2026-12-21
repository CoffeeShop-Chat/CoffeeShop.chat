import { sessionFromCookie } from "../helpers/auth";
/**
 * Sign-up network tracking: the hashed sign-up IP on each account, IP bans
 * that refuse new sign-ups from that network, and the admin tools around them.
 * The hash never leaves the server except in the person's own data export.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser } from "../helpers/auth";
import { storage } from "../../server/storage";
import { users, adminActionLogs, ipBans, bannedUsers } from "@shared/schema";

let app: Express;
let adminCookie: string;
let csrf: string;

beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  const { createUserLimiter } = await import("../../server/security");
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) {
    await (createUserLimiter as any).resetKey(ip);
  }
  const seeded = await seedAdminSession();
  adminCookie = seeded.adminCookie;
  csrf = await storage.generateCsrfToken(seeded.admin.userId);
});

async function signUp(username: string) {
  return request(app).post("/api/users/anonymous").send({ username, interests: ["Music"], ageAttested: true });
}

async function hashOf(userId: string) {
  const [row] = await db.select({ h: users.signupIpHash }).from(users).where(eq(users.id, userId));
  return row?.h ?? null;
}

describe("signup_ip_hash", () => {
  it("is stored at sign-up", async () => {
    const res = await signUp("net_one");
    expect(res.status).toBe(200);
    const h = await hashOf(res.body.user.id);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it("never appears in the person's own profile payload or in other people's views", async () => {
    const res = await signUp("net_private");
    const h = await hashOf(res.body.user.id);
    expect(JSON.stringify(res.body)).not.toContain(h);
    const me = await request(app).get("/api/users/me").set("Cookie", `sessionToken=${sessionFromCookie(res)}`);
    expect(JSON.stringify(me.body)).not.toContain(h);
    const viewer = await signUp("net_viewer");
    const other = await request(app).get(`/api/users/${res.body.user.id}`).set("Cookie", `sessionToken=${sessionFromCookie(viewer)}`);
    expect(JSON.stringify(other.body)).not.toContain(h);
    const list = await request(app).get("/api/admin/users").set("Cookie", adminCookie);
    expect(JSON.stringify(list.body)).not.toContain(h);
  });

  it("is in the person's own data export", async () => {
    const res = await signUp("net_export");
    const h = await hashOf(res.body.user.id);
    const exp = await request(app).get("/api/users/me/export").set("Cookie", `sessionToken=${sessionFromCookie(res)}`);
    expect(exp.body.profile.signupIpHash).toBe(h);
  });
});

describe("IP bans", () => {
  it("refuses a new sign-up from a banned network with a generic 403", async () => {
    const first = await signUp("banned_net");
    const ban = await request(app).post("/api/admin/ip-bans")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf)
      .send({ userId: first.body.user.id, reason: "spam wave", days: 7 });
    expect(ban.status).toBe(200);
    expect(JSON.stringify(ban.body)).not.toContain(await hashOf(first.body.user.id));

    const second = await signUp("banned_net2");
    expect(second.status).toBe(403);
    expect(second.body.message).not.toMatch(/ip|network|address/i);
  });

  it("stops refusing once the ban is lifted", async () => {
    const first = await signUp("lift_net");
    const ban = await request(app).post("/api/admin/ip-bans")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf)
      .send({ userId: first.body.user.id, reason: "oops", days: 1 });
    const del = await request(app).delete(`/api/admin/ip-bans/${ban.body.ipBan.id}`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf);
    expect(del.status).toBe(200);
    expect((await signUp("lift_net2")).status).toBe(200);
  });

  it("ignores an expired ban", async () => {
    const first = await signUp("old_ban");
    await db.insert(ipBans).values({
      ipHash: (await hashOf(first.body.user.id))!, reason: "old", expiresAt: new Date(Date.now() - 1000),
    });
    expect((await signUp("old_ban2")).status).toBe(200);
  });

  it("keeps the ban when the admin account that made it is deleted", async () => {
    const first = await signUp("keep_ban");
    const ban = await request(app).post("/api/admin/ip-bans")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf)
      .send({ userId: first.body.user.id, reason: "wave", days: 2 });
    const [row] = await db.select().from(ipBans).where(eq(ipBans.id, ban.body.ipBan.id));
    await storage.deleteUserCompletely(row.createdBy!);
    const [after] = await db.select().from(ipBans).where(eq(ipBans.id, ban.body.ipBan.id));
    expect(after).toBeTruthy();
    expect(after.createdBy).toBeNull();
  });

  it("refuses to ban a user with no recorded network", async () => {
    const legacy = await createAuthedUser();
    const res = await request(app).post("/api/admin/ip-bans")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf)
      .send({ userId: legacy.id, reason: "x", days: 1 });
    expect(res.status).toBe(409);
  });

  it("validates days and needs CSRF and an admin", async () => {
    const first = await signUp("val_net");
    const bad = await request(app).post("/api/admin/ip-bans")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf)
      .send({ userId: first.body.user.id, reason: "x", days: 400 });
    expect(bad.status).toBe(400);
    const noCsrf = await request(app).post("/api/admin/ip-bans").set("Cookie", adminCookie)
      .send({ userId: first.body.user.id, reason: "x", days: 1 });
    expect(noCsrf.status).toBe(403);
    expect((await request(app).get("/api/admin/ip-bans")).status).toBe(401);
  });

  it("lists bans without the hash, and audit rows never hold it", async () => {
    const first = await signUp("list_net");
    const h = await hashOf(first.body.user.id);
    await request(app).post("/api/admin/ip-bans")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf)
      .send({ userId: first.body.user.id, reason: "spam", days: 3 });
    const list = await request(app).get("/api/admin/ip-bans").set("Cookie", adminCookie);
    expect(list.status).toBe(200);
    expect(list.body.ipBans).toHaveLength(1);
    expect(list.body.ipBans[0].reason).toBe("spam");
    expect(list.body.ipBans[0].accountCount).toBe(1);
    expect(JSON.stringify(list.body)).not.toContain(h);
    const logs = await db.select().from(adminActionLogs);
    expect(logs.some(l => l.action === "create_ip_ban")).toBe(true);
    // `ipAddress` is the acting admin's own hashed IP (the same address as the
    // test user here); the banned network must not appear in what was done.
    expect(JSON.stringify(logs.map(l => l.details))).not.toContain(h);
  });
});

describe("same-network accounts", () => {
  it("lists the other accounts created from the same network", async () => {
    const a = await signUp("same_a");
    const b = await signUp("same_b");
    const elsewhere = await createAuthedUser();
    await db.update(users).set({ signupIpHash: "f".repeat(64) }).where(eq(users.id, elsewhere.id));
    const res = await request(app).get(`/api/admin/users/${a.body.user.id}/same-network`).set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    const ids = res.body.users.map((u: any) => u.id);
    expect(ids).toContain(b.body.user.id);
    expect(ids).not.toContain(a.body.user.id);
    expect(ids).not.toContain(elsewhere.id);
    expect(JSON.stringify(res.body)).not.toContain(await hashOf(a.body.user.id));
  });

  it("can add accounts created within an hour of this one", async () => {
    const a = await signUp("window_a");
    const near = await createAuthedUser();
    const far = await createAuthedUser();
    await db.update(users).set({ createdAt: new Date(Date.now() - 5 * 3600 * 1000) }).where(eq(users.id, far.id));
    const res = await request(app).get(`/api/admin/users/${a.body.user.id}/same-network?window=1h`).set("Cookie", adminCookie);
    const ids = res.body.createdNearby.map((u: any) => u.id);
    expect(ids).toContain(near.id);
    expect(ids).not.toContain(far.id);
  });

  it("404s an unknown or malformed user id", async () => {
    expect((await request(app).get("/api/admin/users/not-a-uuid/same-network").set("Cookie", adminCookie)).status).toBe(404);
  });
});

describe("bulk ban", () => {
  it("bans every listed user, records history and audit rows", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const res = await request(app).post("/api/admin/users/bulk-ban")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf)
      .send({ userIds: [a.id, b.id], reason: "spam wave" });
    expect(res.status).toBe(200);
    expect(res.body.banned).toBe(2);
    expect(await storage.getActiveBan(a.id)).toBeTruthy();
    expect(await storage.getActiveBan(b.id)).toBeTruthy();
    const logs = await db.select().from(adminActionLogs);
    expect(logs.filter(l => l.action === "ban_user")).toHaveLength(2);
  });

  it("skips users already banned or missing, and reports them", async () => {
    const a = await createAuthedUser();
    await request(app).post("/api/admin/users/bulk-ban")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send({ userIds: [a.id], reason: "first" });
    const missing = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
    const res = await request(app).post("/api/admin/users/bulk-ban")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send({ userIds: [a.id, missing], reason: "again" });
    expect(res.status).toBe(200);
    expect(res.body.banned).toBe(0);
    expect(res.body.skipped).toBe(2);
    const rows = await db.select().from(bannedUsers).where(eq(bannedUsers.userId, a.id));
    expect(rows).toHaveLength(1);
  });

  it("rejects an empty list, more than 200 ids, or a missing reason", async () => {
    const send = (body: object) => request(app).post("/api/admin/users/bulk-ban")
      .set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send(body);
    expect((await send({ userIds: [], reason: "x" })).status).toBe(400);
    const many = Array.from({ length: 201 }, () => "6f9619ff-8b86-4011-b42d-00c04fc964ff");
    expect((await send({ userIds: many, reason: "x" })).status).toBe(400);
    expect((await send({ userIds: ["6f9619ff-8b86-4011-b42d-00c04fc964ff"] })).status).toBe(400);
  });
});
