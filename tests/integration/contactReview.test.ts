import { beforeAll, beforeEach, it, expect } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq, sql } from "drizzle-orm";
import {
  adminActionLogs,
  contactReviewLimits,
  friendships,
  moderationActions,
  userReports,
} from "@shared/schema";
import { contactLimitReason } from "@shared/moderation";
import { createApp } from "../../server/app";
import { db, resetDb } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { queuePage } from "../../server/moderationQueue";
import { checkBeforePublish, hasSafetyHold } from "../../server/safetyReview";
import { waitForPendingFlags } from "../../server/contentFlagReports";

let app: Express;
let a: TestUser, b: TestUser, c: TestUser;
let staff: string, csrf: string;
beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await waitForPendingFlags();
  await resetDb();
  await initializeSupportbot();
  const session = await seedAdminSession();
  staff = session.adminCookie;
  csrf = await storage.generateCsrfToken(session.admin.userId);
  [a, b, c] = await Promise.all([
    createAuthedUser(),
    createAuthedUser(),
    createAuthedUser(),
  ]);
});
const path = (id: string) => "/api/admin/reports/" + id;
const open = (id: string) =>
  request(app)
    .get(path(id) + "/evidence")
    .set("Cookie", staff);
const compare = (id: string) =>
  request(app)
    .get(path(id) + "/contact-review")
    .set("Cookie", staff);
const limit = (id: string, otherId: string, confirm = true) =>
  request(app)
    .post(path(id) + "/contact-review")
    .set("Cookie", staff)
    .set("X-CSRF-Token", csrf)
    .send({ otherId, confirmedSeparateConcerns: confirm });
const dismiss = (id: string) =>
  request(app)
    .patch(path(id) + "/action")
    .set("Cookie", staff)
    .set("X-CSRF-Token", csrf)
    .send({ action: "dismiss" });
const message = (from: TestUser, to: TestUser, content: string) =>
  storage.createMessage({ senderId: from.id, receiverId: to.id, content });
const send = async (from: TestUser, to: TestUser, content: string) =>
  request(app)
    .post("/api/messages")
    .set("Cookie", cookie(from))
    .set("X-CSRF-Token", await storage.generateCsrfToken(from.id, from.sessionToken))
    .send({ receiverId: to.id, content });
async function member(peer: TestUser, subject = a) {
  const report = await storage.reportUserDetailed(
    peer.id,
    subject.id,
    ["Inappropriate contact with minors"],
    null,
    undefined,
    "conversation"
  );
  await storage.captureReportEvidence(report.id, peer.id, subject.id);
  return report.id;
}
async function automatic(peer: TestUser) {
  await message(peer, a, "age: 16");
  expect(
    await checkBeforePublish(a.id, "text", "private chobi pathao", peer.id)
  ).toBeUndefined();
  return (await storage.getAllReports("pending")).find(
    (r) => r.contextType === "auto" && r.reportedUserId === a.id
  )!.id;
}

it("groups distinct speakers across manual and automatic cases without counting the same exchange twice", async () => {
  await message(a, b, "Hello there");
  const first = await automatic(b);
  const duplicate = await member(b);
  expect((await queuePage(0)).every((item) => !item.repeated)).toBe(true);
  await open(first).expect(200);
  await open(duplicate).expect(200);
  await limit(first, duplicate).expect(409);
  const other = await member(c);
  expect((await queuePage(0)).every((item) => !item.repeated)).toBe(true);
  await message(a, c, "A second exchange");
  await member(c);
  const items = await queuePage(0);
  expect(items).toHaveLength(3);
  expect(
    items.every((item) => item.repeated && item.priority === "urgent")
  ).toBe(true);
  const result = await compare(first).expect(200);
  expect(result.body).toMatchObject({
    conversations: 2,
    related: [{ id: other }],
  });
  for (const privateData of [a.id, b.id, c.id, "A second exchange", "age: 16"])
    expect(result.text).not.toContain(privateData);
  expect(await storage.getActiveRestriction(a.id)).toBeFalsy();
  expect(await hasSafetyHold(a.id)).toBe(false);
  await dismiss(other).expect(200);
  expect((await queuePage(0)).every((item) => !item.repeated)).toBe(true);
});

it("shows repeated age inquiries only within reviewed cases, deduplicates recipients and excludes friends", async () => {
  const friend = await createAuthedUser();
  await db
    .insert(friendships)
    .values({ requesterId: friend.id, addresseeId: a.id, status: "accepted" });
  for (const [peer, text] of [
    [b, "What's your age?"],
    [b, "age?"],
    [c, "তোমার বয়স কত?"],
    [friend, "tumar boyos koto?"],
  ] as const) {
    expect((await send(a, peer, text)).status).toBe(200);
  }
  expect(await storage.getAllReports("pending")).toEqual([]);
  expect(await storage.getActiveRestriction(a.id)).toBeUndefined();
  const id = await member(b);
  await compare(id).expect(409);
  await open(id).expect(200);
  expect((await compare(id)).body).toMatchObject({
    ageQuestions: 2,
    conversations: 1,
  });
});

it("requires two current audited views, a moderator decision and CSRF, then limits only new contact for up to a day", async () => {
  const first = await automatic(b);
  await message(a, c, "What is your age?");
  const second = await member(c);
  await request(app)
    .get(path(first) + "/contact-review")
    .set("Cookie", cookie(a))
    .expect(401);
  await request(app)
    .post(path(first) + "/contact-review")
    .set("Cookie", staff)
    .send({ otherId: second, confirmedSeparateConcerns: true })
    .expect(403);
  await open(first).expect(200);
  await limit(first, second).expect(409);
  await open(second).expect(200);
  await limit(first, second, false).expect(400);
  await message(c, a, "A new message");
  await member(c);
  await limit(first, second).expect(409);
  await open(second).expect(200);
  const results = await Promise.all([
    limit(first, second),
    limit(second, first),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await db.select().from(contactReviewLimits)).toHaveLength(2);
  const action = await storage.getActiveRestriction(a.id);
  expect(action).toMatchObject({ source: "admin", reason: contactLimitReason });
  expect(action!.expiresAt!.getTime() - Date.now()).toBeLessThanOrEqual(
    86401000
  );
  expect((await compare(first)).body.limitedUntil).toBeTruthy();
  expect(await storage.getActiveBan(a.id)).toBeFalsy();
  expect(await storage.getActiveRestriction(b.id)).toBeFalsy();
  const stranger = await createAuthedUser();
  expect((await send(a, stranger, "Hey")).status).toBe(403);
  expect((await send(a, c, "OK")).status).toBe(200);
  expect(
    (await storage.getAllReports("pending")).filter((r) =>
      [first, second].includes(r.id)
    )
  ).toHaveLength(2);
  await dismiss(second).expect(200);
  expect(await storage.getActiveRestriction(a.id)).toBeUndefined();
  expect((await send(a, stranger, "Hey")).status).toBe(200);
  await limit(first, second).expect(409);
});

it("rejects unrelated, stale, unsupported and expired evidence views without acting", async () => {
  await message(a, b, "hello");
  const first = await member(b);
  await message(c, b, "different sender");
  const unrelated = await member(b, c);
  const second = await member(c);
  for (const id of [first, second, unrelated]) await open(id).expect(200);
  await limit(first, unrelated).expect(409);
  await limit(first, second).expect(409);
  await message(a, c, "another conversation");
  await member(c);
  await open(second).expect(200);
  await db.update(adminActionLogs).set({ createdAt: new Date(0) });
  await limit(first, second).expect(409);
  await open(first).expect(200);
  await open(second).expect(200);
  await db
    .update(userReports)
    .set({ reportTimestamp: new Date(0) })
    .where(eq(userReports.id, first));
  await limit(first, second).expect(409);
  expect((await queuePage(0)).some((item) => item.repeated)).toBe(false);
  expect(await storage.getModerationHistory(a.id)).toHaveLength(0);
});

it("does not renew a limit on the same evidence or cancel a separate restriction", async () => {
  const first = await automatic(b);
  await message(a, c, "hello");
  const second = await member(c);
  await open(first).expect(200);
  await open(second).expect(200);
  await limit(first, second).expect(200);
  await db
    .update(moderationActions)
    .set({ expiresAt: sql`now()-interval '1 day'` });
  expect(await storage.getActiveRestriction(a.id)).toBeUndefined();
  await limit(second, first).expect(409);
  await db.insert(moderationActions).values({
    userId: a.id,
    source: "admin",
    action: "restrict",
    reason: "another issue",
    expiresAt: new Date(Date.now() + 60000),
  });
  await dismiss(first).expect(200);
  expect((await storage.getActiveRestriction(a.id))?.reason).toBe(
    "another issue"
  );
});

it("opens a new review when an older unresolved flag falls outside the comparison window", async () => {
  const id = await automatic(b);
  await db
    .update(userReports)
    .set({ reportTimestamp: new Date(0) })
    .where(eq(userReports.id, id));
  await message(b, a, "age: 16");
  await checkBeforePublish(a.id, "text", "send a private photo", b.id);
  const cases = await storage.getAllReports("pending");
  expect(cases).toHaveLength(2);
  expect((await queuePage(0)).every((item) => !item.repeated)).toBe(true);
  await open(id).expect(200);
  await compare(id).expect(409);
});

it("does not let another reviewer's evidence views authorize the paired decision", async () => {
  const first = await automatic(b);
  await message(a, c, "hi");
  const second = await member(c);
  await open(first).expect(200);
  await open(second).expect(200);
  await db.update(adminActionLogs).set({ adminId: b.id });
  await compare(first).expect(409);
  await limit(first, second).expect(409);
  expect(await storage.getActiveRestriction(a.id)).toBeUndefined();
});
