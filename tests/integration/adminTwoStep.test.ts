import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, admins, adminActionLogs, adminBackupCodes, adminSessions } from "@shared/schema";
import { hashPassword } from "../../server/passwordUtils";
import { loginLimiter } from "../../server/security";
import { timeStep, totpCode } from "../../server/totp";
import { resetAdminTwoStep } from "../../server/adminTwoStep";

const EMAIL = "twostep@example.com";
const PASSWORD = "AdminPass1!";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) await (loginLimiter as any).resetKey(ip);
  const [user] = await db.insert(users).values({ username: "twostep_admin" }).returning();
  await db.insert(admins).values({
    userId: user.id, email: EMAIL, passwordHash: await hashPassword(PASSWORD), role: "super_admin", mustChangePassword: false,
  });
});
afterEach(() => { delete process.env.ADMIN_TWO_STEP_KEY; });
afterAll(async () => { await resetDb(); });

const adminRow = async () => (await db.select().from(admins).where(eq(admins.email, EMAIL)))[0];
const audit = async () => (await db.select().from(adminActionLogs)).map((r) => r.action);
const now = () => timeStep(Date.now());

async function signInWithPassword() {
  const agent = request.agent(app);
  const res = await agent.post("/api/admin/auth/login").send({ email: EMAIL, password: PASSWORD });
  return { agent, res };
}

/** Signs in for the first time and sets up the app; returns the secret and the backup codes. */
async function enrol() {
  const { agent, res } = await signInWithPassword();
  expect(res.body.step).toBe("setup");
  const setup = await agent.post("/api/admin/auth/two-step/setup").send({});
  const confirm = await agent.post("/api/admin/auth/two-step/setup/confirm").send({ code: totpCode(setup.body.secret, now()) });
  expect(confirm.status).toBe(200);
  const pendingCookie = res.get("set-cookie")![0].split(";")[0];
  expect(confirm.get("set-cookie")![0].split(";")[0]).not.toBe(pendingCookie);
  await request(app).get("/api/admin/csrf-token").set("Cookie",pendingCookie).expect(401);
  return { agent, secret: setup.body.secret as string, backupCodes: confirm.body.backupCodes as string[] };
}

describe("the password alone opens nothing", () => {
  it("login asks for set-up, and the half-open session is refused everywhere in the panel", async () => {
    const { agent, res } = await signInWithPassword();
    expect(res.status).toBe(200);
    expect(res.body.step).toBe("setup");
    for (const path of ["/api/admin/csrf-token", "/api/admin/reports", "/api/admin/users", "/api/admin/two-step"]) {
      const r = await agent.get(path);
      expect(r.status, path).toBe(401);
      expect(r.body.code, path).toBe("SECOND_STEP_REQUIRED");
    }
    const check = await agent.get("/api/admin/check-auth");
    expect(check.body).toEqual({ isAdmin: false, pendingStep: "setup" });
  });

  it("the half-open session lasts 10 minutes, not 24 hours", async () => {
    await signInWithPassword();
    const [session] = await db.select().from(adminSessions);
    expect(session.secondStepAt).toBeNull();
    const minutes = (session.expiresAt.getTime() - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThanOrEqual(10);
  });

  it("without a valid key, production-style, admin sign-in is switched off (503)", async () => {
    process.env.ADMIN_TWO_STEP_KEY = "not-a-key";
    const { res } = await signInWithPassword();
    expect(res.status).toBe(503);
    expect(await db.select().from(adminSessions)).toHaveLength(0);
  });
});

describe("setting up", () => {
  it("returns a key and a QR code; nothing is switched on until a code matches", async () => {
    const { agent } = await signInWithPassword();
    const setup = await agent.post("/api/admin/auth/two-step/setup").send({});
    expect(setup.status).toBe(200);
    expect(setup.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.body.otpauthUrl).toContain(`secret=${setup.body.secret}`);
    expect(setup.body.qrSvg).toContain("<svg");
    const row = await adminRow();
    expect(row.twoStepEnabledAt).toBeNull();
    expect(row.twoStepPendingSecret).toMatch(/^v1:/);
    expect(row.twoStepPendingSecret).not.toContain(setup.body.secret);

    const wrong = await agent.post("/api/admin/auth/two-step/setup/confirm").send({ code: "000000" });
    expect(wrong.status).toBe(401);
    expect((await adminRow()).twoStepEnabledAt).toBeNull();
  });

  it("a matching code switches it on, gives 10 backup codes once, and opens the panel", async () => {
    const { agent, secret, backupCodes } = await enrol();
    expect(backupCodes).toHaveLength(10);
    const row = await adminRow();
    expect(row.twoStepEnabledAt).not.toBeNull();
    expect(row.twoStepSecret).toMatch(/^v1:/);
    expect(row.twoStepSecret).not.toContain(secret);
    expect(row.twoStepPendingSecret).toBeNull();
    const stored = await db.select().from(adminBackupCodes);
    expect(stored).toHaveLength(10);
    for (const code of backupCodes) expect(stored.map((s) => s.codeHash)).not.toContain(code);

    expect((await agent.get("/api/admin/csrf-token")).status).toBe(200);
    expect((await agent.get("/api/admin/check-auth")).body.isAdmin).toBe(true);
    const [session] = await db.select().from(adminSessions);
    expect(session.secondStepAt).not.toBeNull();
    expect((session.expiresAt.getTime() - Date.now()) / 3600000).toBeGreaterThan(23);
    expect(await audit()).toContain("enable_two_step");
  });

  it("set-up is refused once it is already on", async () => {
    await enrol();
    const { agent, res } = await signInWithPassword();
    expect(res.body.step).toBe("code");
    expect((await agent.post("/api/admin/auth/two-step/setup").send({})).status).toBe(409);
  });
});

describe("signing in with a code", () => {
  it("a code from the app finishes the sign-in; the same code does not work twice", async () => {
    const { secret } = await enrol();
    const first = await signInWithPassword();
    expect(first.res.body.step).toBe("code");
    const code = totpCode(secret, now() + 1);
    const ok = await first.agent.post("/api/admin/auth/two-step/verify").send({ code });
    expect(ok.status).toBe(200);
    expect((await first.agent.get("/api/admin/csrf-token")).status).toBe(200);

    const again = await signInWithPassword();
    const replay = await again.agent.post("/api/admin/auth/two-step/verify").send({ code });
    expect(replay.status).toBe(401);
  });

  it("wrong codes count with wrong passwords; the fifth pauses sign-in for 15 minutes", async () => {
    const { secret } = await enrol();
    await request(app).post("/api/admin/auth/login").send({ email: EMAIL, password: "wrong-password" });
    const { agent } = await signInWithPassword();
    const tries = [];
    for (let i = 0; i < 4; i++) tries.push(await agent.post("/api/admin/auth/two-step/verify").send({ code: "000000" }));
    expect(tries.slice(0, 3).map((r) => [r.status, r.body.attemptsRemaining])).toEqual([[401, 3], [401, 2], [401, 1]]);
    expect(tries[3].status).toBe(403);
    expect(tries[3].body.lockedUntil).toBeTruthy();
    const right = await agent.post("/api/admin/auth/two-step/verify").send({ code: totpCode(secret, now() + 1) });
    expect(right.status).toBe(403);
  });

  it("the counter is cleared only by a complete sign-in", async () => {
    const { secret } = await enrol();
    const { agent } = await signInWithPassword();
    await agent.post("/api/admin/auth/two-step/verify").send({ code: "000000" });
    expect((await adminRow()).failedLoginAttempts).toBe(1);
    await agent.post("/api/admin/auth/two-step/verify").send({ code: totpCode(secret, now() + 1) });
    expect((await adminRow()).failedLoginAttempts).toBe(0);
  });

  it("a backup code works once, and its use is in the audit log", async () => {
    const { backupCodes } = await enrol();
    const first = await signInWithPassword();
    const ok = await first.agent.post("/api/admin/auth/two-step/verify").send({ backupCode: backupCodes[0].toUpperCase() });
    expect(ok.status).toBe(200);
    expect(ok.body.backupCodesLeft).toBe(9);
    expect(await audit()).toContain("two_step_backup_code_used");

    const again = await signInWithPassword();
    expect((await again.agent.post("/api/admin/auth/two-step/verify").send({ backupCode: backupCodes[0] })).status).toBe(401);
  });

  it("cancelling throws the half-open session away", async () => {
    await enrol();
    const { agent } = await signInWithPassword();
    expect((await agent.post("/api/admin/auth/two-step/cancel").send({})).status).toBe(200);
    expect((await agent.get("/api/admin/check-auth")).body).toEqual({ isAdmin: false });
  });
});

describe("in the panel", () => {
  async function panel() {
    const { agent, secret, backupCodes } = await enrol();
    const csrf = (await agent.get("/api/admin/csrf-token")).body.token as string;
    return { agent, secret, backupCodes, csrf };
  }

  it("shows when it was set up and how many backup codes are left", async () => {
    const { agent } = await panel();
    const r = await agent.get("/api/admin/two-step");
    expect(r.status).toBe(200);
    expect(r.body.backupCodesLeft).toBe(10);
    expect(new Date(r.body.enabledAt).getTime()).toBeGreaterThan(Date.now() - 60000);
  });

  it("new backup codes need a current code and cancel the old ones", async () => {
    const { agent, secret, backupCodes, csrf } = await panel();
    const refused = await agent.post("/api/admin/two-step/backup-codes").set("X-CSRF-Token", csrf).send({ code: "000000" });
    expect(refused.status).toBe(400);
    const made = await agent.post("/api/admin/two-step/backup-codes").set("X-CSRF-Token", csrf).send({ code: totpCode(secret, now() + 1) });
    expect(made.status).toBe(200);
    expect(made.body.backupCodes).toHaveLength(10);
    expect(made.body.backupCodes).not.toContain(backupCodes[0]);
    expect(await audit()).toContain("regenerate_backup_codes");

    const next = await signInWithPassword();
    expect((await next.agent.post("/api/admin/auth/two-step/verify").send({ backupCode: backupCodes[0] })).status).toBe(401);
  });

  it("moving to a new phone: the new app's codes work, the old app's stop", async () => {
    const { agent, secret, csrf } = await panel();
    const start = await agent.post("/api/admin/two-step/move").set("X-CSRF-Token", csrf).send({ code: totpCode(secret, now() + 1) });
    expect(start.status).toBe(200);
    const fresh = start.body.secret as string;
    expect(fresh).not.toBe(secret);
    expect(start.body.qrSvg).toContain("<svg");
    // The new app's first code is checked before anything changes.
    const wrong = await agent.post("/api/admin/two-step/move/confirm").set("X-CSRF-Token", csrf).send({ code: "000000" });
    expect(wrong.status).toBe(400);
    // The new app's code for the same 30 seconds is accepted: "once per step" is per secret.
    const done = await agent.post("/api/admin/two-step/move/confirm").set("X-CSRF-Token", csrf).send({ code: totpCode(fresh, now()) });
    expect(done.status).toBe(200);
    expect(await audit()).toContain("move_two_step");

    const oldApp = await signInWithPassword();
    expect((await oldApp.agent.post("/api/admin/auth/two-step/verify").send({ code: totpCode(secret, now() + 1) })).status).toBe(401);
    const newApp = await signInWithPassword();
    expect((await newApp.agent.post("/api/admin/auth/two-step/verify").send({ code: totpCode(fresh, now() + 1) })).status).toBe(200);
  });
});

describe("resetAdminTwoStep (the server command for a lost phone)", () => {
  it("clears the secret and the codes and signs the admin out everywhere", async () => {
    const { agent } = await enrol();
    const row = await adminRow();
    await resetAdminTwoStep(row.id);
    const after = await adminRow();
    expect(after.twoStepSecret).toBeNull();
    expect(after.twoStepEnabledAt).toBeNull();
    expect(await db.select().from(adminBackupCodes)).toHaveLength(0);
    expect(await db.select().from(adminSessions)).toHaveLength(0);
    expect((await agent.get("/api/admin/csrf-token")).status).toBe(401);
    const { res } = await signInWithPassword();
    expect(res.body.step).toBe("setup");
  });
});
