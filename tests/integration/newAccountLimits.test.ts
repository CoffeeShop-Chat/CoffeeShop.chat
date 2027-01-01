/**
 * Limits on accounts younger than NEW_ACCOUNT_HOURS (default 24): a cap on new
 * conversation partners a day, no links, and a lower post cap. (Pre-launch
 * audit 2026-12-16, open sign-up.) Also the looser contact cap for older
 * accounts, the limit on sending many people the same message, and the two
 * link rules for every account (founder, 2027-01-01): a confirmed email, and in
 * a chat five minutes since both people first wrote.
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
import { clearDangerousSites, useDangerousSites } from "../../server/dangerousSites";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { friendships, messages, reportEvidence, userReports, users } from "@shared/schema";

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

/** An account with a confirmed email. */
async function registered() {
  const u = await createAuthedUser();
  await db.update(users).set({ isRegistered: true }).where(eq(users.id, u.id));
  return u;
}

async function wrote(from: TestUser, to: TestUser, minutesAgo: number) {
  const m = await storage.createMessage({ senderId: from.id, receiverId: to.id, content: "hi" });
  await db.update(messages).set({ createdAt: new Date(Date.now() - minutesAgo * 60_000) }).where(eq(messages.id, m.id));
}

async function chatting(a: TestUser, b: TestUser, minutes: number) {
  await wrote(a, b, minutes);
  await wrote(b, a, minutes);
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

  const AD = "Free coffee today! Claim your coupon now!";
  const evidence = async (userId: string) => {
    await waitForPendingFlags();
    const reports = await autoReports(userId);
    return Promise.all(reports.map(async r => ({
      reasons: r.reasons, texts: await db.select().from(reportEvidence).where(eq(reportEvidence.reportId, r.id)),
    })));
  };

  it("delivers a short ad to everyone, and tells moderators once from the 6th person on", async () => {
    await initializeSupportbot();
    const a = await createAuthedUser(); // a first-day account: 10 new people a day
    for (let i = 0; i < 5; i++) expect((await dm(a, (await createAuthedUser()).id, AD)).status).toBe(200);
    expect(await evidence(a.id)).toEqual([]);
    const sixth = await dm(a, (await createAuthedUser()).id, `${AD} 🎉`);
    expect(sixth.status).toBe(200);
    for (let i = 0; i < 2; i++) expect((await dm(a, (await createAuthedUser()).id, AD)).status).toBe(200);
    const [report, ...more] = await evidence(a.id);
    expect(more).toEqual([]);
    expect(report.reasons).toEqual(["auto: repeated_message"]);
    // The copy moderators see is the delivered message itself.
    expect(report.texts.map(t => t.messageId)).toEqual([sixth.body.id]);
  });

  it("does not count a short text repeated to one person, to friends or to people who wrote back, nor a greeting", async () => {
    await initializeSupportbot();
    const a = await old();
    const same = await createAuthedUser();
    for (let i = 0; i < 7; i++) expect((await dm(a, same.id, AD)).status).toBe(200);
    for (let i = 0; i < 7; i++) {
      const s = await createAuthedUser();
      if (i % 2) await storage.createMessage({ senderId: s.id, receiverId: a.id, content: "tell me" });
      else await db.insert(friendships).values({ requesterId: s.id, addresseeId: a.id, status: "accepted" });
      expect((await dm(a, s.id, AD)).status).toBe(200);
      expect((await dm(a, (await createAuthedUser()).id, "Hi, how are you doing today?")).status).toBe(200);
    }
    expect(await evidence(a.id)).toEqual([]);
  });

  it("a refused person stays refused when the sender tries again", async () => {
    vi.stubEnv("REPEAT_MESSAGE_MAX_PEOPLE", "1");
    const a = await old();
    expect((await dm(a, (await createAuthedUser()).id, PITCH)).status).toBe(200);
    const s = await createAuthedUser();
    for (let i = 0; i < 2; i++) expect((await dm(a, s.id, PITCH)).status).toBe(429);
  });
});

describe("links need a confirmed email", () => {
  const EMAIL_MESSAGE = "Only accounts with a confirmed email can share links. Add yours in your profile.";

  it("refuses an old account without one, everywhere a link can go", async () => {
    const a = await createAuthedUser();
    await makeOld(a);
    const s = await createAuthedUser();
    await chatting(a, s, 60);
    const author = await createAuthedUser();
    const existing = await storage.createPost({ userId: author.id, content: "a post" } as any);
    const send = async (method: "post" | "patch" | "put", url: string, body: object) => request(app)[method](url)
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await storage.generateCsrfToken(a.id, a.sessionToken)).send(body);

    for (const res of [
      await dm(a, s.id, "see example.com"),
      await post(a, "see example.com"),
      await send("post", `/api/posts/${existing.id}/comments`, { content: "see example.com" }),
      await send("patch", "/api/users/me", { bio: "see example.com" }),
      await send("put", "/api/users/profile", { bio: "see example.com" }),
    ]) {
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(EMAIL_MESSAGE);
    }
    expect((await dm(a, s.id, "no link here")).status).toBe(200);
  });

  it("an email that is added but not confirmed does not count; confirming it does", async () => {
    const a = await createAuthedUser();
    await makeOld(a);
    await storage.createUserCredential({ userId: a.id, email: `${a.username}@example.org`, emailVerified: false } as any);
    expect((await post(a, "my site example.com")).status).toBe(400);
    await storage.verifyUserEmail(a.id);
    expect((await post(a, "my site example.com")).status).toBe(200);
  });

  it("lets someone save a profile whose bio already held a link, unchanged", async () => {
    const a = await createAuthedUser();
    await makeOld(a);
    await storage.updateUser(a.id, { bio: "my site example.com" });
    const save = async (bio: string) => request(app).patch("/api/users/me")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await storage.generateCsrfToken(a.id, a.sessionToken)).send({ bio });
    expect((await save("my site example.com")).status).toBe(200);
    expect((await save("my other site example.org")).status).toBe(400);
  });
});

describe("links in a chat need five minutes and ten replies", () => {
  const CHAT_MESSAGE = "You can send links here after 5 minutes of chatting and 10 replies from the other person.";
  const sender = async () => { const a = await registered(); await makeOld(a); return a; };

  it("refuses one to someone who has not written back, however long ago the first message was", async () => {
    const a = await sender();
    const s = await createAuthedUser();
    await wrote(a, s, 600);
    const res = await dm(a, s.id, "see example.com");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(CHAT_MESSAGE);
  });

  it("counts from when the second of the two first wrote", async () => {
    const a = await sender();
    const s = await createAuthedUser();
    await wrote(a, s, 600);
    for (let i = 0; i < 12; i++) await wrote(s, a, 4);
    expect((await dm(a, s.id, "see example.com")).body.message).toBe(CHAT_MESSAGE);

    const t = await createAuthedUser();
    await wrote(a, t, 600);
    await wrote(t, a, 6);
    for (let i = 0; i < 9; i++) await wrote(t, a, 1); // later messages do not start the time again
    expect((await dm(a, t.id, "see example.com")).status).toBe(200);
  });

  it("needs ten messages from the other person, not from the sender", async () => {
    const a = await sender();
    const s = await createAuthedUser();
    for (let i = 0; i < 20; i++) await wrote(a, s, 60);
    for (let i = 0; i < 9; i++) await wrote(s, a, 60);
    const ninth = await dm(a, s.id, "see example.com");
    expect(ninth.status).toBe(400);
    expect(ninth.body.message).toBe(CHAT_MESSAGE);
    await wrote(s, a, 1);
    expect((await dm(a, s.id, "see example.com")).status).toBe(200);
  });

  it("holds for friends too, and says nothing about a message without a link", async () => {
    const a = await sender();
    const s = await createAuthedUser();
    await db.insert(friendships).values({ requesterId: s.id, addresseeId: a.id, status: "accepted" });
    expect((await dm(a, s.id, "see example.com")).status).toBe(400);
    expect((await dm(a, s.id, "hello")).status).toBe(200);
  });

  it("a refused link uses up no new conversation", async () => {
    vi.stubEnv("MAX_NEW_CONTACTS_PER_DAY", "1");
    const a = await sender();
    for (let i = 0; i < 3; i++) expect((await dm(a, (await createAuthedUser()).id, "see example.com")).status).toBe(400);
    expect((await dm(a, (await createAuthedUser()).id, "hello")).status).toBe(200);
  });
});

describe("links to known dangerous sites", () => {
  const DANGER_MESSAGE = "That link goes to a site reported as dangerous, so it can't be shared here.";
  const filler = Array.from({ length: 10_000 }, (_, i) => `filler${i}.example.net`);
  afterEach(() => clearDangerousSites());

  it("are refused everywhere, whoever sends them, even when written so it does not count as a link", async () => {
    await useDangerousSites([...filler, "evil.com", "scam.today"].join("\n"));
    const a = await registered();
    await makeOld(a);
    const s = await createAuthedUser();
    for (let i = 0; i < 12; i++) await chatting(a, s, 60);
    for (const text of ["look https://login.evil.com/x", "look scam.today"]) {
      for (const res of [await dm(a, s.id, text), await post(a, text)]) {
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(DANGER_MESSAGE);
      }
    }
    expect((await dm(a, s.id, "look https://example.com")).status).toBe(200);
  });
});

describe("links while new, with a confirmed email", () => {
  const LINK_MESSAGE = "Links are available after your first day.";

  it("refuses a link in a first message to a stranger", async () => {
    const a = await registered();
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
    const a = await registered();
    const s = await createAuthedUser();
    expect((await dm(a, s.id, "hi")).status).toBe(200);
    const res = await dm(a, s.id, "add me here: wa.me/8801700000000");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(LINK_MESSAGE);
  });

  it("refuses a link even in a conversation the other person started", async () => {
    const a = await registered();
    const s = await createAuthedUser();
    await storage.createMessage({ senderId: s.id, receiverId: a.id, content: "send me the link" });
    const res = await dm(a, s.id, "here: example.com");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(LINK_MESSAGE);
  });

  it("still allows a plain reply in that conversation", async () => {
    const a = await registered();
    const s = await createAuthedUser();
    await storage.createMessage({ senderId: s.id, receiverId: a.id, content: "hello" });
    expect((await dm(a, s.id, "hi, nice to meet you")).status).toBe(200);
  });

  it("refuses links in posts and comments", async () => {
    const a = await registered();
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
    const a = await registered();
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

  it("allows links in posts once the account is older than a day", async () => {
    const a = await registered();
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
