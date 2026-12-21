import { beforeAll, beforeEach, it, expect } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq, sql } from "drizzle-orm";
import {
  admins,
  users,
  userReports,
  postReports,
  reportEvidence,
  moderationQualityReviews as reviews,
  adminActionLogs,
  moderationCorrections,
  bannedUsers,
} from "@shared/schema";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { alertOverdueCorrections } from "../../server/moderationAlerts";
import { qualitySample } from "../../server/qualitySelection";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";

let app: Express, person: TestUser, reporter: TestUser;
async function staff(name: string, role: string) {
  const { admin, adminCookie } = await seedAdminSession();
  await db
    .update(users)
    .set({ username: name })
    .where(eq(users.id, admin.userId));
  await db
    .update(admins)
    .set({ role, email: name + "@example.com" })
    .where(eq(admins.userId, admin.userId));
  return {
    id: admin.userId,
    headers: {
      Cookie: adminCookie,
      "X-CSRF-Token": await storage.generateCsrfToken(admin.userId),
    },
  };
}
type Staff = Awaited<ReturnType<typeof staff>>;
let original: Staff, other: Staff, lead: Staff;
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  original = await staff("original_staff", "moderator");
  other = await staff("second_staff", "moderator");
  lead = await staff("lead_staff", "super_admin");
  [person, reporter] = await Promise.all([
    createAuthedUser(),
    createAuthedUser(),
  ]);
});
const base = "/api/admin/quality-reviews";
const list = (s: Staff, stage = "pending") =>
  request(app).get(base).query({ stage }).set(s.headers);
const view = (s: Staff, id: string) =>
  request(app)
    .get(base + "/" + id)
    .set(s.headers);
const assess = (
  s: Staff,
  id: string,
  viewId: string,
  assessment = "warn_user",
  extra = {}
) =>
  request(app)
    .post(base + "/" + id + "/assessment")
    .set(s.headers)
    .send({
      viewId,
      assessment,
      note: "My independent conclusion",
      confirmed: true,
      ...extra,
    });
const resolve = (
  s: Staff,
  id: string,
  viewId: string,
  resolution: string,
  extra: object = resolution === "approve"
    ? { kind: "lift", ownerId: other.id }
    : {}
) =>
  request(app)
    .post(base + "/" + id + "/resolution")
    .set(s.headers)
    .send({
      viewId,
      resolution,
      ...extra,
      note: "Supervisor instruction",
      confirmed: true,
    });
const decision = (id: string, action: string) =>
  request(app)
    .patch("/api/admin/reports/" + id + "/action")
    .set(original.headers)
    .send({ action, adminNotes: "Secret original decision" })
    .expect(200);
const sampleId = "5cd778d6-113d-419c-aeaa-123400000001";
const normalId = "5cd778d6-113d-419c-aeaa-1234ffffffff";
async function report(id = normalId) {
  await db.insert(userReports).values({
    id,
    reporterId: reporter.id,
    reportedUserId: person.id,
    contextType: "conversation",
    reasons: ["Spam"],
    customReason: "Complaint",
  });
  await db.insert(reportEvidence).values({
    reportId: id,
    messageId: person.id,
    senderId: person.id,
    messageType: "text",
    content: "Captured transcript",
    messageCreatedAt: new Date(),
  });
  return id;
}
const all = () => db.select().from(reviews);

it("hides outcomes, requires an eligible audited view and stores one independent decision under concurrent submissions", async () => {
  await decision(await report(), "warn_user");
  const [row] = await all();
  expect(row.selection).toBe("evidence");
  const id = row.id;
  expect(id).not.toBe(normalId);
  await request(app).get(base).set("Cookie", cookie(person)).expect(401);
  await list(other, "closed").expect(403);
  await list(other, "unknown").expect(400);
  expect((await list(original).expect(200)).body.items).toEqual([]);
  await view(original, id).expect(404);
  await view(other, normalId).expect(404);
  const page = await list(other).expect(200);
  expect(page.headers["cache-control"]).toBe("no-store");
  expect(page.body.items).toEqual([{ id, kind: "user", stage: "pending" }]);
  const opened = await view(other, id).expect(200);
  expect(opened.body).toMatchObject({
    reasons: ["Spam"],
    comment: "Complaint",
    evidence: [{ subject: true, content: "Captured transcript", type: "text" }],
  });
  for (const value of [
    normalId,
    original.id,
    original.headers.Cookie,
    person.id,
    reporter.id,
    person.username,
    reporter.username,
    "original_staff",
    "Secret original",
    "warn_user",
    "selection",
    "guidance",
    "assessment",
    "originalBy",
    "result",
  ])
    expect(opened.text + page.text).not.toContain(value);
  const { viewId } = opened.body;
  await request(app)
    .post(base + "/" + id + "/assessment")
    .set("Cookie", other.headers.Cookie)
    .send({})
    .expect(403);
  await assess(original, id, viewId).expect(409);
  await assess(lead, id, viewId).expect(409);
  await assess(other, id, viewId, "delete_post").expect(409);
  await assess(other, id, viewId, "warn_user", { confirmed: false }).expect(
    400
  );
  await assess(other, id, viewId, "warn_user", { note: " " }).expect(400);
  await assess(other, id, viewId, "warn_user", { original: "dismiss" }).expect(
    400
  );
  const attempts = await Promise.all([
    assess(other, id, viewId),
    assess(other, id, viewId),
  ]);
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(attempts.find((r) => r.status === 200)?.body).toEqual({
    stage: "closed",
    original: "warn_user",
    selection: "evidence",
  });
  await view(other, id).expect(404);
  expect((await view(lead, id).expect(200)).body.result).toMatchObject({
    assessment: "warn_user",
    original: "warn_user",
    rationale: "My independent conclusion",
  });
  const logs = (await storage.getAdminActions()).filter(
    (l) => l.targetType === "quality_review"
  );
  expect(logs.filter((l) => l.action === "assess_quality_review")).toHaveLength(
    1
  );
  expect(JSON.stringify(logs)).not.toMatch(
    /Captured transcript|independent conclusion/
  );
});

it("escalates a disagreement to super admins and tracks explicit correction approval and completion without executing penalties", async () => {
  await decision(await report(), "ban_user");
  const [item] = await all();
  expect(item.selection).toBe("override");
  const { id } = item;
  const first = (await view(other, id).expect(200)).body;
  expect(
    (await assess(other, id, first.viewId, "dismiss").expect(200)).body.stage
  ).toBe("escalated");
  await list(other, "escalated").expect(403);
  const alerts = (s: Staff) =>
    request(app)
      .get(base + "/alerts")
      .set(s.headers);
  await alerts(other).expect(403);
  await alerts(lead).expect(200, {
    overdue: 0,
    unassigned: 0,
    blocked: 0,
    escalated: 1,
    approved: 0,
  });
  await resolve(other, id, first.viewId, "approve").expect(403);
  expect((await list(lead, "escalated").expect(200)).body.items).toHaveLength(
    1
  );
  const detail = (await view(lead, id).expect(200)).body;
  expect(detail.result).toMatchObject({
    original: "ban_user",
    assessment: "dismiss",
    selection: "override",
    reportId: normalId,
  });
  await resolve(lead, id, detail.viewId, "complete").expect(409);
  await resolve(lead, id, detail.viewId, "approve").expect(200);
  await resolve(lead, id, detail.viewId, "complete").expect(409);
  const follow = (await view(lead, id).expect(200)).body;
  expect(follow.stage).toBe("approved");
  await alerts(lead).expect(200, {
    overdue: 0,
    unassigned: 0,
    blocked: 0,
    escalated: 0,
    approved: 1,
  });
  expect(follow.result.instruction).toBe("Supervisor instruction");
  expect(follow.correction).toMatchObject({
    owner: "second_staff",
    approvedBy: "lead_staff",
    matches: false,
  });
  await resolve(lead, id, follow.viewId, "complete").expect(409);
  expect(await storage.getActiveBan(person.id)).toBeDefined();
  await request(app)
    .post("/api/admin/users/" + person.id + "/unban")
    .set(other.headers)
    .expect(200);
  const proof = (await view(lead, id).expect(200)).body;
  expect(proof.correction).toMatchObject({
    matches: true,
    executedBy: "second_staff",
  });
  await resolve(lead, id, proof.viewId, "complete").expect(200);
  expect((await view(lead, id)).body.correction.verifiedBy).toBe("lead_staff");
  await alerts(lead).expect(200, {
    overdue: 0,
    unassigned: 0,
    blocked: 0,
    escalated: 0,
    approved: 0,
  });
  expect((await all())[0].stage).toBe("closed");
  expect(await storage.getActiveBan(person.id)).toBeUndefined();
  expect(await storage.getModerationHistory(person.id)).toHaveLength(1);
});

it("samples once, counts only the original reviewer's full view and rejects expired or changed evidence", async () => {
  expect(qualitySample(sampleId)).toBe(true);
  expect(qualitySample(normalId)).toBe(false);
  for (const id of [normalId, sampleId]) {
    await report(id);
    await request(app)
      .get("/api/admin/reports/" + id + "/evidence")
      .set(original.headers)
      .expect(200);
    await decision(id, "dismiss");
  }
  expect(await all()).toMatchObject([
    { selection: "sample", userReportId: sampleId },
  ]);
  const [{ id }] = await all();
  const stale = (await view(other, id).expect(200)).body;
  await db
    .update(adminActionLogs)
    .set({ createdAt: new Date(0) })
    .where(eq(adminActionLogs.id, stale.viewId));
  await assess(other, id, stale.viewId).expect(409);
  const fresh = (await view(other, id).expect(200)).body;
  await db.delete(reportEvidence).where(eq(reportEvidence.reportId, sampleId));
  await assess(other, id, fresh.viewId).expect(409);
  expect((await view(other, id)).body.evidence).toEqual([]);
});

it("merges a lifted appeal into the exact report and blocks the appeal adjudicator from the blind review", async () => {
  await decision(await report(), "ban_user");
  const [{ id }] = await all();
  const account = await request(app)
    .get("/api/ban-appeal")
    .set("Cookie", cookie(person))
    .expect(200);
  await request(app)
    .post("/api/ban-appeal")
    .set("Cookie", cookie(person))
    .set("X-CSRF-Token", await storage.generateCsrfToken(person.id, person.sessionToken))
    .send({ version: account.body.ban.version, statement: "private appeal" })
    .expect(201);
  const queue = "/api/admin/ban-appeals";
  const path =
    queue +
    "/" +
    (await request(app).get(queue).set(lead.headers).expect(200)).body.items[0]
      .id;
  await request(app).get(path).set(lead.headers).expect(200);
  await view(lead, id).expect(404);
  await request(app)
    .post(path + "/decision")
    .set(lead.headers)
    .send({ outcome: "lifted", confirmReview: true })
    .expect(200);
  expect(await all()).toMatchObject([
    { id, userReportId: normalId, selection: "lifted" },
  ]);
  await view(lead, id).expect(404);
  const blind = await view(other, id).expect(200);
  expect(blind.text).not.toMatch(/lifted|ban_user|private appeal/);
  await assess(other, id, blind.body.viewId, "insufficient").expect(200);
  expect((await list(lead, "escalated")).body.counts.escalated).toBe(1);
  expect(await storage.getActiveBan(person.id)).toBeUndefined();
});

it("handles direct unbans without borrowing evidence or letting an unsupported decision pass", async () => {
  await storage.banUserWithHistory(
    { userId: person.id, bannedBy: original.id, reason: "private ban" },
    { createdBy: original.id, reason: "private" }
  );
  const lift = () =>
    request(app)
      .post("/api/admin/users/" + person.id + "/unban")
      .set(lead.headers)
      .expect(200);
  await lift();
  await lift();
  expect(await all()).toHaveLength(1);
  const [{ id }] = await all();
  const r = await view(other, id).expect(200);
  expect(r.body.evidence).toEqual([]);
  expect(r.text).not.toMatch(/ban_user|private|lifted/);
  await assess(other, id, r.body.viewId, "ban_user").expect(409);
  await assess(other, id, r.body.viewId, "insufficient").expect(200);
  const admin = (await view(lead, id)).body;
  await resolve(lead, id, admin.viewId, "inconclusive").expect(200);
  expect(await storage.getActiveBan(person.id)).toBeUndefined();
});

it("checks inline post evidence and hides deletion status", async () => {
  for (const [i, id] of [
    normalId,
    "5cd778d6-113d-419c-aeaa-1234eeeeeeee",
  ].entries()) {
    const post = await storage.createPost({
      userId: person.id,
      content: "Original post",
    } as any);
    await db.insert(postReports).values({
      id,
      postId: post.id,
      reporterId: reporter.id,
      reasons: ["Spam"],
    });
    await db.insert(reportEvidence).values({
      reportId: id,
      messageId: post.id,
      senderId: person.id,
      content: post.content!,
      messageType: "post",
      messageCreatedAt: new Date(),
    });
    if (i === 0)
      await request(app)
        .get("/api/admin/post-reports?id=" + id)
        .set(original.headers)
        .expect(200);
    await request(app)
      .patch("/api/admin/post-reports/" + id + "/action")
      .set(original.headers)
      .send({ action: "delete_post" })
      .expect(200);
  }
  expect(await all()).toMatchObject([
    { selection: "evidence", original: "delete_post" },
  ]);
  const [{ id }] = await all();
  const blind = await view(other, id).expect(200);
  expect(blind.body.evidence[0].content).toBe("Original post");
  expect(blind.text).not.toContain("delete_post");
  await assess(other, id, blind.body.viewId, "delete_post").expect(200);
});

it.each(["approve", "keep"])(
  "preserves the supervisor's %s decision on a subsequent manual lift",
  async (resolution) => {
    await decision(await report(), "ban_user");
    const [{ id }] = await all();
    const blind = (await view(other, id).expect(200)).body;
    await assess(other, id, blind.viewId, "dismiss").expect(200);
    const review = (await view(lead, id).expect(200)).body;
    await resolve(lead, id, review.viewId, resolution).expect(200);
    const previous = (await view(lead, id).expect(200)).body;
    await request(app)
      .post("/api/admin/users/" + person.id + "/unban")
      .set(lead.headers)
      .expect(200);
    await resolve(lead, id, previous.viewId, "complete").expect(409);
    const updated = (await view(lead, id).expect(200)).body;
    expect(updated.result.selection).toBe("lifted");
    if (resolution === "approve") {
      expect(updated.stage).toBe("approved");
      expect(updated.result.instruction).toBe("Supervisor instruction");
      await resolve(lead, id, updated.viewId, "complete").expect(200);
    } else {
      expect(updated.stage).toBe("escalated");
      expect(updated.result.priorResolution).toMatchObject({
        resolution,
        instruction: "Supervisor instruction",
      });
      await resolve(lead, id, updated.viewId, "inconclusive").expect(200);
    }
    expect(await all()).toMatchObject([{ id, stage: "closed" }]);
  }
);

it("alerts a sole super admin when no eligible reviewer exists without revealing the case", async () => {
  await decision(await report(), "ban_user");
  await db.delete(admins).where(eq(admins.userId, other.id));
  await request(app)
    .post("/api/admin/users/" + person.id + "/unban")
    .set(lead.headers)
    .expect(200);
  await request(app)
    .get(base + "/alerts")
    .set(lead.headers)
    .expect(200, {
      overdue: 0,
      unassigned: 0,
      blocked: 1,
      approved: 0,
      escalated: 0,
    });
  expect((await list(lead).expect(200)).body.items).toEqual([]);
  const eligible = await staff("independent_staff", "moderator");
  expect((await list(eligible).expect(200)).body.items).toHaveLength(1);
  await request(app)
    .get(base + "/alerts")
    .set(lead.headers)
    .expect(200, {
      overdue: 0,
      unassigned: 0,
      blocked: 0,
      approved: 0,
      escalated: 0,
    });
});

async function disagreement(action = "ban_user") {
  await decision(await report(), action);
  const [{ id }] = await all();
  const blind = (await view(other, id).expect(200)).body;
  await assess(other, id, blind.viewId, "dismiss").expect(200);
  return (await view(lead, id).expect(200)).body;
}
const liftBan = (actor: Staff) =>
  request(app)
    .post("/api/admin/users/" + person.id + "/unban")
    .set(actor.headers)
    .expect(200);
const applyBan = (actor: Staff, duration: number | null) =>
  request(app)
    .post("/api/admin/users/" + person.id + "/ban")
    .set(actor.headers)
    .send({ reason: "Manual action", duration, appealPolicy: "standard" })
    .expect(200);
it("requires eligible staff and a specific approval, restricts owner data and keeps the deadline on reassignment", async () => {
  const { id, viewId, options } = await disagreement();
  expect(options).toContain("lift");
  for (const payload of [
    {},
    { kind: "lift", ownerId: person.id },
    { ownerId: other.id, kind: "remove" },
    { ownerId: other.id, kind: "ban" },
  ])
    await resolve(lead, id, viewId, "approve", payload).expect(409);
  await resolve(lead, id, viewId, "approve").expect(200);
  const task = (await view(other, id).expect(200)).body;
  expect(task.task).toEqual({
    instruction: "Supervisor instruction",
    username: person.username,
  });
  expect(task.result).toBeUndefined();
  expect(JSON.stringify(task)).not.toMatch(
    /Captured transcript|independent conclusion|Secret original/
  );
  expect((await list(other, "approved")).body.items[0].followUp).toMatchObject({
    mine: true,
    overdue: false,
  });
  expect((await list(original, "approved")).body.items).toEqual([]);
  await view(original, id).expect(404);
  await resolve(other, id, task.viewId, "complete").expect(403);
  await resolve(other, id, task.viewId, "addendum").expect(409);
  const before = (await view(lead, id)).body;
  expect(
    Date.parse(before.correction.dueAt) -
      Date.parse(before.correction.approvedAt)
  ).toBe(86400000);
  await resolve(lead, id, before.viewId, "reassign", {
    ownerId: lead.id,
  }).expect(200);
  await resolve(lead, id, before.viewId, "withdraw").expect(409);
  await view(other, id).expect(404);
  const changed = (await view(lead, id)).body;
  expect(changed.correction).toMatchObject({
    owner: "lead_staff",
    dueAt: before.correction.dueAt,
  });
  await resolve(lead, id, changed.viewId, "withdraw").expect(200);
  const withdrawn = (await view(lead, id)).body;
  expect(withdrawn.stage).toBe("escalated");
  expect(withdrawn.changes).toMatchObject([
    { event: "reassign", owner: "lead_staff" },
    { event: "withdraw", instruction: "Supervisor instruction" },
  ]);
  await resolve(lead, id, viewId, "approve").expect(409);
  expect(await storage.getActiveBan(person.id)).toBeDefined();
});
it("alerts once per overdue approval, keeps reassignment overdue and never emails case data", async () => {
  const { id, viewId } = await disagreement();
  await resolve(lead, id, viewId, "approve").expect(200);
  const sent: string[] = [];
  const deliver = async (title: string, body: string) => {
    sent.push(title + body);
  };
  await alertOverdueCorrections(deliver);
  expect(sent).toHaveLength(0);
  await db.execute(
    sql`UPDATE moderation_corrections SET approved_at=now()-interval '25 hours'`
  );
  await db.delete(admins).where(eq(admins.userId, other.id));
  const alerts = () =>
    request(app)
      .get(base + "/alerts")
      .set(lead.headers)
      .expect(200);
  expect((await alerts()).body).toMatchObject({ unassigned: 1, overdue: 1 });
  const late = (await view(lead, id)).body;
  expect(late.correction.overdue).toBe(true);
  await Promise.all([
    alertOverdueCorrections(deliver),
    alertOverdueCorrections(deliver),
  ]);
  await resolve(lead, id, late.viewId, "reassign", { ownerId: lead.id }).expect(
    200
  );
  expect((await alerts()).body).toMatchObject({ unassigned: 0, overdue: 1 });
  await alertOverdueCorrections(deliver);
  expect(sent).toHaveLength(1);
  for (const secret of [
    id,
    person.username,
    person.id,
    "Supervisor instruction",
    "lead_staff",
  ])
    expect(sent[0]).not.toContain(secret);
  await liftBan(lead);
  const performed = (await view(lead, id)).body;
  await resolve(lead, id, performed.viewId, "complete").expect(200);
  expect((await alerts()).body).toMatchObject({ approved: 0, overdue: 0 });
});
it("rejects expiry and a replacement penalty even after a real unban", async () => {
  const { id, viewId } = await disagreement("suspend_user");
  await resolve(lead, id, viewId, "approve").expect(200);
  await db.update(bannedUsers).set({ expiresAt: new Date(0) });
  const expired = (await view(lead, id)).body;
  expect(expired.correction.outdated).toBe(true);
  expect((await view(other, id)).body.task.instruction).toBe("");
  await resolve(lead, id, expired.viewId, "complete").expect(409);
  await db
    .update(bannedUsers)
    .set({ expiresAt: new Date(Date.now() + 86400000) });
  await liftBan(other);
  const performed = (await view(lead, id)).body;
  expect(performed.correction.matches).toBe(true);
  await applyBan(other, null);
  await resolve(lead, id, performed.viewId, "complete").expect(409);
  await liftBan(other);
  const now = (await view(lead, id)).body;
  expect(now.correction.matches).toBe(false);
  await resolve(lead, id, now.viewId, "complete").expect(409);
});
it.each([
  ["ban", null],
  ["suspend", 168],
] as const)(
  "verifies a new %s only from the assigned moderator's exact action",
  async (kind, duration) => {
    const { id, viewId } = await disagreement("warn_user");
    await resolve(lead, id, viewId, "approve", {
      kind,
      ownerId: other.id,
    }).expect(200);
    await applyBan(original, duration);
    expect((await view(lead, id)).body.correction.matches).toBe(false);
    await liftBan(original);
    await applyBan(other, 24);
    expect((await view(lead, id)).body.correction.matches).toBe(false);
    await liftBan(lead);
    await applyBan(other, duration);
    const performed = (await view(lead, id)).body;
    expect(performed.correction).toMatchObject({
      executedBy: "second_staff",
      matches: true,
    });
    const results = await Promise.all([
      resolve(lead, id, performed.viewId, "complete"),
      resolve(lead, id, performed.viewId, "complete"),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const logs = (await storage.getAdminActions()).filter(
      (l) => l.targetId === id
    );
    expect(
      logs
        .filter((l) => l.action === "execute_correction")
        .map((l) => l.adminId)
    ).toEqual([other.id]);
    expect(JSON.stringify(logs)).not.toContain("Supervisor instruction");
  }
);
it("requires a saved owner addendum for a note-only follow-up, then separate verification", async () => {
  const { id, viewId } = await disagreement("warn_user");
  await resolve(lead, id, viewId, "approve", {
    kind: "addendum",
    ownerId: other.id,
  }).expect(200);
  const waiting = (await view(lead, id)).body;
  await resolve(lead, id, waiting.viewId, "addendum").expect(409);
  const assigned = (await view(other, id)).body;
  await resolve(other, id, assigned.viewId, "addendum").expect(200);
  await resolve(other, id, assigned.viewId, "addendum").expect(409);
  await resolve(lead, id, waiting.viewId, "complete").expect(409);
  const performed = (await view(lead, id)).body;
  expect(performed.correction).toMatchObject({
    executedBy: "second_staff",
    matches: true,
    addendum: "Supervisor instruction",
  });
  await resolve(lead, id, performed.viewId, "complete").expect(200);
});
it("keeps old untyped approvals unverified until configured without a new clock", async () => {
  const { id } = await disagreement();
  await db.update(reviews).set({
    stage: "approved",
    resolution: "approve",
    instruction: "Older instructions",
  });
  await addSafetyTables();
  await addSafetyTables();
  expect(await db.select().from(moderationCorrections)).toHaveLength(1);
  const old = (await view(lead, id)).body;
  await resolve(lead, id, old.viewId, "complete").expect(409);
  await resolve(lead, id, old.viewId, "reassign", {
    ownerId: other.id,
    kind: "lift",
  }).expect(200);
  expect((await view(lead, id)).body.correction.dueAt).toBe(
    old.correction.dueAt
  );
});
it("only verifies a post removal after a staff deletion of the exact post", async () => {
  const post = await storage.createPost({
    userId: person.id,
    content: "Spam post",
  } as any);
  await db.insert(postReports).values({
    id: sampleId,
    postId: post.id,
    reporterId: reporter.id,
    reasons: ["Spam"],
  });
  await request(app)
    .patch("/api/admin/post-reports/" + sampleId + "/action")
    .set(original.headers)
    .send({ action: "review" })
    .expect(200);
  const [{ id }] = await all();
  await assess(
    other,
    id,
    (
      await view(other, id)
    ).body.viewId,
    "delete_post"
  ).expect(200);
  await resolve(lead, id, (await view(lead, id)).body.viewId, "approve", {
    kind: "remove",
    ownerId: other.id,
  }).expect(200);
  await request(app)
    .delete("/api/admin/posts/" + post.id)
    .set(other.headers)
    .expect(200);
  const performed = (await view(lead, id)).body;
  expect(performed.correction).toMatchObject({
    postId: post.id,
    matches: true,
    executedBy: "second_staff",
  });
  await resolve(lead, id, performed.viewId, "complete").expect(200);
});
