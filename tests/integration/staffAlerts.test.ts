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
  staffAlerts,
  serverSettings,
  messages,
} from "@shared/schema";
import { defaultThresholds } from "@shared/staffAlerts";
import { storage } from "../../server/storage";
import { createApp } from "../../server/app";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { scanStaffAlerts } from "../../server/staffSignals";
import { db, resetDb } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";

const path = "/api/admin/staff-alerts";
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
const list = async (stage = "open") =>
  (await request(app).get(path).query({ stage }).set(lead.headers).expect(200))
    .body;
const open = (id: string, by = lead) =>
  request(app)
    .get(path + "/" + id)
    .set(by.headers);
const resolve = (id: string, viewId: string, by = lead) =>
  request(app)
    .post(path + "/" + id + "/resolve")
    .set(by.headers)
    .send({
      viewId,
      confirmed: true,
      outcome: "expected",
      note: "Reviewed assignment records",
    });
const log = (
  i: number,
  action = "ban_user",
  details: object = {},
  createdAt = new Date()
) =>
  db.insert(adminActionLogs).values({
    adminId: actor.id,
    action,
    targetId: accounts[i],
    targetType: "user",
    createdAt,
    details: { ...details, reason: "private moderation note" },
    ipAddress: "private hash",
  });
const settings = (values: object, previous: object = defaultThresholds) =>
  request(app)
    .post(path + "/thresholds")
    .set(lead.headers)
    .send({
      previous,
      thresholds: { ...defaultThresholds, ...values },
      confirmed: true,
    });
it("detects individual ban bursts, excludes bulk and stale actions and protects the investigation and outcome", async () => {
  await request(app).get(path).expect(401);
  await request(app)
    .get(path + "/count")
    .set(actor.headers)
    .expect(403);
  await request(app).get(path).set(actor.headers).expect(403);
  await request(app)
    .post(path + "/thresholds")
    .set(actor.headers)
    .send({})
    .expect(403);
  await request(app)
    .post(path + "/thresholds")
    .set("Cookie", lead.headers.Cookie)
    .send({})
    .expect(403);
  await settings({ volume: 1 }).expect(400);
  await settings({ volume: 3 }).expect(200);
  await settings({ volume: 4 }).expect(409);
  await log(0);
  await log(0);
  await log(1);
  await log(2, "ban_user", { bulk: true });
  await log(3, "ban_user", {}, new Date(Date.now() - 16 * 60_000));
  expect((await list()).open).toBe(0);
  await log(4, "suspend_user");
  await Promise.all([scanStaffAlerts(), scanStaffAlerts()]);
  const queue = await list();
  expect(queue.items).toMatchObject([
    { rule: "volume", count: 3, moderator: "moderator1" },
  ]);
  expect(queue.thresholds.volume).toBe(3);
  const id = queue.items[0].id;
  await open(id, actor).expect(403);
  const res = await open(id).expect(200);
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.body.events).toHaveLength(3);
  expect(res.text + JSON.stringify(queue)).not.toMatch(
    /private hash|private moderation note|member2"|member3"/
  );
  await resolve(id, res.body.viewId, actor).expect(403);
  await request(app)
    .post(path + "/" + id + "/resolve")
    .set("Cookie", lead.headers.Cookie)
    .send({})
    .expect(403);
  await resolve(id, accounts[3]).expect(409);
  await db
    .update(admins)
    .set({ role: "super_admin" })
    .where(eq(admins.userId, actor.id));
  await open(id, actor).expect(404);
  expect(
    (await request(app).get(path).set(actor.headers).expect(200)).body.items
  ).toEqual([]);
  await resolve(id, res.body.viewId, actor).expect(409);
  await log(5);
  await resolve(id, res.body.viewId).expect(409);
  const updated = await open(id).expect(200);
  expect(updated.body.count).toBe(4);
  await db
    .update(adminActionLogs)
    .set({ createdAt: new Date(0) })
    .where(eq(adminActionLogs.id, updated.body.viewId));
  await resolve(id, updated.body.viewId).expect(409);
  const fresh = (await open(id)).body;
  const results = await Promise.all([
    resolve(id, fresh.viewId),
    resolve(id, fresh.viewId),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await list()).items).toEqual([]);
  expect((await list("closed")).items).toHaveLength(1);
  expect((await open(id)).body).toMatchObject({
    reviewedBy: "supervisor",
    note: "Reviewed assignment records",
    outcome: "expected",
  });
  const audit = (await storage.getAdminActions()).filter(
    (a) => a.action === "resolve_staff_alert"
  );
  expect(audit).toHaveLength(1);
  expect(JSON.stringify(audit)).not.toContain("Reviewed assignment records");
  expect(await storage.getActiveBan(actor.id)).toBeUndefined();
  expect((await storage.getAdminByUserId(actor.id))?.role).toBe("super_admin");
  await log(8);
  await log(9);
  await log(10);
  expect((await list()).items[0].id).not.toBe(id);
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
it("counts distinct outside views at read time, exempting normal triage, own work, empty evidence and second reviews", async () => {
  await settings({ evidence: 2 }).expect(200);
  const view = (id: string) =>
    request(app)
      .post("/api/admin/reports/" + id + "/evidence")
      .send({ purpose: "handoff" })
      .set(actor.headers)
      .expect(200);
  const assigned = await evidence(0, peer);
  await view(assigned);
  await view(assigned);
  await db
    .delete(moderationCaseWork)
    .where(eq(moderationCaseWork.reportId, assigned));
  await view(await evidence(1));
  await view(await evidence(2, actor));
  await view(await evidence(3, actor, true));
  const other = await evidence(4, peer);
  await db
    .update(moderationCaseWork)
    .set({ requestedBy: lead.id })
    .where(eq(moderationCaseWork.reportId, other));
  await view(other);
  await view(accounts[6]);
  expect((await list()).open).toBe(0);
  await view(await evidence(5, peer, true));
  const { items } = await list();
  expect(items).toMatchObject([{ rule: "evidence", count: 2 }]);
  const detail = await open(items[0].id).expect(200);
  expect(detail.body.events).toContainEqual(
    expect.objectContaining({ accountId: accounts[0], caseId: assigned })
  );
  expect(detail.text).toContain("closed by another moderator");
  expect(detail.text).toContain("claimed by another moderator");
  expect(detail.text).not.toContain("private evidence");
});
it("attributes only actual manual reversals to the same original moderator", async () => {
  await settings({ reversals: 2 }).expect(200);
  async function undo(i: number, issuer: Staff) {
    await storage.banUserWithHistory(
      { userId: accounts[i], bannedBy: issuer.id, reason: "private" },
      { createdBy: issuer.id, reason: "private" }
    );
    await request(app)
      .post("/api/admin/users/" + accounts[i] + "/unban")
      .set(actor.headers)
      .expect(200);
  }
  await undo(1, peer);
  await undo(2, actor);
  await undo(3, lead);
  await request(app)
    .post("/api/admin/users/" + accounts[1] + "/unban")
    .set(actor.headers)
    .expect(200);
  await log(4, "unban_user", { appealId: accounts[1] });
  await log(5, "unban_user", {
    manualLift: true,
    issuer: peer.id,
    correction: true,
  });
  expect((await list()).open).toBe(0);
  await undo(6, peer);
  const { items } = await list();
  expect(items).toMatchObject([{ rule: "reversals", count: 2 }]);
  const detail = (await open(items[0].id)).body;
  expect(detail.events.map((e: any) => e.issuer)).toEqual([
    "moderator2",
    "moderator2",
  ]);
});
it("requires both the minimum count and the share of enforcement on one account", async () => {
  for (let i = 1; i <= 7; i++) await log(i, "warn_user");
  for (let i = 0; i < 4; i++) await log(0, "restrict_user");
  expect((await list()).open).toBe(0);
  await log(0, "warn_user");
  expect((await list()).items).toMatchObject([
    { rule: "repeated", count: 5, total: 12 },
  ]);
});
it("counts a final urgent decision once and requires the configured dismissal sample and percentage", async () => {
  async function close(i: number, dismissed: boolean, urgent = true) {
    const [r] = await db
      .insert(userReports)
      .values({
        reporterId: accounts[15],
        reportedUserId: accounts[i],
        reasons: [urgent ? "Child abuse or exploitation" : "Spam"],
        status: dismissed ? "dismissed" : "reviewed",
        reviewedAt: new Date(),
        reviewedBy: actor.id,
      })
      .returning();
    await db.insert(adminActionLogs).values([
      {
        adminId: actor.id,
        action: dismissed ? "dismiss_report" : "review_report",
        targetId: r.id,
        targetType: "report",
        details: {},
      },
      {
        adminId: actor.id,
        action: "review_report",
        targetId: r.id,
        targetType: "report",
        details: { viewedEvidence: true },
      },
    ]);
  }
  for (let i = 0; i < 9; i++) await close(i, i < 8);
  await close(9, true, false);
  expect((await list()).open).toBe(0);
  await close(10, false);
  expect((await list()).items).toMatchObject([
    { rule: "dismissals", count: 8, total: 10 },
  ]);
});
it("flags accepted friends and prior two-way chats, ignoring one-way messages and pending requests", async () => {
  const pending = await storage.createFriendRequest(accounts[0], actor.id);
  await storage.acceptFriendRequest(pending.id, actor.id);
  await storage.createFriendRequest(actor.id, accounts[1]);
  await db.insert(messages).values(
    [
      [accounts[2], actor.id],
      [actor.id, accounts[2]],
      [accounts[3], actor.id],
    ].map(([senderId, receiverId]) => ({
      senderId,
      receiverId,
      content: "secret conversation",
      createdAt: new Date(Date.now() - 60_000),
    }))
  );
  for (let i = 0; i < 4; i++) await log(i, "warn_user");
  const { items } = await list();
  expect(items).toMatchObject([{ rule: "conflict", count: 2 }]);
  const r = await open(items[0].id).expect(200);
  expect(r.text).toContain("accepted friendship");
  expect(r.text).toContain("prior two-way chat");
  expect(r.text).not.toMatch(
    /secret conversation|private hash|member1"|member3"/
  );
  expect(JSON.stringify(await db.select().from(staffAlerts))).not.toContain(
    "secret conversation"
  );
});

const adminEvent = (
  action: string,
  targetId: string,
  minutesAgo = 1,
  details: object = {},
  adminId = actor.id
) =>
  db.insert(adminActionLogs).values({
    adminId,
    action,
    targetType: "admin",
    targetId,
    createdAt: new Date(Date.now() - minutesAgo * 60000),
    details: {
      reason: "private justification",
      sessionId: "private session",
      ...details,
    },
    ipAddress: "private hash",
  });
const promote = () =>
  db
    .update(admins)
    .set({ role: "super_admin" })
    .where(eq(admins.userId, actor.id));

it("counts completed exports per administrator, protects review and only shows safe row counts", async () => {
  await promote();
  await adminEvent("view_security_audit", actor.id);
  await adminEvent("export_security_audit", actor.id, 61);
  await adminEvent("export_security_audit", actor.id, -5);
  await adminEvent("export_security_audit", lead.id, 1, {}, lead.id);
  await adminEvent("export_security_audit", actor.id, 15, { rows: 23 });
  await adminEvent("export_security_audit", actor.id, 10, {
    rows: "private text",
  });
  expect((await list()).open).toBe(0);
  await adminEvent("export_security_audit", peer.id, 5, {
    rows: 500,
    administrator: peer.id,
  });
  await Promise.all([scanStaffAlerts(), scanStaffAlerts()]);
  const queue = await list();
  expect(queue.items).toMatchObject([
    { rule: "exports", count: 3, threshold: "3 or more" },
  ]);
  const id = queue.items[0].id;
  await request(app)
    .get(path + "/count")
    .set(actor.headers)
    .expect(200, { open: 0 });
  await open(id, actor).expect(404);
  const detail = await open(id).expect(200);
  expect(detail.body.events.map((event: any) => event.exportRows)).toEqual([
    500,
    null,
    23,
  ]);
  expect(detail.text).not.toMatch(/private|moderator2|example.com/);
  await resolve(id, detail.body.viewId, actor).expect(409);
  await adminEvent("export_security_audit", actor.id, 2, { rows: 20 });
  await resolve(id, detail.body.viewId).expect(409);
  const updated = await open(id).expect(200);
  expect(updated.body.count).toBe(4);
  await resolve(id, updated.body.viewId).expect(200);
  expect((await list()).open).toBe(0);
  expect((await list("closed")).items).toHaveLength(1);
  expect((await storage.getAdminByUserId(actor.id))?.suspendedAt).toBeNull();
});

it("counts distinct moderators affected by permanent edits, temporary grants and early revocations", async () => {
  await promote();
  await adminEvent("change_moderator_access", peer.id, 25);
  await adminEvent("grant_temporary_access", peer.id, 10);
  await adminEvent("change_moderator_access", accounts[0], 31);
  await adminEvent("review_moderator_access", accounts[1]);
  await adminEvent("decide_sensitive_access", accounts[2]);
  await adminEvent("manage_moderator_sessions", accounts[3]);
  await adminEvent("grant_temporary_access", accounts[4], 4, {}, lead.id);
  await adminEvent("change_moderator_access", accounts[5]);
  await adminEvent("revoke_temporary_access", accounts[6]);
  await adminEvent("change_moderator_access", accounts[7]);
  expect((await list()).open).toBe(0);
  await adminEvent("grant_temporary_access", accounts[8]);
  const queue = await list();
  expect(queue.items).toMatchObject([{ rule: "permissions", count: 5 }]);
  const detail = await open(queue.items[0].id).expect(200);
  expect(detail.body.events).toHaveLength(5);
  expect(detail.body.events).toContainEqual(
    expect.objectContaining({
      label: "Granted temporary access",
      staffTarget: "moderator2",
      accountId: null,
    })
  );
  expect(detail.body.events).toContainEqual(
    expect.objectContaining({
      label: "Revoked temporary access",
      staffTarget: "member6",
    })
  );
  expect(detail.text).not.toMatch(/private|member0"|member4"/);
});

it("attributes separate requests to their requester, including resubmissions for the same moderator", async () => {
  await promote();
  const submit = (n: number, minutes: number, by = actor) =>
    adminEvent(
      "request_sensitive_access",
      peer.id,
      minutes,
      { requestId: accounts[n] },
      by.id
    );
  await submit(0, 1441);
  await submit(1, 120);
  await submit(1, 119);
  await submit(2, 90);
  await submit(3, 60, lead);
  await adminEvent("decide_sensitive_access", peer.id, 50, {
    decision: "withdrawn",
  });
  expect((await list()).open).toBe(0);
  await submit(4, 40);
  const queue = await list();
  expect(queue.items).toMatchObject([
    { rule: "requests", moderator: "moderator1", count: 3 },
  ]);
  const detail = await open(queue.items[0].id).expect(200);
  expect(detail.body.events.map((e: any) => e.staffTarget)).toEqual([
    "moderator2",
    "moderator2",
    "moderator2",
  ]);
  expect(
    detail.text + JSON.stringify(await db.select().from(staffAlerts))
  ).not.toMatch(/private|withdrawn|requestId/);
  expect(detail.text).not.toContain(accounts[4]);
});

it("preserves older customized thresholds and enforces new settings and stale-write checks", async () => {
  const {
    exports: oldExports,
    permissions,
    requests,
    ...legacy
  } = defaultThresholds;
  await db
    .insert(serverSettings)
    .values({
      key: "staff_alert_thresholds",
      value: { ...legacy, evidence: 9, volume: 7 },
    });
  const previous = { ...defaultThresholds, evidence: 9, volume: 7 };
  expect((await list()).thresholds).toEqual(previous);
  await settings({ exports: 1 }, previous).expect(400);
  await settings({ permissions: 51 }, previous).expect(400);
  await settings({ requests: 2.5 }, previous).expect(400);
  const next = { ...previous, exports: 2, requests: 2, permissions: 2 };
  await settings(next, previous).expect(200);
  await settings({ permissions: 4 }, previous).expect(409);
  await promote();
  for (const target of [peer.id, accounts[0]]) {
    await adminEvent("export_security_audit", target);
    await adminEvent("request_sensitive_access", target);
    await adminEvent("grant_temporary_access", target);
  }
  const queue = await list();
  expect(queue.thresholds).toEqual(next);
  expect(queue.items.map((item: any) => item.rule).sort()).toEqual([
    "exports",
    "permissions",
    "requests",
  ]);
});
