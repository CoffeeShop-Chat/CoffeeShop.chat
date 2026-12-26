/**
 * Limits on accounts younger than NEW_ACCOUNT_HOURS (default 24): a cap on new
 * conversation partners a day, no links, and a lower post cap. (Pre-launch
 * audit 2026-12-16, open sign-up.) Also the looser contact cap for older
 * accounts and the limit on sending many people the same message.
 */
import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { storage } from "../../server/storage";
import { waitForPendingFlags } from "../../server/contentFlagReports";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { friendships, userReports, users } from "@shared/schema";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
afterEach(() => { vi.unstubAllEnvs(); });
beforeEach(async () => {
  await resetDb();
  const { createUserLimiter } = await import("../../server/security");
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) {
    await (createUserLimiter as any).resetKey(ip);
  }
});

async function makeOld(u: TestUser) {
  await db.update(users).set({ createdAt: new Date(Date.now() - 48 * 3600 * 1000) }).where(eq(users.id, u.id));
}

async function dm(sender: TestUser, receiverId: string, content = "hello") {
  return request(app).post("/api/messages")
    .set("Cookie", cookie(sender)).set("X-CSRF-Token", await storage.generateCsrfToken(sender.id, sender.sessionToken))
    .send({ receiverId, content });
}

async function post(u: TestUser, content: string) {
  return request(app).post("/api/posts")
    .set("Cookie", cookie(u)).set("X-CSRF-Token", await storage.generateCsrfToken(u.id, u.sessionToken))
    .send({ content });
}

describe("new conversation partners", () => {
  it("lets a new account start 10 conversations a day and refuses the 11th", async () => {
    const a = await createAuthedUser();
    for (let i = 0; i < 10; i++) {
      const s = await createAuthedUser();
      expect((await dm(a, s.id)).status).toBe(200);
    }
    const eleventh = await createAuthedUser();
    const res = await dm(a, eleventh.id);
    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/new conversations/i);
  });

  it("keeps existing conversations going past the cap", async () => {
    const a = await createAuthedUser();
    const first = await createAuthedUser();
    expect((await dm(a, first.id)).status).toBe(200);
    for (let i = 0; i < 9; i++) {
      const s = await createAuthedUser();
      expect((await dm(a, s.id)).status).toBe(200);
    }
    expect((await dm(a, first.id, "still talking")).status).toBe(200);
  });

  it("never limits replies to someone who wrote first", async () => {
    const a = await createAuthedUser();
    for (let i = 0; i < 10; i++) {
      const s = await createAuthedUser();
      await dm(a, s.id);
    }
    const writer = await createAuthedUser();
    await storage.createMessage({ senderId: writer.id, receiverId: a.id, content: "hi new person" });
    expect((await dm(a, writer.id, "hello back")).status).toBe(200);
  });

  it("gives an account older than a day the looser cap, set by MAX_NEW_CONTACTS_PER_DAY", async () => {
    const a = await createAuthedUser();
    await makeOld(a);
    vi.stubEnv("MAX_NEW_CONTACTS_PER_DAY", "12");
    for (let i = 0; i < 12; i++) {
      const s = await createAuthedUser();
      expect((await dm(a, s.id)).status).toBe(200);
    }
    const res = await dm(a, (await createAuthedUser()).id);
    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/^You can start up to 12 new conversations/);
  });

  it("deleting a conversation does not hand the allowance back", async () => {
    vi.stubEnv("NEW_ACCOUNT_MAX_NEW_CONTACTS_PER_DAY", "2");
    const a = await createAuthedUser();
    for (let i = 0; i < 2; i++) {
      const s = await createAuthedUser();
      expect((await dm(a, s.id)).status).toBe(200);
      await storage.deleteConversation(a.id, s.id);
    }
    expect((await dm(a, (await createAuthedUser()).id)).status).toBe(429);
  });

  it("does not count accepted friends", async () => {
    vi.stubEnv("NEW_ACCOUNT_MAX_NEW_CONTACTS_PER_DAY", "1");
    const a = await createAuthedUser();
    expect((await dm(a, (await createAuthedUser()).id)).status).toBe(200);
    const friend = await createAuthedUser();
    await db.insert(friendships).values({ requesterId: friend.id, addresseeId: a.id, status: "accepted" });
    expect((await dm(a, friend.id)).status).toBe(200);
  });
});

describe("the same message to many people", () => {
  const PITCH = "I earn good money from home every single day, ask me how you can join too";
  const old = async () => { const a = await createAuthedUser(); await makeOld(a); return a; };
  const autoReports = (userId: string) => db.select().from(userReports).where(eq(userReports.reportedUserId, userId));

  it("refuses the 6th person, tells moderators once and leaves other messages alone", async () => {
    await initializeSupportbot();
    const a = await old();
    for (let i = 0; i < 5; i++) expect((await dm(a, (await createAuthedUser()).id, `Hi person${i}. ${PITCH}`)).status).toBe(200);
    for (let i = 0; i < 2; i++) {
      const res = await dm(a, (await createAuthedUser()).id, `Dear friend, ${PITCH}`);
      expect(res.status).toBe(429);
      expect(res.body.message).toMatch(/already sent this message/);
    }
    await waitForPendingFlags();
    const reports = await autoReports(a.id);
    expect(reports).toHaveLength(1);
    expect(reports[0].reasons).toEqual(["auto: repeated_message"]);
    expect((await dm(a, (await createAuthedUser()).id, "hello there")).status).toBe(200);
  });

  it("does not count repeats to one person, or people who wrote back", async () => {
    const a = await old();
    const same = await createAuthedUser();
    for (let i = 0; i < 7; i++) expect((await dm(a, same.id, PITCH)).status).toBe(200);
    for (let i = 0; i < 7; i++) {
      const s = await createAuthedUser();
      await storage.createMessage({ senderId: s.id, receiverId: a.id, content: "tell me" });
      expect((await dm(a, s.id, PITCH)).status).toBe(200);
    }
    for (let i = 0; i < 4; i++) expect((await dm(a, (await createAuthedUser()).id, PITCH)).status).toBe(200);
    expect((await dm(a, (await createAuthedUser()).id, PITCH)).status).toBe(429);
  });

  it("a refused person stays refused when the sender tries again", async () => {
    vi.stubEnv("REPEAT_MESSAGE_MAX_PEOPLE", "1");
    const a = await old();
    expect((await dm(a, (await createAuthedUser()).id, PITCH)).status).toBe(200);
    const s = await createAuthedUser();
    for (let i = 0; i < 2; i++) expect((await dm(a, s.id, PITCH)).status).toBe(429);
  });
});

describe("links while new", () => {
  const LINK_MESSAGE = "Links are available after your first day.";

  it("refuses a link in a first message to a stranger", async () => {
    const a = await createAuthedUser();
    const s = await createAuthedUser();
    const res = await dm(a, s.id, "check https://spam.example.com");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(LINK_MESSAGE);
  });

  // Founder decision 2026-12-22: no links from a new account in ANY message for
  // its first 24 hours. Only checking the first message to a stranger let a
  // day-old account say "hi" and then send an off-platform link — the grooming
  // pattern the Child Safety Policy names.
  it("refuses a link after a harmless first message", async () => {
    const a = await createAuthedUser();
    const s = await createAuthedUser();
    expect((await dm(a, s.id, "hi")).status).toBe(200);
    const res = await dm(a, s.id, "add me here: wa.me/8801700000000");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(LINK_MESSAGE);
  });

  it("refuses a link even in a conversation the other person started", async () => {
    const a = await createAuthedUser();
    const s = await createAuthedUser();
    await storage.createMessage({ senderId: s.id, receiverId: a.id, content: "send me the link" });
    const res = await dm(a, s.id, "here: example.com");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(LINK_MESSAGE);
  });

  it("still allows a plain reply in that conversation", async () => {
    const a = await createAuthedUser();
    const s = await createAuthedUser();
    await storage.createMessage({ senderId: s.id, receiverId: a.id, content: "hello" });
    expect((await dm(a, s.id, "hi, nice to meet you")).status).toBe(200);
  });

  it("refuses links in posts and comments", async () => {
    const a = await createAuthedUser();
    const p = await post(a, "free stuff at example.com");
    expect(p.status).toBe(400);
    expect(p.body.message).toBe(LINK_MESSAGE);

    const author = await createAuthedUser();
    const existing = await storage.createPost({ userId: author.id, content: "a post" } as any);
    const c = await request(app).post(`/api/posts/${existing.id}/comments`)
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await storage.generateCsrfToken(a.id, a.sessionToken))
      .send({ content: "see www.example.org" });
    expect(c.status).toBe(400);
  });

  it("refuses a link in the bio, on both profile routes", async () => {
    const a = await createAuthedUser();
    const patch = await request(app).patch("/api/users/me")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await storage.generateCsrfToken(a.id, a.sessionToken))
      .send({ bio: "dm me on t.me/someone" });
    expect(patch.status).toBe(400);
    const put = await request(app).put("/api/users/profile")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await storage.generateCsrfToken(a.id, a.sessionToken))
      .send({ bio: "dm me on t.me/someone" });
    expect(put.status).toBe(400);
  });

  it("refuses a link in the bio at sign-up", async () => {
    const res = await request(app).post("/api/users/anonymous")
      .send({ username: "linky_bio", interests: ["Music"], ageAttested: true, bio: "visit example.com" });
    expect(res.status).toBe(400);
  });

  it("allows links once the account is older than a day", async () => {
    const a = await createAuthedUser();
    await makeOld(a);
    expect((await post(a, "my site example.com")).status).toBe(200);
  });
});

describe("post cap while new", () => {
  it("allows 3 posts in 15 minutes and refuses the 4th", async () => {
    const a = await createAuthedUser();
    for (let i = 0; i < 3; i++) expect((await post(a, `post ${i}`)).status).toBe(200);
    const refusal = await post(a, "post 4");
    expect(refusal.status).toBe(429);
    expect(refusal.body.code).toBe("NEW_POST_LIMIT");
    expect(refusal.body.message).toMatch(/3 times every 15 minutes/);
    expect(+refusal.headers["retry-after"]).toBeGreaterThan(0);
  });

  it("keeps the normal cap for older accounts", async () => {
    const a = await createAuthedUser();
    await makeOld(a);
    for (let i = 0; i < 4; i++) expect((await post(a, `post ${i}`)).status).toBe(200);
  });
});
