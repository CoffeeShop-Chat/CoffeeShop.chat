import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { FRIENDS_NOTE } from "../../server/exportExtras";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";
import {
  users,
  friendships,
  userFavorites,
  duels,
  duelParticipants,
  duelAnswers,
  userGameStats,
  beanTransactions,
  userReports,
  userRatings,
  supportBugReports,
  supportFeatureRequests,
  deviceTokens,
} from "@shared/schema";

// The export held profile, posts and messages only, while the help bot said it
// held "everything" (found 2026-12-26). It now also holds the person's own
// friends, ignores, favourites, duels, Beans, reports and support requests, and
// still nothing that another person did about them.

let app: Express, me: TestUser, other: TestUser, third: TestUser;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  [me, other, third] = await Promise.all([
    createAuthedUser({ username: "export_me" }),
    createAuthedUser({ username: "export_other" }),
    createAuthedUser({ username: "export_third" }),
  ]);
});

const exportOf = async (user: TestUser) => {
  const res = await request(app).get("/api/users/me/export").set("Cookie", cookie(user));
  expect(res.status).toBe(200);
  return res.body;
};

describe("data export: friends", () => {
  it("lists a friend, and a request the person received with its real state", async () => {
    await db.insert(friendships).values([
      { requesterId: other.id, addresseeId: me.id, status: "accepted", respondedAt: new Date() },
      { requesterId: third.id, addresseeId: me.id, status: "declined", respondedAt: new Date() },
    ]);
    const { friends } = await exportOf(me);
    expect(friends).toHaveLength(2);
    const friend = friends.find((f: any) => f.userId === other.id);
    expect(friend).toMatchObject({ username: "export_other", direction: "received", status: "accepted" });
    // Their own decision is theirs to see.
    expect(friends.find((f: any) => f.userId === third.id)).toMatchObject({ direction: "received", status: "declined" });
  });

  it("lists a friendship that ended as that, not as a request", async () => {
    await db.insert(friendships).values([
      { requesterId: other.id, addresseeId: me.id, status: "removed", respondedAt: new Date() },
      { requesterId: me.id, addresseeId: third.id, status: "removed", respondedAt: new Date() },
    ]);
    const { friends } = await exportOf(me);
    expect(friends.find((f: any) => f.userId === other.id)).toMatchObject({ direction: null, status: "removed by you", requestedAt: null });
    expect(friends.find((f: any) => f.userId === third.id)).toMatchObject({ direction: null, status: "friendship ended", respondedAt: null });
  });

  it("does not say whether a request the person sent was declined or is unanswered", async () => {
    await db.insert(friendships).values([
      { requesterId: me.id, addresseeId: other.id, status: "declined", respondedAt: new Date() },
      { requesterId: me.id, addresseeId: third.id, status: "pending" },
    ]);
    const body = await exportOf(me);
    for (const friend of body.friends) {
      expect(friend).toMatchObject({ direction: "sent", status: "not accepted", respondedAt: null });
    }
    expect(JSON.stringify(body.friends)).not.toMatch(/declined|pending/);
    expect(body.friendsNote).toBe(FRIENDS_NOTE);
  });
});

describe("data export: ignores and favourites", () => {
  it("lists the people the person ignores, never the people who ignore them", async () => {
    await storage.ignoreUser(me.id, other.id);
    await storage.ignoreUser(third.id, me.id);
    const body = await exportOf(me);
    expect(body.ignoredPeople).toHaveLength(1);
    expect(body.ignoredPeople[0]).toMatchObject({ userId: other.id, username: "export_other" });
    // Nothing in the file reveals that `third` ignores this person.
    expect(JSON.stringify(body)).not.toContain(third.id);
  });

  it("lists favourites", async () => {
    await db.insert(userFavorites).values({ userId: me.id, favoriteUserId: other.id });
    const { favourites } = await exportOf(me);
    expect(favourites).toEqual([expect.objectContaining({ userId: other.id, username: "export_other" })]);
  });
});

describe("data export: duels and Beans", () => {
  it("holds the person's own side of a duel: score, answers, stats; not the other player's score", async () => {
    const question = await storage.createTriviaQuestion({
      interest: "Science", difficulty: "easy", question: "Export question?", correctAnswer: "right",
      wrongAnswers: ["w1", "w2", "w3"], status: "published", isActive: true,
    } as any);
    const [duel] = await db.insert(duels).values({
      challengerId: me.id, opponentId: other.id, questionIds: [question.id], status: "completed",
      winnerId: me.id, category: "Science", expiresAt: new Date(Date.now() + 3600_000), completedAt: new Date(),
    }).returning();
    await db.insert(duelParticipants).values([
      { duelId: duel.id, userId: me.id, score: 177, ratingBefore: 1500, ratingAfter: 1512, finishedAt: new Date() },
      { duelId: duel.id, userId: other.id, score: 4242, ratingBefore: 1500, ratingAfter: 1488, finishedAt: new Date() },
    ]);
    await db.insert(duelAnswers).values([
      { duelId: duel.id, userId: me.id, questionId: question.id, selectedAnswer: "right", isCorrect: true, serverRevealedAt: new Date(), answeredAt: new Date(), pointsAwarded: 177 },
      { duelId: duel.id, userId: other.id, questionId: question.id, selectedAnswer: "their-secret-answer", isCorrect: false, serverRevealedAt: new Date(), answeredAt: new Date(), pointsAwarded: 0 },
    ]);
    await db.insert(userGameStats).values({ userId: me.id, glickoRating: 1512, wins: 1, totalDuels: 1 });

    const body = await exportOf(me);
    expect(body.duels.played).toEqual([
      expect.objectContaining({ duelId: duel.id, youChallenged: true, opponentId: other.id, yourScore: 177, outcome: "won", yourRatingAfter: 1512 }),
    ]);
    expect(body.duels.answers).toEqual([expect.objectContaining({ selectedAnswer: "right", isCorrect: true, pointsAwarded: 177 })]);
    expect(body.duels.stats).toMatchObject({ rating: 1512, wins: 1, totalDuels: 1 });
    const text = JSON.stringify(body);
    expect(text).not.toContain("4242");
    expect(text).not.toContain("their-secret-answer");
  });

  it("holds the Bean balance and ledger", async () => {
    await db.update(users).set({ beanBalance: 225 }).where(eq(users.id, me.id));
    await db.insert(beanTransactions).values({ userId: me.id, amount: 225, reason: "duel_earn", refType: "duel", refId: "d1", balanceAfter: 225 });
    const body = await exportOf(me);
    expect(body.profile.beanBalance).toBe(225);
    expect(body.beanLedger).toEqual([expect.objectContaining({ amount: 225, reason: "duel_earn", balanceAfter: 225 })]);
  });
});

describe("data export: reports, support and devices", () => {
  it("holds the reports the person made, without staff notes, and nothing about reports made about them", async () => {
    await db.insert(userReports).values([
      { reporterId: me.id, reportedUserId: other.id, reasons: ["Spam"], customReason: "my own words", adminNotes: "staff-only-note", reviewedBy: third.id },
      { reporterId: other.id, reportedUserId: me.id, reasons: ["Harassment"], customReason: "what-someone-said-about-me" },
    ]);
    const post = await storage.createPost({ userId: other.id, content: "a post" } as any);
    await storage.reportPost(me.id, post.id, ["Spam or unwanted advertising"]);

    const body = await exportOf(me);
    expect(body.reportsYouMade.aboutPeople).toEqual([
      expect.objectContaining({ reportedUserId: other.id, reasons: ["Spam"], customReason: "my own words" }),
    ]);
    expect(body.reportsYouMade.aboutPosts).toEqual([expect.objectContaining({ postId: post.id })]);
    const text = JSON.stringify(body);
    expect(text).not.toContain("staff-only-note");
    expect(text).not.toContain("what-someone-said-about-me");
    expect(text).not.toContain("Harassment");
    expect(text).not.toContain(third.id);
  });

  it("holds bug reports and feature requests the person sent, without staff notes", async () => {
    await db.insert(supportBugReports).values({ userId: me.id, description: "the button is broken", adminNotes: "staff-only-bug-note" });
    await db.insert(supportFeatureRequests).values({ userId: me.id, description: "please add dark mode", adminNotes: "staff-only-feature-note" });
    const body = await exportOf(me);
    expect(body.supportRequests.bugReports).toEqual([expect.objectContaining({ description: "the button is broken" })]);
    expect(body.supportRequests.featureRequests).toEqual([expect.objectContaining({ description: "please add dark mode" })]);
    expect(JSON.stringify(body)).not.toMatch(/staff-only/);
  });

  it("says which devices get notifications, never the push token", async () => {
    await db.insert(deviceTokens).values({ userId: me.id, fcmToken: "SECRET-PUSH-TOKEN-VALUE", platform: "android", deviceInfo: { os: "android", osVersion: 16 } });
    const body = await exportOf(me);
    expect(body.notificationDevices).toEqual([expect.objectContaining({ platform: "android", isActive: true })]);
    expect(JSON.stringify(body)).not.toContain("SECRET-PUSH-TOKEN-VALUE");
  });

  it("still leaves out the ratings other people gave", async () => {
    await db.insert(userRatings).values({ raterId: other.id, ratedUserId: me.id, rating: 1, conversationPartnerId: other.id, ipAddress: "test-hash" } as any);
    const body = await exportOf(me);
    expect(body.ratingsGiven).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(other.id);
  });
});

describe("data export: settings", () => {
  it("holds the person's own settings", async () => {
    await db.update(users).set({ showOnlineStatus: false }).where(eq(users.id, me.id));
    const { profile } = await exportOf(me);
    expect(profile).toMatchObject({ tier: "free", ghostMode: false, showOnlineStatus: false });
  });

  it("a new account exports empty lists, not errors", async () => {
    const body = await exportOf(me);
    expect(body).toMatchObject({
      friends: [], ignoredPeople: [], favourites: [], beanLedger: [], notificationDevices: [],
      duels: { played: [], answers: [], stats: null, categories: [] },
      reportsYouMade: { aboutPeople: [], aboutPosts: [] },
      supportRequests: { bugReports: [], featureRequests: [] },
    });
    // The post list is still there too.
    expect(body.posts).toEqual([]);
  });
});
