/**
 * The conversation list and a single conversation (load-test follow-up,
 * 2026-12-16): one inbox statement returns the latest message and unread
 * count per partner. A single conversation returns at most the latest 500.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { sql } from "drizzle-orm";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { botUsers, messages, triviaGameSessions } from "@shared/schema";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage, CONVERSATION_HISTORY_LIMIT } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

const base = Date.parse("2026-12-01T10:00:00Z");
async function msg(senderId: string, receiverId: string, minute: number, extra: Partial<typeof messages.$inferInsert> = {}) {
  await db.insert(messages).values({
    senderId, receiverId, content: `m${minute}`,
    createdAt: new Date(base + minute * 60_000), isRead: false, ...extra,
  });
}

it("checks the current bot, active game and 24-hour welcome window per recipient", async () => {
  const bot = await createAuthedUser();
  const a = await createAuthedUser();
  const b = await createAuthedUser();
  expect(await storage.getWelcomeBot(a.id)).toBeUndefined();
  await db.insert(botUsers).values({ userId: bot.id, botType: "triviabot" });
  await msg(bot.id, a.id, 0, { createdAt: new Date(Date.now() - 25 * 3600_000) });
  expect((await storage.getWelcomeBot(a.id))?.id).toBe(bot.id);
  await msg(bot.id, a.id, 1, { createdAt: new Date() });
  expect(await storage.getWelcomeBot(a.id)).toBeUndefined();
  expect((await storage.getWelcomeBot(b.id))?.id).toBe(bot.id);
  await db.insert(triviaGameSessions).values({ userId: b.id });
  expect(await storage.getWelcomeBot(b.id)).toBeUndefined();
  await db.update(triviaGameSessions).set({ status: "completed" });
  expect((await storage.getWelcomeBot(b.id))?.id).toBe(bot.id);
  await db.update(botUsers).set({ isActive: false });
  expect(await storage.getWelcomeBot(b.id)).toBeUndefined();
});

describe("conversation list", () => {
  it("reads current inbox state separately for each viewer and breaks timestamp ties by id", async () => {
    const me = await createAuthedUser();
    const partner = await createAuthedUser();
    expect(await storage.getConversations(me.id)).toEqual([]);
    await msg(partner.id, me.id, 1, { id: "00000000-0000-4000-8000-000000000001" });
    await msg(me.id, partner.id, 1, { id: "00000000-0000-4000-8000-000000000002", isRead: null });
    await storage.addToFavorites(me.id, partner.id);
    const [mine, theirs] = await Promise.all([
      storage.getConversations(me.id), storage.getConversations(partner.id),
    ]);
    expect(mine).toMatchObject([{ unreadCount: 1, isFavorite: true, lastMessage: { senderId: me.id } }]);
    expect(theirs).toMatchObject([{ unreadCount: 0, isFavorite: false, lastMessage: { senderId: me.id } }]);
    await storage.ignoreUser(partner.id, me.id);
    expect(await storage.getConversations(me.id)).toEqual([]);
  });

  it("returns one entry per partner with that partner's latest message, newest first", async () => {
    const me = await createAuthedUser();
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await msg(a.id, me.id, 1);
    await msg(me.id, b.id, 2);
    await msg(me.id, a.id, 5);
    await msg(b.id, me.id, 3);

    const list = await storage.getConversations(me.id);
    expect(list.map(c => c.otherUser.id)).toEqual([a.id, b.id]);
    expect(list[0].lastMessage.content).toBe("m5");
    expect(list[1].lastMessage.content).toBe("m3");
  });

  it("returns the last message's time exactly, whatever the machine's time zone", async () => {
    const me = await createAuthedUser();
    const a = await createAuthedUser();
    await msg(a.id, me.id, 7);
    const [conv] = await storage.getConversations(me.id);
    const [stored] = await storage.getConversation(me.id, a.id);
    expect(conv.lastMessage.createdAt!.getTime()).toBe(base + 7 * 60_000);
    expect(conv.lastMessage.createdAt!.getTime()).toBe(stored.createdAt!.getTime());
  });

  it("preserves UTC millisecond rounding for messages created by PostgreSQL", async () => {
    const me = await createAuthedUser();
    const partner = await createAuthedUser();
    await db.insert(messages).values({
      senderId: partner.id, receiverId: me.id, content: "welcome",
      createdAt: sql`timestamp '2026-12-01 10:00:00.000750'`,
    });
    const [row] = await storage.getConversations(me.id);
    expect(row.lastMessage.createdAt?.getTime()).toBe(base + 1);
  });

  it("counts unread messages per partner, only those sent to me", async () => {
    const me = await createAuthedUser();
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await msg(a.id, me.id, 1);
    await msg(a.id, me.id, 2);
    await msg(a.id, me.id, 3, { isRead: true });
    await msg(me.id, a.id, 4); // mine: never counts
    await msg(b.id, me.id, 5, { isRead: true });

    const list = await storage.getConversations(me.id);
    const byId = Object.fromEntries(list.map(c => [c.otherUser.id, c.unreadCount]));
    expect(byId[a.id]).toBe(2);
    expect(byId[b.id]).toBe(0);
  });

  it("leaves out people on either side of an ignore, and brings the chat back when it is lifted", async () => {
    const me = await createAuthedUser();
    const ignoresMe = await createAuthedUser();
    const iIgnore = await createAuthedUser();
    await msg(ignoresMe.id, me.id, 1);
    await msg(iIgnore.id, me.id, 2);
    await storage.ignoreUser(ignoresMe.id, me.id);
    await storage.ignoreUser(me.id, iIgnore.id);

    const ids = async () => (await storage.getConversations(me.id)).map(c => c.otherUser.id);
    expect(await ids()).toEqual([]);
    // Nothing was deleted: the chat is back, with its messages, once the ignore is lifted.
    await storage.unignoreUser(me.id, iIgnore.id);
    const [back] = await storage.getConversations(me.id);
    expect(back).toMatchObject({ otherUser: { id: iIgnore.id }, lastMessage: { content: "m2" }, unreadCount: 1 });
    expect(await ids()).toEqual([iIgnore.id]);
  });

  it("marks favourites", async () => {
    const me = await createAuthedUser();
    const a = await createAuthedUser();
    await msg(a.id, me.id, 1);
    await storage.addToFavorites(me.id, a.id);
    const [conv] = await storage.getConversations(me.id);
    expect(conv.isFavorite).toBe(true);
  });

  it("never carries voice audio in the list", async () => {
    const me = await createAuthedUser();
    const a = await createAuthedUser();
    await msg(a.id, me.id, 1, { messageType: "audio", audioData: "A".repeat(5000), audioDuration: 3 });
    const [conv] = await storage.getConversations(me.id);
    expect(conv.lastMessage.messageType).toBe("audio");
    expect(conv.lastMessage.audioData).toBeNull();
  });

  it("serves the same shape over HTTP", async () => {
    const me = await createAuthedUser();
    const a = await createAuthedUser();
    await msg(a.id, me.id, 1);
    const res = await request(app).get("/api/conversations").set("Cookie", cookie(me));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].otherUser.id).toBe(a.id);
    expect(res.body[0].lastMessage.content).toBe("m1");
    expect(res.body[0].unreadCount).toBe(1);
  });
});

describe("single conversation", () => {
  it(`returns at most the latest ${CONVERSATION_HISTORY_LIMIT}, oldest first`, async () => {
    const me = await createAuthedUser();
    const a = await createAuthedUser();
    const rows = Array.from({ length: CONVERSATION_HISTORY_LIMIT + 10 }, (_, i) => ({
      senderId: i % 2 ? me.id : a.id, receiverId: i % 2 ? a.id : me.id,
      content: `m${i}`, createdAt: new Date(base + i * 1000), isRead: false,
    }));
    await db.insert(messages).values(rows);

    const history = await storage.getConversation(me.id, a.id);
    expect(history).toHaveLength(CONVERSATION_HISTORY_LIMIT);
    expect(history[0].content).toBe("m10");
    expect(history[history.length - 1].content).toBe(`m${CONVERSATION_HISTORY_LIMIT + 9}`);
  });

  // TriviaBot answers with two messages at once. Saved in one millisecond they
  // had no order, and a reloaded chat could show the second one first.
  it("keeps the order of messages saved in the same millisecond", async () => {
    const me = await createAuthedUser();
    const bot = await createAuthedUser();
    vi.useFakeTimers({ toFake: ["Date"], now: base });
    try {
      for (let i = 0; i < 8; i++) await storage.createMessage({ senderId: bot.id, receiverId: me.id, content: `m${i}` });
      // A clock set back by more than a moment is followed, not resisted.
      vi.setSystemTime(base - 3600_000);
      const early = await storage.createMessage({ senderId: bot.id, receiverId: me.id, content: "early" });
      expect(early.createdAt!.getTime()).toBe(base - 3600_000);
    } finally {
      vi.useRealTimers();
    }
    const texts = (await storage.getConversation(me.id, bot.id)).map(m => m.content);
    expect(texts).toEqual(["early", ...Array.from({ length: 8 }, (_, i) => `m${i}`)]);
  });

  it("POST /api/conversations still reports whether a conversation exists", async () => {
    const me = await createAuthedUser();
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await msg(a.id, me.id, 1);
    const csrf = await storage.generateCsrfToken(me.id, me.sessionToken);
    const withA = await request(app).post("/api/conversations")
      .set("Cookie", cookie(me)).set("X-CSRF-Token", csrf).send({ recipientId: a.id });
    const withB = await request(app).post("/api/conversations")
      .set("Cookie", cookie(me)).set("X-CSRF-Token", csrf).send({ recipientId: b.id });
    expect(withA.body).toEqual({ id: a.id, exists: true });
    expect(withB.body).toEqual({ id: b.id, exists: false });
  });
});
