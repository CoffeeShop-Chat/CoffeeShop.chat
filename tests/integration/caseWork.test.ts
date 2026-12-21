import { beforeAll, beforeEach, it, expect } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import {
  admins,
  users,
  moderationCaseWork,
  userReports,
  postReports,
} from "@shared/schema";
import { createApp } from "../../server/app";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { storage } from "../../server/storage";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";

let app: Express, reporter: TestUser, person: TestUser;
async function staff() {
  const s = await seedAdminSession();
  return {
    id: s.admin.userId,
    headers: {
      Cookie: s.adminCookie,
      "X-CSRF-Token": await storage.generateCsrfToken(s.admin.userId),
    },
  };
}
type Staff = Awaited<ReturnType<typeof staff>>;
let a: Staff, b: Staff;
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  a = await staff();
  await db
    .update(users)
    .set({ username: "first_staff" })
    .where(eq(users.id, a.id));
  await db
    .update(admins)
    .set({ email: "first@example.com", role: "moderator" });
  b = await staff();
  [person, reporter] = await Promise.all([
    createAuthedUser(),
    createAuthedUser(),
  ]);
});
const base = "/api/admin/moderation";
const work = (s: Staff, id: string, action: string, kind = "user") =>
  request(app)
    .post(base + "/" + kind + "/" + id + "/work")
    .set(s.headers)
    .send({ action });
const resolve = (s: Staff, id: string, action = "dismiss", post = false) =>
  request(app)
    .patch("/api/admin/" + (post ? "post-" : "") + "reports/" + id + "/action")
    .set(s.headers)
    .send({ action, adminNotes: "private staff note" });
const queue = () =>
  request(app)
    .get(base + "?deadline=attention")
    .set(a.headers)
    .expect(200);
const file = () =>
  storage.reportUserDetailed(
    reporter.id,
    person.id,
    ["Spam"],
    "private complaint"
  );

it("protects claims and activity, rejects invalid actions and prevents single-reviewer dead ends", async () => {
  const { id } = await file();
  const path = base + "/user/" + id;
  await request(app)
    .get(path + "/activity")
    .set("Cookie", cookie(person))
    .expect(401);
  await request(app)
    .post(path + "/work")
    .send({ action: "claim" })
    .expect(401);
  await request(app)
    .post(path + "/work")
    .set("Cookie", a.headers.Cookie)
    .send({ action: "claim" })
    .expect(403);
  await work(a, id, "reassign").expect(400);
  await work(a, id, "claim", "post").expect(409);
  await work(a, "bad", "claim").expect(400);
  await db.delete(admins).where(eq(admins.userId, b.id));
  await work(a, id, "escalate").expect(409);
  await work(a, id, "claim").expect(200);
  await resolve(a, id).expect(200);
  await work(a, id, "claim").expect(409);
});

it("serializes competing claims and decisions and keeps activity free of notes, emails and evidence", async () => {
  const { id } = await file();
  const results = await Promise.all([
    work(a, id, "claim"),
    work(b, id, "claim"),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const [owner, other] = results[0].status === 200 ? [a, b] : [b, a];
  const first = results.find((r) => r.status === 200)!.body.work;
  expect(first.mine).toBe(true);
  expect(Date.parse(first.until) - Date.now()).toBeGreaterThan(29 * 60000);
  await work(other, id, "renew").expect(409);
  await work(other, id, "release").expect(409);
  await work(other, id, "escalate").expect(409);
  await resolve(other, id, "ban_user").expect(409);
  expect(await storage.getActiveBan(person.id)).toBeUndefined();
  await work(owner, id, "renew").expect(200);
  await work(owner, id, "release").expect(200);
  await work(other, id, "claim").expect(200);
  const decisions = await Promise.all([
    resolve(other, id, "warn_user"),
    resolve(other, id, "restrict_user"),
  ]);
  expect(decisions.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await storage.getModerationHistory(person.id)).toHaveLength(1);
  expect(await db.select().from(moderationCaseWork)).toHaveLength(0);
  const activity = await request(app)
    .get(base + "/user/" + id + "/activity")
    .set(a.headers)
    .expect(200);
  expect(activity.headers["cache-control"]).toBe("no-store");
  // Both decisions race. Restricting for a first spam report overrides
  // the recommended warning, which changes the review's activity label.
  const warned = decisions[0].status === 200;
  const events = activity.body.events.map((e: any) => e.event);
  expect(events).toEqual(
    expect.arrayContaining([
      "Claimed case",
      "Renewed claim",
      "Released case",
      warned ? "Issued warning" : "Applied restriction",
      warned ? "Completed review" : "Overrode guidance",
    ])
  );
  expect(events).not.toContain(
    warned ? "Applied restriction" : "Issued warning"
  );
  expect(activity.body.events.some((e: any) => e.actor === "first_staff")).toBe(
    true
  );
  for (const secret of [
    "private",
    "example.com",
    person.id,
    reporter.username,
    a.id,
    b.id,
  ])
    expect(activity.text).not.toContain(secret);
});

it("escalates unattended urgent work automatically and makes an expired claim available without moving the deadline", async () => {
  const { id } = await storage.reportUserDetailed(reporter.id, person.id, [
    "Doxxing",
  ]);
  await db
    .update(userReports)
    .set({ reportTimestamp: new Date(Date.now() - 21 * 3600000) });
  const start = (await queue()).body;
  expect(start.counts).toMatchObject({ attention: 1, soon: 1 });
  expect(start.items[0]).toMatchObject({
    id,
    claimed: false,
    needsAttention: true,
  });
  await work(a, id, "claim").expect(200);
  const mine = await request(app)
    .get(base + "?deadline=mine")
    .set(a.headers)
    .expect(200);
  expect(mine.body.items).toMatchObject([{ id, claimed: true, mine: true }]);
  expect(mine.body.counts.mine).toBe(1);
  expect(
    (
      await request(app)
        .get(base + "?deadline=mine")
        .set(b.headers)
        .expect(200)
    ).body.items
  ).toEqual([]);
  const poll = base + "/user/work?ids=" + id;
  await request(app).get(poll).expect(401);
  await request(app)
    .get(base + "/user/work?ids=invalid")
    .set(b.headers)
    .expect(400);
  const refreshed = await request(app).get(poll).set(b.headers).expect(200);
  expect(refreshed.body).toMatchObject([
    { id, work: { mine: false, owner: "first_staff" } },
  ]);
  expect(refreshed.text).not.toContain("Doxxing");
  const claimed = (await queue()).body;
  expect(claimed.items).toEqual([]);
  expect(claimed.counts).toMatchObject({ attention: 0, soon: 1, urgent: 1 });
  await db.update(moderationCaseWork).set({ claimUntil: new Date(0) });
  expect((await queue()).body.items[0].dueAt).toEqual(start.items[0].dueAt);
  await work(a, id, "renew").expect(409);
  await work(b, id, "claim").expect(200);
  await resolve(a, id).expect(409);
  await resolve(b, id).expect(200);
  expect((await queue()).body.counts.attention).toBe(0);
});

it("requires an independent decision on an escalated safety report even after release", async () => {
  const { id } = await storage.reportUserDetailed(reporter.id, person.id, [
    "Suspected underage account",
  ]);
  await work(a, id, "claim").expect(200);
  const res = await work(a, id, "escalate").expect(200);
  expect(res.body.work).toMatchObject({
    owner: null,
    mine: false,
    requestedByMe: true,
    secondReview: true,
  });
  await work(a, id, "claim").expect(409);
  await resolve(a, id, "ban_user").expect(409);
  expect(await storage.getActiveBan(person.id)).toBeUndefined();
  await work(b, id, "escalate").expect(409);
  await work(b, id, "claim").expect(200);
  await work(b, id, "release").expect(200);
  await resolve(a, id).expect(409);
  await resolve(b, id).expect(200);
  expect((await storage.getReportById(id))?.reviewedBy).toBe(b.id);
});

it("hands off posts without changing report reasons, guards deletion, and updates the risk timeline", async () => {
  const post = await storage.createPost({
    userId: person.id,
    content: "private content",
  } as any);
  const { id } = await storage.reportPost(reporter.id, post.id, ["Spam"]);
  await db
    .update(postReports)
    .set({ reportTimestamp: new Date(Date.now() - 26 * 3600000) });
  await work(a, id, "claim", "post").expect(200);
  await resolve(b, id, "delete_post", true).expect(409);
  expect((await storage.getAllPostReports())[0].post.deleted).toBe(false);
  await work(a, id, "escalate", "post").expect(200);
  expect((await queue()).body.items).toMatchObject([
    {
      id,
      secondReview: true,
      claimed: false,
      priority: "urgent",
      deadline: "overdue",
    },
  ]);
  const list = await request(app)
    .get("/api/admin/post-reports")
    .set(b.headers)
    .expect(200);
  expect(list.body[0]).toMatchObject({
    reasons: ["Spam"],
    work: { secondReview: true, requestedByMe: false },
  });
  const timeline = await request(app)
    .get("/api/admin/users/" + person.id + "/risk-timeline")
    .set(b.headers)
    .expect(200);
  expect(timeline.body.events).toContainEqual(
    expect.objectContaining({
      event: "escalate",
      deadline: "overdue",
      priority: "urgent",
    })
  );
  await resolve(a, id, "delete_post", true).expect(409);
  await resolve(b, id, "delete_post", true).expect(200);
  expect((await storage.getAllPostReports())[0].post.deleted).toBe(true);
  expect(await db.select().from(moderationCaseWork)).toHaveLength(0);
});

it("releases a removed moderator's claim and cascades assignment deletion with the report", async () => {
  const { id } = await file();
  await work(a, id, "claim").expect(200);
  await db.delete(admins).where(eq(admins.userId, a.id));
  await work(b, id, "claim").expect(200);
  await db.delete(userReports).where(eq(userReports.id, id));
  expect(await db.select().from(moderationCaseWork)).toHaveLength(0);
  expect(
    (
      await request(app)
        .get(base + "/user/" + id + "/activity")
        .set(b.headers)
        .expect(200)
    ).body.events
  ).toEqual([]);
});
