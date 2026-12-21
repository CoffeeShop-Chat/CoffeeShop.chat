import { beforeAll, beforeEach, it, expect } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq, sql } from "drizzle-orm";
import { userReports, bannedUsers } from "@shared/schema";
import { guidanceKey } from "@shared/enforcement";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";

let app: Express,
  subject: TestUser,
  reporter: TestUser,
  headers: Record<string, string>;
beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  await initializeSupportbot();
  const admin = await seedAdminSession();
  headers = {
    Cookie: admin.adminCookie,
    "X-CSRF-Token": await storage.generateCsrfToken(admin.admin.userId),
  };
  [subject, reporter] = await Promise.all([
    createAuthedUser(),
    createAuthedUser(),
  ]);
});
const open = (reason = "Spam", context = "profile") =>
  storage.reportUserDetailed(
    reporter.id,
    subject.id,
    [reason],
    null,
    undefined,
    context
  );
const root = "/api/admin/reports";
const resolve = (id: string, action: string, extra = {}) =>
  request(app)
    .patch(root + "/" + id + "/action")
    .set(headers)
    .send({ action, ...extra });
const read = async (id: string) =>
  (
    await request(app)
      .get(root + "?id=" + id)
      .set(headers)
      .expect(200)
  ).body[0];
const refresh = async (id: string) =>
  (
    await request(app)
      .get("/api/admin/moderation/user/work?ids=" + id)
      .set(headers)
      .expect(200)
  ).body[0];
const me = () =>
  request(app).get("/api/users/me").set("Cookie", cookie(subject));

it("counts only verified same-category cases and supports the full ladder with automatic expiry", async () => {
  const unrelated = await open("Harassment");
  await resolve(unrelated.id, "warn_user").expect(200);
  await resolve((await open()).id, "dismiss").expect(200);
  for (const [prior, recommended] of [
    "warn_user",
    "restrict_user",
    "suspend_user",
  ].entries()) {
    const report = await open("Spam or excessive messaging");
    const { guidance } = await read(report.id);
    expect(guidance).toEqual({ category: "Spam", prior, recommended });
    expect((await refresh(report.id)).guidance).toEqual(guidance);
    expect(await storage.getActiveBan(subject.id)).toBeUndefined();
    await resolve(report.id, recommended, {
      expectedGuidance: guidanceKey(guidance),
    }).expect(200);
    expect(await read(report.id)).not.toHaveProperty("guidance");
  }
  const ban = await storage.getActiveBan(subject.id);
  if (!ban?.expiresAt) throw new Error("Missing suspension expiry");
  expect(ban.expiresAt.getTime() - ban.bannedAt.getTime()).toBe(7 * 86400000);
  const timeline = await request(app)
    .get("/api/admin/users/" + subject.id + "/risk-timeline?scope=confirmed")
    .set(headers).expect(200);
  expect(timeline.body.events[0].confirmedAction).toBe("suspend");
  expect(
    (await storage.getModerationHistory(subject.id)).find(
      (a) => a.action === "ban"
    )?.expiresAt
  ).toEqual(ban.expiresAt);
  await me().expect(403);
  const appeal = await request(app)
    .get("/api/ban-appeal")
    .set("Cookie", cookie(subject))
    .expect(200);
  expect(appeal.body.ban).toMatchObject({
    policy: "standard",
    status: "available",
    expiresAt: ban.expiresAt.toISOString(),
  });
  const fourth = await open();
  expect((await read(fourth.id)).guidance).toEqual({
    category: "Spam",
    prior: 3,
    recommended: "ban_user",
  });
  await resolve(fourth.id, "ban_user").expect(409);
  expect((await storage.getActiveBan(subject.id))?.expiresAt).toEqual(
    ban!.expiresAt
  );
  await db
    .update(bannedUsers)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(bannedUsers.userId, subject.id));
  await me().expect(200);
  expect((await refresh(fourth.id)).guidance.prior).toBe(3);
  await resolve(fourth.id, "ban_user").expect(200);
  expect((await storage.getActiveBan(subject.id))?.expiresAt).toBeNull();
});

it("requires an audited explanation for a different penalty and never for dismissal", async () => {
  const { id } = await open();
  await resolve(id, "ban_user", {
    guidance: { recommended: "ban_user" },
  }).expect(400);
  await resolve(id, "restrict_user", { adminNotes: "   " }).expect(400);
  await resolve(id, "suspend_user", { adminNotes: "\u200D" }).expect(400);
  expect(await storage.getModerationHistory(subject.id)).toHaveLength(0);
  expect((await read(id)).status).toBe("pending");
  const notes = "Private explanation for escalation";
  await resolve(id, "restrict_user", { adminNotes: notes }).expect(200);
  expect(
    (await storage.getAdminActions()).find(
      (l) => l.action === "review_report" && l.targetId === id
    )?.details
  ).toMatchObject({
    action: "restrict_user",
    adminNotes: notes,
    guidance: {
      category: "Spam",
      recommended: "warn_user",
      prior: 0,
      overridden: true,
    },
  });
  const activity = await request(app)
    .get("/api/admin/moderation/user/" + id + "/activity")
    .set(headers)
    .expect(200);
  expect(activity.text).toContain("Overrode guidance");
  expect(activity.text).not.toContain(notes);
  const next = await open();
  await resolve(next.id, "warn_user").expect(400);
  await resolve(next.id, "dismiss").expect(200);
  expect(await storage.getModerationHistory(subject.id)).toHaveLength(1);
});

it("serializes decisions across reports and rejects a stale suggestion even with notes", async () => {
  const reports = [await open(), await open("Spam", "conversation")];
  const expectedGuidance = guidanceKey((await read(reports[0].id)).guidance);
  const results = await Promise.all(
    reports.map((r) =>
      resolve(r.id, "warn_user", {
        expectedGuidance,
        adminNotes: "Private justification",
      })
    )
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const pending = reports[results.findIndex((r) => r.status === 409)];
  expect((await read(pending.id)).guidance.recommended).toBe("restrict_user");
  expect(await storage.getModerationHistory(subject.id)).toHaveLength(1);
  await db
    .update(userReports)
    .set({ reviewedAt: sql`(now() AT TIME ZONE 'UTC') - interval '91 days'` })
    .where(eq(userReports.status, "reviewed"));
  expect((await refresh(pending.id)).guidance.prior).toBe(0);
});

it("recalculates after appeal and refuses to act on stale history", async () => {
  const id = (await open()).id;
  await resolve(id, "suspend_user", {
    adminNotes: "Serious coordinated spam",
  }).expect(200);
  const next = (await open()).id;
  const before = (await read(next)).guidance;
  expect(before.prior).toBe(1);
  const {
    body: { ban },
  } = await request(app)
    .get("/api/ban-appeal")
    .set("Cookie", cookie(subject))
    .expect(200);
  await request(app)
    .post("/api/ban-appeal")
    .set("Cookie", cookie(subject))
    .set("X-CSRF-Token", await storage.generateCsrfToken(subject.id, subject.sessionToken))
    .send({ version: ban.version, statement: "Please review this mistake" })
    .expect(201);
  expect((await refresh(next)).guidance.prior).toBe(0);
  const queue = "/api/admin/ban-appeals";
  const detail =
    queue +
    "/" +
    (await request(app).get(queue).set(headers).expect(200)).body.items[0].id;
  await request(app).get(detail).set(headers).expect(200);
  await request(app)
    .post(detail + "/decision")
    .set(headers)
    .send({ outcome: "lifted", confirmReview: true, solo: true })
    .expect(200);
  await me().expect(200);
  expect((await read(next)).guidance.prior).toBe(0);
  await resolve(next, "restrict_user", {
    expectedGuidance: guidanceKey(before),
  }).expect(409);
  expect(await storage.getActiveRestriction(subject.id)).toBeUndefined();
});

it("uses confirmed post removals and keeps mixed, special, pilot and unrecognized reports outside the ladder", async () => {
  const post = await storage.createPost({
    userId: subject.id,
    content: "Private",
  } as any);
  const report = await storage.reportPost(reporter.id, post.id, [
    "Spam or unwanted advertising",
  ]);
  await request(app)
    .patch("/api/admin/post-reports/" + report.id + "/action")
    .set(headers)
    .send({ action: "delete_post" })
    .expect(200);
  expect((await read((await open()).id)).guidance.prior).toBe(1);
  const rows = await db
    .insert(userReports)
    .values(
      [
        { contextType: "profile", reasons: ["Spam", "Harassment"] },
        {
          contextType: "profile",
          reasons: ["Spam", "Inappropriate contact with minors"],
        },
        { contextType: "auto", reasons: ["safety: exploitation"] },
        { contextType: "auto", reasons: ["Possible ban evasion"] },
        { contextType: "profile", reasons: ["auto: scam"] },
        { contextType: "pilot", reasons: ["Spam"] },
      ].map((r) => ({
        ...r,
        reportedUserId: subject.id,
        reporterId: reporter.id,
      }))
    )
    .returning();
  for (const row of rows) {
    expect(await read(row.id)).not.toHaveProperty("guidance");
    await resolve(row.id, "suspend_user", {
      adminNotes: "Bypass attempt",
    }).expect(400);
  }
  expect(await storage.getActiveBan(subject.id)).toBeUndefined();
});
