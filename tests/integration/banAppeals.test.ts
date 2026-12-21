import { beforeAll, beforeEach, it, expect } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq, sql } from "drizzle-orm";
import {
  admins,
  users,
  userCredentials,
  banAppeals,
  bannedUsers,
} from "@shared/schema";
import { reportAppealPolicy } from "@shared/banAppeals";
import { createApp } from "../../server/app";
import { hashPassword } from "../../server/passwordUtils";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { storage } from "../../server/storage";
import { closeInactiveAppeals } from "../../server/banAppeals";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";

let app: Express, person: TestUser;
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
let a: Staff, token: string;
async function second() {
  await db
    .update(users)
    .set({ username: "original_staff" })
    .where(eq(users.id, a.id));
  await db.update(admins).set({ email: "first@example.com" });
  return staff();
}
const path = "/api/ban-appeal",
  queue = "/api/admin/ban-appeals";
const statement = "Private explanation from the account owner";
const ban = (policy = "standard") =>
  storage.banUserWithHistory(
    {
      userId: person.id,
      bannedBy: a.id,
      reason: "private staff reason",
      appealPolicy: policy,
      expiresAt: null,
    },
    { reason: "private", createdBy: a.id }
  );
const get = () =>
  request(app).get(path).set("Cookie", cookie(person)).expect(200);
const submit = (version: string, extra = {}) =>
  request(app)
    .post(path)
    .set("Cookie", cookie(person))
    .set("X-CSRF-Token", token)
    .send({ version, statement, ...extra });
const list = (s: Staff) => request(app).get(queue).set(s.headers).expect(200);
const view = (s: Staff, id: string) =>
  request(app)
    .get(queue + "/" + id)
    .set(s.headers);
const decide = (s: Staff, id: string, outcome = "lifted", solo = false) =>
  request(app)
    .post(queue + "/" + id + "/decision")
    .set(s.headers)
    .send({ outcome, confirmReview: true, solo });
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  a = await staff();
  person = await createAuthedUser();
  token = await storage.generateCsrfToken(person.id, person.sessionToken);
});

it("keeps banned sessions out of the app and exposes only their own eligibility and status", async () => {
  await ban();
  const me = await request(app)
    .get("/api/users/me")
    .set("Cookie", cookie(person))
    .expect(403);
  expect(me.body.code).toBe("ACCOUNT_BANNED");
  expect(me.text).not.toContain("private");
  token = (
    await request(app)
      .get("/api/csrf-token")
      .set("Cookie", cookie(person))
      .expect(200)
  ).body.csrfToken;
  await request(app).get(path).expect(401);
  const res = await get();
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.text).not.toContain("private staff reason");
  expect(res.body.ban).not.toHaveProperty("reason");
  const { version } = res.body.ban;
  await request(app)
    .post(path)
    .set("Cookie", cookie(person))
    .send({ version, statement })
    .expect(403);
  await submit(version, { userId: person.id }).expect(400);
  await submit(version, { statement: "tiny" }).expect(400);
  await submit(version, { statement: "x".repeat(1001) }).expect(400);
  const other = await createAuthedUser();
  await request(app)
    .post(path)
    .set("Cookie", cookie(other))
    .set("X-CSRF-Token", await storage.generateCsrfToken(other.id, other.sessionToken))
    .send({ version, statement })
    .expect(409);
  const results = await Promise.all([submit(version), submit(version)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect((await get()).body.ban.status).toBe("pending");
  await request(app).get(queue).set("Cookie", cookie(person)).expect(401);
  await request(app)
    .post("/api/logout")
    .set("Cookie", cookie(person))
    .expect(200);
});

it("allows verified returning users to reach appeal status without a profile or chat access", async () => {
  const email = "appeal@example.com",
    password = "CorrectPass!9";
  await db.insert(userCredentials).values({
    userId: person.id,
    email,
    passwordHash: await hashPassword(password),
    emailVerified: true,
  });
  await ban();
  const agent = request.agent(app);
  const login = await agent
    .post("/api/auth/login")
    .send({ email, password })
    .expect(403);
  expect(login.body).toMatchObject({
    code: "ACCOUNT_BANNED",
    reviewSession: true,
  });
  expect(login.body.user).toBeUndefined();
  expect(login.body.sessionToken).toBeUndefined();
  await agent.get("/api/users/active").expect(403);
  await agent.get(path).expect(200);
});

it("requires an audited review and different moderator, allows only one decision, and removes the private text", async () => {
  const b = await second();
  await ban();
  const { version } = (await get()).body.ban;
  await submit(version).expect(201);
  const res = await list(b);
  expect(res.text).not.toContain("private staff reason");
  expect(res.text).not.toContain(statement);
  const { id } = res.body.items[0];
  await decide(b, id).expect(409);
  expect((await view(a, id).expect(200)).body.review).toBe("blocked");
  await decide(a, id, "lifted", true).expect(409);
  expect((await view(b, id).expect(200)).body).toMatchObject({
    statement,
    review: "independent",
  });
  await request(app)
    .post(queue + "/" + id + "/decision")
    .set("Cookie", b.headers.Cookie)
    .send({ outcome: "lifted", confirmReview: true })
    .expect(403);
  const results = await Promise.all([decide(b, id), decide(b, id)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await storage.getActiveBan(person.id)).toBeUndefined();
  expect((await db.select().from(banAppeals))[0]).toMatchObject({
    status: "lifted",
    statement: null,
    decidedBy: b.id,
  });
  expect((await list(b)).body.items).toHaveLength(0);
  const logs = await storage.getAdminActions();
  expect(logs.filter((l) => l.action === "unban_user")).toHaveLength(1);
  expect(JSON.stringify(logs)).not.toContain(statement);
});

it("requires an explicit solo exception and leaves an upheld ban active", async () => {
  await ban();
  const { version } = (await get()).body.ban;
  await submit(version).expect(201);
  const { id } = (await list(a)).body.items[0];
  expect((await view(a, id)).body.review).toBe("solo");
  await decide(a, id, "upheld").expect(409);
  await decide(a, id, "upheld", true).expect(200);
  expect((await get()).body.ban.status).toBe("upheld");
  await submit(version).expect(409);
  expect(await storage.getActiveBan(person.id)).toBeDefined();
});

it("never accepts stale submissions or lifts a replacement ban and purges inactive appeals", async () => {
  await ban();
  const { version } = (await get()).body.ban;
  await submit(version).expect(201);
  const { id } = (await list(a)).body.items[0];
  await view(a, id).expect(200);
  await storage.unbanUser(person.id);
  await ban();
  await decide(a, id, "lifted", true).expect(409);
  await submit(version).expect(409);
  expect((await list(a)).body.items).toHaveLength(0);
  const updated = (await get()).body.ban;
  expect(updated.version).not.toBe(version);
  await submit(updated.version).expect(201);
  await db
    .update(bannedUsers)
    .set({ expiresAt: sql`now() AT TIME ZONE 'UTC' - interval '1 minute'` });
  await closeInactiveAppeals();
  expect(
    (await db.select().from(banAppeals)).every(
      (r) => r.status === "closed" && r.statement === null
    )
  ).toBe(true);
});

it("keeps child-safety, age and unclassified bans out of the in-app queue", async () => {
  expect(
    reportAppealPolicy({ contextType: "auto", reasons: ["auto: csae, link"] })
  ).toBe("child_safety");
  expect(
    reportAppealPolicy({
      contextType: "auto",
      reasons: ["safety: grooming_review"],
    })
  ).toBe("child_safety");
  expect(
    reportAppealPolicy({
      contextType: "profile",
      reasons: ["Suspected underage account"],
    })
  ).toBe("age");
  expect(
    reportAppealPolicy({
      contextType: "conversation",
      reasons: ["Inappropriate contact with minors"],
    })
  ).toBe("child_safety");
  for (const policy of ["child_safety", "age", "legacy"]) {
    await ban(policy);
    await submit((await get()).body.ban.version).expect(409);
    await storage.unbanUser(person.id);
  }
  expect((await list(a)).body.items).toHaveLength(0);
});

it("applies the right category when staff ban from a report after a successful appeal", async () => {
  const reporter = await createAuthedUser();
  const confirmed = async () => {
    const { body } = await request(app)
      .get("/api/admin/users/" + person.id + "/risk-timeline?scope=confirmed")
      .set(a.headers)
      .expect(200);
    expect(body.confirmedCount).toBe(body.events.length);
    return body.events;
  };
  const decideReport = async (reason: string) => {
    const report = await storage.reportUserDetailed(reporter.id, person.id, [
      reason,
    ]);
    await request(app)
      .patch("/api/admin/reports/" + report.id + "/action")
      .set(a.headers)
      .send({ action: "ban_user", adminNotes: "Confirmed coordinated abuse" })
      .expect(200);
    return report.id;
  };
  const original = await decideReport("Spam");
  expect(await confirmed()).toMatchObject([
    { caseId: original, confirmedAction: "ban" },
  ]);
  const first = (await get()).body.ban;
  expect(first.policy).toBe("standard");
  await submit(first.version).expect(201);
  expect(await confirmed()).toEqual([]);
  const overview = await request(app)
    .get("/api/admin/moderation")
    .set(a.headers)
    .expect(200);
  expect(overview.body.appeals).toBe(1);
  const { id } = (await list(a)).body.items[0];
  await view(a, id).expect(200);
  await decide(a, id, "lifted", true).expect(200);
  expect(await confirmed()).toEqual([]);
  const replacement = await decideReport("Child abuse or exploitation");
  expect(await confirmed()).toMatchObject([
    { caseId: replacement, confirmedAction: "ban" },
  ]);
  const next = (await get()).body.ban;
  expect(next.policy).toBe("child_safety");
  expect(next.version).not.toBe(first.version);
  await submit(next.version).expect(409);
  await storage.unbanUser(person.id);
  expect(await confirmed()).toEqual([]);
});

it("restores the queue indicator only after an appealed report ban is upheld", async () => {
  const reporter = await createAuthedUser();
  const open = () =>
    storage.reportUserDetailed(reporter.id, person.id, ["Spam"]);
  for (const action of ["warn_user", "ban_user"]) {
    const report = await open();
    await request(app)
      .patch("/api/admin/reports/" + report.id + "/action")
      .set(a.headers)
      .send({ action, adminNotes: "Confirmed coordinated abuse" })
      .expect(200);
  }
  const pending = await open();
  const check = async () => {
    const { body } = await request(app)
      .get("/api/admin/moderation")
      .set(a.headers)
      .expect(200);
    expect(body.oldest.id).toBe(pending.id);
    return body.oldest.confirmedCount;
  };
  expect(await check()).toBe(2);
  await submit((await get()).body.ban.version).expect(201);
  expect(await check()).toBeUndefined();
  const { id } = (await list(a)).body.items[0];
  await view(a, id).expect(200);
  await decide(a, id, "upheld", true).expect(200);
  expect(await check()).toBe(2);
});
