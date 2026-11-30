import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

// Seed a user + a real anonymous session directly via the DB. We bypass the
// POST /api/users/anonymous endpoint on purpose: it is guarded by
// createUserLimiter (5 accounts/hour/IP, in-memory), and this file creates many
// users over the loopback IP within one worker. The session token is usable as a
// cookie on the real feature endpoints we actually exercise. Returns the same
// `{ body: { user, sessionToken } }` shape the HTTP route did, so call sites are
// unchanged. (The /api/users/anonymous route itself is covered by auth-session.test.ts.)
async function createAnonUser(username: string) {
  const [user] = await db.insert(users).values({ username }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({
    userId: user.id,
    sessionToken,
    expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
  });
  return { body: { user, sessionToken } };
}

describe("Pro entitlement — schema defaults", () => {
  it("new users default to free / no expiry / not ghost", async () => {
    const { body } = await createAnonUser("defaults_user");
    const [row] = await db.select().from(users).where(eq(users.id, body.user.id));
    expect(row.tier).toBe("free");
    expect(row.proExpiresAt).toBeNull();
    expect(row.ghostMode).toBe(false);
  });
});

describe("Pro entitlement — exposure & lazy reset", () => {
  it("sanitizeUserData exposes isPro but never raw billing fields to others", async () => {
    const viewer = (await createAnonUser("viewer_a")).body;
    const target = (await createAnonUser("target_a")).body;
    await db.update(users)
      .set({ city: "Dhaka", country: "Bangladesh", tier: "pro", proExpiresAt: new Date(Date.now() + 86400000) })
      .where(eq(users.id, target.user.id));
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, viewer.user.id));

    const res = await request(app).get("/api/users/active")
      .set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const t = res.body.users.find((u: any) => u.id === target.user.id);
    expect(t).toBeTruthy();
    expect(t.isPro).toBe(true);
    expect(t.tier).toBeUndefined();
    expect(t.proExpiresAt).toBeUndefined();
    expect(t.ghostMode).toBeUndefined();
  });

  it("lazy reset clears expired Pro + ghostMode on session load", async () => {
    const { body } = await createAnonUser("expired_pro");
    await db.update(users)
      .set({ tier: "pro", proExpiresAt: new Date(Date.now() - 1000), ghostMode: true })
      .where(eq(users.id, body.user.id));
    await request(app).get("/api/users/active").set("Cookie", `sessionToken=${body.sessionToken}`);
    const [row] = await db.select().from(users).where(eq(users.id, body.user.id));
    expect(row.tier).toBe("free");
    expect(row.proExpiresAt).toBeNull();
    expect(row.ghostMode).toBe(false);
  });
});

async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

describe("admin grant/revoke Pro", () => {
  it("grantPro sets tier+expiry; revokePro clears tier/expiry/ghost", async () => {
    const { body } = await createAnonUser("grant_target");
    const granted = await storage.grantPro(body.user.id, 30);
    expect(granted?.tier).toBe("pro");
    expect(granted?.proExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 29 * 86400000);
    await db.update(users).set({ ghostMode: true }).where(eq(users.id, body.user.id));
    const revoked = await storage.revokePro(body.user.id);
    expect(revoked?.tier).toBe("free");
    expect(revoked?.proExpiresAt).toBeNull();
    expect(revoked?.ghostMode).toBe(false);
  });

  it("the admin grant route rejects non-admins", async () => {
    // Insert directly to avoid the createUserLimiter (max 5/hr in-memory, already
    // consumed by the other tests in this file).
    const [user] = await db.insert(users).values({ username: "not_admin" }).returning();
    const res = await request(app)
      .post(`/api/admin/users/${user.id}/pro`)
      .send({ days: 30 });
    expect([401, 403]).toContain(res.status);
  });
});

describe("ghost mode toggle", () => {
  it("free user cannot enable ghost mode (403)", async () => {
    const { body } = await createAnonUser("ghost_free");
    const res = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${body.sessionToken}`)
      .set("x-csrf-token", await csrf(body.sessionToken))
      .send({ enabled: true });
    expect(res.status).toBe(403);
  });

  it("pro user can enable and disable ghost mode", async () => {
    const { body } = await createAnonUser("ghost_pro");
    await storage.grantPro(body.user.id, 30);
    const on = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${body.sessionToken}`)
      .set("x-csrf-token", await csrf(body.sessionToken))
      .send({ enabled: true });
    expect(on.status).toBe(200);
    expect(on.body.ghostMode).toBe(true);

    const off = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${body.sessionToken}`)
      .set("x-csrf-token", await csrf(body.sessionToken))
      .send({ enabled: false });
    expect(off.body.ghostMode).toBe(false);
  });
});

describe("ghost mode — anti-stalking invariants", () => {
  async function seedCity(username: string) {
    const { body } = await createAnonUser(username);
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, body.user.id));
    return body;
  }

  it("invariant 1 — ghost never bypasses block: an ignored ghost cannot message the blocker", async () => {
    const blocker = await seedCity("inv_blocker");
    const ghost = await seedCity("inv_ghost");
    await storage.grantPro(ghost.user.id, 30);
    await storage.setGhostMode(ghost.user.id, true);
    await request(app).post("/api/users/ignore")
      .set("Cookie", `sessionToken=${blocker.sessionToken}`)
      .set("x-csrf-token", await csrf(blocker.sessionToken))
      .send({ userId: ghost.user.id });
    const res = await request(app).post("/api/messages")
      .set("Cookie", `sessionToken=${ghost.sessionToken}`)
      .set("x-csrf-token", await csrf(ghost.sessionToken))
      .send({ receiverId: blocker.user.id, content: "let me in" });
    expect(res.status).toBe(403);
  });

  it("invariant 2 — no asymmetric surveillance: a ghost user's active-list payload has no extra fields", async () => {
    const viewer = await seedCity("inv_viewer");
    const free = await seedCity("inv_free");
    const ghostViewer = await seedCity("inv_ghostviewer");
    await storage.grantPro(ghostViewer.user.id, 30);
    await storage.setGhostMode(ghostViewer.user.id, true);

    const asFree = await request(app).get("/api/users/active").set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const asGhost = await request(app).get("/api/users/active").set("Cookie", `sessionToken=${ghostViewer.sessionToken}`);
    const keysFree = Object.keys(asFree.body.users.find((u: any) => u.id === free.user.id) ?? {}).sort();
    const keysGhost = Object.keys(asGhost.body.users.find((u: any) => u.id === free.user.id) ?? {}).sort();
    expect(keysGhost).toEqual(keysFree);
  });
});

describe("ghost mode discovery exclusion", () => {
  async function seedCity(username: string) {
    const { body } = await createAnonUser(username);
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, body.user.id));
    return body;
  }

  it("a ghost Pro user is absent from another user's active list", async () => {
    const viewer = await seedCity("ghost_viewer");
    const ghost = await seedCity("ghost_hidden");
    await storage.grantPro(ghost.user.id, 30);
    await storage.setGhostMode(ghost.user.id, true);

    const res = await request(app).get("/api/users/active")
      .set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const ids = res.body.users.map((u: any) => u.id);
    expect(ids).not.toContain(ghost.user.id);
  });

  it("but the ghost user still appears in a conversation they started", async () => {
    const viewer = await seedCity("ghost_viewer2");
    const ghost = await seedCity("ghost_hidden2");
    await storage.grantPro(ghost.user.id, 30);
    await storage.setGhostMode(ghost.user.id, true);
    await request(app).post("/api/messages")
      .set("Cookie", `sessionToken=${ghost.sessionToken}`)
      .set("x-csrf-token", await csrf(ghost.sessionToken))
      .send({ receiverId: viewer.user.id, content: "hello" });

    const convo = await request(app).get(`/api/messages/${ghost.user.id}`)
      .set("Cookie", `sessionToken=${viewer.sessionToken}`);
    expect(convo.status).toBe(200);
  });
});

describe("Free-Pro launch window — own payload", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("a free user sees themselves as Pro while the window is active", async () => {
    process.env.FREE_PRO_UNTIL = "2099-01-01T00:00:00Z";
    const u = (await createAnonUser("window_self")).body;
    const res = await request(app).get("/api/users/me")
      .set("Cookie", `sessionToken=${u.sessionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.isPro).toBe(true);
    expect(res.body.tier).toBe("pro");
    expect(res.body.proExpiresAt).toBeTruthy();
  });

  it("with the window off, a free user sees themselves as free", async () => {
    delete process.env.FREE_PRO_UNTIL;
    const u = (await createAnonUser("window_self_off")).body;
    const res = await request(app).get("/api/users/me")
      .set("Cookie", `sessionToken=${u.sessionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.isPro).toBe(false);
    expect(res.body.tier).toBe("free");
  });
});

describe("Free-Pro launch window — ghost mode", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  // Established CSRF pattern (see tests/integration/friends.test.ts):
  // GET /api/csrf-token with the session cookie returns { csrfToken }.
  async function csrf(token: string) {
    const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
    return res.body.csrfToken as string;
  }

  it("free user can enable ghost mode while the window is active", async () => {
    process.env.FREE_PRO_UNTIL = "2099-01-01T00:00:00Z";
    const u = (await createAnonUser("ghost_window")).body;
    const res = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${u.sessionToken}`)
      .set("x-csrf-token", await csrf(u.sessionToken))
      .send({ enabled: true });
    expect(res.status).toBe(200);
    expect(res.body.ghostMode).toBe(true);
  });

  it("free user is refused ghost mode (403) when the window is off", async () => {
    delete process.env.FREE_PRO_UNTIL;
    const u = (await createAnonUser("ghost_no_window")).body;
    const res = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${u.sessionToken}`)
      .set("x-csrf-token", await csrf(u.sessionToken))
      .send({ enabled: true });
    expect(res.status).toBe(403);
  });
});

describe("Free-Pro launch window — post-window ghost cleanup", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("un-ghosts a free user (who ghosted during the window) once the window is closed", async () => {
    const u = (await createAnonUser("ghost_leftover")).body;
    await db.update(users).set({ tier: "free", proExpiresAt: null, ghostMode: true })
      .where(eq(users.id, u.user.id));

    delete process.env.FREE_PRO_UNTIL; // window OFF
    const loaded = await storage.getUserBySessionToken(u.sessionToken);
    expect(loaded?.ghostMode).toBe(false);

    const [row] = await db.select().from(users).where(eq(users.id, u.user.id));
    expect(row.ghostMode).toBe(false);
    expect(row.tier).toBe("free");
  });

  it("does NOT un-ghost while the window is still active", async () => {
    const u = (await createAnonUser("ghost_active")).body;
    await db.update(users).set({ tier: "free", proExpiresAt: null, ghostMode: true })
      .where(eq(users.id, u.user.id));
    process.env.FREE_PRO_UNTIL = "2099-01-01T00:00:00Z"; // window ON
    const loaded = await storage.getUserBySessionToken(u.sessionToken);
    expect(loaded?.ghostMode).toBe(true);
  });
});

describe("Free-Pro launch window — badge stays honest", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("a free target is NOT isPro in another user's discovery payload during the window", async () => {
    process.env.FREE_PRO_UNTIL = "2099-01-01T00:00:00Z";
    const viewer = (await createAnonUser("badge_viewer")).body;
    const target = (await createAnonUser("badge_target")).body;
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, viewer.user.id));
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, target.user.id));

    const res = await request(app).get("/api/users/active")
      .set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const t = res.body.users.find((u: any) => u.id === target.user.id);
    expect(t).toBeTruthy();
    expect(t.isPro).toBe(false); // window grants features, not the public badge
  });
});

describe("location grid-snapping", () => {
  it("two targets within the same cell report an identical snapped distance", async () => {
    const viewer = (await createAnonUser("snap_viewer")).body;
    await db.update(users).set({ latitude: 23.8103, longitude: 90.4125 }).where(eq(users.id, viewer.user.id));
    const a = (await createAnonUser("snap_a")).body;
    const b = (await createAnonUser("snap_b")).body;
    await db.update(users).set({ latitude: 23.8203, longitude: 90.4125 }).where(eq(users.id, a.user.id));
    await db.update(users).set({ latitude: 23.8212, longitude: 90.4125 }).where(eq(users.id, b.user.id));

    const res = await request(app).get("/api/users/active").set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const da = res.body.users.find((u: any) => u.id === a.user.id)?.distance;
    const dbv = res.body.users.find((u: any) => u.id === b.user.id)?.distance;
    expect(da).toBeDefined();
    expect(da).toBe(dbv);
  });
});
