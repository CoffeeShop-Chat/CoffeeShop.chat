import { hasSafetyHold } from "../../server/safetyReview";
import { beforeAll, beforeEach, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import {
  admins,
  users,
  userReports,
  reportEvidence,
  adminActionLogs,
  moderationCaseWork,
  friendships,
  messages,
} from "@shared/schema";
import { storage } from "../../server/storage";
import { createApp } from "../../server/app";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { db, resetDb } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";

const path = "/api/admin/approvals";
let app: Express;
async function staff(username: string, role = "moderator") {
  const { admin, adminCookie } = await seedAdminSession();
  const id = admin.userId;
  await db.update(users).set({ username }).where(eq(users.id, id));
  await db
    .update(admins)
    .set({ role, email: username + "@example.com" })
    .where(eq(admins.userId, id));
  return {
    id,
    headers: {
      Cookie: adminCookie,
      "X-CSRF-Token": await storage.generateCsrfToken(id),
    },
  };
}
type Staff = Awaited<ReturnType<typeof staff>>;
let lead: Staff, actor: Staff, peer: Staff;
let accounts: string[];
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  lead = await staff("supervisor", "super_admin");
  actor = await staff("moderator1");
  peer = await staff("moderator2");
  accounts = (
    await db
      .insert(users)
      .values(
        Array.from({ length: 16 }, (_, i) => ({ username: "member" + i }))
      )
      .returning()
  ).map((u) => u.id);
});
async function evidence(i: number, owner?: Staff, closed = false) {
  const [r] = await db
    .insert(userReports)
    .values({
      reportedUserId: accounts[i],
      reporterId: accounts[15],
      contextType: "conversation",
      reasons: ["Spam"],
      ...(closed
        ? { status: "reviewed", reviewedBy: owner!.id, reviewedAt: new Date() }
        : {}),
    })
    .returning();
  await db.insert(reportEvidence).values({
    reportId: r.id,
    messageId: accounts[i],
    messageType: "text",
    senderId: accounts[i],
    content: "private evidence",
    messageCreatedAt: new Date(),
  });
  if (owner && !closed)
    await db.insert(moderationCaseWork).values({
      reportId: r.id,
      userReportId: r.id,
      ownerId: owner.id,
      claimUntil: new Date(Date.now() + 60_000),
    });
  return r.id;
}
const open = (id: string, by = peer) =>
  request(app)
    .get(path + "/" + id)
    .set(by.headers);
const decide = (id: string, viewId: string, by = peer, approve = true) =>
  request(app)
    .post(path + "/" + id + "/decision")
    .set(by.headers)
    .send({
      approve,
      viewId,
      note: "Reviewed incident records",
      confirmed: true,
    });
const batch = (userIds = accounts.slice(0, 10), by = actor) =>
  request(app)
    .post("/api/admin/users/bulk-ban")
    .set(by.headers)
    .send({ reason: "coordinated spam", userIds });
const reason = "Reviewed new evidence from case";
const childBan = () =>
  storage.banUserWithHistory(
    {
      userId: accounts[0],
      reason: "Sensitive ban",
      bannedBy: peer.id,
      appealPolicy: "child_safety",
    },
    { reason: "Safety", createdBy: peer.id }
  );
const lift = (by = actor, body: object = { reason }) =>
  request(app)
    .post("/api/admin/users/" + accounts[0] + "/unban")
    .set(by.headers)
    .send(body);
const route = (id: string) => "/api/admin/reports/" + id;
it("requires a recorded purpose for unrelated evidence and refuses conflicted reviewers even with a purpose", async () => {
  const id = await evidence(0, peer);
  const url = route(id) + "/evidence";
  const denied = await request(app).get(url).set(actor.headers).expect(403);
  expect(denied.text).not.toContain("private evidence");
  await request(app)
    .post(url)
    .set("Cookie", actor.headers.Cookie)
    .send({ purpose: "handoff" })
    .expect(403);
  await request(app)
    .post(url)
    .set(actor.headers)
    .send({ purpose: "curiosity" })
    .expect(400);
  expect(await db.select().from(adminActionLogs)).toHaveLength(0);
  await request(app)
    .post(url)
    .set(actor.headers)
    .send({ purpose: "handoff" })
    .expect(200);
  expect((await db.select().from(adminActionLogs))[0].details).toMatchObject({
    purpose: "handoff",
    viewedEvidence: true,
  });
  await db.insert(friendships).values({
    requesterId: accounts[15],
    addresseeId: actor.id,
    status: "accepted",
  });
  await request(app)
    .post(url)
    .set(actor.headers)
    .send({ purpose: "safety" })
    .expect(403);
  await request(app).get(url).set(peer.headers).expect(200);
});
it("disqualifies a moderator after reciprocal messages, permits handoff and ignores unsolicited contact", async () => {
  const id = await evidence(0);
  const work = (by: Staff, action: string) =>
    request(app)
      .post("/api/admin/moderation/user/" + id + "/work")
      .set(by.headers)
      .send({ action });
  await db
    .insert(messages)
    .values({ senderId: accounts[0], receiverId: actor.id, content: "hello" });
  await db.insert(messages).values({
    receiverId: accounts[0],
    senderId: actor.id,
    content: "old",
    createdAt: new Date(Date.now() - 31 * 86400000),
  });
  await work(actor, "claim").expect(200);
  await db
    .insert(messages)
    .values({ receiverId: accounts[0], senderId: actor.id, content: "hello" });
  await request(app)
    .get(route(id) + "/evidence")
    .set(actor.headers)
    .expect(403);
  await request(app)
    .patch(route(id) + "/action")
    .set(actor.headers)
    .send({ action: "dismiss", adminNotes: reason })
    .expect(409);
  await batch([accounts[0]]).expect(409);
  await work(actor, "escalate").expect(200);
  await work(peer, "claim").expect(200);
});
it("holds the full batch for a distinct current reviewer and consumes the decision once", async () => {
  const { requestId: id } = (await batch().expect(202)).body;
  expect((await batch().expect(202)).body.requestId).toBe(id);
  expect(await storage.getActiveBan(accounts[0])).toBeFalsy();
  await open(id, actor).expect(404);
  const view = (await open(id).expect(200)).body;
  expect(view.targets).toHaveLength(10);
  await decide(id, view.viewId, lead).expect(409);
  const results = await Promise.all([
    decide(id, view.viewId),
    decide(id, view.viewId),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(results.find((r) => r.status === 200)?.body.banned).toBe(10);
  expect(await storage.getActiveBan(accounts[0])).toBeTruthy();
});
it("counts split batches in the same window and expires unused approvals", async () => {
  await batch(accounts.slice(0, 9)).expect(200);
  const { requestId: id } = (await batch([accounts[9]]).expect(202)).body;
  const { viewId } = (await open(id).expect(200)).body;
  await db.execute(
    sql`UPDATE moderation_approvals SET expires_at=now() WHERE id=${id}`
  );
  await decide(id, viewId).expect(409);
  expect(await storage.getActiveBan(accounts[9])).toBeFalsy();
});
it("rechecks connections and rolls back the entire changed target set", async () => {
  const { requestId: id } = (await batch().expect(202)).body;
  const { viewId } = (await open(id).expect(200)).body;
  await db.insert(friendships).values({
    requesterId: accounts[0],
    addresseeId: peer.id,
    status: "accepted",
  });
  await decide(id, viewId).expect(409);
  await open(id).expect(404);
  const second = (await open(id, lead).expect(200)).body;
  await batch([accounts[3]], peer).expect(200);
  await decide(id, second.viewId, lead).expect(409);
  expect(await storage.getActiveBan(accounts[0])).toBeFalsy();
  await decide(id, second.viewId, lead, false).expect(200);
});
it("requires a different super admin for a child-safety lift, retaining the reversal history", async () => {
  await childBan();
  await lift(actor, {}).expect(409);
  const { requestId: id } = (await lift().expect(202)).body;
  await lift().expect(409);
  await open(id).expect(404);
  expect(await storage.getActiveBan(accounts[0])).toBeTruthy();
  const detail = (await open(id, lead).expect(200)).body;
  expect(detail.banReason).toBe("Sensitive ban");
  await decide(id, detail.viewId, lead).expect(200);
  expect(await storage.getActiveBan(accounts[0])).toBeFalsy();
  expect(
    (
      await db.execute(
        sql`SELECT FROM moderation_quality_reviews WHERE selection='lifted'`
      )
    ).rows
  ).toHaveLength(1);
});
it("cannot lift a replacement ban or approve one's own request", async () => {
  await childBan();
  const { requestId: id } = (await lift(lead).expect(202)).body;
  await open(id, lead).expect(404);
  const second = await staff("backup", "super_admin");
  const { viewId } = (await open(id, second).expect(200)).body;
  await storage.unbanUser(accounts[0]);
  await childBan();
  await decide(id, viewId, second).expect(409);
  expect(await storage.getActiveBan(accounts[0])).toBeTruthy();
});
it("limits emergency action to urgent cases, supports release and leaves casework open", async () => {
  const id = await evidence(0);
  const hold = () =>
    request(app)
      .post(route(id) + "/emergency-hold")
      .set(actor.headers)
      .send({ reason, confirmed: true });
  await hold().expect(409);
  await db
    .update(userReports)
    .set({ reasons: ["Inappropriate contact with minors"] });
  await db.insert(friendships).values({
    requesterId: accounts[0],
    addresseeId: actor.id,
    status: "accepted",
  });
  const queue = await request(app)
    .get("/api/admin/reports")
    .set(actor.headers)
    .expect(200);
  expect(queue.body[0].work).toMatchObject({
    conflict: true,
    emergencyEligible: true,
  });
  const { reviewId } = (await hold().expect(201)).body;
  expect(await hasSafetyHold(accounts[0])).toBe(true);
  await hold().expect(409);
  await open(reviewId).expect(404);
  const { viewId } = (await open(reviewId, lead).expect(200)).body;
  await decide(reviewId, viewId, lead, false).expect(200);
  expect(await hasSafetyHold(accounts[0])).toBe(false);
  await request(app)
    .get(path + "?history=emergency")
    .set(actor.headers)
    .expect(403);
  const log = await request(app)
    .get(path + "?history=emergency")
    .set(lead.headers)
    .expect(200);
  expect(log.body.items[0]).toMatchObject({
    id: reviewId,
    status: "released",
    reviewer: "supervisor",
  });
  expect(log.text).not.toContain(reason);
  expect((await db.select().from(userReports))[0].status).toBe("pending");
  await hold().expect(409);
});
it("keeps expired interventions in the review queue without reactivating them", async () => {
  const id = await evidence(0);
  await db
    .update(userReports)
    .set({ reasons: ["Child abuse or exploitation"] });
  const { reviewId } = (
    await request(app)
      .post(route(id) + "/emergency-hold")
      .set(actor.headers)
      .send({ reason, confirmed: true })
      .expect(201)
  ).body;
  await db.execute(sql`UPDATE moderation_approvals SET expires_at=now()`);
  expect(await hasSafetyHold(accounts[0])).toBe(false);
  expect(
    (await request(app).get(path).set(lead.headers).expect(200)).body.total
  ).toBe(1);
  const detail = (await open(reviewId, lead).expect(200)).body;
  expect(detail.active).toBe(false);
  await decide(reviewId, detail.viewId, lead).expect(200);
  expect(await hasSafetyHold(accounts[0])).toBe(false);
});

it("checks participants in automatic snapshots and requires a purpose after report removal", async () => {
  const id = await evidence(0);
  await db.update(userReports).set({ contextType: "auto" });
  await db.update(reportEvidence).set({ senderId: accounts[5] });
  await db
    .insert(friendships)
    .values({
      requesterId: accounts[5],
      addresseeId: actor.id,
      status: "accepted",
    });
  const url = route(id) + "/evidence";
  await request(app).get(url).set(actor.headers).expect(403);
  await db.delete(userReports);
  await request(app).get(url).set(peer.headers).expect(403);
  await request(app)
    .post(url)
    .set(actor.headers)
    .send({ purpose: "audit" })
    .expect(403);
  await request(app)
    .post(url)
    .set(peer.headers)
    .send({ purpose: "audit" })
    .expect(200);
});
it("prevents a later safety report from overwriting an active child-safety ban", async () => {
  const id = await evidence(0);
  await childBan();
  await db.update(userReports).set({ reasons: ["Suspected underage account"] });
  const list = await request(app)
    .get("/api/admin/reports")
    .set(actor.headers)
    .expect(200);
  expect(list.body[0].work.emergencyEligible).toBe(false);
  await request(app)
    .patch(route(id) + "/action")
    .set(actor.headers)
    .send({ action: "ban_user", adminNotes: reason })
    .expect(409);
  expect((await storage.getActiveBan(accounts[0]))?.appealPolicy).toBe(
    "child_safety"
  );
  expect((await db.select().from(userReports))[0].status).toBe("pending");
});
it("retains the post author conflict after a post is deleted", async () => {
  const post = await storage.createPost({
    userId: accounts[0],
    content: "reported post",
  } as Parameters<typeof storage.createPost>[0]);
  const report = await storage.reportPost(accounts[2], post.id, ["spam"], "");
  await storage.deletePost(post.id, accounts[0]);
  await db
    .insert(friendships)
    .values({
      requesterId: accounts[0],
      addresseeId: actor.id,
      status: "accepted",
    });
  const work = "/api/admin/moderation/post/" + report.id + "/work";
  await request(app)
    .post(work)
    .set(actor.headers)
    .send({ action: "claim" })
    .expect(409);
  await request(app)
    .post(work)
    .set(peer.headers)
    .send({ action: "claim" })
    .expect(200);
});
