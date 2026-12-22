import { beforeAll, beforeEach, expect, it } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import type { Express } from "express";
import {
  admins,
  users,
  adminActionLogs,
  adminSessions,
  adminSignInAlerts,
} from "@shared/schema";
import { db, resetDb } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { generateTotpSecret, timeStep, totpCode } from "../../server/totp";
import { encryptSecret } from "../../server/adminTwoStepSecrets";
import { twoStepKey } from "../../server/adminTwoStep";

import { loginLimiter } from "../../server/security";
import { cleanupSafetyState } from "../../server/moderationAlerts";
import { randomUUID } from "crypto";

let app: Express;
type Staff = Awaited<ReturnType<typeof seedAdminSession>> & {
  headers: { Cookie: string; "X-CSRF-Token": string };
};
let mod: Staff, lead: Staff, secret: string;
async function staff(name: string, role: string) {
  const s = await seedAdminSession();
  await db
    .update(users)
    .set({ username: name })
    .where(eq(users.id, s.admin.userId));
  await db
    .update(admins)
    .set({ email: name + "@test.example", role })
    .where(eq(admins.id, s.admin.id));
  return {
    ...s,
    headers: {
      Cookie: s.adminCookie,
      "X-CSRF-Token": await storage.generateCsrfToken(s.admin.userId),
    },
  };
}
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  mod = await staff("caseworker", "moderator");
  lead = await staff("supervisor", "super_admin");
  secret = generateTotpSecret();
  await db
    .update(admins)
    .set({
      twoStepSecret: encryptSecret(secret, twoStepKey().key!),
      twoStepEnabledAt: new Date(),
    })
    .where(eq(admins.id, lead.admin.id));
});
const code = () => totpCode(secret, timeStep(Date.now()));
const endpoint = "/api/admin/sign-in-alerts";
const check = "/api/admin/check-auth";
const activity = "/api/admin/session/activity";
const sessions = "/api/admin/moderator-sessions";
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000);
const adjust = async (fields: Partial<typeof adminSessions.$inferInsert>) =>
  db
    .update(adminSessions)
    .set(fields)
    .where(eq(adminSessions.adminId, mod.admin.id));
const list = async (suffix = "") =>
  (
    await request(app)
      .get(endpoint + suffix)
      .set(lead.headers)
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
const status = async () =>
  (await request(app).get(check).set(mod.headers).expect(200)).body;
const pulse = (id: string) =>
  request(app).post(activity).set(mod.headers).send({ id });
const rows = () => db.select().from(adminSignInAlerts);

it("uses a verified session's interaction time, never last request or a client timestamp", async () => {
  await adjust({ secondStepAt: ago(29) });
  const { clock } = await status();
  expect(clock.remainingMs).toBeGreaterThan(0);
  expect(clock.remainingMs).toBeLessThanOrEqual(60000);
  mod.headers["X-CSRF-Token"] = (
    await request(app).get("/api/admin/csrf-token").set(mod.headers).expect(200)
  ).body.token;
  expect((await status()).clock.remainingMs).toBeLessThanOrEqual(60000);
  await request(app)
    .post(activity)
    .set("Cookie", mod.adminCookie)
    .send({ id: clock.id })
    .expect(403);
  await request(app)
    .post(activity)
    .set(mod.headers)
    .send({ id: clock.id, at: Date.now() })
    .expect(400);
  await pulse(randomUUID()).expect(401);
  const refreshed = (await pulse(clock.id).expect(200)).body.clock;
  expect(refreshed.remainingMs).toBeGreaterThan(1790000);
  expect(refreshed.absolute).toBe(false);
  await adjust({ expiresAt: ago(-1) });
  const absolute = (await pulse(clock.id).expect(200)).body.clock;
  expect(absolute.remainingMs).toBeLessThanOrEqual(60000);
  expect(absolute.absolute).toBe(true);
  await adjust({ expiresAt: ago(1) });
  await pulse(clock.id).expect(401);
});
it("rejects late updates, filters idle sessions and removes them during cleanup", async () => {
  const { clock } = await status();
  await adjust({ lastInteractionAt: ago(30), lastSeenAt: new Date() });
  expect(await status()).toEqual({ isAdmin: false });
  await pulse(clock.id).expect(401);
  await request(app).get("/api/admin/csrf-token").set(mod.headers).expect(401);
  const panel = await request(app).get(sessions).set(lead.headers).expect(200);
  expect(panel.text).not.toContain(clock.id);
  await cleanupSafetyState();
  expect(
    await db.select().from(adminSessions).where(eq(adminSessions.id, clock.id))
  ).toHaveLength(0);
});

const login = async (
  agent: ReturnType<typeof request.agent>,
  ua = "Chrome/100 (Macintosh) private-agent"
) => {
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"])
    await (loginLimiter as any).resetKey(ip);
  await agent
    .post("/api/admin/auth/login")
    .set("User-Agent", ua)
    .send({ email: "caseworker@test.example", password: "AdminPass1!" })
    .expect(200);
};
const two = "/api/admin/auth/two-step";
async function enroll() {
  const agent = request.agent(app);
  await login(agent);
  expect(await rows()).toHaveLength(0);
  await agent.post(activity).send({ id: randomUUID() }).expect(401);
  const setup = await agent
    .post(two + "/setup")
    .send({})
    .expect(200);
  const confirm = await agent
    .post(two + "/setup/confirm")
    .send({ code: totpCode(setup.body.secret, timeStep(Date.now())) })
    .expect(200);
  const cookie = confirm
    .get("set-cookie")!
    .find((v: string) => v.startsWith("adminBrowser_"))!;
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Strict/i);
  expect(cookie).toContain("Path=" + two);
  const marker = cookie.split(";")[0].split("=")[1];
  expect((await rows())[0].browserHash).not.toBe(marker);
  return { agent, backup: confirm.body.backupCodes, marker };
}
it("recognizes the browser after logout, requires two steps again and alerts on another browser or device", async () => {
  const { agent, backup } = await enroll();
  const csrf = (await agent.get("/api/admin/csrf-token")).body.token;
  await agent
    .post("/api/admin/auth/logout")
    .set("X-CSRF-Token", csrf)
    .send({})
    .expect(200);
  expect((await list()).items[0].active).toBe(false);
  await login(agent);
  await agent
    .post(two + "/verify")
    .send({ backupCode: "wrong" })
    .expect(401);
  expect((await agent.get(check)).body.pendingStep).toBe("code");
  await agent
    .post(two + "/verify")
    .send({ backupCode: backup[0] })
    .expect(200);
  expect(await rows()).toHaveLength(1);
  const fresh = request.agent(app);
  await login(fresh);
  await fresh
    .post(two + "/verify")
    .send({ backupCode: backup[1] })
    .expect(200);
  expect((await list()).items[0]).toMatchObject({
    backup: true,
    active: true,
    device: "Chrome on macOS",
  });
  await login(agent, "Firefox/3");
  await agent
    .post(two + "/verify")
    .send({ backupCode: backup[2] })
    .expect(200);
  expect(await rows()).toHaveLength(3);
});
it("expires recognition after 90 days without deleting alert history and clears recognition on forced logout", async () => {
  const { agent, backup } = await enroll();
  await db.update(adminSignInAlerts).set({ signedInAt: ago(91 * 24 * 60) });
  await login(agent);
  await agent
    .post(two + "/verify")
    .send({ backupCode: backup[0] })
    .expect(200);
  expect(await rows()).toHaveLength(2);
  await cleanupSafetyState();
  expect((await rows()).filter((r) => r.browserHash)).toHaveLength(1);
  await request(app)
    .post(sessions + "/" + mod.admin.id)
    .set(lead.headers)
    .send({
      action: "revoke_all",
      reason: "Checking account access",
      confirmed: true,
      code: code(),
      revision: null,
    })
    .expect(200);
  expect((await rows()).every((r) => r.browserHash === null)).toBe(true);
  expect((await list()).items.every((r: any) => !r.active)).toBe(true);
});
it("protects sign-in reviews, redacts secrets and records a concern without ending the session", async () => {
  const { marker } = await enroll();
  const [alert] = await rows();
  await request(app).get(endpoint).expect(401);
  for (const path of [endpoint, endpoint + "/count"])
    await request(app).get(path).set(mod.headers).expect(403);
  const queue = await list();
  expect(queue.items[0]).toMatchObject({
    username: "caseworker",
    canReview: true,
    own: false,
    backup: false,
  });
  for (const value of [
    marker,
    alert.browserHash!,
    "private-agent",
    "@test.example",
    "sessionToken",
    "browserHash",
  ])
    expect(JSON.stringify(queue)).not.toContain(value);
  const review = endpoint + "/" + alert.id + "/review";
  const data = { confirmed: true, outcome: "concern", code: code() };
  await request(app).post(review).set(mod.headers).send(data).expect(403);
  await request(app)
    .post(review)
    .set("Cookie", lead.adminCookie)
    .send(data)
    .expect(403);
  await request(app)
    .post(review)
    .set(lead.headers)
    .send({ ...data, confirmed: false })
    .expect(400);
  await request(app)
    .post(review)
    .set(lead.headers)
    .send({ ...data, code: code() })
    .expect(200);
  expect((await rows())[0].browserHash).toBeNull();
  expect((await list("/count")).total).toBe(0);
  expect((await list("?reviewed=true")).items[0]).toMatchObject({
    active: true,
    outcome: "concern",
    reviewer: "supervisor",
  });
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "review_admin_sign_in"));
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    adminId: lead.admin.userId,
    targetId: alert.id,
    details: { outcome: "concern" },
  });
});
it("allows self-review only for a sole active super admin and prevents stale decisions", async () => {
  const [record] = await db
    .insert(adminSignInAlerts)
    .values({ adminId: lead.admin.id, sessionId: randomUUID(), backup: false })
    .returning();
  expect((await list()).items[0]).toMatchObject({ own: true, canReview: true });
  const other = await staff("second", "super_admin");
  expect((await list()).items[0].canReview).toBe(false);
  const review = () =>
    request(app)
      .post(endpoint + "/" + record.id + "/review")
      .set(lead.headers)
      .send({ confirmed: true, outcome: "expected", code: code() });
  await review().expect(409);
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, other.admin.id));
  const freshCode = () =>
    db
      .update(admins)
      .set({ twoStepLastStep: null })
      .where(eq(admins.id, lead.admin.id));
  await freshCode();
  await review().expect(200);
  await freshCode();
  await review().expect(409);
  expect((await list("?reviewed=true")).items[0].outcome).toBe("expected");
});
