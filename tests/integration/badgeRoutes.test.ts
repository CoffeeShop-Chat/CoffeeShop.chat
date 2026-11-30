import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { storage } from "../../server/storage";
import { resetDb, db } from "../helpers/testDb";
import { users, botUsers } from "@shared/schema";
import { eq } from "drizzle-orm";
import { createAuthedUser, cookie } from "../helpers/auth";
import { getBadgesForUsers } from "../../server/badges";
import { createApp } from "../../server/app";

let app: any;
beforeEach(async () => {
  await resetDb();
  ({ app } = await createApp());
});

/** Seed a user with badge-qualifying Science stats and mark them registered. */
async function makeBadgeHolder(userId: string, interest = "Science") {
  await storage.upsertUserCategoryStats(
    Array.from({ length: 20 }, () => ({ userId, interest, answers: 5, correct: 5 })),
  ); // 20 duels × 5 answers = 100 answers, 100 correct
  await db.update(users).set({ isRegistered: true }).where(eq(users.id, userId));
}

/** Seed the two force-injected bots exactly how storage.getBotUser('triviabot'|'supportbot') resolves them. */
async function seedBots(): Promise<{ triviaBotId: string; supportBotId: string }> {
  const trivia = await createAuthedUser({ username: `triviabot_${Date.now()}` });
  await db.insert(botUsers).values({ userId: trivia.id, botType: "triviabot", isActive: true } as any);
  const support = await createAuthedUser({ username: `supportbot_${Date.now()}` });
  await db.insert(botUsers).values({ userId: support.id, botType: "supportbot", isActive: true } as any);
  return { triviaBotId: trivia.id, supportBotId: support.id };
}

describe("getBadgesForUsers", () => {
  it("returns active badges for registered users and nothing for unregistered", async () => {
    const reg = await createAuthedUser();
    const anon = await createAuthedUser();
    await makeBadgeHolder(reg.id);
    await storage.upsertUserCategoryStats(
      Array.from({ length: 20 }, () => ({ userId: anon.id, interest: "Science", answers: 5, correct: 5 })),
    ); // same stats, but not registered
    const map = await getBadgesForUsers([reg.id, anon.id]);
    expect(map.get(reg.id)?.primaryBadge).toBe("Science");
    expect(map.get(anon.id)?.badgeCount ?? 0).toBe(0);
  });
});

describe("GET /api/me/badges", () => {
  it("returns thresholds and per-category progress with state", async () => {
    const u = await createAuthedUser();
    await makeBadgeHolder(u.id);
    await storage.upsertUserCategoryStats([{ userId: u.id, interest: "Movies", answers: 10, correct: 7 }]);
    const res = await request(app).get("/api/me/badges").set("Cookie", cookie(u));
    expect(res.status).toBe(200);
    expect(res.body.thresholds).toEqual({ minAnswers: 100, minAccuracy: 0.8, activeWindowDays: 30 });
    expect(res.body.isRegistered).toBe(true);
    const science = res.body.categories.find((c: any) => c.interest === "Science");
    expect(science.state).toBe("active");
    expect(science.answerCount).toBe(100);
    expect(science.accuracy).toBe(1);
    const movies = res.body.categories.find((c: any) => c.interest === "Movies");
    expect(movies.state).toBe("none");
  });

  it("401s without a session", async () => {
    const res = await request(app).get("/api/me/badges");
    expect(res.status).toBe(401);
  });
});

describe("discovery + profile + friends badge surfaces", () => {
  it("/api/users/active: badge holders sort first and carry badge fields", async () => {
    const me = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    const plain = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    const holder = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    await makeBadgeHolder(holder.id);

    const res = await request(app).get("/api/users/active").set("Cookie", cookie(me));
    expect(res.status).toBe(200);
    const list = res.body.users;
    const holderIdx = list.findIndex((u: any) => u.id === holder.id);
    const plainIdx = list.findIndex((u: any) => u.id === plain.id);
    expect(holderIdx).toBeGreaterThanOrEqual(0);
    expect(holderIdx).toBeLessThan(plainIdx);
    expect(list[holderIdx].primaryBadge).toBe("Science");
    expect(list[holderIdx].badgeCount).toBe(1);
    expect(list[plainIdx].primaryBadge).toBeNull();
  });

  it("/api/users/active: TriviaBot and SupportBot stay pinned at positions 0/1 above badge holders", async () => {
    const { triviaBotId, supportBotId } = await seedBots();
    const me = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    const plain = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    const holder = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    await makeBadgeHolder(holder.id);

    const res = await request(app).get("/api/users/active").set("Cookie", cookie(me));
    expect(res.status).toBe(200);
    const list = res.body.users;

    // Bots are force-injected at the very front regardless of location/badges.
    expect(list[0].id).toBe(triviaBotId);
    expect(list[1].id).toBe(supportBotId);

    const nonBotIds = list.slice(2).map((u: any) => u.id);
    const holderIdx = nonBotIds.indexOf(holder.id);
    const plainIdx = nonBotIds.indexOf(plain.id);
    expect(holderIdx).toBe(0); // first non-bot entry is the badge holder
    expect(holderIdx).toBeLessThan(plainIdx);
  });

  it("GET /api/users/:id includes the full badges array", async () => {
    const me = await createAuthedUser();
    const holder = await createAuthedUser();
    await makeBadgeHolder(holder.id);
    const res = await request(app).get(`/api/users/${holder.id}`).set("Cookie", cookie(me));
    expect(res.status).toBe(200);
    expect(res.body.badges).toEqual(["Science"]);
    expect(res.body.primaryBadge).toBe("Science");
  });

  it("friend payloads carry badges but still no location/presence", async () => {
    const me = await createAuthedUser();
    const friend = await createAuthedUser();
    await makeBadgeHolder(friend.id);
    await db.update(users).set({ isRegistered: true }).where(eq(users.id, me.id));
    await storage.createFriendRequest(friend.id, me.id);
    const rev = await storage.getDirectedFriendship(friend.id, me.id);
    await storage.acceptFriendRequest(rev!.id, me.id);

    const res = await request(app).get("/api/friends").set("Cookie", cookie(me));
    expect(res.status).toBe(200);
    const f = res.body.friends.find((x: any) => x.id === friend.id);
    expect(f.primaryBadge).toBe("Science");
    expect(f.badgeCount).toBe(1);
    expect(f.latitude).toBeUndefined();
    expect(f.lastActive).toBeUndefined();
  });
});
