import { deliverLockdownAlerts } from "../../server/lockdownAlerts";
import { recordBlock } from "../../server/lockdownIncidents";
import { refreshLockdownStreams, closeLockdownStreams } from "../../server/lockdownStream";
import { spikeLimit } from "@shared/adminLockdown";
import { defaultThresholds } from "@shared/staffAlerts";
import { auditDay } from "@shared/securityAudit";
import { deliverAccessAlerts } from "../../server/accessRequestAlerts";
import { expireTemporaryAccess } from "../../server/temporaryAccess";
import { canUse } from "../../server/permissionQueries";
import { pauseOverdueReviews } from "../../server/moderatorReviews";
import {
  suspendInactiveModerators,
  warnInactiveModerators,
} from "../../server/moderatorInactivity";
import { loginLimiter } from "../../server/security";
import { sql } from "drizzle-orm";
import { beginAdminSession } from "../../server/adminSessionSecurity";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import type { Express } from "express";
import {
  admins,
  users,
  adminActionLogs,
  adminSessions,
  moderatorInactivitySuspensions,
  moderatorTemporaryGrants,
  moderatorAccessRequests,
  moderationCaseWork,
  userReports,
  moderationApprovals,
} from "@shared/schema";
import {
  defaultModeratorPermissions,
  permissionKeys,
} from "@shared/adminPermissions";
import { db, resetDb } from "../helpers/testDb";
import { staff, reviewer, type Staff } from "../helpers/adminStaff";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { generateTotpSecret, timeStep, totpCode } from "../../server/totp";
import { encryptSecret } from "../../server/adminTwoStepSecrets";
import { twoStepKey } from "../../server/adminTwoStep";

const path = "/api/admin/moderator-access";
let app: Express;
let mod: Staff, lead: Staff, secret: string;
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
const change = (extra: object = {}, actor = lead, id = mod.admin.id) =>
  request(app)
    .put(path + "/" + id)
    .set(actor.headers)
    .send({
      reason: "Rotating the support team",
      confirmed: true,
      revision: null,
      permissions: ["support"],
      code: code(),
      ...extra,
    });
const setPermissions = (permissions: string[]) =>
  db.update(admins).set({ permissions }).where(eq(admins.id, mod.admin.id));
const get = (endpoint: string, actor = mod) =>
  request(app)
    .get("/api/admin/" + endpoint)
    .set(actor.headers);
it("lists only moderators and returns effective permissions without exposing sign-in data", async () => {
  await get("moderator-access").expect(403);
  await change({}, mod).expect(403);
  const res = await get("moderator-access", lead).expect(200);
  expect(res.body.items).toHaveLength(1);
  expect(res.body.items[0]).toMatchObject({
    username: "caseworker",
    revision: null,
    permissions: defaultModeratorPermissions,
    enrolled: false,
  });
  expect(res.text).not.toMatch(/email|[Ss]ecret|[Pp]assword|[Cc]ode/);
  expect((await get("check-auth").expect(200)).body.admin.permissions).toEqual(
    defaultModeratorPermissions
  );
  expect((await get("check-auth", lead)).body.admin.permissions).toEqual(
    permissionKeys
  );
  await get("join-policy").expect(403);
  await request(app)
    .delete("/api/admin/users/" + lead.admin.userId)
    .set(mod.headers)
    .expect(403);
  await change({}, lead, lead.admin.id).expect(409);
});
it("rejects missing CSRF, invalid grants, missing reasons, stale revisions and reused authenticator codes", async () => {
  await request(app)
    .put(path + "/" + mod.admin.id)
    .set("Cookie", lead.adminCookie)
    .send({})
    .expect(403);
  for (const permissions of [
    ["super_admin"],
    ["bans"],
    ["cases", "cases"],
    ["evidence"],
    ["deleteAccounts"],
  ])
    await change({ permissions }).expect(400);
  await change({ reason: "short" }).expect(400);
  await change({ confirmed: false }).expect(400);
  await change({ code: "" }).expect(400);
  const current = code();
  await change({ revision: mod.admin.userId, code: current }).expect(409);
  await change({ code: current }).expect(403);
  expect(await db.select().from(adminActionLogs)).toHaveLength(0);
  await get("users").expect(200);
});
it("revokes full and pending sessions, releases casework, cancels unexecuted bans and preserves emergency review", async () => {
  const id = mod.admin.userId;
  const [target, other] = await db
    .insert(users)
    .values([{ username: "target" }, { username: "other" }])
    .returning();
  const [report] = await db
    .insert(userReports)
    .values({
      reportedUserId: target.id,
      reporterId: other.id,
      reasons: ["Spam"],
    })
    .returning();
  await db.insert(moderationCaseWork).values({
    reportId: report.id,
    userReportId: report.id,
    ownerId: id,
    requestedBy: lead.admin.userId,
    claimUntil: new Date(Date.now() + 60000),
  });
  const base = {
    requestedBy: id,
    reason: "Staff action",
    targets: [target.id],
    expiresAt: new Date(Date.now() + 60000),
  };
  await db.insert(moderationApprovals).values([
    { ...base, kind: "bulk" },
    { ...base, kind: "emergency", reportId: report.id },
  ]);
  await db.insert(adminSessions).values({
    adminId: mod.admin.id,
    sessionToken: "pending",
    expiresAt: new Date(Date.now() + 60000),
  });
  const fresh = code();
  await change({ code: fresh }).expect(200);
  await get("users").expect(401);
  expect(await storage.getAdminSession("pending")).toBeUndefined();
  expect((await db.select().from(moderationCaseWork))[0]).toMatchObject({
    ownerId: null,
    requestedBy: lead.admin.userId,
  });
  expect(
    (await db.select().from(moderationApprovals)).map((a) => [a.kind, a.status])
  ).toEqual(
    expect.arrayContaining([
      ["bulk", "cancelled"],
      ["emergency", "pending"],
    ])
  );
  const [log] = await db.select().from(adminActionLogs);
  expect(log).toMatchObject({
    adminId: lead.admin.userId,
    targetId: id,
    action: "change_moderator_access",
    details: {
      previous: defaultModeratorPermissions,
      permissions: ["support"],
      reason: "Rotating the support team",
    },
  });
  expect(JSON.stringify(log.details)).not.toContain(fresh);
  const row = (await get("moderator-access", lead)).body.items[0];
  expect(row).toMatchObject({
    changedBy: "supervisor",
    permissions: ["support"],
  });
  expect(row.revision).toBeTruthy();
});
it("checks every sensitive path for case-only, support-only and empty grants", async () => {
  const id = mod.admin.userId;
  await setPermissions(["cases"]);
  await get("reports").expect(200);
  for (const url of [
    "users",
    "users/" + id + "/same-network",
    "users/" + id + "/risk-timeline",
    "ban-appeals",
    "approvals",
    "reports/" + id + "/evidence",
    "quality-reviews",
    "ip-bans",
    "reports/" + id + "/contact-review",
    "trivia/stats",
    "invite-requests",
    "support/bug-reports",
  ])
    await get(url).expect(403);
  for (const url of [
    "users/" + id + "/ban",
    "users/" + id + "/unban",
    "users/bulk-ban",
    "ip-bans",
    "reports/" + id + "/evidence",
    "reports/" + id + "/age-verification",
    "moderation/user/" + id + "/summary",
    "approvals/" + id + "/decision",
    "ban-appeals/" + id + "/decision",
  ])
    await request(app)
      .post("/api/admin/" + url)
      .set(mod.headers)
      .send({})
      .expect(403);
  for (const action of ["ban_user", "suspend_user"])
    await request(app)
      .patch("/api/admin/reports/" + id + "/action")
      .set(mod.headers)
      .send({ action })
      .expect(403);
  await setPermissions(["support"]);
  await get("reports").expect(403);
  await get("support/bug-reports").expect(200);
  const counts = await get("support/question-counts").expect(200);
  expect(counts.body).toEqual({ asked: 0, unanswered: 0, since: null });
  await setPermissions([]);
  await get("support/bug-reports").expect(403);
  await get("support/question-counts").expect(403);
  await get("csrf-token").expect(200);
  await get("two-step").expect(200);
  await get("moderation").expect(403);
});
it("prevents a password-only session from inspecting or editing permissions", async () => {
  await db
    .update(adminSessions)
    .set({ secondStepAt: null })
    .where(eq(adminSessions.adminId, lead.admin.id));
  await get("moderator-access", lead).expect(401);
  await change().expect(401);
});

it("keeps reporter profiles and post coordinates out of case-only lists", async () => {
  const [author, other] = await db
    .insert(users)
    .values([
      {
        username: "author",
        email: "private@example.com",
        latitude: 22,
        longitude: 44,
      },
      { username: "other" },
    ])
    .returning();
  await db.insert(userReports).values({
    reportedUserId: other.id,
    reporterId: author.id,
    reasons: ["Spam"],
  });
  await storage.createPost({
    userId: author.id,
    content: "example post",
    latitude: 22,
    longitude: 44,
  } as Parameters<typeof storage.createPost>[0]);
  await setPermissions(["cases"]);
  const report = (await get("reports").expect(200)).body[0];
  expect(report.reporter).toEqual({ id: author.id, username: "author" });
  const post = (await get("posts").expect(200)).body[0];
  expect(post.content).toBe("example post");
  expect(post).not.toHaveProperty("latitude");
  expect(post.author).not.toHaveProperty("longitude");
  expect(post.author).not.toHaveProperty("email");
});

const sessions = "/api/admin/moderator-sessions";
const overview = async () =>
  (
    await request(app)
      .get(sessions)
      .set(lead.headers)
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
const control = (
  action: string,
  extra: object = {},
  by = lead,
  id = mod.admin.id
) =>
  request(app)
    .post(sessions + "/" + id)
    .set(by.headers)
    .send({
      action,
      reason: "Investigating account access",
      confirmed: true,
      code: code(),
      revision: null,
      ...extra,
    });
const login = () =>
  request(app)
    .post("/api/admin/auth/login")
    .set(
      "User-Agent",
      "Mozilla/5.0 (Macintosh) Chrome/125.0 Safari/555 private-test-agent"
    )
    .send({ email: "caseworker@test.example", password: "AdminPass1!" });

it("lists verified and pending sessions with coarse device labels, activity and no secrets", async () => {
  await request(app).get(sessions).expect(401);

  await db.insert(adminSessions).values({
    adminId: mod.admin.id,
    sessionToken: "expired",
    expiresAt: new Date(0),
  });
  await login().expect(200);
  const before = await overview();
  expect(before.items).toHaveLength(1);
  expect(before.items[0].sessions).toHaveLength(2);
  expect(before.items[0].sessions).toContainEqual(
    expect.objectContaining({ verifiedAt: null, device: "Chrome on macOS" })
  );
  expect(JSON.stringify(before)).not.toMatch(
    /sessionToken|private-test-agent|test.example|expired|password|ipAddress/i
  );
  expect(JSON.stringify(before)).not.toContain(mod.adminCookie.split("=")[1]);
  const verified = before.items[0].sessions.find((s: any) => s.verifiedAt);
  expect(verified.lastSeenAt).toBeNull();
  await get("check-auth").expect(200);
  expect(
    (await overview()).items[0].sessions.find((s: any) => s.verifiedAt)
      .lastSeenAt
  ).toBeNull();
  await get("reports").expect(200);
  const seen = (await overview()).items[0].sessions.find(
    (s: any) => s.verifiedAt
  );
  expect(Date.parse(seen.lastSeenAt)).toBeGreaterThan(0);
  expect(Date.parse(seen.expiresAt)).toBeGreaterThan(Date.now());
  await request(app).get(sessions).set(mod.headers).expect(403);
});
it("rejects non-super admins, missing CSRF, invalid commands, stale edits and code reuse", async () => {
  await control("suspend", {}, mod).expect(403);
  await request(app)
    .post(sessions + "/" + mod.admin.id)
    .set("Cookie", lead.adminCookie)
    .send({})
    .expect(403);
  await control("revoke").expect(400);
  await control("revoke_all", { sessionId: mod.admin.id }).expect(400);
  await control("suspend", { reason: "tiny" }).expect(400);
  await control("restore", { confirmed: false }).expect(400);
  await control("suspend", { code: "123" }).expect(400);
  const fresh = code();
  await control("suspend", { revision: mod.admin.id, code: fresh }).expect(409);
  await control("revoke_all", { code: fresh }).expect(403);
  await get("reports").expect(200);
  expect((await overview()).events).toHaveLength(0);
});
it("ends only the selected session and retains a scoped audit event", async () => {
  const [target] = (await overview()).items[0].sessions;
  await db.insert(adminSessions).values({
    adminId: mod.admin.id,
    sessionToken: "another",
    secondStepAt: new Date(),
    expiresAt: new Date(Date.now() + 60000),
  });
  await control("revoke", { sessionId: target.id }).expect(200, {
    action: "revoke",
    count: 1,
  });
  await get("users").expect(401);
  await request(app)
    .get("/api/admin/users")
    .set("Cookie", "adminSessionToken=another")
    .expect(200);
  const result = await overview();
  expect(result.items[0].sessions).toHaveLength(1);
  expect(result.events[0]).toMatchObject({
    action: "revoke",
    count: 1,
    username: "caseworker",
    actor: "supervisor",
    reason: "Investigating account access",
  });
  const [audit] = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "manage_moderator_sessions"));
  expect(audit.details).toMatchObject({ sessionId: target.id });
  expect(audit.details).not.toHaveProperty("code");
});
it("cannot target a super admin or a session belonging to someone else", async () => {
  const [other] = await db
    .select()
    .from(adminSessions)
    .where(eq(adminSessions.adminId, lead.admin.id));
  await control("revoke", { sessionId: other.id }).expect(409);
  await control(
    "suspend",
    { code: totpCode(secret, timeStep(Date.now()) + 1) },
    lead,
    lead.admin.id
  ).expect(409);
  await get("reports", lead).expect(200);
  await get("reports").expect(200);
});
it("ends all sign-ins including incomplete ones and still permits fresh authentication", async () => {
  const pending = (await login().expect(200))
    .get("set-cookie")![0]
    .split(";")[0];
  const prior = await storage.getAdminById(mod.admin.id);
  await control("revoke_all").expect(200, { action: "revoke_all", count: 2 });
  await get("csrf-token").expect(401);
  await request(app)
    .post("/api/admin/auth/two-step/setup")
    .set("Cookie", pending)
    .expect(401);
  expect(await beginAdminSession(prior!, "")).toBeUndefined();
  await login().expect(200);
});
it("suspends even offline moderators and restores only through a fresh sign-in", async () => {
  await storage.deleteAdminSessionsByAdminId(mod.admin.id);
  await setPermissions(["support"]);
  await control("suspend").expect(200, { action: "suspend", count: 0 });
  await login().expect(401);
  const suspended = (await overview()).items[0];
  expect(suspended.suspendedAt).toBeTruthy();
  expect(suspended.revision).toBeTruthy();
  const permissions = await get("moderator-access", lead).expect(200);
  expect(permissions.body.items[0]).toMatchObject({
    suspendedAt: suspended.suspendedAt,
    permissions: ["support"],
  });
  await db.insert(adminSessions).values({
    adminId: mod.admin.id,
    sessionToken: "stale",
    secondStepAt: new Date(),
    expiresAt: new Date(Date.now() + 60000),
  });
  await request(app)
    .get("/api/admin/check-auth")
    .set("Cookie", "adminSessionToken=stale")
    .expect(200, { isAdmin: false });
  await control("restore", {
    revision: suspended.revision,
    code: totpCode(secret, timeStep(Date.now()) + 1),
  }).expect(200);
  expect(await storage.getAdminSession("stale")).toBeUndefined();
  await login().expect(200);
  expect((await storage.getAdminById(mod.admin.id))?.permissions).toEqual([
    "support",
  ]);
});
it.each(["automatic suspension", "manual suspension", "temporary expiry"])(
  "preserves safety reviews and releases assigned casework on %s",
  async (mode) => {
    const [user, reporter] = await db
      .insert(users)
      .values([{ username: "risk" }, { username: "member" }])
      .returning();
    const [report] = await db
      .insert(userReports)
      .values({
        reportedUserId: user.id,
        reporterId: reporter.id,
        reasons: ["Spam"],
      })
      .returning();
    await db.insert(moderationCaseWork).values({
      reportId: report.id,
      userReportId: report.id,
      ownerId: mod.admin.userId,
      claimUntil: new Date(Date.now() + 60000),
      requestedBy: lead.admin.userId,
    });
    const base = {
      requestedBy: mod.admin.userId,
      targets: [user.id],
      reason: "Emergency intervention",
      expiresAt: new Date(Date.now() + 60000),
    };
    await db.insert(moderationApprovals).values([
      { ...base, kind: "bulk" },
      { ...base, kind: "child_lift" },
      { ...base, kind: "emergency", reportId: report.id },
    ]);
    if (mode === "temporary expiry") {
      await setPermissions(["support"]);
      await issue(["cases", "investigations", "bans"]).expect(200);
      await returnToPanel();
      await get("reports").expect(200);
      await db.update(moderatorTemporaryGrants).set({ expiresAt: daysAgo(1) });
      expect(await expireTemporaryAccess()).toBe(3);
      await get("support/bug-reports").expect(200);
    } else if (mode === "automatic suspension") {
      await inactive(61);
      // Between the cutoff and the sweep, this staff member is no longer eligible for delegation.
      expect((await get("reports", lead)).body[0].work.canEscalate).toBe(false);
      expect(await suspendInactiveModerators()).toBe(1);
    } else
      await control("suspend").expect(200, { action: "suspend", count: 1 });
    await get("reports").expect(mode === "temporary expiry" ? 403 : 401);
    expect((await db.select().from(moderationCaseWork))[0]).toMatchObject({
      ownerId: null,
      requestedBy: lead.admin.userId,
    });
    const approvals = await db.select().from(moderationApprovals);
    expect(approvals.filter((r) => r.status === "cancelled")).toHaveLength(2);
    expect(approvals.find((r) => r.kind === "emergency")?.status).toBe(
      "pending"
    );
    expect((await get("reports", lead)).body[0].work.canEscalate).toBe(false);
  }
);

const daysAgo = (days: number) => new Date(Date.now() - days * 86400000);
const inactive = (days: number, staff = mod) =>
  db
    .update(admins)
    .set({ lastLogin: daysAgo(days), createdAt: daysAgo(100) })
    .where(eq(admins.id, staff.admin.id));
const warningCount = () =>
  request(app)
    .get(sessions + "/warnings")
    .set(lead.headers);

it("warns only moderators at seven days and one day, with one delivery across concurrent workers", async () => {
  const send = vi.fn(async () => {});
  await inactive(52);
  await inactive(55, lead);
  await warnInactiveModerators(send);
  expect(send).not.toHaveBeenCalled();
  await request(app)
    .get(sessions + "/warnings")
    .set(mod.headers)
    .expect(403);
  await warningCount().expect(200, { total: 0 });
  await inactive(53);
  await warningCount().expect(200, { total: 1 });
  expect((await overview()).items[0]).toMatchObject({
    warning: true,
    warningSent: false,
  });
  await Promise.all([
    warnInactiveModerators(send),
    warnInactiveModerators(send),
  ]);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    "caseworker@test.example",
    expect.any(Date),
    expect.stringMatching(/\/7$/)
  );
  expect((await overview()).items[0].warningSent).toBe(true);
  await inactive(59);
  expect((await overview()).items[0].warningSent).toBe(false);
  await warnInactiveModerators(send);
  await warnInactiveModerators(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(
    "caseworker@test.example",
    expect.any(Date),
    expect.stringMatching(/\/1$/)
  );
  expect(await suspendInactiveModerators()).toBe(0);
  await inactive(60);
  await warnInactiveModerators(send);
  expect(send).toHaveBeenCalledTimes(2);
});
it("retries failed warnings but drops a retry if a moderator returned", async () => {
  await inactive(54);
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValue(undefined);
  await expect(warnInactiveModerators(send)).rejects.toThrow();
  await warnInactiveModerators(send);
  expect(send).toHaveBeenCalledOnce();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '1 hour'`
  );
  await warnInactiveModerators(send);
  expect(send).toHaveBeenCalledTimes(2);
  await inactive(59);
  send.mockRejectedValueOnce(new Error("unavailable"));
  await expect(warnInactiveModerators(send)).rejects.toThrow();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '1 hour'`
  );
  await inactive(0);
  await warnInactiveModerators(send);
  expect(send).toHaveBeenCalledTimes(3);
});
it("treats only completed sign-in and accepted panel activity as a return", async () => {
  await inactive(55);
  const token = await beginAdminSession(
    (await storage.getAdminById(mod.admin.id))!,
    ""
  );
  expect(token).toBeTruthy();
  await get("check-auth").expect(200);
  await get("reports").expect(200);
  await warningCount().expect(200, { total: 1 });
  const { clock } = (await get("check-auth")).body;
  await request(app)
    .post("/api/admin/session/activity")
    .set(mod.headers)
    .send({ id: lead.admin.id })
    .expect(401);
  await warningCount().expect(200, { total: 1 });
  await request(app)
    .post("/api/admin/session/activity")
    .set(mod.headers)
    .send({ id: clock.id })
    .expect(200);
  await storage.deleteAdminSessionsByAdminId(mod.admin.id);
  await warningCount().expect(200, { total: 0 });
  expect(Date.parse((await overview()).items[0].lastActivity)).toBeGreaterThan(
    Date.now() - 60000
  );
});
it("denies access at cutoff, suspends once, and grants a new window on audited restoration", async () => {
  const pending = await beginAdminSession(
    (await storage.getAdminById(mod.admin.id))!,
    "Chrome/11"
  );
  await inactive(60);
  await inactive(100, lead);
  await get("check-auth").expect(200, { isAdmin: false });
  await get("reports").expect(401);
  expect(await storage.getAdminSession(pending!)).toBeUndefined();
  expect(
    await beginAdminSession((await storage.getAdminById(mod.admin.id))!, "")
  ).toBeUndefined();
  await get("reports", lead).expect(200);
  await Promise.all([suspendInactiveModerators(), suspendInactiveModerators()]);
  expect(await suspendInactiveModerators()).toBe(0);
  const result = await overview();
  expect(result.events).toHaveLength(1);
  expect(result.events[0]).toMatchObject({
    actor: "Inactivity policy",
    username: "caseworker",
    action: "suspend",
    count: 2,
  });
  expect(result.items[0]).toMatchObject({
    suspendedForInactivity: true,
    warning: false,
    sessions: [],
  });
  expect(await db.select().from(moderatorInactivitySuspensions)).toHaveLength(
    1
  );
  expect(
    await db
      .select()
      .from(adminSessions)
      .where(eq(adminSessions.adminId, mod.admin.id))
  ).toHaveLength(0);
  await control("restore", { revision: result.items[0].revision }).expect(200);
  expect(await suspendInactiveModerators()).toBe(0);
  const restored = (await overview()).items[0];
  expect(restored).toMatchObject({
    suspendedForInactivity: false,
    suspendedAt: null,
    warning: false,
    sessions: [],
  });
  expect(Date.parse(restored.inactivityDeadline) - Date.now()).toBeGreaterThan(
    59.99 * 86400000
  );
  expect((await overview()).events).toHaveLength(2);
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"])
    await (loginLimiter as any).resetKey(ip);
  await login().expect(200);
  await get("reports").expect(401);
});
it("uses creation for never-used accounts and grants rollout protection exactly once", async () => {
  await db
    .update(admins)
    .set({ createdAt: daysAgo(80), lastLogin: null })
    .where(eq(admins.id, mod.admin.id));
  await addSafetyTables();
  const initial = (await overview()).items[0];
  expect(initial).toMatchObject({ warning: true, lastActivity: null });
  expect(await suspendInactiveModerators()).toBe(0);
  await addSafetyTables();
  expect((await overview()).items[0].inactivityDeadline).toBe(
    initial.inactivityDeadline
  );
  await db
    .update(admins)
    .set({ inactivityProtectedUntil: daysAgo(1) })
    .where(eq(admins.id, mod.admin.id));
  expect(await suspendInactiveModerators()).toBe(1);
});
it("does not replace a manual suspension or send it reminders", async () => {
  await inactive(59);
  await control("suspend").expect(200);
  const send = vi.fn();
  await warnInactiveModerators(send);
  expect(send).not.toHaveBeenCalled();
  await inactive(65);
  expect(await suspendInactiveModerators()).toBe(0);
  expect((await overview()).items[0].suspendedForInactivity).toBe(false);
});

const reviewAccess = (extra: object = {}, actor = lead, id = mod.admin.id) =>
  request(app)
    .post(path + "/" + id + "/review")
    .set(actor.headers)
    .send({
      reason: "Confirmed assigned duties",
      confirmed: true,
      code: code(),
      revision: null,
      permissions: defaultModeratorPermissions,
      ...extra,
    });
const grantList = async () =>
  (await get("moderator-access", lead).expect(200)).body.items;
const reviewCount = () => get("moderator-access/reviews/count", lead);
const deadline = (days: number, actor = mod) =>
  db
    .update(admins)
    .set({ accessReviewDueAt: daysAgo(-days) })
    .where(eq(admins.id, actor.admin.id));
it("shows a single rollout deadline and only recent audited tool times to super admins", async () => {
  await reviewCount().expect(200, { total: 0, overdue: 0 });
  await addSafetyTables();
  const [first] = await grantList();
  expect(first.reviewState).toBe("due");
  await addSafetyTables();
  await reviewCount().expect(200, { total: 1, overdue: 0 });
  await get("moderator-access/reviews/count").expect(403);
  await db.insert(adminActionLogs).values(
    ["review_report", "update_bug_report", "ban_user"].map((action, index) => ({
      adminId: mod.admin.userId,
      action,
      targetType: "report",
      targetId: mod.admin.userId,
      details: { viewedEvidence: true, purpose: "Private case details" },
      createdAt: daysAgo(index === 2 ? 100 : 1),
    }))
  );
  const [row] = await grantList();
  expect(row.dueAt).toBe(first.dueAt);
  expect(Object.keys(row.recentActivity).sort()).toEqual([
    "evidence",
    "support",
  ]);
  expect(JSON.stringify(row)).not.toContain("Private case details");
});
it("renews unchanged access for three calendar months with an audited decision and keeps live sessions", async () => {
  await deadline(2);
  const [prior] = await grantList();
  await reviewAccess().expect(200);
  await get("reports").expect(200);
  const [next] = await grantList();
  expect(next).toMatchObject({
    reviewer: "supervisor",
    reviewState: "current",
    permissions: defaultModeratorPermissions,
  });
  expect(next.revision).toBeTruthy();
  const interval = Date.parse(next.dueAt) - Date.now();
  expect(interval).toBeGreaterThan(88 * 86400000);
  expect(interval).toBeLessThan(93 * 86400000);
  await reviewCount().expect(200, { total: 0, overdue: 0 });
  const [entry] = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "review_moderator_access"));
  expect(entry).toMatchObject({
    adminId: lead.admin.userId,
    targetId: mod.admin.userId,
    details: {
      previousDueAt: prior.dueAt,
      reason: "Confirmed assigned duties",
      permissions: defaultModeratorPermissions,
      overdue: false,
    },
  });
  expect(entry.details).not.toHaveProperty("code");
  await reviewAccess({
    code: totpCode(secret, timeStep(Date.now()) + 1),
  }).expect(409);
});
it("rejects unauthorized and incomplete reviews, new grants and invalid prerequisites", async () => {
  await reviewAccess({}, mod).expect(403);
  await request(app)
    .post(path + "/" + mod.admin.id + "/review")
    .set("Cookie", lead.adminCookie)
    .send({})
    .expect(403);
  await reviewAccess({ reason: "short" }).expect(400);
  await reviewAccess({ confirmed: false }).expect(400);
  await reviewAccess({ permissions: ["bans"] }).expect(400);
  await reviewAccess({ code: "111" }).expect(400);
  const current = code();
  await reviewAccess({ permissions: ["settings"], code: current }).expect(409);
  await reviewAccess({ code: current }).expect(403);
  await reviewAccess(
    { code: totpCode(secret, timeStep(Date.now()) + 1) },
    lead,
    lead.admin.id
  ).expect(409);
  expect(await db.select().from(adminActionLogs)).toHaveLength(0);
});
it("can reduce grants during review but cannot lift a separate suspension", async () => {
  await deadline(-1);
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, mod.admin.id));
  await reviewCount().expect(200, { total: 0, overdue: 0 });
  await reviewAccess({ permissions: ["support"] }).expect(200);
  const [row] = await grantList();
  expect(row.suspendedAt).toBeTruthy();
  expect(row.permissions).toEqual(["support"]);
  expect(row.reviewState).toBe("current");
  expect(
    (await db.select().from(adminActionLogs)).map((l) => l.action).sort()
  ).toEqual(["change_moderator_access", "review_moderator_access"]);
  await get("reports").expect(401);
});
it("enforces the cutoff before cleanup and never revives expired sessions on review", async () => {
  const pending = await beginAdminSession(
    (await storage.getAdminById(mod.admin.id))!,
    ""
  );
  await deadline(-1);
  await deadline(-1, lead);
  await get("reports", lead).expect(200);
  await get("reports").expect(401);
  await reviewCount().expect(200, { total: 1, overdue: 1 });
  expect((await overview()).items[0]).toMatchObject({
    reviewOverdue: true,
    sessions: [],
  });
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"])
    await (loginLimiter as any).resetKey(ip);
  expect((await login().expect(403)).body.message).toContain(
    "quarterly review"
  );
  expect(await storage.getAdminSession(pending!)).toBeUndefined();
  expect(
    await beginAdminSession((await storage.getAdminById(mod.admin.id))!, "")
  ).toBeUndefined();
  await reviewAccess().expect(200);
  await get("reports").expect(401);
  expect(await storage.getAdminSession(pending!)).toBeUndefined();
  expect(
    await beginAdminSession((await storage.getAdminById(mod.admin.id))!, "")
  ).toBeTruthy();
});
it("releases work once for overdue access, and a normal edit cannot bypass renewal", async () => {
  await deadline(-1);
  const [target, other] = await db
    .insert(users)
    .values([{ username: "subject" }, { username: "other" }])
    .returning();
  const [report] = await db
    .insert(userReports)
    .values({
      reportedUserId: target.id,
      reporterId: other.id,
      reasons: ["Spam"],
    })
    .returning();
  await db.insert(moderationCaseWork).values({
    reportId: report.id,
    userReportId: report.id,
    ownerId: mod.admin.userId,
    claimUntil: new Date(Date.now() + 60000),
  });
  expect(await pauseOverdueReviews()).toBe(1);
  expect(await pauseOverdueReviews()).toBe(0);
  expect((await db.select().from(moderationCaseWork))[0].ownerId).toBeNull();
  const [row] = await grantList();
  expect(row.suspendedAt).toBeNull();
  expect(row.reviewState).toBe("overdue");
  await change({ revision: row.revision }).expect(200);
  expect((await grantList())[0].reviewState).toBe("overdue");
  expect(
    await beginAdminSession((await storage.getAdminById(mod.admin.id))!, "")
  ).toBeUndefined();
});

const temporary = (extra: object = {}, actor = lead, id = mod.admin.id) =>
  request(app)
    .post(path + "/" + id + "/temporary")
    .set(actor.headers)
    .send({
      confirmed: true,
      revision: null,
      reason: "Investigation shift coverage",
      code: code(),
      ...extra,
    });
const issue = (permissions: string[], extra: object = {}) =>
  temporary({ action: "grant", hours: 8, permissions, ...extra });
const freshAuth = () =>
  db
    .update(admins)
    .set({ twoStepLastStep: null })
    .where(eq(admins.id, lead.admin.id));
const returnToPanel = async () => {
  await db.insert(adminSessions).values({
    adminId: mod.admin.id,
    sessionToken: "after-change",
    expiresAt: daysAgo(-1),
    secondStepAt: new Date(),
  });
  mod.headers.Cookie = "adminSessionToken=after-change";
};
const savedGrants = () => db.select().from(moderatorTemporaryGrants);
const canAssign = async () =>
  (
    await db.execute(
      sql`SELECT ${canUse(
        sql`a`,
        "cases",
        "evidence"
      )} AS eligible FROM admins a WHERE a.id=${mod.admin.id}`
    )
  ).rows[0].eligible;
it("enforces temporary access in requests and assignments at the exact deadline, before cleanup", async () => {
  await setPermissions(["support"]);
  expect(await canAssign()).toBe(false);
  const result = await issue(["cases", "evidence"]).expect(200);
  expect(Date.parse(result.body.expiresAt) - Date.now()).toBeGreaterThan(
    7.99 * 3600000
  );
  await get("reports").expect(401);
  await returnToPanel();
  await get("reports").expect(200);
  expect(await canAssign()).toBe(true);
  const auth = await get("check-auth");
  expect(auth.body.admin.permissions).toEqual(["cases", "evidence", "support"]);
  expect(auth.body.admin.temporary).toHaveLength(2);
  expect(auth.text).not.toContain("supervisor");
  const [row] = await grantList();
  expect(row.permissions).toEqual(["support"]);
  expect(row.temporary[0].grantedBy).toBe("supervisor");
  expect(JSON.stringify(row)).not.toContain("Investigation shift");
  await db.update(moderatorTemporaryGrants).set({ expiresAt: daysAgo(1) });
  await get("reports").expect(403);
  await get("support/bug-reports").expect(200);
  expect(await canAssign()).toBe(false);
  expect((await grantList())[0].temporary).toHaveLength(0);
  const counts = await Promise.all([
    expireTemporaryAccess(),
    expireTemporaryAccess(),
  ]);
  expect(counts[0] + counts[1]).toBe(2);
  expect(await expireTemporaryAccess()).toBe(0);
  expect((await savedGrants()).every((g) => g.endReason === "expired")).toBe(
    true
  );
  await get("support/bug-reports").expect(200);
  const [log] = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "grant_temporary_access"));
  expect(log.details).toMatchObject({
    hours: 8,
    reason: "Investigation shift coverage",
    expiresAt: result.body.expiresAt,
  });
  expect(log.details).not.toHaveProperty("code");
});
it("rejects invalid durations, extra fields, insufficient authority and unsafe temporary grants", async () => {
  const input = { action: "grant", hours: 1, permissions: ["settings"] };
  await temporary(input, mod).expect(403);
  await request(app)
    .post(path + "/" + mod.admin.id + "/temporary")
    .set("Cookie", lead.adminCookie)
    .send(input)
    .expect(403);
  for (const extra of [
    { hours: 0 },
    { hours: 721 },
    { hours: 1.5 },
    { expiresAt: daysAgo(-2) },
    { permissions: ["settings", "settings"] },
    { permissions: [] },
    { permissions: ["super_admin"] },
    { confirmed: false },
    { reason: "short" },
    { code: "x" },
  ])
    await temporary({ ...input, ...extra }).expect(400);
  await temporary(input, lead, lead.admin.id).expect(409);
  await freshAuth();
  await issue(["support"]).expect(409);
  await freshAuth();
  await setPermissions([]);
  await issue(["bans"]).expect(409);
  await freshAuth();
  await issue(["support"], { revision: mod.admin.id }).expect(409);
  expect(await savedGrants()).toHaveLength(0);
});
it("caps access at review, leaves permanent permissions untouched and never extends on quarterly confirmation", async () => {
  await deadline(1);
  await setPermissions(["cases"]);
  await issue(["evidence"], { hours: 720 }).expect(200);
  const [row] = await grantList();
  const [original] = await savedGrants();
  expect(original.expiresAt.toISOString()).toBe(row.dueAt);
  await freshAuth();
  await reviewAccess({ revision: row.revision, permissions: ["cases"] }).expect(
    200
  );
  const [next] = await grantList();
  expect(next.permissions).toEqual(["cases"]);
  expect(next.temporary).toHaveLength(1);
  expect((await savedGrants())[0].expiresAt).toEqual(original.expiresAt);
  expect(Date.parse(next.dueAt)).toBeGreaterThan(original.expiresAt.getTime());
});
it("limits dependent tools and ends them on early revocation while preserving unrelated access", async () => {
  await setPermissions([]);
  await issue(["investigations", "support"]).expect(200);
  const [row] = await grantList();
  await freshAuth();
  await issue(["bans"], { hours: 12, revision: row.revision }).expect(409);
  await freshAuth();
  await issue(["bans"], { hours: 4, revision: row.revision }).expect(200);
  const [next] = await grantList();
  await freshAuth();
  const grantId = next.temporary.find(
    (g: any) => g.permission === "investigations"
  ).id;
  await temporary({
    action: "revoke",
    grantId,
    revision: next.revision,
  }).expect(200);
  expect(
    (await grantList())[0].temporary.map((g: any) => g.permission)
  ).toEqual(["support"]);
  const all = await savedGrants();
  expect(all.find((g) => g.permission === "bans")?.endReason).toBe(
    "prerequisite"
  );
  expect(all.find((g) => g.id === grantId)?.endReason).toBe("revoked");
  expect(
    (
      await db
        .select()
        .from(adminActionLogs)
        .where(eq(adminActionLogs.action, "revoke_temporary_access"))
    )[0].details?.ended
  ).toHaveLength(2);
});
it("retires temporary tools on permanent changes without copying or reviving them", async () => {
  await setPermissions(["cases"]);
  await issue(["evidence", "support"]).expect(200);
  const [row] = await grantList();
  await freshAuth();
  await change({ permissions: ["support"], revision: row.revision }).expect(
    200
  );
  const [next] = await grantList();
  expect(next.temporary).toHaveLength(0);
  expect(next.permissions).toEqual(["support"]);
  const all = await savedGrants();
  expect(all.find((g) => g.permission === "evidence")?.endReason).toBe(
    "prerequisite"
  );
  expect(all.find((g) => g.permission === "support")?.endReason).toBe(
    "permanent"
  );
});
it("refuses grants for paused accounts and ends open grants on suspension", async () => {
  await deadline(-1);
  await issue(["settings"]).expect(409);
  await deadline(25);
  await freshAuth();
  await setPermissions([]);
  await issue(["trivia"]).expect(200);
  await freshAuth();
  await control("suspend", {
    revision: (await grantList())[0].revision,
  }).expect(200);
  const [paused] = await grantList();
  expect(paused.mayGrantTemporary).toBe(false);
  expect(paused.temporary).toHaveLength(0);
  expect((await savedGrants())[0].endReason).toBe("suspended");
  await freshAuth();
  await issue(["settings"], { revision: paused.revision }).expect(409);
});

const proposals = async (actor = lead, history = false) =>
  (await get("moderator-access/requests?history=" + history, actor).expect(200))
    .body.requests;
const decide = (
  id: string,
  { actor, key }: { actor: Staff; key: string },
  decision = "approved",
  extra: object = {}
) =>
  request(app)
    .post(path + "/requests/" + id + "/decision")
    .set(actor.headers)
    .send({
      decision,
      code: totpCode(key, timeStep(Date.now())),
      reason: "Checked the current assignment",
      confirmed: true,
      ...extra,
    });
const proposer = () => ({ actor: lead, key: secret });
const sensitiveEdit = () =>
  change({ permissions: ["investigations", "deleteAccounts", "settings"] });
it("holds an entire mixed edit, including removals, until an independent super admin approves it", async () => {
  await setPermissions(["support"]);
  const queued = await sensitiveEdit().expect(202);
  const { requestId, expiresAt } = queued.body;
  expect(queued.body.pending).toBe(true);
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(23.9 * 3600000);
  await get("moderator-access/requests").expect(403);
  await get("moderator-access/requests/count", lead).expect(200, { total: 1 });
  await get("support/bug-reports").expect(200);
  expect((await grantList())[0]).toMatchObject({
    permissions: ["support"],
    revision: null,
  });
  expect((await proposals())[0]).toMatchObject({
    id: requestId,
    own: true,
    previous: ["support"],
    requester: "supervisor",
    state: "pending",
  });
  await freshAuth();
  await decide(requestId, proposer()).expect(403);
  await freshAuth();
  await sensitiveEdit().expect(409);
  const second = await reviewer();
  expect((await proposals(second.actor))[0].own).toBe(false);
  await decide(requestId, second).expect(200);
  await get("support/bug-reports").expect(401);
  const [row] = await grantList();
  expect(row.permissions).toEqual([
    "investigations",
    "deleteAccounts",
    "settings",
  ]);
  expect(await proposals()).toHaveLength(0);
  expect((await proposals(lead, true))[0]).toMatchObject({
    reviewer: "reviewer",
    state: "approved",
    decisionReason: "Checked the current assignment",
  });
  const logs = await db.select().from(adminActionLogs);
  for (const [action, who] of [
    ["request_sensitive_access", lead],
    ["change_moderator_access", second.actor],
    ["decide_sensitive_access", second.actor],
  ] as const) {
    const event = logs.find((l) => l.action === action);
    expect(event?.adminId).toBe(who.admin.userId);
    expect(event?.details).toMatchObject({ requestId });
    expect(event?.details).not.toHaveProperty("code");
  }
  await freshAuth();
  await change({ revision: row.revision, permissions: [] }).expect(200);
});
it("requires a fresh code and strict confirmation, and prevents tampering and unauthorized decisions", async () => {
  const id = (await sensitiveEdit().expect(202)).body.requestId;
  const second = await reviewer();
  await request(app)
    .post(path + "/requests/" + id + "/decision")
    .set("Cookie", second.actor.adminCookie)
    .send({})
    .expect(403);
  await decide(id, { actor: mod, key: secret }).expect(403);
  for (const extra of [
    { permissions: ["cases"] },
    { hours: 1 },
    { reason: "no" },
    { confirmed: false },
    { code: "" },
  ])
    await decide(id, second, "approved", extra).expect(400);
  await decide(id, second, "withdrawn").expect(403);
  const used = (await storage.getAdminById(second.actor.admin.id))!
    .twoStepLastStep!;
  await decide(id, second, "approved", {
    code: totpCode(second.key, used),
  }).expect(403);
  await freshAuth();
  await decide(id, proposer(), "withdrawn").expect(200);
  expect((await proposals(lead, true))[0].state).toBe("withdrawn");
  await get("users").expect(200);
});
it("rejects a proposal without changing grants or sessions and blocks replay", async () => {
  const id = (await issue(["settings"]).expect(202)).body.requestId;
  const second = await reviewer();
  await decide(id, second, "rejected").expect(200);
  await decide(id, await reviewer("other")).expect(409);
  expect((await proposals(lead, true))[0].state).toBe("rejected");
  expect(await savedGrants()).toHaveLength(0);
  await get("users").expect(200);
});
it("serializes simultaneous approvals, keeps the requested temporary deadline and requires approval for promotion", async () => {
  await setPermissions([]);
  const id = (await issue(["settings", "support"]).expect(202)).body.requestId;
  const [r] = await proposals();
  expect(r.grantUntil).toEqual(r.expiresAt);
  expect(await savedGrants()).toHaveLength(0);
  const first = await reviewer(),
    second = await reviewer("other");
  const responses = await Promise.all([decide(id, first), decide(id, second)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const grants = await savedGrants();
  expect(grants).toHaveLength(2);
  expect(grants.every((g) => g.expiresAt.toISOString() === r.grantUntil)).toBe(
    true
  );
  const [row] = await grantList();
  await freshAuth();
  await change({ revision: row.revision, permissions: ["settings"] }).expect(
    202
  );
  expect((await grantList())[0].permissions).toEqual([]);
  await freshAuth();
  await temporary({
    revision: row.revision,
    action: "revoke",
    grantId: grants[0].id,
  }).expect(200);
  expect((await proposals(lead, true))[0].state).toBe("stale");
});
it.each(["expiry", "revision", "requester", "review"])(
  "blocks stale approval after a change to %s",
  async (kind) => {
    const id = (await sensitiveEdit().expect(202)).body.requestId;
    const second = await reviewer();
    if (kind === "expiry")
      await db.update(moderatorAccessRequests).set({ expiresAt: daysAgo(1) });
    if (kind === "revision") {
      await freshAuth();
      await change().expect(200);
    }
    if (kind === "requester")
      await db
        .update(admins)
        .set({ role: "moderator" })
        .where(eq(admins.id, lead.admin.id));
    if (kind === "review") await deadline(-1);
    await decide(id, second).expect(409);
    expect(await proposals(second.actor)).toHaveLength(0);
    expect((await proposals(second.actor, true))[0].state).toBe(
      kind === "expiry" ? "expired" : "stale"
    );
    expect((await storage.getAdminById(mod.admin.id))?.permissions).not.toEqual(
      ["investigations", "deleteAccounts", "settings"]
    );
  }
);

const alerts = (actor = lead) => get("moderator-access/requests/alerts", actor);
const markRead = (id: string, actor = lead) =>
  request(app)
    .post(path + "/requests/" + id + "/read")
    .set(actor.headers)
    .send({});
const readAlerts = async (actor: Staff) =>
  (await alerts(actor).expect(200)).body;
it("routes access alerts to independent reviewers, once per stage even with concurrent workers", async () => {
  const other = await reviewer();
  const suspended = await reviewer("suspended");
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, suspended.actor.admin.id));
  await staff("unenrolled", "super_admin");
  const { requestId } = (await sensitiveEdit().expect(202)).body;
  await alerts(mod).expect(403);
  expect(await readAlerts(lead)).toMatchObject({
    total: 1,
    reviewable: 0,
    soon: 0,
    unread: 0,
  });
  expect(await readAlerts(other.actor)).toMatchObject({
    total: 1,
    reviewable: 1,
    soon: 0,
    unread: 0,
  });
  const send = vi.fn(async () => {});
  await Promise.all([deliverAccessAlerts(send), deliverAccessAlerts(send)]);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    "reviewer@test.example",
    "pending",
    expect.any(Date),
    "access/" + requestId + "/" + other.actor.admin.id + "/pending"
  );
  await db
    .update(moderatorAccessRequests)
    .set({ requestedAt: daysAgo(0.95), expiresAt: daysAgo(-1 / 24) });
  expect(await readAlerts(other.actor)).toMatchObject({ soon: 1 });
  expect(await readAlerts(lead)).toMatchObject({ soon: 0 });
  expect((await proposals(other.actor))[0].expiringSoon).toBe(true);
  await deliverAccessAlerts(send);
  await deliverAccessAlerts(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(
    "reviewer@test.example",
    "soon",
    expect.any(Date),
    expect.stringMatching(/\/soon$/)
  );
  await decide(requestId, other).expect(200);
  expect(await readAlerts(other.actor)).toMatchObject({ total: 0, soon: 0 });
  await deliverAccessAlerts(send);
  expect(send).toHaveBeenCalledTimes(2);
});
it("limits rejection alerts and read receipts to the requester and retains history", async () => {
  const other = await reviewer();
  const id = (await issue(["settings"]).expect(202)).body.requestId;
  await markRead(id).expect(404);
  await decide(id, other, "rejected").expect(200);
  const unread = "moderator-access/requests?unread=true";
  expect((await get(unread, lead)).body.requests[0]).toMatchObject({
    id,
    unread: true,
    state: "rejected",
  });
  expect((await get(unread, other.actor)).body.requests).toHaveLength(0);
  expect((await proposals(other.actor, true))[0].unread).toBe(false);
  expect(await readAlerts(lead)).toMatchObject({ total: 0, unread: 1 });
  expect(await readAlerts(other.actor)).toMatchObject({ total: 0, unread: 0 });
  await request(app)
    .post(path + "/requests/" + id + "/read")
    .set("Cookie", lead.adminCookie)
    .send({})
    .expect(403);
  await markRead(id, other.actor).expect(404);
  await markRead(id, mod).expect(403);
  const send = vi.fn(async () => {});
  await deliverAccessAlerts(send);
  await deliverAccessAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    "supervisor@test.example",
    "rejected",
    expect.any(Date),
    expect.stringMatching(/\/rejected$/)
  );
  await markRead(id).expect(200, { read: true });
  await markRead(id).expect(200);
  expect(await readAlerts(lead)).toMatchObject({ unread: 0 });
  expect((await get(unread, lead)).body.requests).toHaveLength(0);
  expect((await proposals(lead, true))[0]).toMatchObject({
    state: "rejected",
    unread: false,
    decisionReason: "Checked the current assignment",
  });
});
it("retries failed access alerts with the same key and drops retries after a decision is read", async () => {
  const other = await reviewer();
  const id = (await sensitiveEdit().expect(202)).body.requestId;
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("failed"))
    .mockResolvedValue(undefined);
  const retry = () =>
    db.execute(
      sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
    );
  await expect(deliverAccessAlerts(send)).rejects.toThrow();
  await deliverAccessAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  await retry();
  await deliverAccessAlerts(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  await decide(id, other, "rejected").expect(200);
  send.mockRejectedValueOnce(new Error("failed"));
  await expect(deliverAccessAlerts(send)).rejects.toThrow();
  await markRead(id).expect(200);
  await retry();
  await deliverAccessAlerts(send);
  expect(send).toHaveBeenCalledTimes(3);
});
it("sends only the deadline reminder after downtime and uses a shorter window on one-hour grants", async () => {
  const other = await reviewer();
  await issue(["settings"], { hours: 1 }).expect(202);
  expect((await readAlerts(other.actor)).soon).toBe(0);
  await db
    .update(moderatorAccessRequests)
    .set({ requestedAt: daysAgo(50 / 1440), expiresAt: daysAgo(-10 / 1440) });
  expect((await readAlerts(other.actor)).soon).toBe(1);
  const send = vi.fn(async () => {});
  await deliverAccessAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    "reviewer@test.example",
    "soon",
    expect.any(Date),
    expect.any(String)
  );
});
it.each(["expiry", "revision", "withdrawal", "old rejection"])(
  "suppresses access alert mail after %s",
  async (kind) => {
    const other = await reviewer();
    const id = (await sensitiveEdit().expect(202)).body.requestId;
    if (kind === "expiry")
      await db.update(moderatorAccessRequests).set({ expiresAt: daysAgo(1) });
    if (kind === "revision") {
      await freshAuth();
      await change().expect(200);
    }
    if (kind === "withdrawal") {
      await freshAuth();
      await decide(id, proposer(), "withdrawn").expect(200);
    }
    if (kind === "old rejection") {
      await decide(id, other, "rejected").expect(200);
      await db.update(moderatorAccessRequests).set({ decidedAt: daysAgo(2) });
      expect((await readAlerts(lead)).unread).toBe(1);
    }
    const send = vi.fn(async () => {});
    await deliverAccessAlerts(send);
    expect(send).not.toHaveBeenCalled();
    expect((await readAlerts(other.actor)).reviewable).toBe(0);
  }
);
it("rechecks eligibility between access alert deliveries", async () => {
  await reviewer();
  await reviewer("another");
  await sensitiveEdit().expect(202);
  const send = vi.fn(async () => {
    await db
      .update(admins)
      .set({ suspendedAt: new Date() })
      .where(eq(admins.id, mod.admin.id));
  });
  await deliverAccessAlerts(send);
  expect(send).toHaveBeenCalledOnce();
});

it("attributes real sensitive submissions, approved grants and CSV exports to the correct administrators", async () => {
  const second = await reviewer();
  const extra = await staff("secondModerator", "moderator");
  await request(app)
    .post("/api/admin/staff-alerts/thresholds")
    .set(lead.headers)
    .send({
      previous: defaultThresholds,
      thresholds: {
        ...defaultThresholds,
        requests: 2,
        permissions: 2,
        exports: 2,
      },
      confirmed: true,
    })
    .expect(200);
  const firstRequest = await issue(["settings"]).expect(202);
  await freshAuth();
  const secondRequest = await change(
    { permissions: ["settings"] },
    lead,
    extra.admin.id
  ).expect(202);
  expect((await get("staff-alerts", second.actor)).body.items).toMatchObject([
    { rule: "requests", moderator: "supervisor", count: 2 },
  ]);
  expect((await get("staff-alerts", lead)).body.items).toEqual([]);
  await decide(firstRequest.body.requestId, second).expect(200);
  await db
    .update(admins)
    .set({ twoStepLastStep: null })
    .where(eq(admins.id, second.actor.admin.id));
  await decide(secondRequest.body.requestId, second).expect(200);
  const queue = (await get("staff-alerts", lead).expect(200)).body.items;
  expect(queue).toMatchObject([
    { rule: "permissions", moderator: "reviewer", count: 2 },
  ]);
  const detail = await get("staff-alerts/" + queue[0].id, lead).expect(200);
  expect(detail.body.events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        label: "Granted temporary access",
        staffTarget: "caseworker",
      }),
      expect.objectContaining({
        label: "Changed permanent permissions",
        staffTarget: "secondModerator",
      }),
    ])
  );
  expect(detail.text).not.toMatch(
    /Rotating the support team|Checked the current assignment|Investigation shift coverage/
  );
  for (let i = 0; i < 2; i++) {
    await freshAuth();
    await request(app)
      .post("/api/admin/security-audit/export")
      .set(lead.headers)
      .send({
        from: auditDay(new Date(Date.now() - 86400000)),
        to: auditDay(),
        source: "actions",
        confirmed: true,
        code: code(),
      })
      .expect(200);
  }
  const reviews = (await get("staff-alerts", second.actor).expect(200)).body
    .items;
  expect(reviews).toHaveLength(2);
  expect(reviews).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        rule: "exports",
        moderator: "supervisor",
        count: 2,
      }),
      expect.objectContaining({
        rule: "requests",
        moderator: "supervisor",
        count: 2,
      }),
    ])
  );
});

const lockdown = (extra: object = {}, actor = lead) =>
  request(app)
    .post("/api/admin/lockdown")
    .set(actor.headers)
    .send({
      action: "start",
      minutes: 60,
      revision: null,
      confirmed: true,
      code: code(),
      reason: "Investigating suspicious staff activity",
      ...extra,
    });
const incidentPage = async (offset = 0) =>
  (
    await get("lockdown/incidents?offset=" + offset, lead)
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
const lockdownStatus = async () =>
  (
    await get("lockdown", lead)
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
it("lockdown checks super admin authority, revision, CSRF and a fresh code", async () => {
  await get("lockdown").expect(403);
  await lockdown({}, mod).expect(403);
  await request(app)
    .post("/api/admin/lockdown")
    .set("Cookie", lead.adminCookie)
    .send({})
    .expect(403);
  for (const extra of [
    { minutes: 0 },
    { minutes: 30 },
    { minutes: 999 },
    { reason: "short" },
    { confirmed: false },
    { revision: undefined },
    { code: "123" },
    { action: "end" },
    { until: daysAgo(-2) },
  ])
    await lockdown(extra).expect(400);
  const used = code();
  await lockdown({ revision: lead.admin.id, code: used }).expect(409);
  await lockdown({ code: used }).expect(403);
  expect(await lockdownStatus()).toMatchObject({
    active: false,
    revision: null,
    sessions: 1,
    pending: 0,
  });
  await get("users").expect(200);
});
it("lockdown ends every moderator session, prevents sign-in and preserves super admin recovery", async () => {
  const prior = (await storage.getAdminById(mod.admin.id))!;
  const pending = await beginAdminSession(prior, "");
  const other = await staff("secondModerator", "moderator");
  const alternate = await reviewer();
  expect(await lockdownStatus()).toMatchObject({ sessions: 2, pending: 1 });
  const { body: active } = await lockdown().expect(200);
  expect(active).toMatchObject({
    active: true,
    changedBy: "supervisor",
    sessionsEnded: 3,
    sessions: 0,
    pending: 0,
  });
  expect(Date.parse(active.until) - Date.now()).toBeGreaterThan(3590000);
  expect(await storage.getAdminSession(pending!)).toBeUndefined();
  await get("users").expect(401);
  await get("users", other).expect(401);
  expect((await get("check-auth")).body.isAdmin).toBe(false);
  expect(
    await beginAdminSession((await storage.getAdminById(mod.admin.id))!, "")
  ).toBeUndefined();
  await login().expect(423);
  expect((await incidentPage()).report).toMatchObject({
    id: active.incidentId,
    state: "active",
    sessions: 2,
    pending: 1,
    moderators: 2,
    blocked: { login: 1 },
  });
  expect(await canAssign()).toBe(false);
  await get("users", lead).expect(200);
  await get("lockdown", alternate.actor).expect(200);
  expect(
    (await db.select().from(adminSessions)).map((s) => s.adminId).sort()
  ).toEqual([lead.admin.id, alternate.actor.admin.id].sort());
  await freshAuth();
  await lockdown({
    action: "end",
    revision: active.revision,
    minutes: undefined,
  }).expect(200);
  expect((await lockdownStatus()).active).toBe(false);
  await get("users").expect(401);
  expect(await beginAdminSession(prior, "")).toBeUndefined();
  expect(await canAssign()).toBe(true);
  await login().expect(200);
  const logs = await db.select().from(adminActionLogs);
  for (const action of ["start_admin_lockdown", "end_admin_lockdown"]) {
    const event = logs.find((e) => e.action === action)!;
    expect(event.adminId).toBe(lead.admin.userId);
    expect(event.details).toMatchObject({
      reason: "Investigating suspicious staff activity",
    });
    expect(event.details).not.toHaveProperty("code");
  }
});
it("lockdown freezes sensitive writes, invalidates pending grants and still permits emergency suspension", async () => {
  const second = await reviewer();
  const id = (await sensitiveEdit().expect(202)).body.requestId;
  await freshAuth();
  const { body: active } = await lockdown().expect(200);
  await decide(id, second).expect(423);
  await change().expect(423);
  await issue(["settings"]).expect(423);
  await control("restore").expect(423);
  for (const endpoint of [
    "security-audit/export",
    "users/bulk-ban",
    "populate-avatars",
    "staff-alerts/thresholds",
    "trivia/questions",
  ]) {
    await request(app)
      .post("/api/admin/" + endpoint)
      .set(lead.headers)
      .send({})
      .expect(423);
  }
  await request(app)
    .put("/api/admin/join-policy")
    .set(lead.headers)
    .send({})
    .expect(423);
  await request(app)
    .delete("/api/admin/users/" + mod.admin.userId)
    .set(lead.headers)
    .expect(423);
  await request(app)
    .put("/api/admin/moderation/pauses")
    .set(lead.headers)
    .send({ feature: "posts", minutes: 15 })
    .expect(200);
  await request(app)
    .put("/api/admin/moderation/pauses")
    .set(lead.headers)
    .send({ feature: "posts", minutes: 0 })
    .expect(423);
  await freshAuth();
  await control("suspend", {
    revision: (await grantList())[0].revision,
  }).expect(200);
  await freshAuth();
  await lockdown({
    action: "end",
    minutes: undefined,
    revision: active.revision,
  }).expect(200);
  expect((await storage.getAdminById(mod.admin.id))?.suspendedAt).toBeTruthy();
  await decide(id, second).expect(409);
  expect((await proposals(lead, true))[0].state).toBe("stale");
  expect((await incidentPage()).report.recovery).toEqual({
    pause: 1,
    suspend: 1,
  });
});
it("lockdown serializes concurrent activations, rejects stale release and expires without restoring cookies", async () => {
  const second = await reviewer();
  const results = await Promise.all([
    lockdown(),
    lockdown(
      { code: totpCode(second.key, timeStep(Date.now())) },
      second.actor
    ),
  ]);
  expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
  const active = await lockdownStatus();
  await freshAuth();
  const { body: extended } = await lockdown({
    action: "extend",
    revision: active.revision,
    minutes: 15,
  }).expect(200);
  expect(Date.parse(extended.until) - Date.parse(active.until)).toBe(900000);
  await freshAuth();
  await lockdown({
    action: "end",
    minutes: undefined,
    revision: active.revision,
  }).expect(409);
  await db.execute(
    sql`UPDATE server_settings SET value=jsonb_set(value,'{until}',to_jsonb(now()-interval '1 minute')) WHERE key='admin_lockdown'`
  );
  expect((await lockdownStatus()).active).toBe(false);
  await get("users").expect(401);
  expect(
    await beginAdminSession((await storage.getAdminById(mod.admin.id))!, "")
  ).toBeDefined();
  expect(await canAssign()).toBe(true);
});
it("lockdown rolls back sign-outs and revisions if the audit transaction cannot commit", async () => {
  const transact = db.transaction.bind(db);
  let audited = false;
  const failure = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      audited = !!(
        await tx
          .select()
          .from(adminActionLogs)
          .where(eq(adminActionLogs.action, "start_admin_lockdown"))
      ).length;
      throw new Error("Simulated commit failure");
    })
  );
  try {
    await lockdown().expect(503);
  } finally {
    failure.mockRestore();
  }
  expect(audited).toBe(true);
  expect(await lockdownStatus()).toMatchObject({ active: false, sessions: 1 });
  expect((await grantList())[0].revision).toBeNull();
  expect((await incidentPage()).report).toBeNull();
  await get("users").expect(200);
});

it("lockdown allows emergency holds and independent review while blocking a pending bulk decision", async () => {
  const second = await reviewer();
  const [target, other] = await db
    .insert(users)
    .values([{ username: "target" }, { username: "other" }])
    .returning();
  const [report] = await db
    .insert(userReports)
    .values({
      reportedUserId: target.id,
      reporterId: other.id,
      reasons: ["Inappropriate contact with minors"],
    })
    .returning();
  const [bulk] = await db
    .insert(moderationApprovals)
    .values({
      requestedBy: lead.admin.userId,
      reason: "Pending abuse investigation",
      targets: [other.id],
      kind: "bulk",
      expiresAt: new Date(Date.now() + 60000),
    })
    .returning();
  const open = (id: string) => get("approvals/" + id, second.actor).expect(200);
  const review = (id: string, viewId: string) =>
    request(app)
      .post("/api/admin/approvals/" + id + "/decision")
      .set(second.actor.headers)
      .send({
        approve: true,
        viewId,
        note: "Reviewed incident records",
        confirmed: true,
      });
  const view = await open(bulk.id);
  await lockdown().expect(200);
  await review(bulk.id, view.body.viewId).expect(409);
  expect(await storage.getActiveBan(other.id)).toBeFalsy();
  const {
    body: { reviewId },
  } = await request(app)
    .post("/api/admin/reports/" + report.id + "/emergency-hold")
    .set(lead.headers)
    .send({
      reason: "Immediate protection during investigation",
      confirmed: true,
    })
    .expect(201);
  await review(reviewId, (await open(reviewId)).body.viewId).expect(200);
  expect((await incidentPage()).report).toMatchObject({
    blocked: { decisions: 1 },
    recovery: { hold: 1, confirmed: 1 },
  });
});

it("lockdown reports are private, count concurrent blocks, and keep separate incidents and recovery windows", async () => {
  await get("lockdown/incidents").expect(403);
  await request(app).get("/api/admin/lockdown/incidents").expect(401);
  await get("lockdown/incidents?offset=-1", lead).expect(400);
  await get("lockdown/incidents?offset=1&offset=0", lead).expect(400);
  expect(await incidentPage()).toEqual({ report: null, more: false });
  const pause = () =>
    request(app)
      .put("/api/admin/moderation/pauses")
      .set(lead.headers)
      .send({ feature: "posts", minutes: 15 })
      .expect(200);
  await pause();
  const { body: first } = await lockdown().expect(200);
  await Promise.all(
    Array.from({ length: 8 }, () =>
      request(app)
        .post("/api/admin/security-audit/export?secret=private-value")
        .set(lead.headers)
        .send({ code: "123456", reason: "private-value" })
        .expect(423)
    )
  );
  await change().expect(423);
  await pause();
  await freshAuth();
  const { body: longer } = await lockdown({
    action: "extend",
    minutes: 15,
    revision: first.revision,
  }).expect(200);
  expect(longer.incidentId).toBe(first.incidentId);
  await freshAuth();
  const { body: ended } = await lockdown({
    action: "end",
    minutes: undefined,
    revision: longer.revision,
  }).expect(200);
  await pause();
  await freshAuth();
  const { body: second } = await lockdown({ revision: ended.revision }).expect(
    200
  );
  const latest = await incidentPage();
  expect(latest.more).toBe(true);
  expect(latest.report.id).toBe(second.incidentId);
  expect(latest.report.id).not.toBe(first.incidentId);
  expect(latest.report.blocked).toEqual({});
  expect(latest.report.recovery).toEqual({});
  const older = await incidentPage(1);
  expect(older.more).toBe(false);
  expect(older.report).toEqual({
    id: first.incidentId,
    startedAt: first.changedAt,
    startedBy: "supervisor",
    endedAt: ended.changedAt,
    endedBy: "supervisor",
    until: longer.until,
    extensions: 1,
    state: "released",
    moderators: 1,
    sessions: 1,
    pending: 0,
    blocked: { export: 8, access: 1 },
    recovery: { pause: 1 },
  });
  expect(JSON.stringify(older)).not.toMatch(
    /private-value|suspicious staff activity|caseworker/
  );
  expect(
    await db
      .select()
      .from(adminActionLogs)
      .where(eq(adminActionLogs.action, "view_lockdown_incident"))
  ).toHaveLength(2);
});

it("lockdown reports close at expiry, exclude later actions and preserve enforcement for older installations", async () => {
  await lockdown().expect(200);
  await db.execute(
    sql`UPDATE admin_lockdown_incidents SET started_at=now()-interval '2 hours', until=now()-interval '1 hour'`
  );
  await db.execute(
    sql`UPDATE server_settings SET value=jsonb_set(value,'{until}',to_jsonb(now()-interval '1 hour')) WHERE key='admin_lockdown'`
  );
  await request(app)
    .put("/api/admin/moderation/pauses")
    .set(lead.headers)
    .send({ feature: "posts", minutes: 15 })
    .expect(200);
  const { report } = await incidentPage();
  expect(report.state).toBe("expired");
  expect(report.endedAt).toBeNull();
  expect(report.recovery).toEqual({});
  await db.execute(
    sql`UPDATE server_settings SET value=jsonb_set(value-'incidentId','{until}',to_jsonb(now()+interval '1 hour')) WHERE key='admin_lockdown'`
  );
  await change().expect(423);
  expect((await incidentPage()).report.blocked).toEqual({});
});

it("lockdown still rejects writes if counting fails and withholds reports on an audit failure", async () => {
  await lockdown().expect(200);
  const logging = vi.spyOn(console, "error").mockImplementation(() => {});
  const counter = vi
    .spyOn(db, "execute")
    .mockRejectedValueOnce(new Error("counter failure"));
  try {
    await change().expect(423);
    expect(logging).toHaveBeenCalledWith(
      "Failed to count a blocked lockdown request."
    );
  } finally {
    counter.mockRestore();
    logging.mockRestore();
  }
  const transact = db.transaction.bind(db);
  const failure = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      throw new Error("Simulated commit failure");
    })
  );
  try {
    const res = await get("lockdown/incidents", lead).expect(503);
    expect(res.body).toEqual({
      message: "Unable to load the lockdown report.",
    });
  } finally {
    failure.mockRestore();
  }
  expect((await incidentPage()).report.blocked).toEqual({});
});

it("lockdown alerts reach eligible super admins once per change, replace expiry and cancel it on early release", async () => {
  const second = await reviewer();
  const inactive = await reviewer("suspended");
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, inactive.actor.admin.id));
  await staff("unenrolled", "super_admin");
  const { body: first } = await lockdown().expect(200);
  expect(first.alerts.map((a: any) => a.kind)).toEqual(["start"]);
  expect(first.alerts[0]).toMatchObject({
    deadline: first.until,
    occurredAt: first.changedAt,
  });
  await freshAuth();
  const { body: next } = await lockdown({
    revision: first.revision,
    action: "extend",
    minutes: 15,
  }).expect(200);
  expect(next.alerts.map((a: any) => a.kind)).toEqual(["extend", "start"]);
  const expiry = () =>
    db.execute<{ deadline: string }>(
      sql`SELECT occurred_at AS deadline FROM admin_lockdown_alerts WHERE kind='expired'`
    );
  // Upgrade with an ongoing incident, then restart again.
  await db.execute(sql`DELETE FROM admin_lockdown_alerts WHERE kind='expired'`);
  await addSafetyTables();
  await addSafetyTables();
  const scheduled = (await expiry()).rows;
  expect(scheduled).toHaveLength(1);
  expect(new Date(scheduled[0].deadline).toISOString()).toBe(next.until);
  const { body: released } = await lockdown(
    {
      revision: next.revision,
      action: "end",
      minutes: undefined,
      code: totpCode(second.key, timeStep(Date.now())),
    },
    second.actor
  ).expect(200);
  expect(released.alerts.map((a: any) => a.kind)).toEqual([
    "end",
    "extend",
    "start",
  ]);
  expect((await expiry()).rows).toHaveLength(0);
  await reviewer("late");
  const send = vi.fn().mockResolvedValue(undefined);
  await Promise.all([deliverLockdownAlerts(send), deliverLockdownAlerts(send)]);
  await deliverLockdownAlerts(send);
  expect(send).toHaveBeenCalledTimes(6);
  expect(new Set(send.mock.calls.map((call) => call[2])).size).toBe(6);
  for (const email of ["supervisor@test.example", "reviewer@test.example"])
    expect(
      send.mock.calls
        .filter((call) => call[0] === email)
        .map((call) => call[1].kind)
    ).toEqual(["start", "extend", "end"]);
  expect(JSON.stringify(released.alerts)).not.toMatch(
    /suspicious staff|supervisor|@|caseworker/
  );
});

it("lockdown alerts retry with stable keys, recheck eligibility, and deliver automatic expiration once", async () => {
  await reviewer();
  await lockdown().expect(200);
  const send = vi
    .fn()
    .mockImplementationOnce(async (email: string) => {
      await db
        .update(admins)
        .set({ suspendedAt: new Date() })
        .where(sql`email<>${email} AND role='super_admin'`);
      throw new Error("offline");
    })
    .mockResolvedValue(undefined);
  await expect(deliverLockdownAlerts(send)).rejects.toThrow();
  await deliverLockdownAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await deliverLockdownAlerts(send);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  await db.execute(
    sql`UPDATE admin_lockdown_alerts SET occurred_at=now() WHERE kind='expired'`
  );
  await deliverLockdownAlerts(send);
  await deliverLockdownAlerts(send);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[2][1].kind).toBe("expired");
});

it("lockdown spike alerts use a bounded rolling minute, handle concurrent blocks and cool down per incident", async () => {
  const { body: first } = await lockdown().expect(200);
  const block = (n: number) =>
    Promise.all(
      Array.from({ length: n }, () => recordBlock(first.incidentId, "users"))
    );
  const spikes = async () =>
    (await lockdownStatus()).alerts.filter((a: any) => a.kind === "spike");
  await block(spikeLimit - 1);
  expect(await spikes()).toHaveLength(0);
  await db.execute(
    sql`UPDATE admin_lockdown_incidents SET recent_blocks=array_fill(now()-interval '61 seconds',ARRAY[9])`
  );
  await block(1);
  expect(await spikes()).toHaveLength(0);
  await block(spikeLimit * 2);
  expect(await spikes()).toHaveLength(1);
  expect((await incidentPage()).report.blocked.users).toBe(spikeLimit * 3);
  await db.execute(
    sql`UPDATE admin_lockdown_incidents SET last_spike_at=now()-interval '16 minutes',recent_blocks='{}'`
  );
  await block(spikeLimit);
  expect(await spikes()).toHaveLength(2);
  await freshAuth();
  await lockdown({
    action: "end",
    minutes: undefined,
    revision: first.revision,
  }).expect(200);
  await db.execute(sql`UPDATE admin_lockdown_incidents SET last_spike_at=NULL`);
  await block(1);
  expect(await spikes()).toHaveLength(2);
  const send = vi.fn().mockResolvedValue(undefined);
  await deliverLockdownAlerts(send);
  expect(
    send.mock.calls.filter((call) => call[1].kind === "spike")
  ).toHaveLength(2);
});

it("lockdown streams require a super admin and stop signaling after session revocation", async () => {
  await get("lockdown/events").expect(403);
  await request(app).get("/api/admin/lockdown/events").expect(401);
  const server = app.listen(0, "127.0.0.1");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Missing listener");
    const res = await fetch(
      "http://127.0.0.1:" + addr.port + "/api/admin/lockdown/events",
      { headers: { Cookie: lead.adminCookie }, signal: ctrl.signal }
    );
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toContain("no-store");
    const stream = res.body!.getReader();
    const read = async () =>
      new TextDecoder().decode((await stream.read()).value);
    expect(await read()).toBe("data: refresh\n\n");
    const { body: first } = await lockdown().expect(200);
    await refreshLockdownStreams();
    expect(await read()).toBe("data: refresh\n\n");
    await advanceToReminder(first.alerts[0].id);
    await refreshLockdownStreams();
    expect(await read()).toBe("data: refresh\n\n");
    await ackAlert(first.alerts[0].id).expect(200);
    await refreshLockdownStreams();
    expect(await read()).toBe("data: refresh\n\n");
    await db
      .delete(adminSessions)
      .where(eq(adminSessions.adminId, lead.admin.id));
    await Promise.all(
      Array.from({ length: spikeLimit }, () =>
        recordBlock(first.incidentId, "login")
      )
    );
    await refreshLockdownStreams();
    expect((await stream.read()).done).toBe(true);
  } finally {
    clearTimeout(timer);
    ctrl.abort();
    closeLockdownStreams();
    server.close();
  }
});

const ackAlert = (
  id: string,
  actor = lead,
  body: object = { confirmed: true }
) =>
  request(app)
    .post("/api/admin/lockdown/alerts/" + id + "/acknowledge")
    .set(actor.headers)
    .send(body);
const advanceToReminder = (id: string) =>
  db.execute(sql`
  UPDATE admin_lockdown_alerts SET occurred_at=now()-interval '15 minutes',ack_due_at=now() WHERE id=${id}`);

it("lockdown acknowledgment is shared, audited once, and permitted during a freeze only with the right role and confirmation", async () => {
  const other = await reviewer();
  const noMfa = await staff("noMfa", "super_admin");
  await ackAlert(mod.admin.id, mod).expect(403);
  const { body: first } = await lockdown().expect(200);
  const id = first.alerts[0].id;
  expect(first.pendingAlerts.total).toBe(1);
  expect(first.pendingAlerts.items[0]).toMatchObject({
    id,
    kind: "start",
    overdue: false,
  });
  expect(
    Date.parse(first.pendingAlerts.items[0].dueAt) - Date.parse(first.changedAt)
  ).toBe(900000);
  await ackAlert(id, noMfa).expect(409);
  await request(app)
    .post("/api/admin/lockdown/alerts/" + id + "/acknowledge")
    .set("Cookie", lead.adminCookie)
    .send({ confirmed: true })
    .expect(403);
  await ackAlert(id, lead, { confirmed: false }).expect(400);
  await ackAlert(id, lead, {
    confirmed: true,
    actor: other.actor.admin.id,
  }).expect(400);
  await ackAlert("bad").expect(400);
  await freshAuth();
  const { body: extended } = await lockdown({
    action: "extend",
    minutes: 15,
    revision: first.revision,
  }).expect(200);
  await ackAlert(extended.alerts[0].id).expect(409);
  const expiry = await db.execute<{ id: string }>(
    sql`SELECT id FROM admin_lockdown_alerts WHERE kind='expired'`
  );
  await ackAlert(expiry.rows[0].id).expect(409);
  const results = await Promise.all([ackAlert(id), ackAlert(id, other.actor)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const current = await lockdownStatus();
  expect(current.pendingAlerts).toEqual({ total: 0, items: [] });
  expect(current.active).toBe(true);
  expect(current.revision).toBe(extended.revision);
  expect(current.alerts[1].acknowledgedBy).toBe(
    results[0].status === 200 ? "supervisor" : "reviewer"
  );
  expect(Date.parse(current.alerts[1].acknowledgedAt)).toBeGreaterThanOrEqual(
    Date.parse(first.changedAt)
  );
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "acknowledge_lockdown_alert"));
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    targetId: id,
    adminId:
      results[0].status === 200 ? lead.admin.userId : other.actor.admin.userId,
    details: { kind: "start", incidentId: first.incidentId, overdue: false },
  });
  await advanceToReminder(id);
  const mail = vi.fn().mockResolvedValue(undefined);
  await deliverLockdownAlerts(mail);
  expect(mail.mock.calls.some((call) => call[1].id === id)).toBe(false);
});

it("lockdown reminders advance once at fifteen minutes, retry safely and remain actionable after release", async () => {
  await reviewer();
  const { body: first } = await lockdown().expect(200);
  const id = first.alerts[0].id;
  const send = vi.fn().mockResolvedValue(undefined);
  await deliverLockdownAlerts(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.every((c) => !c[3])).toBe(true);
  await db.execute(
    sql`UPDATE admin_lockdown_alerts SET ack_due_at=now()+interval '10 seconds' WHERE id=${id}`
  );
  await deliverLockdownAlerts(send);
  expect(send).toHaveBeenCalledTimes(2);
  await freshAuth();
  const { body: ended } = await lockdown({
    revision: first.revision,
    action: "end",
    minutes: undefined,
  }).expect(200);
  expect(ended.pendingAlerts.total).toBe(1);
  await deliverLockdownAlerts(send);
  send.mockClear();
  await advanceToReminder(id);
  expect((await lockdownStatus()).pendingAlerts.items[0].overdue).toBe(true);
  send.mockRejectedValueOnce(new Error("offline"));
  const results = await Promise.allSettled([
    deliverLockdownAlerts(send),
    deliverLockdownAlerts(send),
  ]);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  await deliverLockdownAlerts(send);
  expect(send).toHaveBeenCalledTimes(2);
  for (const call of send.mock.calls) {
    expect(call[1].id).toBe(id);
    expect(call[2]).toMatch(/\/reminder$/);
    expect(call[3]).toBe(true);
  }
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await deliverLockdownAlerts(send);
  expect(send.mock.calls[2]).toEqual(send.mock.calls[0]);
  await ackAlert(id).expect(200);
  const [log] = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "acknowledge_lockdown_alert"));
  expect(log.details?.overdue).toBe(true);
});

it("lockdown spike acknowledgment between sends suppresses the remaining reminders", async () => {
  await reviewer();
  const { body: first } = await lockdown().expect(200);
  await ackAlert(first.alerts[0].id).expect(200);
  await Promise.all(
    Array.from({ length: spikeLimit }, () =>
      recordBlock(first.incidentId, "access")
    )
  );
  const [spike] = (await lockdownStatus()).pendingAlerts.items;
  expect(spike.kind).toBe("spike");
  expect(Date.parse(spike.dueAt) - Date.parse(spike.occurredAt)).toBe(900000);
  await deliverLockdownAlerts(async () => {});
  await advanceToReminder(spike.id);
  const send = vi.fn(async () => {
    await ackAlert(spike.id).expect(200);
  });
  await deliverLockdownAlerts(send);
  await deliverLockdownAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  expect((await lockdownStatus()).pendingAlerts.total).toBe(0);
});

it("lockdown acknowledgment survives alert history limits and rolls back on audit failure", async () => {
  const { body: first } = await lockdown().expect(200);
  const id = first.alerts[0].id;
  await db.execute(
    sql`UPDATE admin_lockdown_alerts SET occurred_at=now()-interval '2 days',ack_due_at=now()-interval '2 days'+interval '15 minutes' WHERE id=${id}`
  );
  expect((await lockdownStatus()).alerts).toHaveLength(0);
  const send = vi.fn().mockResolvedValue(undefined);
  await deliverLockdownAlerts(send);
  expect(send).not.toHaveBeenCalled();
  const transact = db.transaction.bind(db);
  const fail = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      throw new Error("Commit failure");
    })
  );
  try {
    await ackAlert(id).expect(503);
  } finally {
    fail.mockRestore();
  }
  expect((await lockdownStatus()).pendingAlerts.items[0]).toMatchObject({
    id,
    overdue: true,
  });
  await ackAlert(id).expect(200);
  expect((await lockdownStatus()).pendingAlerts.total).toBe(0);
});
