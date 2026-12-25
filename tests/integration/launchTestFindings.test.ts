// Server-side findings of the three-way launch test on production, 2026-12-25
// (a browser account, a Pixel and an iPhone talking to each other).
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage } from "../../server/storage";
import { userInterests } from "@shared/schema";
import { eq } from "drizzle-orm";
import { registerDuelRoutes } from "../../server/duelRoutes";
import { registerFriendRoutes } from "../../server/friendRoutes";
import { removeDuplicateInterests } from "../../server/migrations/removeDuplicateInterests";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}
const storedInterests = async (userId: string) =>
  (await db.select().from(userInterests).where(eq(userInterests.userId, userId))).map((row) => row.interest).sort();

describe("interests are stored once, however often the profile is saved", () => {
  // The app saves the profile right after sign-up, and the route only ever
  // inserted: every app account had each interest twice.
  it("PUT /api/users/profile replaces the set", async () => {
    const me = await createAuthedUser();
    const save = async (interests: string[]) => request(app).put("/api/users/profile")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me.sessionToken))
      .send({ username: me.username, interests });
    expect((await save(["Technology", "Sports"])).status).toBe(200);
    expect((await save(["Technology", "Sports"])).status).toBe(200);
    expect(await storedInterests(me.id)).toEqual(["Sports", "Technology"]);
    expect((await save(["Movies"])).status).toBe(200);
    expect(await storedInterests(me.id)).toEqual(["Movies"]);
  });

  it("the people list gives each interest once even if the table holds copies", async () => {
    const viewer = await createAuthedUser();
    const other = await createAuthedUser();
    await db.insert(userInterests).values(["Technology", "Sports", "Technology", "Sports"].map((interest) => ({ userId: other.id, interest })));
    const res = await request(app).get("/api/users/active").set("Cookie", cookie(viewer));
    const listed = res.body.users.find((u: { id: string }) => u.id === other.id);
    expect([...listed.interests].sort()).toEqual(["Sports", "Technology"]);
  });

  it("the start-up clean-up removes the copies and can run again", async () => {
    const a = await createAuthedUser(), b = await createAuthedUser();
    await db.insert(userInterests).values([
      ...["Technology", "Sports", "Technology", "Sports", "Technology"].map((interest) => ({ userId: a.id, interest })),
      ...["Movies", "Sports"].map((interest) => ({ userId: b.id, interest })),
    ]);
    expect(await removeDuplicateInterests()).toBe(3);
    expect(await storedInterests(a.id)).toEqual(["Sports", "Technology"]);
    expect(await storedInterests(b.id)).toEqual(["Movies", "Sports"]);
    expect(await removeDuplicateInterests()).toBe(0);
  });
});

describe("distance in the people list", () => {
  // Someone with no location saw "< 1 km" beside everyone: the server sent 0.
  it("is null, not 0, when there is nothing to measure", async () => {
    const viewer = await createAuthedUser();
    const other = await createAuthedUser();
    const res = await request(app).get("/api/users/active").set("Cookie", cookie(viewer));
    expect(res.status).toBe(200);
    const listed = res.body.users.find((u: { id: string }) => u.id === other.id);
    expect(listed).toBeTruthy();
    expect(listed.distance).toBeNull();
    // The two bots are not "0 km away" either.
    for (const user of res.body.users) expect(user.distance).toBeNull();
  });

  it("is still a number between two people who share a GPS position", async () => {
    const viewer = await createAuthedUser();
    const other = await createAuthedUser();
    await storage.updateUser(viewer.id, { latitude: 23.78, longitude: 90.407 } as any);
    await storage.updateUser(other.id, { latitude: 23.79, longitude: 90.407 } as any);
    const res = await request(app).get("/api/users/active").set("Cookie", cookie(viewer));
    const listed = res.body.users.find((u: { id: string }) => u.id === other.id);
    expect(typeof listed.distance).toBe("number");
    expect(listed.distance).toBeLessThan(5);
  });
});

describe("a duel challenge reaches a phone whose app is off screen", () => {
  // A phone keeps its connection after the screen sleeps. The server pushed only
  // when nothing could be sent live, so a sleeping phone got no sign at all.
  function duelApp(deps: { live: boolean; wantsPush?: boolean }) {
    const sendPush = vi.fn(async () => true);
    const routes = express();
    routes.use(express.json());
    routes.use(cookieParser());
    registerDuelRoutes(routes, {
      authenticateSession: async (req: any, res: any, next: any) => {
        const user = req.cookies?.sessionToken ? await storage.getUserBySessionToken(req.cookies.sessionToken) : null;
        if (!user) return res.status(401).json({ message: "no" });
        req.user = user; next();
      },
      csrfProtection: (_req: any, _res: any, next: any) => next(),
      sendToUser: () => deps.live,
      isUserOnline: () => deps.live,
      ...(deps.wantsPush === undefined ? {} : { wantsPush: () => deps.wantsPush! }),
      sendPush,
    });
    return { routes, sendPush };
  }
  const challenge = async (routes: Express) => {
    await seedTriviaQuestionsIfEmpty();
    const a = await createAuthedUser(), b = await createAuthedUser();
    const res = await request(routes).post("/api/duels").set("Cookie", cookie(a)).send({ opponentId: b.id });
    expect(res.status).toBe(200);
    return { a, b };
  };

  it("connection open but app off screen: push", async () => {
    const { routes, sendPush } = duelApp({ live: true, wantsPush: true });
    const { a, b } = await challenge(routes);
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][0]).toBe(b.id);
    expect(sendPush.mock.calls[0][1]).toMatchObject({ title: `${a.username} challenged you to a Trivia Duel!`, data: { type: "duel_challenge" } });
  });

  it("app on screen: the live event is enough, no push", async () => {
    const { routes, sendPush } = duelApp({ live: true, wantsPush: false });
    await challenge(routes);
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("without the presence check the old rule still holds: push when nothing went out live", async () => {
    const offline = duelApp({ live: false });
    await challenge(offline.routes);
    expect(offline.sendPush).toHaveBeenCalledTimes(1);
    const online = duelApp({ live: true });
    await challenge(online.routes);
    expect(online.sendPush).not.toHaveBeenCalled();
  });
});

describe("a friend request tells the other person", () => {
  it("once for a new request, and not again for a repeat", async () => {
    const notifyFriendRequest = vi.fn();
    const routes = express();
    routes.use(express.json());
    routes.use(cookieParser());
    const pass = (_req: any, _res: any, next: any) => next();
    registerFriendRoutes(routes, {
      authenticateSession: async (req: any, res: any, next: any) => {
        const user = req.cookies?.sessionToken ? await storage.getUserBySessionToken(req.cookies.sessionToken) : null;
        if (!user) return res.status(401).json({ message: "no" });
        req.user = user; next();
      },
      csrfProtection: pass, apiLimiter: pass, friendRequestLimiter: pass,
      notifyFriendRequest,
    });
    const a = await createAuthedUser(), b = await createAuthedUser();
    const ask = () => request(routes).post("/api/friends/requests").set("Cookie", cookie(a)).send({ addresseeId: b.id });
    expect((await ask()).body).toEqual({ status: "pending" });
    expect(notifyFriendRequest).toHaveBeenCalledTimes(1);
    expect(notifyFriendRequest).toHaveBeenCalledWith(b.id, a.username);
    expect((await ask()).body).toEqual({ message: "Request already sent" });
    expect(notifyFriendRequest).toHaveBeenCalledTimes(1);
  });

  it("a notifier that throws does not fail the request", async () => {
    const routes = express();
    routes.use(express.json());
    routes.use(cookieParser());
    const pass = (_req: any, _res: any, next: any) => next();
    registerFriendRoutes(routes, {
      authenticateSession: async (req: any, _res: any, next: any) => {
        req.user = await storage.getUserBySessionToken(req.cookies.sessionToken); next();
      },
      csrfProtection: pass, apiLimiter: pass, friendRequestLimiter: pass,
      notifyFriendRequest: () => { throw new Error("push is down"); },
    });
    const a = await createAuthedUser(), b = await createAuthedUser();
    const res = await request(routes).post("/api/friends/requests").set("Cookie", cookie(a)).send({ addresseeId: b.id });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "pending" });
  });
});
