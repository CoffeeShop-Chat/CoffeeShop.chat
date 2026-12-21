import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import {
  admins,
  users,
  banAppeals,
  userReports,
  postReports,
  reportEvidence,
  adminActionLogs,
} from "@shared/schema";
import { createApp } from "../../server/app";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { storage } from "../../server/storage";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { seedAdminSession } from "../helpers/admin";
import { db, resetDb } from "../helpers/testDb";

const endpoint = "/api/admin/moderation/accountability";
let app: Express, subject: TestUser, reporter: TestUser;
const staff = async () => {
  const { admin, adminCookie } = await seedAdminSession();
  return {
    id: admin.userId,
    headers: {
      Cookie: adminCookie,
      "X-CSRF-Token": await storage.generateCsrfToken(admin.userId),
    },
  };
};
type Staff = Awaited<ReturnType<typeof staff>>;
let a: Staff, b: Staff;
beforeAll(async () => {
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  a = await staff();
  await db.update(users).set({ username: "Alex" }).where(eq(users.id, a.id));
  await db.update(admins).set({ email: "private@example.com" });
  b = await staff();
  await db.update(users).set({ username: "Robin" }).where(eq(users.id, b.id));
  await db
    .update(admins)
    .set({ role: "moderator" })
    .where(eq(admins.userId, b.id));
  [subject, reporter] = await Promise.all([
    createAuthedUser(),
    createAuthedUser(),
  ]);
});
const load = (days?: string) =>
  request(app)
    .get(endpoint)
    .set(a.headers)
    .query(days ? { days } : {});
const ago = (days: number) => new Date(Date.now() - days * 86400000);
const act = (s: Staff, id: string, action: string, adminNotes?: string) =>
  request(app)
    .patch("/api/admin/reports/" + id + "/action")
    .set(s.headers)
    .send({ action, adminNotes })
    .expect(200);
const evidence = (s: Staff, id: string) =>
  request(app)
    .get("/api/admin/reports/" + id + "/evidence")
    .set(s.headers)
    .expect(200);

it("restricts access, validates the window, logs each view and fails closed without an audit", async () => {
  await request(app).get(endpoint).expect(401);
  await request(app).get(endpoint).set("Cookie", cookie(subject)).expect(401);
  await request(app).get(endpoint).set(b.headers).expect(403);
  await load("31").expect(400);
  await load("0").expect(400);
  await load().query({ moderator: a.id }).expect(400);
  const res = await load().expect(200);
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.body).toMatchObject({
    days: "30",
    moderators: [],
    decisions: [],
    totals: { closed: 0, decided: 0, overrides: 0 },
  });
  expect(await storage.getAdminActions()).toMatchObject([
    {
      adminId: a.id,
      action: "view_moderator_accountability",
      details: { days: 30 },
    },
  ]);
  const log = vi.spyOn(storage, "logAdminAction").mockResolvedValueOnce(null);
  try {
    await load().expect(503);
  } finally {
    log.mockRestore();
  }
});

it("counts each closure once, compares recorded guidance and counts only the deciding staff member's full evidence views", async () => {
  await storage.createMessage({
    senderId: subject.id,
    receiverId: reporter.id,
    content: "private transcript",
  });
  const open = async (reason = "Spam") => {
    const r = await storage.reportUserDetailed(
      reporter.id,
      subject.id,
      [reason],
      "private complaint",
      undefined,
      "conversation"
    );
    await storage.captureReportEvidence(r.id, reporter.id, subject.id);
    return r.id;
  };
  const first = await open();
  await evidence(a, first);
  await evidence(a, first);
  await act(a, first, "warn_user");
  const second = await open();
  await evidence(a, second);
  await act(b, second, "warn_user", "private justification");
  await evidence(b, second);
  const third = await open("Harassment");
  await evidence(b, third);
  await act(b, third, "dismiss");
  const pending = await open("private category");
  await evidence(a, pending);
  await db.insert(postReports).values({
    postId: subject.id,
    reporterId: reporter.id,
    reasons: ["private reason"],
    reviewedAt: ago(2),
    status: "reviewed",
    reviewedBy: b.id,
  });
  const response = await load("7").expect(200);
  expect(response.body.totals).toEqual({
    closed: 4,
    dismissed: 1,
    evidenceCases: 3,
    opened: 2,
    guided: 2,
    overrides: 1,
    explained: 1,
    decided: 0,
    lifted: 0,
  });
  expect(response.body.moderators).toMatchObject([
    { moderator: "Alex", closed: 1, opened: 1, guided: 1, overrides: 0 },
    {
      moderator: "Robin",
      closed: 3,
      dismissed: 1,
      evidenceCases: 2,
      opened: 1,
      guided: 1,
      overrides: 1,
      explained: 1,
    },
  ]);
  expect(response.body.decisions).toEqual([
    {
      moderator: "Alex",
      category: "Spam",
      recommended: "warn_user",
      applied: "warn_user",
      count: 1,
    },
    {
      moderator: "Robin",
      category: "Spam",
      recommended: "restrict_user",
      applied: "warn_user",
      count: 1,
    },
  ]);
  for (const value of [
    "private",
    subject.username,
    reporter.username,
    subject.id,
    reporter.id,
    a.id,
    b.id,
    first,
    second,
    third,
    pending,
  ])
    expect(response.text).not.toContain(value);
});

it("excludes invalid guidance, future and out-of-window decisions and groups former moderators without identifying them", async () => {
  const base = {
    reportedUserId: subject.id,
    reporterId: reporter.id,
    reasons: ["Spam"],
    status: "reviewed",
    reviewedBy: b.id,
  };
  const reports = await db
    .insert(userReports)
    .values(
      [1, 8, 32, 91, -1].map((days) => ({ ...base, reviewedAt: ago(days) }))
    )
    .returning();
  await db.insert(adminActionLogs).values({
    adminId: b.id,
    action: "review_report",
    targetType: "report",
    targetId: reports[0].id,
    details: {
      action: "warn_user",
      guidance: { category: "private data", recommended: "warn_user" },
    },
  });
  expect((await load("7")).body.totals.closed).toBe(1);
  expect((await load()).body.totals.closed).toBe(2);
  await db.delete(admins).where(eq(admins.userId, b.id));
  const res = await load("90").expect(200);
  expect(res.body.moderators).toMatchObject([
    { moderator: null, closed: 3, guided: 0 },
  ]);
  expect(res.body.decisions).toEqual([]);
  expect(res.text).not.toContain("Robin");
  expect(res.text).not.toContain("private data");
});

it("preserves the original moderator after a replacement ban and leaves unverifiable appeal history unattributed", async () => {
  const ban = async (s: Staff) =>
    storage.banUserWithHistory(
      {
        userId: subject.id,
        bannedBy: s.id,
        reason: "private ban",
        appealPolicy: "standard",
      },
      { createdBy: s.id, reason: "private ban" }
    );
  const initial = await ban(a);
  const { body } = await request(app)
    .get("/api/ban-appeal")
    .set("Cookie", cookie(subject))
    .expect(200);
  await request(app)
    .post("/api/ban-appeal")
    .set("Cookie", cookie(subject))
    .set("X-CSRF-Token", await storage.generateCsrfToken(subject.id, subject.sessionToken))
    .send({ version: body.ban.version, statement: "private statement" })
    .expect(201);
  const [appeal] = await db.select().from(banAppeals);
  expect(appeal.originalModeratorId).toBe(a.id);
  expect((await load()).body.totals.decided).toBe(0);
  const path = "/api/admin/ban-appeals/" + appeal.id;
  await request(app).get(path).set(b.headers).expect(200);
  await request(app)
    .post(path + "/decision")
    .set(b.headers)
    .send({ outcome: "lifted", confirmReview: true })
    .expect(200);
  const next = await ban(b);
  expect(next.id).toBe(initial.id);
  await db.insert(banAppeals).values([
    {
      banId: next.id,
      bannedAt: ago(10),
      decidedAt: ago(3),
      decidedBy: b.id,
      status: "upheld",
    },
    {
      banId: next.id,
      bannedAt: ago(14),
      decidedAt: ago(2),
      decidedBy: a.id,
      status: "closed",
    },
    {
      banId: next.id,
      bannedAt: ago(65),
      decidedAt: ago(50),
      decidedBy: b.id,
      status: "lifted",
    },
  ]);
  await addSafetyTables();
  const result = await load().expect(200);
  expect(result.body.totals).toMatchObject({
    closed: 0,
    lifted: 1,
    decided: 2,
  });
  expect(result.body.moderators).toMatchObject([
    { moderator: "Alex", lifted: 1, decided: 1 },
    { moderator: null, lifted: 0, decided: 1 },
  ]);
  expect(result.text).not.toContain("Robin");
  expect(result.text).not.toContain("private");
});

it("checks all retained evidence including post snapshots on automatic user reports", async () => {
  const [auto] = await db
    .insert(userReports)
    .values({
      reportedUserId: subject.id,
      reporterId: reporter.id,
      contextType: "auto",
      reasons: ["auto: link"],
    })
    .returning();
  const snapshot = {
    reportId: auto.id,
    senderId: subject.id,
    content: "private",
    messageCreatedAt: new Date(),
  };
  await db
    .insert(reportEvidence)
    .values({ ...snapshot, messageId: reporter.id, messageType: "post" });
  await evidence(a, auto.id);
  await db
    .insert(reportEvidence)
    .values({ ...snapshot, messageId: subject.id, messageType: "text" });
  await act(a, auto.id, "dismiss");
  expect((await load()).body.totals).toMatchObject({
    closed: 1,
    evidenceCases: 1,
    opened: 0,
  });
  await db.delete(reportEvidence).where(eq(reportEvidence.reportId, auto.id));
  expect((await load()).body.totals).toMatchObject({
    closed: 1,
    evidenceCases: 0,
    opened: 0,
  });
});
