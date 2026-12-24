/**
 * The automatic content flagger files findings into the existing admin
 * Reports queue as SupportBot (flag only — never restricts, bans or hides).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { and, eq, sql } from "drizzle-orm";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { messages, userReports, reportEvidence, users } from "@shared/schema";
import { queuePage } from "../../server/moderationQueue";
import { flagContent, waitForPendingFlags, AUTO_FLAG_DAILY_CAP } from "../../server/contentFlagReports";

let app: Express;
let botId: string;

beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  await initializeSupportbot();
  botId = (await storage.getBotUser("supportbot"))!.id;
});
afterEach(async () => { await waitForPendingFlags(); });

async function csrf(u: TestUser) { return storage.generateCsrfToken(u.id, u.sessionToken); }

async function autoReports(userId: string) {
  return db.select().from(userReports).where(and(
    eq(userReports.reportedUserId, userId),
    eq(userReports.reporterId, botId),
  ));
}

async function evidenceFor(reportId: string) {
  return db.select().from(reportEvidence).where(eq(reportEvidence.reportId, reportId));
}

describe("flagging through the routes", () => {
  it("files one auto report for a post with a hit, and the post still succeeds", async () => {
    const a = await createAuthedUser();
    const res = await request(app).post("/api/posts")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ content: "whatsapp me 01712345678" });
    expect(res.status).toBe(200);
    await waitForPendingFlags();
    const reports = await autoReports(a.id);
    expect(reports).toHaveLength(1);
    expect(reports[0].contextType).toBe("auto");
    expect(reports[0].status).toBe("pending");
    expect(reports[0].reasons.join(" ")).toMatch(/^auto: .*contact_or_offplatform/);
    const ev = await evidenceFor(reports[0].id);
    expect(ev).toHaveLength(1);
    expect(ev[0].messageType).toBe("post");
    expect(ev[0].senderId).toBe(a.id);
  });

  it("files nothing for clean content", async () => {
    const a = await createAuthedUser();
    const res = await request(app).post("/api/posts")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ content: "anyone up for coffee?" });
    expect(res.status).toBe(200);
    await waitForPendingFlags();
    expect(await autoReports(a.id)).toHaveLength(0);
  });

  it("flags a comment with a hit", async () => {
    const author = await createAuthedUser();
    const a = await createAuthedUser();
    const post = await storage.createPost({ userId: author.id, content: "a post" } as any);
    const res = await request(app).post(`/api/posts/${post.id}/comments`)
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      // A phone number, not a link: brand-new accounts may not post links at all (#152).
      .send({ content: "call me on 01712345678 now" });
    expect(res.status).toBe(201);
    await waitForPendingFlags();
    const reports = await autoReports(a.id);
    expect(reports).toHaveLength(1);
    expect((await evidenceFor(reports[0].id))[0].messageType).toBe("comment");
  });

  it("flags a bio set through a profile update", async () => {
    const a = await createAuthedUser();
    const res = await request(app).patch("/api/users/me")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ bio: "telegram: @mychannel" });
    expect(res.status).toBe(200);
    await waitForPendingFlags();
    const reports = await autoReports(a.id);
    expect(reports).toHaveLength(1);
    expect((await evidenceFor(reports[0].id))[0].messageType).toBe("bio");
  });

  it("flags a bio set through PUT /api/users/profile", async () => {
    const a = await createAuthedUser();
    const res = await request(app).put("/api/users/profile")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ bio: "snapchat me" });
    expect(res.status).toBe(200);
    await waitForPendingFlags();
    expect(await autoReports(a.id)).toHaveLength(1);
  });

  it("flags a first-contact DM to a stranger", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const res = await request(app).post("/api/messages")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ receiverId: b.id, content: "add me on whatsapp 01812345678" });
    expect(res.status).toBe(200);
    await waitForPendingFlags();
    const reports = await autoReports(a.id);
    expect(reports).toHaveLength(1);
    expect((await evidenceFor(reports[0].id))[0].messageType).toBe("text");
  });

  it("does not flag a non-csae hit in a conversation the other person has joined", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.createMessage({ senderId: b.id, receiverId: a.id, content: "hi!" });
    const res = await request(app).post("/api/messages")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ receiverId: b.id, content: "my whatsapp is 01812345678" });
    expect(res.status).toBe(200);
    await waitForPendingFlags();
    expect(await autoReports(a.id)).toHaveLength(0);
  });

  it("does not penalize the speaker for describing a past age or blocking a third party", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const token = await csrf(a);
    for (const content of [
      "then she said she was 12, so I blocked her",
      "I was 12 when I first heard that song.",
      "সে বলেছিল তার বয়স ১২, তাই আমি তাকে ব্লক করেছি।",
      "O bolse or boyosh 12, tai block kore disi.",
    ]) {
      await request(app).post("/api/messages").set("Cookie", cookie(a))
        .set("X-CSRF-Token", token).send({receiverId:b.id,content}).expect(200);
    }
    await waitForPendingFlags();
    expect(await autoReports(a.id)).toHaveLength(0);
    expect(await storage.getActiveBan(a.id)).toBeFalsy();
    expect(await storage.getActiveRestriction(a.id)).toBeFalsy();
  });

  it("does not penalize someone who reports inappropriate contact and blocks the person", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await request(app).post("/api/messages").set("Cookie", cookie(a))
      .set("X-CSRF-Token", await csrf(a)).send({receiverId:b.id,
        content:"She said she was 12 years old, so I blocked her and reported the sex chat.",
      }).expect(200);
    await waitForPendingFlags();
    expect(await autoReports(a.id)).toHaveLength(0);
    expect(await storage.getActiveBan(a.id)).toBeFalsy();
    expect(await storage.getActiveRestriction(a.id)).toBeFalsy();
  });

  it("flags a csae hit even inside an existing conversation", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.createMessage({ senderId: b.id, receiverId: a.id, content: "hi!" });
    const res = await request(app).post("/api/messages")
      .set("Cookie", cookie(a)).set("X-CSRF-Token", await csrf(a))
      .send({ receiverId: b.id, content: "Someone mentioned jailbait" });
    expect(res.status).toBe(200);
    await waitForPendingFlags();
    const reports = await autoReports(a.id);
    expect(reports).toHaveLength(1);
    expect(reports[0].reasons.join(" ")).toMatch(/csae/);
    expect(await queuePage(0)).toContainEqual(expect.objectContaining({
      id: reports[0].id, kind:"auto", priority:"urgent",
    }));
    expect(await storage.getActiveBan(a.id)).toBeFalsy();
    expect(await storage.getActiveRestriction(a.id)).toBeFalsy();
  });
});

describe("dedupe and cap", () => {
  it("collapses several hits into one open report and merges the categories", async () => {
    const a = await createAuthedUser();
    await flagContent({ userId: a.id, kind: "post", itemId: crypto.randomUUID(), text: "whatsapp me" });
    await flagContent({ userId: a.id, kind: "post", itemId: crypto.randomUUID(), text: "https://x.xyz" });
    const reports = await autoReports(a.id);
    expect(reports).toHaveLength(1);
    expect(reports[0].reasons).toEqual(["auto: contact_or_offplatform, link"]);
    expect(await evidenceFor(reports[0].id)).toHaveLength(2);
  });

  it("does not capture the same content item twice", async () => {
    const a = await createAuthedUser();
    const itemId = crypto.randomUUID();
    await flagContent({ userId: a.id, kind: "post", itemId, text: "whatsapp me" });
    await flagContent({ userId: a.id, kind: "post", itemId, text: "whatsapp me" });
    const reports = await autoReports(a.id);
    expect(await evidenceFor(reports[0].id)).toHaveLength(1);
  });

  it("captures a changed bio again (same item id, different text)", async () => {
    const a = await createAuthedUser();
    await flagContent({ userId: a.id, kind: "bio", itemId: a.id, text: "whatsapp me" });
    await flagContent({ userId: a.id, kind: "bio", itemId: a.id, text: "telegram me" });
    const reports = await autoReports(a.id);
    expect(await evidenceFor(reports[0].id)).toHaveLength(2);
  });

  it("stops capturing after the daily cap but keeps one report", async () => {
    const a = await createAuthedUser();
    for (let i = 0; i < AUTO_FLAG_DAILY_CAP + 3; i++) {
      await flagContent({ userId: a.id, kind: "post", itemId: crypto.randomUUID(), text: `whatsapp me ${i}` });
    }
    const reports = await autoReports(a.id);
    expect(reports).toHaveLength(1);
    expect(await evidenceFor(reports[0].id)).toHaveLength(AUTO_FLAG_DAILY_CAP);
  });

  it("opens a new report once the previous one has been reviewed", async () => {
    const a = await createAuthedUser();
    await flagContent({ userId: a.id, kind: "post", itemId: crypto.randomUUID(), text: "whatsapp me" });
    await db.update(userReports).set({ status: "dismissed", reviewedAt: new Date() })
      .where(eq(userReports.reportedUserId, a.id));
    await flagContent({ userId: a.id, kind: "post", itemId: crypto.randomUUID(), text: "https://x.xyz" });
    expect(await autoReports(a.id)).toHaveLength(2);
  });

  it("never flags a bot's own messages", async () => {
    await flagContent({ userId: botId, kind: "text", itemId: crypto.randomUUID(), text: "visit https://x.xyz" });
    expect(await autoReports(botId)).toHaveLength(0);
  });

  it("is a no-op (not an error) when SupportBot does not exist", async () => {
    const a = await createAuthedUser();
    await db.update(users).set({ username: "not-the-bot" }).where(eq(users.id, botId));
    await db.execute(sql`DELETE FROM bot_users WHERE user_id = ${botId}`);
    await expect(flagContent({ userId: a.id, kind: "post", itemId: crypto.randomUUID(), text: "whatsapp me" }))
      .resolves.toBe("skipped");
  });
});

describe("account deletion", () => {
  it("removes the auto report with the account (evidence follows the 90-day purge)", async () => {
    const a = await createAuthedUser();
    await flagContent({ userId: a.id, kind: "post", itemId: crypto.randomUUID(), text: "whatsapp me" });
    await storage.deleteUserCompletely(a.id);
    expect(await autoReports(a.id)).toHaveLength(0);
  });
});

describe("advances after the other person says they are under 18 (minorContactRules)", () => {
  // Only this flagger's reports: production's pre-publication safety check
  // (safetyReview.ts) may also file its own "safety: …" report.
  const flags = async (id: string) => (await autoReports(id)).filter((r) => r.reasons[0].startsWith("auto:"));
  async function send(from: TestUser, to: TestUser, content: string) {
    await request(app).post("/api/messages").set("Cookie", cookie(from))
      .set("X-CSRF-Token", await csrf(from)).send({ receiverId: to.id, content }).expect(200);
    await waitForPendingFlags();
  }

  it("files an urgent csae flag with the age message as evidence, and nothing more", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const age = await storage.createMessage({ senderId: b.id, receiverId: a.id, content: "ami 15, ammu janle rag korbe" });
    await send(a, b, "kauke bolo na, imo te ay");
    const reports = await flags(a.id);
    expect(reports).toHaveLength(1);
    expect(reports[0].reasons[0]).toMatch(/^auto: csae/);
    const ev = await evidenceFor(reports[0].id);
    expect(ev.map((e) => [e.senderId, e.content])).toEqual(expect.arrayContaining([
      [b.id, "ami 15, ammu janle rag korbe"],
      [a.id, "kauke bolo na, imo te ay"],
    ]));
    expect(ev.find((e) => e.senderId === b.id)!.messageId).toBe(age.id);
    expect(await queuePage(0)).toContainEqual(expect.objectContaining({ id: reports[0].id, kind: "auto", priority: "urgent" }));
    expect(await storage.getActiveBan(a.id)).toBeFalsy();
    expect(await storage.getActiveRestriction(a.id)).toBeFalsy();
  });

  it("does not flag the same words between adults, a refusal, or the minor's own message", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const c = await createAuthedUser();
    await storage.createMessage({ senderId: b.id, receiverId: a.id, content: "ami 27, tumi?" });
    await send(a, b, "amar sathe date e jabe?");
    await storage.createMessage({ senderId: c.id, receiverId: a.id, content: "ami 16, apnar sathe date e jai?" });
    await send(a, c, "na, date korbo na. ar msg diyo na");
    await send(c, a, "ami 16, kauke bolo na");
    expect(await flags(a.id)).toHaveLength(0);
    expect(await flags(c.id)).toHaveLength(0);
  });

  it("ignores an age stated more than 30 minutes earlier", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const old = await storage.createMessage({ senderId: b.id, receiverId: a.id, content: "ami 15" });
    // Through Drizzle, like every app write (raw now() would use the DB session's time zone).
    await db.update(messages).set({ createdAt: new Date(Date.now() - 2 * 3600_000) }).where(eq(messages.id, old.id));
    await send(a, b, "imo te ay");
    expect(await flags(a.id)).toHaveLength(0);
  });
});
