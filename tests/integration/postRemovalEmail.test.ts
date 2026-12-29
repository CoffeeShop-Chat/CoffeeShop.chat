import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";

// The mail provider is replaced; everything else is the real app.
const sendPlainEmail = vi.fn<(to: string, subject: string, text: string) => Promise<boolean>>(async () => true);
vi.mock("../../server/emailService", async (original) => ({
  ...(await original<typeof import("../../server/emailService")>()),
  isEmailConfigured: () => true,
  sendPlainEmail: (to: string, subject: string, text: string) => sendPlainEmail(to, subject, text),
}));

import { userCredentials } from "@shared/schema";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser, type TestUser } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";

// When a moderator removes a post, a registered author (verified email) is
// told by email, and nobody else is (founder decision 2026-12-27).

let app: Express, author: TestUser, reporter: TestUser, headers: Record<string, string>;
const SECRET_TEXT = "words of the removed post";

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  sendPlainEmail.mockClear();
  await initializeSupportbot();
  const admin = await seedAdminSession();
  headers = { Cookie: admin.adminCookie, "X-CSRF-Token": await storage.generateCsrfToken(admin.admin.userId) };
  [author, reporter] = await Promise.all([createAuthedUser(), createAuthedUser()]);
});

const linkEmail = (emailVerified: boolean) =>
  db.insert(userCredentials).values({ userId: author.id, email: "author@example.com", emailVerified });
const newPost = () => storage.createPost({ userId: author.id, content: SECRET_TEXT } as any);
const removeByReport = async () => {
  const post = await newPost();
  const report = await storage.reportPost(reporter.id, post.id, ["Spam or unwanted advertising"]);
  await request(app).patch(`/api/admin/post-reports/${report.id}/action`).set(headers).send({ action: "delete_post" }).expect(200);
  return post;
};
// The notice is sent after the reply, without being awaited.
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

describe("post removal email", () => {
  it("a report decision that deletes the post emails a registered author, without the post's words", async () => {
    await linkEmail(true);
    await removeByReport();
    await vi.waitFor(() => expect(sendPlainEmail).toHaveBeenCalledTimes(1));
    const [to, subject, text] = sendPlainEmail.mock.calls[0];
    expect(to).toBe("author@example.com");
    expect(subject).toMatch(/^A post of yours was removed on /);
    expect(text).toContain("It was reported for: Spam or unwanted advertising.");
    expect(text).not.toContain(SECRET_TEXT);
    expect(text).not.toContain(author.username);
    expect(text).not.toContain(reporter.username);
  });

  it("deleting a post from the admin Posts tab emails a registered author too", async () => {
    await linkEmail(true);
    const post = await newPost();
    await request(app).delete(`/api/admin/posts/${post.id}`).set(headers).expect(200);
    await vi.waitFor(() => expect(sendPlainEmail).toHaveBeenCalledTimes(1));
    expect(sendPlainEmail.mock.calls[0][2]).toContain("It did not follow the community rules");
  });

  it("an anonymous author gets no email and no in-app notice", async () => {
    await removeByReport();
    await settle();
    expect(sendPlainEmail).not.toHaveBeenCalled();
    const supportBot = await storage.getBotUser("supportbot");
    const messages = await storage.getConversation(supportBot!.id, author.id);
    expect(messages.length).toBe(0);
  });

  it("an author whose email is not verified gets no email", async () => {
    await linkEmail(false);
    await removeByReport();
    await settle();
    expect(sendPlainEmail).not.toHaveBeenCalled();
  });

  it("dismissing a report, or an author deleting their own post, emails nobody", async () => {
    await linkEmail(true);
    const post = await newPost();
    const report = await storage.reportPost(reporter.id, post.id, ["Spam or unwanted advertising"]);
    await request(app).patch(`/api/admin/post-reports/${report.id}/action`).set(headers).send({ action: "dismiss" }).expect(200);
    await storage.deletePost(post.id, author.id);
    await settle();
    expect(sendPlainEmail).not.toHaveBeenCalled();
  });

  it("a mail fault does not fail the moderator's action", async () => {
    await linkEmail(true);
    sendPlainEmail.mockRejectedValueOnce(new Error("provider down"));
    const post = await removeByReport();
    expect(await storage.getPostById(post.id)).toBeNull();
  });
});
