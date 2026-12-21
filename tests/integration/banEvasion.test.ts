import {sessionFromCookie} from "../helpers/auth";
import { beforeAll, beforeEach, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq, sql } from "drizzle-orm";
import {
  anonymousSessions,
  bannedUsers,
  banEvasionReviews,
  messages,
  moderationActions,
  signupMarkers,
  users,
} from "@shared/schema";
import { evasionReason } from "@shared/moderation";
import { createApp } from "../../server/app";
import { db, resetDb } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { queuePage } from "../../server/moderationQueue";
import {
  checkSignupForEvasion,
  expireSignupMarkers,
} from "../../server/banEvasion";
import { createUserLimiter } from "../../server/security";

let app: Express;
let adminCookie: string, csrf: string, staff: string;
beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  await initializeSupportbot();
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"])
    await createUserLimiter.resetKey(ip);
  const seeded = await seedAdminSession();
  adminCookie = seeded.adminCookie;
  staff = seeded.admin.userId;
  csrf = await storage.generateCsrfToken(staff);
});

const bio = "I read mystery novels by the window with coffee.";
async function signup(username: string, cookies = "", profile?: string) {
  const result = await request(app)
    .post("/api/users/anonymous")
    .set("Cookie", cookies)
    .send({ username, bio: profile, ageAttested: true, interests: ["Music"] })
    .expect(200);
  const budget = result.headers["set-cookie"]
    .find((s: string) => s.startsWith("signupBudget="))
    ?.split(";")[0];
  return {
    id: result.body.user.id as string,
    sessionToken: sessionFromCookie(result),
    username,
    budget,
    text: result.text,
  };
}
const ban = (id: string, expiresAt: Date | null = null) =>
  storage.banUser({ userId: id, bannedBy: staff, reason: "test", expiresAt });
const list = () =>
  request(app)
    .get("/api/admin/reports?status=pending")
    .set("Cookie", adminCookie);
const act = (id: string, action: string, extra = {}) =>
  request(app)
    .patch("/api/admin/reports/" + id + "/action")
    .set("Cookie", adminCookie)
    .set("X-CSRF-Token", csrf)
    .send({ action, ...extra });
const confirm = {
  flagAssessment: "confirmed",
  adminNotes: "Independent moderation evidence reviewed.",
};

it("limits a valid banned session, allows replies, and releases only its own restriction on dismissal", async () => {
  const first = await signup("first_user");
  await ban(first.id);
  const next = await signup("second_user", cookie(first) + "; " + first.budget);
  const restriction = await storage.getActiveRestriction(next.id);
  expect(restriction?.reason).toBe(evasionReason);
  expect(restriction!.expiresAt!.getTime() - Date.now()).toBeLessThanOrEqual(
    3601000
  );
  expect(await storage.getActiveBan(next.id)).toBeFalsy();
  const res = await list().expect(200);
  expect(res.body).toHaveLength(1);
  const [report] = res.body;
  expect(report.evasion.username).toBe(first.username);
  expect(report.evasion.limitUntil).toBeTruthy();
  expect(report.customReason).toContain("valid session");
  expect(await queuePage(0)).toMatchObject([
    { id: report.id, priority: "high" },
  ]);
  const [marker] = await db.select().from(signupMarkers);
  for (const raw of [
    first.sessionToken,
    first.budget.split("=")[1],
    marker.digest,
  ]) {
    expect(res.text).not.toContain(raw);
    expect(next.text).not.toContain(raw);
  }
  expect(next.text).not.toContain(first.username);
  expect(
    await checkSignupForEvasion(
      (await storage.getUser(next.id))!,
      "another",
      first.sessionToken
    )
  ).toBeUndefined();
  const peer = await createAuthedUser();
  const send = async (from: typeof peer, to: typeof peer) =>
    request(app)
      .post("/api/messages")
      .set("Cookie", cookie(from))
      .set("X-CSRF-Token", await storage.generateCsrfToken(from.id, from.sessionToken))
      .send({ receiverId: to.id, content: "Hello" });
  expect((await send(next, peer)).status).toBe(403);
  expect((await send(peer, next)).status).toBe(200);
  expect((await send(next, peer)).status).toBe(200);
  await act(report.id, "ban_user").expect(400);
  await act(report.id, "ban_user", { flagAssessment: "confirmed" }).expect(400);
  await act(report.id, "dismiss", { flagAssessment: "false_positive" }).expect(
    200
  );
  expect(await storage.getActiveRestriction(next.id)).toBeUndefined();
  expect(await db.select().from(banEvasionReviews)).toHaveLength(0);
  expect(await storage.getActiveBan(first.id)).toBeTruthy();
  await act(report.id, "ban_user", confirm).expect(409);
});

it("does not treat a shared network, a short bio or an arbitrary cookie as evidence", async () => {
  const first = await signup("shared_one", "", "Coffee");
  await ban(first.id);
  const next = await signup(
    "shared_two",
    "signupBudget=unknown; sessionToken=invalid",
    "Coffee"
  );
  expect(await storage.getActiveRestriction(next.id)).toBeUndefined();
  expect(await storage.getAllReports("pending")).toHaveLength(0);
});

it("flags cookie reuse for review only, even across networks, and expires markers", async () => {
  const first = await signup("marker_one");
  await db
    .update(users)
    .set({ signupIpHash: null })
    .where(eq(users.id, first.id));
  await ban(first.id);
  const next = await signup("marker_two", first.budget);
  const [r] = await storage.getAllReports("pending");
  expect(r.customReason).toContain("signup cookie");
  expect(await storage.getActiveRestriction(next.id)).toBeUndefined();
  await db.update(signupMarkers).set({ expiresAt: new Date(0) });
  await signup("marker_three", first.budget);
  expect(await storage.getAllReports("pending")).toHaveLength(1);
  await expireSignupMarkers();
  expect(await db.select().from(signupMarkers)).toHaveLength(1);
  await act(r.id, "ban_user", confirm).expect(200);
  expect(await storage.getActiveBan(next.id)).toBeTruthy();
});

it("requires both a matching network and a substantial bio for a recent profile match", async () => {
  const first = await signup("profile_one", "", bio);
  await ban(first.id);
  const second = await signup("profile_two", "", bio);
  const [r] = await storage.getAllReports("pending");
  expect(r.customReason).toContain("profile bio");
  expect((await list()).text).not.toContain(bio);
  expect(await storage.getActiveRestriction(second.id)).toBeUndefined();
  await db
    .update(bannedUsers)
    .set({ bannedAt: sql`now() - interval '8 days'` });
  await signup("profile_three", "", bio);
  await db
    .update(users)
    .set({ signupIpHash: "f".repeat(64) })
    .where(eq(users.id, first.id));
  await db.update(bannedUsers).set({ bannedAt: new Date() });
  await signup("profile_four", "", bio);
  expect(await storage.getAllReports("pending")).toHaveLength(1);
});

it("ignores expired sessions and expired or reversed bans", async () => {
  const first = await signup("expired");
  await ban(first.id, new Date(0));
  await signup("after_expiry", cookie(first));
  await db.update(bannedUsers).set({ expiresAt: null });
  await db
    .update(anonymousSessions)
    .set({ expiresAt: new Date(0) })
    .where(eq(anonymousSessions.userId, first.id));
  await signup("old_session", cookie(first));
  await storage.unbanUser(first.id);
  await signup("appealed", first.budget);
  expect(await storage.getAllReports("pending")).toHaveLength(0);
});

it("stops enforcement when the original ban is reversed and does not revive it on re-ban", async () => {
  const first = await signup("appeal_old");
  await ban(first.id);
  const next = await signup("appeal_new", cookie(first));
  const [r] = await storage.getAllReports("pending");
  expect(await storage.getActiveRestriction(next.id)).toBeTruthy();
  await storage.unbanUser(first.id);
  expect(await storage.getActiveRestriction(next.id)).toBeUndefined();
  expect((await list()).body[0].evasion).toBeUndefined();
  await db.update(bannedUsers).set({ isActive: true, bannedAt: new Date() });
  expect(await storage.getActiveRestriction(next.id)).toBeUndefined();
  await act(r.id, "ban_user", confirm).expect(409);
  await act(r.id, "dismiss").expect(200);
});

it("caps the limit at the source ban expiry and keeps unrelated restrictions", async () => {
  const first = await signup("short_old");
  const until = new Date(Date.now() + 120000);
  await ban(first.id, until);
  const next = await signup("short_new", cookie(first));
  const [r] = await storage.getAllReports("pending");
  expect((await storage.getActiveRestriction(next.id))?.expiresAt).toEqual(
    until
  );
  await db.insert(moderationActions).values({
    userId: next.id,
    action: "restrict",
    source: "admin",
    reason: "other",
    expiresAt: until,
  });
  await act(r.id, "dismiss").expect(200);
  expect((await storage.getActiveRestriction(next.id))?.reason).toBe("other");
});

it("keeps the prior account private in notices and removes links on erasure", async () => {
  const first = await signup("old_identity");
  await ban(first.id);
  const res = await request(app)
    .post("/api/users/anonymous")
    .set("Authorization", "Bearer " + first.sessionToken)
    .send({ username: "new_identity", ageAttested: true })
    .expect(200);
  const id = res.body.user.id;
  const bot = await storage.getBotUser("supportbot");
  const notices = await db
    .select()
    .from(messages)
    .where(eq(messages.receiverId, id));
  const notice = notices.find((m) => m.senderId === bot!.id)!;
  expect(notice.content).toContain("appeals@coffeeshop.chat");
  expect(notice.content).not.toContain(first.username);
  const data = JSON.stringify(await storage.exportUserData(id));
  expect(data).not.toContain(first.id);
  expect(data).not.toContain(first.username);
  expect(data).not.toContain(first.sessionToken);
  expect(await storage.getActiveRestriction(id)).toBeTruthy();
  await storage.deleteUserCompletely(first.id);
  expect(await storage.getActiveRestriction(id)).toBeUndefined();
  expect(await db.select().from(banEvasionReviews)).toHaveLength(0);
  expect((await list()).text).not.toContain(first.username);
  await storage.deleteUserCompletely(id);
  expect(await db.select().from(signupMarkers)).toHaveLength(0);
});

it("lets a temporary limit lapse while keeping the case available for review", async () => {
  const first = await signup("limited_old");
  await ban(first.id);
  const next = await signup("limited_new", cookie(first));
  await db
    .update(moderationActions)
    .set({ expiresAt: new Date(0) })
    .where(eq(moderationActions.userId, next.id));
  expect(await storage.getActiveRestriction(next.id)).toBeUndefined();
  const [r] = (await list()).body;
  expect(r.evasion).toMatchObject({
    username: first.username,
    limitUntil: null,
  });
  expect(await storage.getActiveBan(next.id)).toBeFalsy();
});
