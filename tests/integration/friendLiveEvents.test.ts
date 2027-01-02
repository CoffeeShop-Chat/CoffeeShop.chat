/**
 * The other person's open page learns about a friend request, its acceptance and
 * its withdrawal at once (founder, 2027-01-02). Two things stay silent on
 * purpose: declining, and ending a friendship. A block ends one too, and a live
 * event would tell the blocked person at that very moment.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { registerFriendRoutes } from "../../server/friendRoutes";
import { storage } from "../../server/storage";
import { cookie, createAuthedUser, type TestUser } from "../helpers/auth";
import { resetDb } from "../helpers/testDb";

const changed = vi.fn();
const routes = express();
const pass = (_req: any, _res: any, next: any) => next();
routes.use(express.json(), cookieParser());
registerFriendRoutes(routes, {
  authenticateSession: async (req: any, _res: any, next: any) => {
    req.user = await storage.getUserBySessionToken(req.cookies.sessionToken);
    next();
  },
  csrfProtection: pass, apiLimiter: pass, friendRequestLimiter: pass,
  notifyFriendsChanged: changed,
});

let a: TestUser, b: TestUser;
beforeEach(async () => {
  await resetDb();
  changed.mockReset();
  [a, b] = [await createAuthedUser(), await createAuthedUser()];
});
const ask = (from: TestUser, to: TestUser, status = 200) =>
  request(routes).post("/api/friends/requests").set("Cookie", cookie(from)).send({ addresseeId: to.id }).expect(status);
const answer = (me: TestUser, from: TestUser, what: "accept" | "decline") =>
  request(routes).post(`/api/friends/requests/${from.id}/${what}`).set("Cookie", cookie(me)).expect(200);
const remove = (me: TestUser, other: TestUser) =>
  request(routes).delete(`/api/friends/${other.id}`).set("Cookie", cookie(me)).expect(200);

describe("live friend events", () => {
  it("a request reaches the person asked, its acceptance the person who asked", async () => {
    await ask(a, b);
    expect(changed.mock.calls).toEqual([[b.id, a.id]]);
    changed.mockReset();
    await answer(b, a, "accept");
    expect(changed.mock.calls).toEqual([[a.id, b.id]]);
  });

  it("asking someone who already asked makes you friends, and tells them", async () => {
    await ask(a, b);
    changed.mockReset();
    expect((await ask(b, a)).body).toEqual({ status: "friends" });
    expect(changed.mock.calls).toEqual([[a.id, b.id]]);
  });

  it("a withdrawn request disappears for the person asked", async () => {
    await ask(a, b);
    changed.mockReset();
    await remove(a, b);
    expect(changed.mock.calls).toEqual([[b.id, a.id]]);
  });

  it("says nothing when a request is declined or a friendship ends", async () => {
    await ask(a, b);
    changed.mockReset();
    await answer(b, a, "decline");
    // Asking again is refused, and b hears nothing of it.
    await ask(a, b, 403);
    expect(changed).not.toHaveBeenCalled();

    const c = await createAuthedUser();
    await ask(a, c);
    await answer(c, a, "accept");
    changed.mockReset();
    await remove(c, a);
    expect(changed).not.toHaveBeenCalled();
  });

  it("a notifier that throws does not fail the action", async () => {
    changed.mockImplementation(() => { throw new Error("socket is gone"); });
    await ask(a, b);
    await answer(b, a, "accept");
    expect((await storage.getFriendState(a.id, b.id)).status).toBe("friends");
  });
});
