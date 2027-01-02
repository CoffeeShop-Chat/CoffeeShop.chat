import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, friendships } from "@shared/schema";
import { storage } from "../../server/storage";
import { ANON_FRIENDS_CAP } from "../../server/friendRoutes";
import { randomUUID } from "crypto";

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
async function send(token: string, addresseeId: string) {
  return request(app).post("/api/friends/requests")
    .set("Cookie", `sessionToken=${token}`).set("x-csrf-token", await csrf(token))
    .send({ addresseeId });
}

describe("POST /api/friends/requests", () => {
  // Everyone joins anonymous, so registered-only friends meant nobody could
  // add a friend until they linked an email (5-user test, 2026-12-16).
  // Anonymous users may have friends, up to ANON_FRIENDS_CAP.
  it("an anonymous user can send a request, and receive one", async () => {
    const a = await seedUser("snd_anon", false); const b = await seedUser("snd_b");
    expect((await send(a.sessionToken, b.user.id)).body.status).toBe("pending");
    const c = await seedUser("snd2_c"); const d = await seedUser("snd2_d", false);
    expect((await send(c.sessionToken, d.user.id)).body.status).toBe("pending");
  });
  it("400 on self-request", async () => {
    const a = await seedUser("self_a");
    expect((await send(a.sessionToken, a.user.id)).status).toBe(400);
  });
  it("400 on unknown addressee", async () => {
    const a = await seedUser("unk_a");
    expect((await send(a.sessionToken, "00000000-0000-0000-0000-000000000000")).status).toBe(400);
  });
  it("403 when an ignore exists either direction", async () => {
    const a = await seedUser("ig_a"); const b = await seedUser("ig_b");
    await storage.ignoreUser(b.user.id, a.user.id);
    expect((await send(a.sessionToken, b.user.id)).status).toBe(403);
  });
  it("200 pending, then 409 on a duplicate same-direction request", async () => {
    const a = await seedUser("dup_a"); const b = await seedUser("dup_b");
    const r1 = await send(a.sessionToken, b.user.id);
    expect(r1.status).toBe(200); expect(r1.body.status).toBe("pending");
    expect((await send(a.sessionToken, b.user.id)).status).toBe(409);
  });
  it("reverse-pending auto-accepts to friends", async () => {
    const a = await seedUser("rev_a"); const b = await seedUser("rev_b");
    await send(a.sessionToken, b.user.id);
    const r = await send(b.sessionToken, a.user.id);
    expect(r.status).toBe(200); expect(r.body.status).toBe("friends");
    const sa = await request(app).get(`/api/friends/status/${b.user.id}`).set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(sa.body.status).toBe("friends");
  });
});

describe("accept / decline / delete / lists / status", () => {
  it("accept is addressee-only (non-addressee -> 404)", async () => {
    const a = await seedUser("ac_a"); const b = await seedUser("ac_b");
    await send(a.sessionToken, b.user.id);
    // a (the requester) cannot accept their own outbound request (keyed by the other user's id)
    const wrong = await request(app).post(`/api/friends/requests/${b.user.id}/accept`).set("Cookie", `sessionToken=${a.sessionToken}`).set("x-csrf-token", await csrf(a.sessionToken));
    expect(wrong.status).toBe(404);
    // b (the addressee) accepts a's request, keyed by a's user id
    const ok = await request(app).post(`/api/friends/requests/${a.user.id}/accept`).set("Cookie", `sessionToken=${b.sessionToken}`).set("x-csrf-token", await csrf(b.sessionToken));
    expect(ok.status).toBe(200); expect(ok.body.status).toBe("friends");
  });
  it("GET /friends returns the other party with NO location and NO lastActive; delete breaks it", async () => {
    const a = await seedUser("gl_a"); const b = await seedUser("gl_b");
    await send(a.sessionToken, b.user.id);
    await request(app).post(`/api/friends/requests/${a.user.id}/accept`).set("Cookie", `sessionToken=${b.sessionToken}`).set("x-csrf-token", await csrf(b.sessionToken));
    const list = await request(app).get("/api/friends").set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(list.body.friends.map((f: any) => f.id)).toEqual([b.user.id]);
    const friend = list.body.friends[0];
    expect(friend.latitude).toBeUndefined();
    expect(friend.longitude).toBeUndefined();
    expect(friend.lastActive).toBeUndefined();
    const del = await request(app).delete(`/api/friends/${b.user.id}`).set("Cookie", `sessionToken=${a.sessionToken}`).set("x-csrf-token", await csrf(a.sessionToken));
    expect(del.status).toBe(200);
    const after = await request(app).get("/api/friends").set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(after.body.friends).toEqual([]);
  });
  it("accept works end-to-end from the GET /requests payload id (= requester user id)", async () => {
    const a = await seedUser("flow_a"); const b = await seedUser("flow_b");
    await send(a.sessionToken, b.user.id);
    const incoming = await request(app).get("/api/friends/requests").set("Cookie", `sessionToken=${b.sessionToken}`);
    expect(incoming.body.requests.map((r: any) => r.id)).toEqual([a.user.id]);
    const requesterId = incoming.body.requests[0].id; // exactly what the UI has
    const ok = await request(app).post(`/api/friends/requests/${requesterId}/accept`).set("Cookie", `sessionToken=${b.sessionToken}`).set("x-csrf-token", await csrf(b.sessionToken));
    expect(ok.status).toBe(200); expect(ok.body.status).toBe("friends");
  });
  it("GET /friends includes the friend's public interests", async () => {
    const a = await seedUser("int_a"); const b = await seedUser("int_b");
    await storage.setUserInterests(b.user.id, ["music", "philosophy"]);
    await send(a.sessionToken, b.user.id);
    await request(app).post(`/api/friends/requests/${a.user.id}/accept`).set("Cookie", `sessionToken=${b.sessionToken}`).set("x-csrf-token", await csrf(b.sessionToken));
    const list = await request(app).get("/api/friends").set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(list.body.friends[0].interests.sort()).toEqual(["music", "philosophy"]);
  });
  it("DELETE is idempotent (200 with no friendship)", async () => {
    const a = await seedUser("idel_a"); const b = await seedUser("idel_b");
    const del = await request(app).delete(`/api/friends/${b.user.id}`).set("Cookie", `sessionToken=${a.sessionToken}`).set("x-csrf-token", await csrf(a.sessionToken));
    expect(del.status).toBe(200);
  });
  it("GET /status returns each relationship state", async () => {
    const a = await seedUser("st_a"); const b = await seedUser("st_b");
    const none = await request(app).get(`/api/friends/status/${b.user.id}`).set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(none.body.status).toBe("none");
    await send(a.sessionToken, b.user.id);
    const out = await request(app).get(`/api/friends/status/${b.user.id}`).set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(out.body.status).toBe("pending_out");
    const incoming = await request(app).get(`/api/friends/status/${a.user.id}`).set("Cookie", `sessionToken=${b.sessionToken}`);
    expect(incoming.body.status).toBe("pending_in");
  });
});

describe("friends cap", () => {
  it("403 once the requester is at FRIENDS_CAP (seeded directly)", async () => {
    const a = await seedUser("cap_a"); const b = await seedUser("cap_b");
    const fillerIds: string[] = [];
    for (let i = 0; i < 500; i++) {
      const [u] = await db.insert(users).values({ username: `cap_fill_${i}`, isRegistered: true }).returning();
      fillerIds.push(u.id);
    }
    await db.insert(friendships).values(fillerIds.map(fid => ({ requesterId: a.user.id, addresseeId: fid, status: "accepted" as const })));
    expect(await storage.countFriends(a.user.id)).toBe(500);
    const r = await send(a.sessionToken, b.user.id);
    expect(r.status).toBe(403);
  });

  it("403 on the auto-accept (reverse-pending) path when the accepter is at FRIENDS_CAP", async () => {
    const a = await seedUser("capr_a"); const b = await seedUser("capr_b");
    // b has a pending request out to a.
    await send(b.sessionToken, a.user.id);
    // a is already at the cap.
    const fillerIds: string[] = [];
    for (let i = 0; i < 500; i++) {
      const [u] = await db.insert(users).values({ username: `capr_fill_${i}`, isRegistered: true }).returning();
      fillerIds.push(u.id);
    }
    await db.insert(friendships).values(fillerIds.map(fid => ({ requesterId: a.user.id, addresseeId: fid, status: "accepted" as const })));
    // a sending to b would auto-accept b's pending request -> must be capped, not 501.
    const r = await send(a.sessionToken, b.user.id);
    expect(r.status).toBe(403);
    expect(await storage.countFriends(a.user.id)).toBe(500);
  });
});

describe("anonymous friends cap", () => {
  async function fill(ownerId: string, n: number, prefix: string) {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const [u] = await db.insert(users).values({ username: `${prefix}_${i}`, isRegistered: true }).returning();
      ids.push(u.id);
    }
    await db.insert(friendships).values(ids.map(fid => ({ requesterId: ownerId, addresseeId: fid, status: "accepted" as const })));
  }

  it("is small", () => {
    expect(ANON_FRIENDS_CAP).toBe(20);
  });

  it("an anonymous sender at the cap is refused, with a hint to register", async () => {
    const a = await seedUser("acap_a", false); const b = await seedUser("acap_b");
    await fill(a.user.id, ANON_FRIENDS_CAP, "acap_fill");
    const r = await send(a.sessionToken, b.user.id);
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/register/i);
  });

  it("an anonymous user at the cap cannot accept another request", async () => {
    const a = await seedUser("acc_a", false); const b = await seedUser("acc_b");
    await send(b.sessionToken, a.user.id);
    await fill(a.user.id, ANON_FRIENDS_CAP, "acc_fill");
    const r = await request(app).post(`/api/friends/requests/${b.user.id}/accept`)
      .set("Cookie", `sessionToken=${a.sessionToken}`).set("x-csrf-token", await csrf(a.sessionToken));
    expect(r.status).toBe(403);
    expect(await storage.countFriends(a.user.id)).toBe(ANON_FRIENDS_CAP);
  });

  it("a registered user is not held to the anonymous cap", async () => {
    const a = await seedUser("reg_a"); const b = await seedUser("reg_b");
    await fill(a.user.id, ANON_FRIENDS_CAP, "reg_fill");
    expect((await send(a.sessionToken, b.user.id)).body.status).toBe("pending");
  });

  it("anonymous users can list their friends and requests", async () => {
    const a = await seedUser("lst_a", false);
    const friends = await request(app).get("/api/friends").set("Cookie", `sessionToken=${a.sessionToken}`);
    const requests = await request(app).get("/api/friends/requests").set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(friends.status).toBe(200);
    expect(requests.status).toBe(200);
  });
});

// Founder decision 2027-01-02: whoever removed or declined the other last is
// the only one who can send the next request.
describe("who may ask again", () => {
  const act = async (who: { sessionToken: string }, method: "post" | "delete", path: string) =>
    request(app)[method](path).set("Cookie", `sessionToken=${who.sessionToken}`).set("x-csrf-token", await csrf(who.sessionToken));
  const state = async (who: { sessionToken: string }, other: { user: { id: string } }) =>
    (await request(app).get(`/api/friends/status/${other.user.id}`).set("Cookie", `sessionToken=${who.sessionToken}`)).body;
  const accept = (who: any, from: any) => act(who, "post", `/api/friends/requests/${from.user.id}/accept`);
  const decline = (who: any, from: any) => act(who, "post", `/api/friends/requests/${from.user.id}/decline`);
  const drop = (who: any, other: any) => act(who, "delete", `/api/friends/${other.user.id}`);
  const pair = async () => ({ x: await seedUser("again_x"), y: await seedUser("again_y") });
  const friendsPair = async () => {
    const p = await pair();
    await send(p.y.sessionToken, p.x.user.id);
    expect((await accept(p.x, p.y)).status).toBe(200);
    return p;
  };
  const expectOnly = async (may: any, mayNot: any) => {
    expect(await state(may, mayNot)).toEqual({ status: "none", canRequest: true });
    expect(await state(mayNot, may)).toEqual({ status: "none", canRequest: false });
    const refused = await send(mayNot.sessionToken, may.user.id);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe(`Only ${may.user.username} can send a friend request.`);
  };

  it("strangers may both ask", async () => {
    const { x, y } = await pair();
    expect(await state(x, y)).toEqual({ status: "none", canRequest: true });
    expect(await state(y, x)).toEqual({ status: "none", canRequest: true });
  });

  it("after X removes Y only X can ask; each decline passes the option on; accepting ends it", async () => {
    const { x, y } = await friendsPair();
    expect((await drop(x, y)).status).toBe(200);
    await expectOnly(x, y);

    expect((await send(x.sessionToken, y.user.id)).status).toBe(200);
    expect((await decline(y, x)).status).toBe(200);
    await expectOnly(y, x);

    expect((await send(y.sessionToken, x.user.id)).status).toBe(200);
    expect((await decline(x, y)).status).toBe(200);
    await expectOnly(x, y);

    await send(x.sessionToken, y.user.id);
    expect((await accept(y, x)).status).toBe(200);
    expect((await state(x, y)).status).toBe("friends");
    expect((await state(y, x)).status).toBe("friends");
    // And the other one can end it this time.
    await drop(y, x);
    await expectOnly(y, x);
  });

  it("a first request that is declined cannot be repeated, and the decliner sees nothing new", async () => {
    const { x, y } = await pair();
    await send(x.sessionToken, y.user.id);
    await decline(y, x);
    await expectOnly(y, x);
    const incoming = await request(app).get("/api/friends/requests").set("Cookie", `sessionToken=${y.sessionToken}`);
    expect(incoming.body.requests).toEqual([]);
  });

  it("the removal endpoint does not lift one's own lock", async () => {
    const { x, y } = await friendsPair();
    await drop(x, y);
    await drop(y, x);
    await expectOnly(x, y);
  });

  it("a request taken back leaves the lock on the other person", async () => {
    const { x, y } = await friendsPair();
    await drop(x, y);
    await send(x.sessionToken, y.user.id);
    await drop(x, y);
    await expectOnly(x, y);
  });

  it("dropping an incoming request through the removal endpoint declines it", async () => {
    const { x, y } = await pair();
    await send(x.sessionToken, y.user.id);
    await drop(y, x);
    await expectOnly(y, x);
  });

  it("ignoring and taking it back does not lift a lock, from either side", async () => {
    const { x, y } = await friendsPair();
    await drop(x, y);
    await storage.ignoreUser(y.user.id, x.user.id);
    await storage.unignoreUser(y.user.id, x.user.id);
    await expectOnly(x, y);
    await storage.ignoreUser(x.user.id, y.user.id);
    await storage.unignoreUser(x.user.id, y.user.id);
    await expectOnly(x, y);
  });

  it("two old declines, one each way, do not leave the pair stuck", async () => {
    const { x, y } = await pair();
    await db.insert(friendships).values([
      { requesterId: x.user.id, addresseeId: y.user.id, status: "declined", respondedAt: new Date("2026-12-20T10:00:00Z") },
      { requesterId: y.user.id, addresseeId: x.user.id, status: "declined", respondedAt: new Date("2026-12-21T10:00:00Z") },
    ]);
    await expectOnly(x, y);
    expect((await send(x.sessionToken, y.user.id)).status).toBe(200);
    expect((await accept(y, x)).status).toBe(200);
  });

  // Found in review: an old "no" came back after they had been friends again.
  it.each(["declined", "removed"])("once they are friends, an older lock (%s) is gone for good", async (how) => {
    const { x, y } = how === "declined" ? await pair() : await friendsPair();
    if (how === "declined") {
      await send(x.sessionToken, y.user.id);
      await decline(y, x);
      await send(y.sessionToken, x.user.id);
      await accept(x, y);
    } else {
      await drop(x, y);
      await send(x.sessionToken, y.user.id);
      await accept(y, x);
    }
    expect(await db.select().from(friendships)).toHaveLength(1);
    await storage.ignoreUser(y.user.id, x.user.id);
    await storage.unignoreUser(y.user.id, x.user.id);
    expect((await state(x, y)).canRequest).toBe(true);
    expect((await state(y, x)).canRequest).toBe(true);
  });

  it("the same for rows from before this rule; and such friends still count as friends", async () => {
    const { x, y } = await pair();
    await db.insert(friendships).values([
      { requesterId: x.user.id, addresseeId: y.user.id, status: "declined", respondedAt: new Date("2026-12-20T10:00:00Z") },
      { requesterId: y.user.id, addresseeId: x.user.id, status: "accepted", respondedAt: new Date("2026-12-21T10:00:00Z") },
    ]);
    expect((await storage.getFriendshipBetween(x.user.id, y.user.id))?.status).toBe("accepted");
    await storage.ignoreUser(y.user.id, x.user.id);
    await storage.unignoreUser(y.user.id, x.user.id);
    expect((await state(x, y)).canRequest).toBe(true);
  });

  it("two people who asked each other and both accept at once are one friendship", async () => {
    for (let round = 0; round < 8; round++) {
      await resetDb();
      const { x, y } = await pair();
      const [fromX, fromY] = await db.insert(friendships).values([
        { requesterId: x.user.id, addresseeId: y.user.id }, { requesterId: y.user.id, addresseeId: x.user.id },
      ]).returning();
      await Promise.all([storage.acceptFriendRequest(fromX.id, y.user.id), storage.acceptFriendRequest(fromY.id, x.user.id)]);
      expect(await storage.countFriends(x.user.id)).toBe(1);
    }
  });

  it("accepting and declining the same request at once gives one answer and no error", async () => {
    for (let round = 0; round < 12; round++) {
      await resetDb();
      const { x, y } = await pair();
      const [, asked] = await db.insert(friendships).values([
        { requesterId: y.user.id, addresseeId: x.user.id, status: "declined", respondedAt: new Date() },
        { requesterId: x.user.id, addresseeId: y.user.id },
      ]).returning();
      const answers = await Promise.all([
        storage.acceptFriendRequest(asked.id, y.user.id), storage.declineFriendRequest(asked.id, y.user.id),
      ]);
      expect(answers.filter(Boolean)).toHaveLength(1);
      expect(await db.select().from(friendships)).toHaveLength(1);
    }
  });

  it("a no that lands while a request is on its way is kept", async () => {
    const { x, y } = await pair();
    await db.insert(friendships).values({ requesterId: x.user.id, addresseeId: y.user.id, status: "declined", respondedAt: new Date() });
    expect(await storage.createFriendRequest(x.user.id, y.user.id)).toBeUndefined();
    await expectOnly(y, x);
  });
});
