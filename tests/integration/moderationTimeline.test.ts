import { resolveReport } from "../../server/reportResolution";
import { contactLimitReason, type QueueItem } from "@shared/moderation";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { sql } from "drizzle-orm";
import {
  admins,
  adminActionLogs,
  moderationActions,
  moderationDeliveries,
  postReports,
  userReports,
} from "@shared/schema";
import type { TimelineEvent } from "@shared/moderation";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { checkBeforePublish } from "../../server/safetyReview";
import { alertUrgent, cleanupSafetyState } from "../../server/moderationAlerts";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { seedAdminSession } from "../helpers/admin";
import { db, resetDb } from "../helpers/testDb";

let app: Express,
  staff: string,
  reviewer: string,
  person: TestUser,
  reporter: TestUser;
beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  const session = await seedAdminSession();
  staff = session.adminCookie;
  reviewer = session.admin.userId;
  [person, reporter] = await Promise.all([
    createAuthedUser(),
    createAuthedUser(),
  ]);
});
const url = (id: string) => "/api/admin/users/" + id + "/risk-timeline";
const read = (query: Record<string, string> = {}) =>
  request(app).get(url(person.id)).query(query).set("Cookie", staff);
const queue = (deadline: string, offset = 0) =>
  request(app)
    .get("/api/admin/moderation")
    .query({ deadline, offset })
    .set("Cookie", staff);
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600000);

it("audits timeline reads, allows moderators and fails closed for invalid requests or missing audit", async () => {
  await request(app)
    .get(url(person.id))
    .set("Cookie", cookie(person))
    .expect(401);
  await request(app).get(url("bad")).set("Cookie", staff).expect(400);
  await request(app)
    .get(url("00000000-0000-4000-8000-000000000000"))
    .set("Cookie", staff)
    .expect(404);
  await read({ cursor: "bad" }).expect(400);
  await read({ scope: "secret" }).expect(400);
  await db.update(admins).set({ role: "moderator" });
  const result = await read().expect(200);
  expect(result.headers["cache-control"]).toBe("no-store");
  expect(result.body.events).toEqual([]);
  expect(await storage.getAdminActions()).toMatchObject([
    {
      action: "view_moderation_timeline",
      targetId: person.id,
      adminId: reviewer,
    },
  ]);
  const audit = vi.spyOn(storage, "logAdminAction").mockResolvedValueOnce(null);
  try {
    await read().expect(503);
  } finally {
    audit.mockRestore();
  }
});

it("combines user, automatic and deleted-post reports with enforcement and reversals without copying private fields", async () => {
  const first = await storage.reportUserDetailed(
    reporter.id,
    person.id,
    ["private accusation"],
    "private comment",
    undefined,
    "conversation"
  );
  await storage.updateReportStatus(
    first.id,
    "dismissed",
    reviewer,
    "private staff note"
  );
  const unrelated = await storage.reportUserDetailed(person.id, reporter.id, [
    "Spam",
  ]);
  const post = await storage.createPost({
    userId: person.id,
    content: "private post",
  } as any);
  const p = await storage.reportPost(reporter.id, post.id, ["Doxxing"]);
  await storage.deletePost(post.id, person.id);
  expect((await storage.getAllPostReports())[0].post.author.id).toBe(person.id);
  await storage.updatePostReportStatus(p.id, "reviewed", reviewer);
  await initializeSupportbot();
  await checkBeforePublish(person.id, "text", "I'm 16");
  for (const action of ["warn", "restrict"]) {
    await storage.createModerationAction({
      userId: person.id,
      action,
      source: "admin",
      createdBy: reviewer,
      reason: "private reason",
      expiresAt: action === "restrict" ? new Date(Date.now() + 3600000) : null,
    });
  }
  const expiresAt = new Date(Date.now() + 7200000);
  await storage.banUserWithHistory(
    { userId: person.id, bannedBy: reviewer, reason: "private ban", expiresAt },
    { createdBy: reviewer, reason: "private ban" }
  );
  const result = await read().expect(200);
  const events: TimelineEvent[] = result.body.events;
  expect(result.body.current).toMatchObject({
    banned: true,
    banUntil: expiresAt.toISOString(),
    paused: true,
  });
  expect(result.body.current.restrictedUntil).toBeTruthy();
  expect(events.filter((e) => e.event === "ban")).toMatchObject([
    { expiresAt: expiresAt.toISOString() },
  ]);
  expect(events.filter((e) => e.event === "opened")).toHaveLength(3);
  expect(
    events.some(
      (e) =>
        e.caseId === p.id &&
        e.event === "reviewed" &&
        e.category === "Post · Privacy"
    )
  ).toBe(true);
  expect(
    events.some((e) => e.caseId === first.id && e.event === "dismissed")
  ).toBe(true);
  expect(events.some((e) => e.automatic && e.category === "Age concern")).toBe(
    true
  );
  expect(events.some((e) => e.event === "warn")).toBe(true);
  for (const value of [
    "private",
    "I'm 16",
    unrelated.id,
    reporter.id,
    reporter.username,
    reviewer,
    person.sessionToken,
  ])
    expect(result.text).not.toContain(value);
  await storage.unbanUser(person.id);
  await storage.logAdminAction({
    action: "unban_user",
    adminId: reviewer,
    targetType: "user",
    targetId: person.id,
    details: {},
  });
  const history = await read({ scope: "actions" }).expect(200);
  expect(history.body.current.banned).toBe(false);
  expect(history.body.events[0].event).toBe("unban");
  expect(
    history.body.events.every((e: TimelineEvent) =>
      ["warn", "restrict", "ban", "unban"].includes(e.event)
    )
  ).toBe(true);
  const reports = await read({ scope: "reports" }).expect(200);
  expect(
    reports.body.events.every((e: TimelineEvent) =>
      ["opened", "reviewed", "dismissed"].includes(e.event)
    )
  ).toBe(true);
});

it("paginates equal timestamps deterministically without skipping or repeating an event", async () => {
  await db.insert(moderationActions).values(
    Array.from({ length: 32 }, () => ({
      userId: person.id,
      action: "warn",
      source: "admin",
      reason: "hidden",
      createdAt: sql`'2026-01-02 03:04:05.678912'::timestamp`,
    }))
  );
  const first = await read().expect(200);
  expect(first.body.events).toHaveLength(25);
  expect(first.body.events[0].at).toBe("2026-01-02T03:04:05.678912Z");
  await db
    .insert(moderationActions)
    .values({ userId: person.id, action: "warn", reason: "later" });
  const second = await read({ cursor: first.body.next }).expect(200);
  expect(second.body.next).toBeNull();
  expect(
    new Set([...first.body.events, ...second.body.events].map((e) => e.key))
      .size
  ).toBe(32);
  expect((await db.select().from(adminActionLogs)).length).toBe(2);
});

it("uses UTC for new reports and history even with a non-UTC database session", async () => {
  const start = Date.now();
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL TIME ZONE 'Asia/Dhaka'`);
    await tx.insert(userReports).values({
      reporterId: reporter.id,
      reportedUserId: person.id,
      reasons: ["Doxxing"],
    });
    await tx.insert(moderationActions).values({
      userId: person.id,
      action: "warn",
      reason: "hidden",
    });
  });
  const { body } = await queue("all").expect(200);
  const item = body.items[0];
  expect(item.opened).toMatch(/Z$/);
  expect(item.dueAt).toMatch(/Z$/);
  expect(Date.parse(item.dueAt)).toBeGreaterThanOrEqual(start + 86400000);
  expect(Date.parse(item.dueAt)).toBeLessThanOrEqual(Date.now() + 86400000);
  const history = await read().expect(200);
  expect(history.body.events).toHaveLength(2);
  for (const event of history.body.events) {
    expect(Date.parse(event.at)).toBeGreaterThanOrEqual(start);
    expect(Date.parse(event.at)).toBeLessThanOrEqual(Date.now());
  }
});

it("calculates original deadlines, filters across queue pages and excludes resolved reports", async () => {
  const rows = await db
    .insert(userReports)
    .values(
      [
        [19, "Doxxing"],
        [21, "Doxxing"],
        [25, "Doxxing"],
        [97, "Spam"],
        [95, "Spam"],
        [122, "Stalking or unwanted contact"],
      ].map(([hours, reason]) => ({
        reporterId: reporter.id,
        reportedUserId: person.id,
        reasons: [String(reason)],
        reportTimestamp: hoursAgo(Number(hours)),
      }))
    )
    .returning();
  const post = await storage.createPost({
    userId: person.id,
    content: "secret",
  } as any);
  const report = await storage.reportPost(reporter.id, post.id, [
    "Child abuse or exploitation",
  ]);
  await db.update(postReports).set({ reportTimestamp: hoursAgo(30) });
  const late = await queue("overdue").expect(200);
  expect(late.body.counts).toMatchObject({ pending: 7, overdue: 3, soon: 2 });
  expect(late.body.items.map((i: any) => i.id)).toEqual([
    report.id,
    rows[5].id,
    rows[2].id,
  ]);
  expect(late.text).not.toContain("secret");
  const soon = await queue("soon").expect(200);
  expect(soon.body.items.map((i: any) => i.id)).toEqual([
    rows[1].id,
    rows[3].id,
  ]);
  expect(
    Date.parse(soon.body.items[0].dueAt) - Date.parse(soon.body.items[0].opened)
  ).toBe(86400000);
  expect(
    Date.parse(soon.body.items[1].dueAt) - Date.parse(soon.body.items[1].opened)
  ).toBe(5 * 86400000);
  await queue("bogus").expect(400);
  await storage.updatePostReportStatus(report.id, "dismissed", reviewer);
  await db.insert(userReports).values(
    Array.from({ length: 20 }, () => ({
      reporterId: reporter.id,
      reportedUserId: person.id,
      reasons: ["Spam"],
      reportTimestamp: hoursAgo(150),
    }))
  );
  const second = await queue("overdue", 20).expect(200);
  expect(second.body.counts.overdue).toBe(22);
  expect(second.body.items).toHaveLength(2);
  expect(second.body.items.map((i: any) => i.id)).toEqual([
    rows[5].id,
    rows[2].id,
  ]);
});

it("alerts once at each eligible stage, retries failures, and never emails a stale stage or case content", async () => {
  const r = await storage.reportUserDetailed(
    reporter.id,
    person.id,
    ["Doxxing"],
    "private complaint"
  );
  const send = vi.fn(async (_subject: string, _body: string) => {});
  const sweep = () => Promise.all([alertUrgent(send), alertUrgent(send)]);
  await sweep();
  expect(send).toHaveBeenCalledTimes(1);
  await db.update(userReports).set({ reportTimestamp: hoursAgo(21) });
  await sweep();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0]).toContain("approaching");
  await db.update(userReports).set({ reportTimestamp: hoursAgo(25) });
  await expect(
    alertUrgent(async () => {
      throw Error("unavailable");
    })
  ).rejects.toThrow();
  await sweep();
  expect(send).toHaveBeenCalledTimes(2);
  await db.update(moderationDeliveries).set({ claimedAt: new Date(0) });
  await cleanupSafetyState();
  await sweep();
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[2][0]).toContain("Overdue");
  await storage.updateReportStatus(r.id, "dismissed", reviewer);
  await db.update(moderationDeliveries).set({ claimedAt: new Date(0) });
  await cleanupSafetyState();
  expect(await db.select().from(moderationDeliveries)).toHaveLength(0);
  await sweep();
  expect(send).toHaveBeenCalledTimes(3);
  const [post] = await db
    .insert(postReports)
    .values({
      postId: person.id,
      reporterId: reporter.id,
      reasons: ["Spam"],
      reportTimestamp: hoursAgo(150),
    })
    .returning();
  await sweep();
  expect(send).toHaveBeenCalledTimes(4);
  expect(send.mock.calls[3][0]).toContain("Overdue");
  expect(await db.select().from(moderationDeliveries)).toHaveLength(1);
  for (const value of [
    person.id,
    reporter.id,
    post.id,
    r.id,
    "private complaint",
    "Doxxing",
  ])
    expect(JSON.stringify(send.mock.calls)).not.toContain(value);
});

it("isolates one case across pages and scopes and audits the selected case", async () => {
  const first = await storage.reportUserDetailed(
    reporter.id,
    person.id,
    ["Spam"],
    "not for history"
  );
  const unrelated = await storage.reportUserDetailed(person.id, reporter.id, [
    "Spam",
  ]);
  await storage.updateReportStatus(first.id, "reviewed", reviewer);
  await storage.createModerationAction({
    userId: person.id,
    reason: "private",
    reportId: first.id,
    source: "admin",
    action: "warn",
    createdBy: reviewer,
  });
  await db.insert(moderationActions).values(
    Array.from({ length: 27 }, () => ({
      userId: person.id,
      reason: "hidden",
      source: "admin",
      action: "warn",
      createdAt: new Date(Date.now() + 1000),
    }))
  );
  const overview = await read().expect(200);
  expect(
    overview.body.events.every((e: TimelineEvent) => e.caseId === null)
  ).toBe(true);
  await read({ caseId: "bad" }).expect(400);
  expect(
    (await read({ caseId: unrelated.id }).expect(200)).body.events
  ).toEqual([]);
  const history = await read({ caseId: first.id }).expect(200);
  expect(history.body.events.map((e: TimelineEvent) => e.event).sort()).toEqual(
    ["opened", "reviewed", "warn"]
  );
  expect(
    history.body.events.every(
      (e: TimelineEvent) =>
        e.caseId === first.id && e.dueAt === null && e.deadline === null
    )
  ).toBe(true);
  expect(history.text).not.toContain("private");
  const actions = await read({ caseId: first.id, scope: "actions" }).expect(
    200
  );
  expect(actions.body.events).toMatchObject([
    { event: "warn", caseId: first.id },
  ]);
  expect(await storage.getAdminActions()).toContainEqual(
    expect.objectContaining({
      targetId: person.id,
      action: "view_moderation_timeline",
      details: { scope: "actions", caseId: first.id, earlier: false },
    })
  );
});

it("keeps the admin deadline counts and pending case history in sync after escalation and resolution", async () => {
  const countsUrl = "/api/admin/moderation/deadlines";
  const counts = () =>
    request(app).get(countsUrl).set("Cookie", staff).expect(200);
  await request(app).get(countsUrl).set("Cookie", cookie(person)).expect(401);
  const first = await storage.reportUserDetailed(reporter.id, person.id, [
    "Spam",
  ]);
  await db.update(userReports).set({ reportTimestamp: hoursAgo(30) });
  const post = await storage.createPost({
    userId: person.id,
    content: "private",
  } as any);
  const other = await storage.reportPost(reporter.id, post.id, ["Spam"]);
  await db.update(postReports).set({ reportTimestamp: hoursAgo(100) });
  expect((await counts()).body).toEqual({ soon: 1, overdue: 0 });
  await storage.reportUserDetailed(reporter.id, person.id, ["Doxxing"]);
  const alert = await counts();
  expect(alert.headers["cache-control"]).toBe("no-store");
  expect(alert.body).toEqual({ soon: 1, overdue: 1 });
  for (const [caseId, deadline] of [
    [first.id, "overdue"],
    [other.id, "soon"],
  ]) {
    const selected = await read({ caseId }).expect(200);
    const { dueAt, priority } = (await queue(deadline).expect(200)).body
      .items[0];
    expect(selected.body.events).toMatchObject([
      { caseId, dueAt, priority, deadline },
    ]);
  }
  await storage.updateReportStatus(first.id, "dismissed", reviewer);
  await storage.updatePostReportStatus(other.id, "reviewed", reviewer);
  expect((await counts()).body).toEqual({ soon: 0, overdue: 0 });
});

it("shows separate confirmed decisions on the queue and timeline without identifying the account or influencing pilot review", async () => {
  const base = {
    reporterId: reporter.id,
    reportedUserId: person.id,
    reasons: ["Spam"],
  };
  const [warning, pending, pilot, unrelated] = await db
    .insert(userReports)
    .values([
      base,
      { ...base, reportTimestamp: hoursAgo(130) },
      { ...base, contextType: "pilot" },
      { ...base, reportedUserId: reporter.id, reporterId: person.id },
    ])
    .returning();
  await resolveReport({
    kind: "user",
    id: warning.id,
    action: "warn_user",
    adminId: reviewer,
  });
  const action = {
    userId: person.id,
    reportId: warning.id,
    createdBy: reviewer,
    action: "warn",
    source: "admin",
    reason: "private",
  };
  await storage.createModerationAction(action);
  expect((await queue("all")).body.oldest).not.toHaveProperty("confirmedCount");
  const post = await storage.createPost({
    userId: person.id,
    content: "private content",
  } as any);
  const removed = await storage.reportPost(reporter.id, post.id, ["Spam"]);
  await resolveReport({
    kind: "post",
    id: removed.id,
    action: "delete_post",
    adminId: reviewer,
  });
  const next = await storage.createPost({
    userId: person.id,
    content: "private next",
  } as any);
  const openPost = await storage.reportPost(reporter.id, next.id, ["Spam"]);
  await storage.deletePost(next.id, person.id);
  const result = await queue("all").expect(200);
  const item = (id: string) =>
    result.body.items.find((row: QueueItem) => row.id === id);
  expect(result.body.oldest).toMatchObject({
    id: pending.id,
    confirmedCount: 2,
  });
  expect(item(pending.id)).toMatchObject({
    confirmedCount: 2,
    priority: "standard",
    repeated: false,
  });
  expect(item(openPost.id)).toMatchObject({ confirmedCount: 2 });
  expect(item(unrelated.id)).not.toHaveProperty("confirmedCount");
  expect(item(pilot.id)).not.toHaveProperty("confirmedCount");
  expect((await queue("overdue")).body.items).toMatchObject([
    { id: pending.id, confirmedCount: 2 },
  ]);
  const filtered = await read({ scope: "confirmed" }).expect(200);
  expect(filtered.body.confirmedCount).toBe(2);
  expect(filtered.body.events).toHaveLength(2);
  expect(filtered.body.events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        caseId: warning.id,
        confirmedAction: "warn",
        event: "reviewed",
      }),
      expect.objectContaining({
        caseId: removed.id,
        confirmedAction: "delete_post",
        event: "reviewed",
      }),
    ])
  );
  expect(
    (await read({ scope: "confirmed", caseId: pending.id })).body.events
  ).toEqual([]);
  for (const value of ["private", person.id, reporter.id, reviewer]) {
    expect(result.text).not.toContain(value);
    expect(filtered.text).not.toContain(value);
  }
  expect(await storage.getActiveBan(person.id)).toBeUndefined();
  expect(await storage.getActiveRestriction(person.id)).toBeUndefined();
});

it("ignores unconfirmed cases, mismatched decisions, automatic and interim limits, and reviews outside the window", async () => {
  const closed = {
    reporterId: reporter.id,
    reportedUserId: person.id,
    reasons: ["Spam"],
    status: "reviewed",
    reviewedBy: reviewer,
    reviewedAt: hoursAgo(24),
  };
  const [dismissed, auto, limit, old, future, flag, mismatch, valid] = await db
    .insert(userReports)
    .values([
      { ...closed, status: "dismissed" },
      closed,
      closed,
      { ...closed, reviewedAt: hoursAgo(91 * 24) },
      { ...closed, reviewedAt: hoursAgo(-1) },
      { ...closed, contextType: "auto" },
      closed,
      { ...closed, reviewedAt: hoursAgo(89 * 24) },
      closed,
    ])
    .returning();
  const action = {
    userId: person.id,
    createdBy: reviewer,
    action: "restrict",
    source: "admin",
    reason: "private",
  };
  await db
    .insert(moderationActions)
    .values([
      { ...action, reportId: dismissed.id },
      { ...action, reportId: auto.id, source: "auto" },
      { ...action, reportId: limit.id, reason: contactLimitReason },
      { ...action, reportId: old.id },
      { ...action, reportId: future.id },
      { ...action, reportId: flag.id },
      { ...action, reportId: mismatch.id, createdBy: reporter.id },
      { ...action, reportId: valid.id },
      action,
    ]);
  await storage.logAdminAction({
    action: "review_report",
    adminId: reviewer,
    targetType: "report",
    targetId: flag.id,
    details: { flagAssessment: "false_positive" },
  });
  const post = await storage.createPost({
    userId: person.id,
    content: "private",
  } as any);
  const review = await storage.reportPost(reporter.id, post.id, ["Spam"]);
  await resolveReport({
    kind: "post",
    id: review.id,
    action: "review",
    adminId: reviewer,
  });
  expect((await read({ scope: "confirmed" }).expect(200)).body).toMatchObject({
    confirmedCount: 1,
    events: [{ caseId: valid.id, confirmedAction: "restrict" }],
  });
});

it("keeps the account count across confirmed pages and excludes unrelated events", async () => {
  const reviewedAt = hoursAgo(1);
  const rows = await db
    .insert(userReports)
    .values(
      Array.from({ length: 26 }, () => ({
        reporterId: reporter.id,
        reportedUserId: person.id,
        reasons: ["Spam"],
        status: "reviewed",
        reviewedBy: reviewer,
        reviewedAt,
      }))
    )
    .returning();
  await db.insert(moderationActions).values(
    rows.map(({ id }) => ({
      reportId: id,
      userId: person.id,
      createdBy: reviewer,
      action: "warn",
      source: "admin",
      reason: "private",
    }))
  );
  const first = (await read({ scope: "confirmed" }).expect(200)).body;
  expect(first.confirmedCount).toBe(26);
  expect(first.events).toHaveLength(25);
  const second = (
    await read({ scope: "confirmed", cursor: first.next }).expect(200)
  ).body;
  expect(second.confirmedCount).toBe(26);
  expect(second.events).toHaveLength(1);
  expect(second.next).toBeNull();
  expect(
    new Set([...first.events, ...second.events].map((e) => e.caseId))
  ).toEqual(new Set(rows.map((r) => r.id)));
  const actions = (await read({ scope: "actions" }).expect(200)).body;
  expect(actions.confirmedCount).toBe(26);
  expect(
    actions.events.every((e: TimelineEvent) => e.confirmedAction === null)
  ).toBe(true);
});
