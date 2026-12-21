/**
 * Abuse guards needed before the joining rule goes `open` (pre-launch audit,
 * 2026-12-16): blocks stop duel challenges, the per-recipient DM cap holds on
 * the HTTP path too, a restriction covers every way to reach strangers,
 * comments and likes have their own limits, and feed page size is bounded.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { storage } from "../../server/storage";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createDuel } from "../../server/duelEngine";
import { initializeDuelBot } from "../../server/initializeDuelBot";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); await seedTriviaQuestionsIfEmpty(); });

async function csrf(u: TestUser) { return storage.generateCsrfToken(u.id, u.sessionToken); }

async function restrict(userId: string) {
  await storage.createModerationAction({
    userId, action: "restrict", reason: "test", source: "admin",
    expiresAt: new Date(Date.now() + 72 * 3600 * 1000), createdBy: null, reportId: null,
  });
}

describe("blocks stop duel challenges", () => {
  it("refuses a challenge to someone who blocked the challenger", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.ignoreUser(b.id, a.id);
    await expect(createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false }))
      .rejects.toThrow(/Opponent not found/);
  });

  it("refuses a challenge to someone the challenger blocked", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.ignoreUser(a.id, b.id);
    await expect(createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false }))
      .rejects.toThrow(/Opponent not found/);
  });

  it("answers 404 'Opponent not found' over HTTP, the same as an unknown id", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.ignoreUser(b.id, a.id);
    const res = await request(app).post("/api/duels")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ opponentId: b.id });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Opponent not found");
  });

  it("matchmaking never offers a blocked player", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const c = await createAuthedUser();
    await storage.ignoreUser(b.id, a.id);
    await storage.ignoreUser(a.id, c.id);
    const rows = await storage.findDuelOpponentCandidates(a.id, 0, 10_000, 20);
    const ids = rows.map(r => r.userId);
    expect(ids).not.toContain(b.id);
    expect(ids).not.toContain(c.id);
  });

  it("refuses a rematch after a block", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await storage.ignoreUser(b.id, a.id);
    const res = await request(app).post(`/api/duels/${duel.id}/rematch`)
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a)).send({});
    expect(res.status).toBe(404);
  });
});

describe("a restriction covers every way to reach strangers", () => {
  it("refuses a human duel from a restricted challenger but allows the bot", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await restrict(a.id);
    await expect(createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false }))
      .rejects.toThrow(/restricted/i);
    const botId = await initializeDuelBot();
    await expect(createDuel({ challengerId: a.id, opponentId: botId, category: null, isBotOpponent: true }))
      .resolves.toBeTruthy();
  });

  it("answers 403 when a restricted user challenges a person over HTTP", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await restrict(a.id);
    const res = await request(app).post("/api/duels")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ opponentId: b.id });
    expect(res.status).toBe(403);
  });

  it("refuses posts from a restricted user", async () => {
    const a = await createAuthedUser();
    await restrict(a.id);
    const res = await request(app).post("/api/posts")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ content: "hello world" });
    expect(res.status).toBe(403);
  });

  it("refuses comments from a restricted user", async () => {
    const author = await createAuthedUser();
    const a = await createAuthedUser();
    const post = await storage.createPost({ userId: author.id, content: "a post" } as any);
    await restrict(a.id);
    const res = await request(app).post(`/api/posts/${post.id}/comments`)
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ content: "a comment" });
    expect(res.status).toBe(403);
  });

  it("refuses friend requests from a restricted user", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await restrict(a.id);
    const res = await request(app).post("/api/friends/requests")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ addresseeId: b.id });
    expect(res.status).toBe(403);
  });
});

describe("per-recipient DM cap over HTTP", () => {
  it("refuses the 16th message to one person within a minute", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const token = await csrf(a);
    for (let i = 0; i < 15; i++) {
      const ok = await request(app).post("/api/messages")
        .set("Cookie", cookie(a)).set("X-CSRF-Token", token)
        .send({ receiverId: b.id, content: `hi ${i}` });
      expect(ok.status).toBe(200);
    }
    const res = await request(app).post("/api/messages")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", token)
      .send({ receiverId: b.id, content: "one too many" });
    expect(res.status).toBe(429);
  });
});

describe("comment and like limits", () => {
  it("refuses the 21st comment in 15 minutes", async () => {
    const author = await createAuthedUser();
    const a = await createAuthedUser();
    const post = await storage.createPost({ userId: author.id, content: "a post" } as any);
    const token = await csrf(a);
    for (let i = 0; i < 20; i++) {
      const ok = await request(app).post(`/api/posts/${post.id}/comments`)
        .set("Cookie", cookie(a)).set("X-CSRF-Token", token).send({ content: `c${i}` });
      expect(ok.status).toBeLessThan(300);
    }
    const res = await request(app).post(`/api/posts/${post.id}/comments`)
      .set("Cookie", cookie(a)).set("X-CSRF-Token", token).send({ content: "spam" });
    expect(res.status).toBe(429);
  });

  it("refuses the 61st like or unlike in 15 minutes", async () => {
    const author = await createAuthedUser();
    const a = await createAuthedUser();
    const post = await storage.createPost({ userId: author.id, content: "a post" } as any);
    const token = await csrf(a);
    for (let i = 0; i < 60; i++) {
      const r = i % 2 === 0
        ? request(app).post(`/api/posts/${post.id}/like`)
        : request(app).delete(`/api/posts/${post.id}/like`);
      const ok = await r.set("Cookie", cookie(a)).set("X-CSRF-Token", token);
      expect(ok.status).toBeLessThan(300);
    }
    const res = await request(app).post(`/api/posts/${post.id}/like`)
      .set("Cookie", cookie(a)).set("X-CSRF-Token", token);
    expect(res.status).toBe(429);
  });
});

describe("feed page size is bounded", () => {
  it("returns at most 100 posts even when asked for more", async () => {
    const author = await createAuthedUser();
    const reader = await createAuthedUser();
    for (let i = 0; i < 105; i++) {
      await storage.createPost({ userId: author.id, content: `p${i}` } as any);
    }
    const res = await request(app).get("/api/posts/global?limit=100000").set("Cookie", cookie(reader));
    expect(res.status).toBe(200);
    const list = Array.isArray(res.body) ? res.body : res.body.posts;
    expect(list.length).toBeLessThanOrEqual(100);
  });

  it("falls back to the default when the limit is not a number", async () => {
    const reader = await createAuthedUser();
    const res = await request(app).get("/api/posts/global?limit=abc").set("Cookie", cookie(reader));
    expect(res.status).toBe(200);
  });
});

describe("shared rate-limit counter", () => {
  it("allows exactly `limit` calls in a window, whatever the machine's time zone", async () => {
    const results: boolean[] = [];
    for (let i = 0; i < 17; i++) results.push(await storage.checkRateLimit("test:exact", 15, 60_000));
    expect(results.filter(Boolean).length).toBe(15);
    expect(results[15]).toBe(false);
  });
});
