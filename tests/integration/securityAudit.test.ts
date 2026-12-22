import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Express } from "express";
import request from "supertest";
import { beforeAll, beforeEach, it, expect, vi } from "vitest";
import {
  admins,
  users,
  adminActionLogs,
  adminSignInAlerts,
  moderatorInactivitySuspensions,
} from "@shared/schema";
import { auditMaxRows } from "@shared/securityAudit";
import { createApp } from "../../server/app";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { encryptSecret } from "../../server/adminTwoStepSecrets";
import { twoStepKey } from "../../server/adminTwoStep";
import { generateTotpSecret, timeStep, totpCode } from "../../server/totp";
import { storage } from "../../server/storage";
import { db, resetDb } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";

const path = "/api/admin/security-audit";
const dates = { from: "2025-03-01", to: "2025-03-02" };
let app: Express,
  lead: Awaited<ReturnType<typeof seedAdminSession>>,
  mod: typeof lead;
let secret: string, headers: Record<string, string>;
const code = () => totpCode(secret, timeStep(Date.now()));
const download = (extra: object = {}) =>
  request(app)
    .post(path + "/export")
    .set(headers)
    .send({ ...dates, source: "all", code: code(), confirmed: true, ...extra });
beforeAll(async () => {
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  lead = await seedAdminSession();
  secret = generateTotpSecret();
  await db
    .update(admins)
    .set({
      email: "lead@example.com",
      twoStepSecret: encryptSecret(secret, twoStepKey().key!),
      twoStepEnabledAt: new Date(),
    })
    .where(eq(admins.id, lead.admin.id));
  await db
    .update(users)
    .set({ username: "Supervisor" })
    .where(eq(users.id, lead.admin.userId));
  headers = {
    Cookie: lead.adminCookie,
    "X-CSRF-Token": await storage.generateCsrfToken(lead.admin.userId),
  };
  mod = await seedAdminSession();
  await db
    .update(admins)
    .set({ role: "moderator" })
    .where(eq(admins.id, mod.admin.id));
});
async function fixtures() {
  const targetId = randomUUID();
  const requestId = randomUUID();
  await db.insert(adminActionLogs).values(
    [
      {
        adminId: mod.admin.userId,
        action: "before_window",
        createdAt: new Date("2025-02-28T23:59:59.999Z"),
      },
      {
        adminId: mod.admin.userId,
        action: "open_case",
        createdAt: new Date("2025-03-01T00:00:00Z"),
      },
      {
        adminId: lead.admin.userId,
        action: "decide_sensitive_access",
        createdAt: new Date("2025-03-02T23:59:59.999Z"),
      },
      {
        adminId: lead.admin.userId,
        action: "after_window",
        createdAt: new Date("2025-03-03T00:00:00Z"),
      },
    ].map((row) => ({
      ...row,
      targetId,
      targetType: "admin",
      ipAddress: "private hash",
      details: {
        decision: "rejected",
        reason: "secret text",
        requestId,
        sessionId: "session secret",
        code: "private code",
      },
    }))
  );
  await db.insert(adminSignInAlerts).values({
    adminId: mod.admin.id,
    sessionId: randomUUID(),
    device: "private device",
    browserHash: "private browser",
    backup: true,
    signedInAt: new Date("2025-03-01T06:00:00+06:00"),
  });
  await db.insert(moderatorInactivitySuspensions).values({
    adminId: mod.admin.id,
    suspendedAt: new Date("2025-03-02T23:00:00Z"),
    deadline: new Date("2025-03-02T22:00:00Z"),
    sessionsEnded: 1,
  });
  return { targetId, requestId };
}
it("requires a super admin, CSRF, confirmation and a fresh code for downloads", async () => {
  await request(app).get(path).query(dates).expect(401);
  await request(app)
    .get(path)
    .set("Cookie", mod.adminCookie)
    .query(dates)
    .expect(403);
  await request(app)
    .post(path + "/export")
    .set("Cookie", mod.adminCookie)
    .send({})
    .expect(403);
  await request(app)
    .post(path + "/export")
    .set("Cookie", lead.adminCookie)
    .send({})
    .expect(403);
  for (const extra of [
    { confirmed: false },
    { code: "" },
    { source: "details" },
    { administrator: "not-an-id" },
    { includeDetails: true },
  ])
    await download(extra).expect(400);
  await fixtures();
  const fresh = code();
  await download({ code: fresh }).expect(200);
  await download({ code: fresh }).expect(403);
});
it("validates inclusive calendar days and rejects empty or oversized reports without partial data", async () => {
  for (const extra of [
    { from: "2025-02-29" },
    { from: "2025-03-03" },
    { to: "2099-04-01" },
    { from: "2025-01-01", to: "2025-04-01" },
  ]) {
    await request(app)
      .get(path)
      .set(headers)
      .query({ ...dates, ...extra })
      .expect(400);
    await download(extra).expect(400);
  }
  await request(app)
    .get(path)
    .set(headers)
    .query({ from: "2025-01-01", to: "2025-03-31" })
    .expect(200);
  await download().expect(409);
  await db
    .update(admins)
    .set({ twoStepLastStep: null })
    .where(eq(admins.id, lead.admin.id));
  await db.execute(sql`INSERT INTO admin_action_logs(admin_id,target_id,action,target_type,created_at)
 SELECT ${mod.admin.userId},${
    lead.admin.userId
  },'open_case','admin','2025-03-01' FROM generate_series(1,${
    auditMaxRows + 1
  }::int)`);
  const result = await download().expect(413);
  expect(result.headers["content-disposition"]).toBeUndefined();
  expect(
    await db
      .select()
      .from(adminActionLogs)
      .where(eq(adminActionLogs.action, "export_security_audit"))
  ).toHaveLength(0);
});
it("includes each source at the correct UTC instant, exports only safe columns and audits the download", async () => {
  const { requestId, targetId } = await fixtures();
  const summary = await request(app)
    .get(path)
    .set(headers)
    .query(dates)
    .expect(200);
  expect(summary.headers["cache-control"]).toContain("no-store");
  expect(summary.body.administrators).toEqual(
    expect.arrayContaining([
      {
        userId: mod.admin.userId,
        username: "test_admin_user",
        actions: 1,
        signIns: 1,
        suspensions: 1,
      },
      {
        userId: lead.admin.userId,
        username: "Supervisor",
        actions: 1,
        signIns: 0,
        suspensions: 0,
      },
    ])
  );
  const result = await download().expect(200);
  expect(result.headers["content-type"]).toContain("text/csv");
  expect(result.headers["content-disposition"]).toBe(
    'attachment; filename="security-audit-2025-03-01-to-2025-03-02.csv"'
  );
  expect(result.headers["cache-control"]).toContain("no-store");
  expect(result.headers["x-audit-row-count"]).toBe("4");
  const lines = result.text.trim().split("\r\n");
  expect(lines).toHaveLength(5);
  expect(lines[1]).toContain("2025-03-02T23:59:59.999000Z");
  expect(lines[1]).toContain(
    '"' + targetId + '","rejected","' + requestId + '"'
  );
  expect(lines[2]).toContain("automatic_inactivity_suspension");
  expect(lines[3]).toContain("open_case");
  expect(lines[4]).toContain("sign_in_alert");
  expect(lines[4]).toContain("2025-03-01T00:00:00.000000Z");
  expect(result.text + summary.text).not.toMatch(
    /before_window|after_window|private|secret|example.com|backup|session_id|ip_address/
  );
  const [audit] = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "export_security_audit"));
  expect(audit.adminId).toEqual(lead.admin.userId);
  expect(audit.details).toEqual({ ...dates, source: "all", rows: 4 });
});
it("filters by user ID across admin tables and safely quotes spreadsheet formulas and non-ASCII names", async () => {
  await fixtures();
  await db
    .update(users)
    .set({ username: '\t=SUM(1,2)"\nবাংলা' })
    .where(eq(users.id, mod.admin.userId));
  const result = await download({ administrator: mod.admin.userId }).expect(
    200
  );
  expect(result.headers["x-audit-row-count"]).toBe("3");
  expect(result.text).not.toContain("Supervisor");
  expect(result.text).toContain('"\' =SUM(1,2)"" বাংলা"');
  expect(result.text.trim().split("\r\n")).toHaveLength(4);
  expect(result.text).not.toContain("decide_sensitive_access");
});
it.each([
  ["actions", "open_case"],
  ["signIns", "sign_in_alert"],
  ["suspensions", "automatic_inactivity_suspension"],
])("selects only %s for one moderator", async (source, event) => {
  await fixtures();
  const result = await download({
    administrator: mod.admin.userId,
    source,
  }).expect(200);
  expect(result.headers["x-audit-row-count"]).toBe("1");
  expect(result.text).toContain(event);
});

it("withholds CSV data if the transaction recording the export rolls back", async () => {
  await fixtures();
  const transact = db.transaction.bind(db);
  let reachedAudit = false;
  const failure = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      const [audit] = await tx
        .select()
        .from(adminActionLogs)
        .where(eq(adminActionLogs.action, "export_security_audit"));
      reachedAudit = !!audit;
      throw new Error("Simulated commit failure");
    })
  );
  try {
    const response = await download().expect(503);
    expect(reachedAudit).toBe(true);
    expect(response.headers["content-disposition"]).toBeUndefined();
    expect(response.text).not.toMatch(/open_case|Supervisor|Simulated/);
    expect(
      await db
        .select()
        .from(adminActionLogs)
        .where(eq(adminActionLogs.action, "export_security_audit"))
    ).toHaveLength(0);
  } finally {
    failure.mockRestore();
  }
});

it("exports emergency mail test outcomes without contact identifiers", async () => {
  const id = randomUUID();
  await db.execute(sql`INSERT INTO reviewer_emergency_tests(id,recipient_hash,outcome,finished_at)
    VALUES (${id},'private-contact-hash','accepted',now())`);
  await db.insert(adminActionLogs).values({
    id,
    adminId: lead.admin.userId,
    targetId: id,
    targetType: "emergency_test",
    action: "test_reviewer_emergency_mail",
    createdAt: new Date("2025-03-01T12:00:00Z"),
  });
  await db.insert(adminActionLogs).values({
    adminId: lead.admin.userId,
    targetId: id,
    targetType: "emergency_test",
    action: "confirm_reviewer_emergency_mail",
    details: { outcome: "confirmed", private: "private-receipt" },
    createdAt: new Date("2025-03-01T12:05:00Z"),
  });
  const result = await download().expect(200);
  expect(result.text).toContain(
    '"confirm_reviewer_emergency_mail","emergency_test","' +
      id +
      '","confirmed"'
  );
  expect(result.text).not.toContain("private-receipt");
  expect(result.text).toContain(
    '"test_reviewer_emergency_mail","emergency_test","' + id + '","accepted"'
  );
  expect(result.text).not.toContain("private-contact-hash");
});
