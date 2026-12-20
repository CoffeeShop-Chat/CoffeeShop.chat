import { describe, it, expect, beforeEach } from "vitest";
import { storage } from "../../server/storage";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";

// Postgres returns COUNT(*) as text; the API sent { count: "2" } (found by a
// local multi-user test, 2026-12-16). A client adding to it would get "21".
beforeEach(async () => { await resetDb(); });

describe("unread counts are numbers", () => {
  it("total unread count", async () => {
    const me = await createAuthedUser();
    const other = await createAuthedUser();
    await storage.createMessage({ senderId: other.id, receiverId: me.id, content: "one" });
    await storage.createMessage({ senderId: other.id, receiverId: me.id, content: "two" });
    expect(await storage.getUnreadMessageCount(me.id)).toBe(2);
  });

  it("per-conversation unread count", async () => {
    const me = await createAuthedUser();
    const other = await createAuthedUser();
    await storage.createMessage({ senderId: other.id, receiverId: me.id, content: "hi" });
    const [conversation] = await storage.getConversations(me.id);
    expect(conversation.unreadCount).toBe(1);
  });

  it("zero when nothing is unread", async () => {
    const me = await createAuthedUser();
    expect(await storage.getUnreadMessageCount(me.id)).toBe(0);
  });
});
