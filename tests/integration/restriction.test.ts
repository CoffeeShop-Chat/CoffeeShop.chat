import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function sendDm(sender: any, receiverId: string, content = "hello") {
  const csrf = await storage.generateCsrfToken(sender.id, sender.sessionToken);
  return request(app)
    .post("/api/messages")
    .set("Cookie", cookie(sender))
    .set("X-CSRF-Token", csrf)
    .send({ receiverId, content });
}

async function restrict(userId: string) {
  await storage.createModerationAction({
    userId, action: "restrict", reason: "test", source: "admin",
    expiresAt: new Date(Date.now() + 72 * 3600 * 1000), createdBy: null, reportId: null,
  });
}

describe("DM restriction", () => {
  it("blocks a restricted user from DMing a stranger (neutral 403)", async () => {
    const restricted = await createAuthedUser();
    const stranger = await createAuthedUser();
    await restrict(restricted.id);
    const res = await sendDm(restricted, stranger.id);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe("Unable to send message to this user");
  });

  it("allows a restricted user to reply to someone who messaged them first", async () => {
    const restricted = await createAuthedUser();
    const contact = await createAuthedUser();
    await storage.createMessage({ senderId: contact.id, receiverId: restricted.id, content: "hi there" });
    await restrict(restricted.id);
    const res = await sendDm(restricted, contact.id);
    expect(res.status).toBe(200);
  });

  it("expired restriction does not block", async () => {
    const u = await createAuthedUser();
    const stranger = await createAuthedUser();
    await storage.createModerationAction({
      userId: u.id, action: "restrict", reason: "old", source: "admin",
      expiresAt: new Date(Date.now() - 1000), createdBy: null, reportId: null,
    });
    const res = await sendDm(u, stranger.id);
    expect(res.status).toBe(200);
  });

  it("unrestricted users are unaffected", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const res = await sendDm(a, b.id);
    expect(res.status).toBe(200);
  });
});
