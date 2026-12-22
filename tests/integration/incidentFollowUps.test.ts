import {
  currentReviewTrend,
  refreshReviewTrends,
  deliverFollowUpReminders,
  deliverReviewerCoverageAlerts,
} from "../../server/incidentFollowUpMail";
import type { sendReviewTrendAlert } from "../../server/emailService";
import { cleanupSafetyState } from "../../server/moderationAlerts";
import { staff, reviewer, type Staff } from "../helpers/adminStaff";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq, sql } from "drizzle-orm";
import { adminActionLogs, admins } from "@shared/schema";
import {
  reviewTrendAlert,
  trendThresholds,
  type ReviewWeek,
} from "@shared/incidentFollowUps";
import { db, resetDb } from "../helpers/testDb";
import { createApp } from "../../server/app";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { timeStep, totpCode } from "../../server/totp";

let app: Express;
let lead: Staff, mod: Staff, secret: string;
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  mod = await staff("caseworker", "moderator");
  ({ actor: lead, key: secret } = await reviewer("supervisor"));
});
const code = () => totpCode(secret, timeStep(Date.now()));
const get = (endpoint: string, actor: Staff) =>
  request(app)
    .get("/api/admin/" + endpoint)
    .set(actor.headers);
const freshAuth = () =>
  db
    .update(admins)
    .set({ twoStepLastStep: null })
    .where(eq(admins.id, lead.admin.id));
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
const lockdownStatus = async () =>
  (
    await get("lockdown", lead)
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
const followPath = "lockdown/follow-ups";
const followPost = (body: object, actor = lead) =>
  request(app)
    .post("/api/admin/" + followPath)
    .set(actor.headers)
    .send(body);
const followList = async (incidentId?: string, actor = lead) =>
  (
    await get(
      followPath + (incidentId ? "?incidentId=" + incidentId : ""),
      actor
    )
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
const assignment = (ownerId = lead.admin.id) => ({
  action: "Review emergency access logs",
  ownerId,
  dueAt: new Date(Date.now() + 3600000).toISOString(),
});
const markDue = (id: string) =>
  db.execute(
    sql`UPDATE incident_follow_ups SET due_at=now()-interval '1 day' WHERE id=${id}`
  );

it("incident follow-ups protect sensitive tasks, require eligible owners and survive lockdown release", async () => {
  await get(followPath, mod).expect(403);
  await followPost({}, mod).expect(403);
  await request(app)
    .get("/api/admin/" + followPath)
    .expect(401);
  const secondary = await reviewer();
  const unready = await staff("unready", "super_admin");
  const { body: first } = await lockdown().expect(200);
  const { incidentId } = first;
  const create = {
    operation: "create",
    incidentId,
    ...assignment(secondary.actor.admin.id),
  };
  await request(app)
    .post("/api/admin/" + followPath)
    .set("Cookie", lead.adminCookie)
    .send(create)
    .expect(403);
  await followPost({ ...create, ownerId: mod.admin.id }).expect(409);
  await followPost({ ...create, ownerId: unready.admin.id }).expect(409);
  await followPost({ ...create, incidentId: lead.admin.id }).expect(409);
  await followPost({ ...create, dueAt: new Date(0).toISOString() }).expect(400);
  await followPost({ ...create, action: "short" }).expect(400);
  await followPost({ ...create, createdBy: mod.admin.id }).expect(400);
  await get(followPath + "?offset=-1", lead).expect(400);
  await get(followPath + "?incidentId=" + lead.admin.id, lead).expect(404);
  const { body: task } = await followPost(create).expect(201);
  await followPost(create).expect(409);
  expect((await lockdownStatus()).followUps).toEqual({
    withoutReviewer: 0,
    escalatedForYou: 0,
    awaitingReview: 0,
    open: 1,
    overdue: 0,
    unassigned: 0,
  });
  const list = await followList(incidentId);
  expect(list.owners.map((a: any) => a.username)).toEqual([
    "reviewer",
    "supervisor",
  ]);
  expect(list.items[0]).toMatchObject({
    ...task,
    action: create.action,
    owner: "reviewer",
    mine: false,
    createdBy: "supervisor",
    dueAt: create.dueAt,
    overdue: false,
  });
  expect(JSON.stringify(list)).not.toContain("@test.example");
  expect((await followList(undefined, secondary.actor)).items[0].mine).toBe(
    true
  );
  await freshAuth();
  await lockdown({
    action: "end",
    revision: first.revision,
    minutes: undefined,
  }).expect(200);
  expect((await followList()).items).toHaveLength(1);
  const complete = {
    operation: "complete",
    ...task,
    outcome: "Checked all privileged changes",
  };
  await followPost(complete).expect(409);
  await followPost(complete, secondary.actor).expect(200);
  await followPost(complete, secondary.actor).expect(409);
  expect((await followList()).items).toHaveLength(0);
  expect((await followList(incidentId)).items[0]).toMatchObject({
    completedBy: "reviewer",
    outcome: complete.outcome,
  });
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.targetId, task.id));
  expect(logs.map((l) => l.action).sort()).toEqual([
    "complete_incident_follow_up",
    "create_incident_follow_up",
  ]);
  expect(JSON.stringify(logs)).not.toMatch(/Review emergency|Checked all/);
});

it("incident follow-ups serialize edits, keep overdue deadlines on transfer, and reject stale completion", async () => {
  const other = await reviewer();
  const { incidentId } = (await lockdown().expect(200)).body;
  const create = { operation: "create", incidentId, ...assignment() };
  const { body: task } = await followPost(create).expect(201);
  await markDue(task.id);
  const [item] = (await followList()).items;
  const update = {
    operation: "update",
    ...task,
    action: item.action,
    ownerId: other.actor.admin.id,
    dueAt: item.dueAt,
  };
  const results = await Promise.all([followPost(update), followPost(update)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const [changed] = (await followList()).items;
  expect(changed).toMatchObject({
    owner: "reviewer",
    dueAt: item.dueAt,
    overdue: true,
  });
  expect(changed.revision).not.toBe(task.revision);
  await followPost(
    { operation: "complete", ...task, outcome: "Completed review procedure" },
    other.actor
  ).expect(409);
  const send = vi.fn().mockResolvedValue(undefined);
  await Promise.all([
    deliverFollowUpReminders(send),
    deliverFollowUpReminders(send),
  ]);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    "reviewer@test.example",
    new Date(item.dueAt),
    false,
    expect.stringMatching(/^lockdown\/followup\//)
  );
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '31 days'`
  );
  await cleanupSafetyState();
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  await followPost({
    ...update,
    revision: changed.revision,
    dueAt: create.dueAt,
  }).expect(200);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  expect((await lockdownStatus()).followUps.overdue).toBe(0);
});

it("incident follow-ups recheck due work during delivery, retry failures and flag a suspended owner", async () => {
  const other = await reviewer();
  const { incidentId } = (await lockdown().expect(200)).body;
  const create = {
    operation: "create",
    incidentId,
    ...assignment(other.actor.admin.id),
  };
  const { body: task } = await followPost(create).expect(201);
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  await deliverFollowUpReminders(send);
  expect(send).not.toHaveBeenCalled();
  await markDue(task.id);
  await expect(deliverFollowUpReminders(send)).rejects.toThrow();
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await deliverFollowUpReminders(send);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  await reviewer("backup");
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, other.actor.admin.id));
  expect((await lockdownStatus()).followUps).toEqual({
    withoutReviewer: 0,
    escalatedForYou: 0,
    awaitingReview: 0,
    open: 1,
    unassigned: 1,
    overdue: 1,
  });
  const [item] = (await followList()).items;
  expect(item.ownerEligible).toBe(false);
  const reassign = vi.fn(async () => {
    await followPost({
      operation: "update",
      ...task,
      action: create.action,
      ownerId: lead.admin.id,
      dueAt: item.dueAt,
    }).expect(200);
  });
  await deliverFollowUpReminders(reassign);
  expect(reassign).toHaveBeenCalledOnce();
  expect(reassign).toHaveBeenCalledWith(
    expect.stringMatching(/^(backup|supervisor)@/),
    expect.any(Date),
    true,
    expect.any(String)
  );
  const [updated] = (await followList()).items;
  await followPost({
    operation: "complete",
    id: task.id,
    revision: updated.revision,
    outcome: "Reviewed privileged changes",
  }).expect(200);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledTimes(2);
});

it("incident follow-ups roll back a task on audit failure", async () => {
  const { incidentId } = (await lockdown().expect(200)).body;
  const transact = db.transaction.bind(db);
  const fail = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      throw new Error("Simulated commit failure");
    })
  );
  try {
    await followPost({
      operation: "create",
      incidentId,
      ...assignment(),
    }).expect(503);
  } finally {
    fail.mockRestore();
  }
  expect((await followList()).items).toHaveLength(0);
});

it("incident follow-ups order separate incidents by deadline and skip a task completed during delivery", async () => {
  const { body: first } = await lockdown().expect(200);
  const create = (incidentId: string) =>
    followPost({ operation: "create", incidentId, ...assignment() }).expect(
      201
    );
  const { body: older } = await create(first.incidentId);
  await freshAuth();
  const { body: released } = await lockdown({
    action: "end",
    revision: first.revision,
    minutes: undefined,
  }).expect(200);
  await freshAuth();
  const { body: second } = await lockdown({
    revision: released.revision,
  }).expect(200);
  const { body: newer } = await create(second.incidentId);
  await markDue(older.id);
  await db.execute(
    sql`UPDATE incident_follow_ups SET due_at=now()-interval '2 days' WHERE id=${newer.id}`
  );
  const queue = await followList();
  expect(queue.items.map((t: { id: string }) => t.id)).toEqual([
    newer.id,
    older.id,
  ]);
  expect((await followList(first.incidentId)).items).toHaveLength(1);
  const send = vi.fn(async () => {
    await followPost({
      operation: "complete",
      ...older,
      outcome: "Verified the access history",
    }).expect(200);
  });
  await deliverFollowUpReminders(send);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  expect((await followList()).items[0].incidentId).toBe(second.incidentId);
  expect((await lockdownStatus()).followUps.open).toBe(1);
});

const outcome = "Verified all privileged sessions";
const decisionFor = (
  task: { id: string; revision: string },
  reviewId: string
) => ({
  ...task,
  operation: "review",
  reviewId,
  decision: "approve",
  confirmed: true,
  note: "Checked access logs independently",
});
async function pendingTask() {
  const { incidentId } = (await lockdown().expect(200)).body;
  const { body: task } = await followPost({
    operation: "create",
    incidentId,
    ...assignment(),
    highRisk: true,
    acknowledgeNoReviewer: true,
  }).expect(201);
  const { body: submitted } = await followPost({
    ...task,
    operation: "submit",
    acknowledgeNoReviewer: true,
    outcome,
  }).expect(200);
  const [item] = (await followList()).items;
  return {
    incidentId,
    submitted,
    decision: decisionFor(submitted, item.review.id),
  };
}

it("preserves high risk across edits and blocks direct closure, self-review and edits in review", async () => {
  const { incidentId } = (await lockdown().expect(200)).body;
  const fields = assignment();
  const { body: task } = await followPost({
    operation: "create",
    incidentId,
    ...fields,
  }).expect(201);
  await followPost({ ...task, operation: "submit", outcome }).expect(409);
  const { body: upgraded } = await followPost({
    ...task,
    operation: "update",
    ...fields,
    highRisk: true,
    acknowledgeNoReviewer: true,
  }).expect(200);
  await followPost({
    ...upgraded,
    operation: "update",
    ...fields,
    highRisk: false,
  }).expect(409);
  const { body: edited } = await followPost({
    ...upgraded,
    operation: "update",
    ...fields,
    action: "Inspect all outstanding access grants",
    acknowledgeNoReviewer: true,
  }).expect(200);
  await followPost({ ...edited, operation: "complete", outcome }).expect(409);
  const { body: submitted } = await followPost({
    ...edited,
    operation: "submit",
    acknowledgeNoReviewer: true,
    outcome,
  }).expect(200);
  const [item] = (await followList()).items;
  expect(item).toMatchObject({
    highRisk: true,
    completedAt: null,
    review: {
      submittedBy: "supervisor",
      outcome,
      canReview: false,
      decision: null,
    },
  });
  const decision = decisionFor(submitted, item.review.id);
  await followPost(decision).expect(409);
  await followPost({ ...decision, decision: "changes" }).expect(409);
  await followPost({ ...submitted, operation: "submit", outcome }).expect(409);
  await followPost({ ...submitted, operation: "complete", outcome }).expect(
    409
  );
  await markDue(task.id);
  const send = vi.fn();
  await deliverFollowUpReminders(send);
  expect(send).not.toHaveBeenCalled();
  const { actor: peer } = await reviewer("peer");
  await followPost(
    { ...submitted, operation: "update", ...assignment(peer.admin.id) },
    peer
  ).expect(409);
  await followPost({ ...decision, confirmed: false }, peer).expect(400);
  await followPost({ ...decision, note: "short" }, peer).expect(400);
  expect((await lockdownStatus()).followUps).toMatchObject({
    open: 1,
    overdue: 1,
    awaitingReview: 1,
  });
});

it("keeps earlier attempts on return and accepts exactly one independent approval of the current submission", async () => {
  const { actor: peer } = await reviewer("peer");
  const { actor: backup } = await reviewer("backup");
  const { incidentId, submitted, decision } = await pendingTask();
  expect((await followList(undefined, peer)).items[0].review.canReview).toBe(
    true
  );
  const changes = {
    ...decision,
    decision: "changes",
    note: "Include expired grants in the review",
  };
  const { body: returned } = await followPost(changes, peer).expect(200);
  expect((await followList()).items[0]).toMatchObject({
    completedAt: null,
    review: {
      decision: "changes",
      reviewedBy: "peer",
      note: changes.note,
      canReview: false,
    },
  });
  await followPost(decision, backup).expect(409);
  await followPost({ ...submitted, operation: "submit", outcome }).expect(409);
  await followPost({ ...returned, operation: "submit", outcome }, peer).expect(
    409
  );
  const revised = "Covered all expired access grants";
  const { body: current } = await followPost({
    ...returned,
    operation: "submit",
    outcome: revised,
  }).expect(200);
  await followPost({ ...decision, ...current }, peer).expect(409);
  const approval = decisionFor(
    current,
    (await followList()).items[0].review.id
  );
  const replies = await Promise.all([
    followPost(approval, peer),
    followPost(approval, backup),
  ]);
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await lockdownStatus()).followUps).toMatchObject({
    open: 0,
    awaitingReview: 0,
  });
  expect((await followList(incidentId)).items[0]).toMatchObject({
    completedBy: "supervisor",
    completedAt: expect.any(String),
    outcome: revised,
    review: {
      decision: "approve",
      reviewedBy: replies[0].status === 200 ? "peer" : "backup",
      note: approval.note,
      canReview: false,
    },
  });
  const { rows } = await db.execute(
    sql`SELECT outcome,note FROM incident_follow_up_reviews WHERE task_id=${current.id} ORDER BY submitted_at`
  );
  expect(rows).toEqual([
    { outcome, note: changes.note },
    { outcome: revised, note: approval.note },
  ]);
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.targetId, current.id));
  expect(
    logs.filter((l) => l.action === "review_incident_follow_up")
  ).toHaveLength(2);
  expect(JSON.stringify(logs)).not.toMatch(
    /privileged sessions|expired|access logs independently/i
  );
});

it("routes overdue reminders to independent reviewers and back to the owner after changes", async () => {
  const { actor: peer } = await reviewer("peer");
  await staff("unenrolled", "super_admin");
  const { decision, submitted } = await pendingTask();
  await markDue(submitted.id);
  const send = vi.fn().mockResolvedValue(undefined);
  await deliverFollowUpReminders(send);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]).toEqual([
    "peer@test.example",
    expect.any(Date),
    false,
    expect.any(String),
    true,
  ]);
  const { body: returned } = await followPost(
    { ...decision, decision: "changes" },
    peer
  ).expect(200);
  await deliverFollowUpReminders(send);
  expect(send.mock.calls[1][0]).toBe("supervisor@test.example");
  await followPost({ ...returned, operation: "submit", outcome }).expect(200);
  await deliverFollowUpReminders(send);
  expect(send.mock.calls[2][0]).toBe("peer@test.example");
  expect(send.mock.calls[2][3]).not.toBe(send.mock.calls[0][3]);
});

it("rolls back approval on commit failure and requires reassignment for suspended submitters", async () => {
  const { actor: peer } = await reviewer("peer");
  const { decision } = await pendingTask();
  const transact = db.transaction.bind(db);
  const fail = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      throw new Error("Simulated commit failure");
    })
  );
  try {
    await followPost(decision, peer).expect(503);
  } finally {
    fail.mockRestore();
  }
  expect((await followList()).items[0].review.decision).toBeNull();
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, lead.admin.id));
  await followPost(decision, peer).expect(409);
  const { body: returned } = await followPost(
    { ...decision, decision: "changes" },
    peer
  ).expect(200);
  await followPost(
    {
      ...returned,
      operation: "update",
      acknowledgeNoReviewer: true,
      ...assignment(peer.admin.id),
    },
    peer
  ).expect(200);
  expect((await followList(undefined, peer)).items[0]).toMatchObject({
    highRisk: true,
    owner: "peer",
    completedAt: null,
  });
});

const reviewPath = (task: { id: string; revision: string }) =>
  followPath + "/" + task.id + "/reviews?revision=" + task.revision;

it("restricts review history to super admins and rejects invalid or stale pages", async () => {
  await get(
    reviewPath({ id: lead.admin.id, revision: mod.admin.id }),
    mod
  ).expect(403);
  const { actor: peer } = await reviewer("peer");
  const { incidentId, submitted, decision } = await pendingTask();
  const url = reviewPath(submitted);
  await request(app)
    .get("/api/admin/" + url)
    .expect(401);
  // Starting lockdown also revoked the moderator session.
  await get(url, mod).expect(401);
  await get(
    followPath + "/bad/reviews?revision=" + submitted.revision,
    lead
  ).expect(400);
  await get(url.split("?")[0], lead).expect(400);
  await get(url + "&offset=-1", lead).expect(400);
  await get(url + "&filter=secret", lead).expect(400);
  await get(reviewPath({ ...submitted, id: lead.admin.id }), lead).expect(404);
  const { body: standard } = await followPost({
    operation: "create",
    incidentId,
    ...assignment(),
    action: "Verify another action",
  }).expect(201);
  await get(reviewPath(standard), lead).expect(404);
  const { body: pending } = await get(url, peer)
    .expect("cache-control", /no-store/)
    .expect(200);
  const fullCoverage = {
    trackedFrom: expect.any(String),
    coveredSeconds: expect.any(Number),
    blockedSeconds: 0,
    untrackedSeconds: 0,
    gapCount: 0,
    gaps: [],
  };
  expect(pending).toEqual({
    items: [
      {
        id: decision.reviewId,
        coverage: fullCoverage,
        submittedAt: expect.stringMatching(/Z$/),
        submittedBy: "supervisor",
        outcome,
        decision: null,
        reviewedAt: null,
        reviewedBy: null,
        note: null,
      },
    ],
    more: false,
  });
  const { body: closed } = await followPost(decision, peer).expect(200);
  await get(url, peer).expect(409);
  const { body: approved } = await get(reviewPath(closed), lead).expect(200);
  expect(approved.items).toEqual([
    {
      ...pending.items[0],
      coverage: fullCoverage,
      decision: "approve",
      reviewedBy: "peer",
      reviewedAt: expect.stringMatching(/Z$/),
      note: decision.note,
    },
  ]);
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "view_incident_follow_up_reviews"));
  expect(logs).toHaveLength(2);
  expect(logs).toContainEqual(
    expect.objectContaining({
      adminId: peer.admin.userId,
      targetId: submitted.id,
      targetType: "incident_follow_up",
      details: { revision: submitted.revision, offset: 0, count: 1 },
    })
  );
  expect(JSON.stringify(logs)).not.toMatch(
    /privileged sessions|access logs independently|@test.example/
  );
});

it("pages review history oldest first with stable ties, former staff, and separate task histories", async () => {
  const { incidentId, submitted, decision } = await pendingTask();
  const { body: other } = await followPost({
    operation: "create",
    incidentId,
    ...assignment(),
    action: "Inspect emergency changes",
    highRisk: true,
    acknowledgeNoReviewer: true,
  }).expect(201);
  await get(reviewPath(other), lead).expect(200, { items: [], more: false });
  await followPost({
    ...other,
    operation: "submit",
    acknowledgeNoReviewer: true,
    outcome: "Other task details",
  }).expect(200);
  await db.execute(sql`
    INSERT INTO incident_follow_up_reviews(id,task_id,submitted_at,outcome,decision,reviewed_at,note)
    SELECT ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
           ${submitted.id}::uuid,now()-interval '2 days','Earlier outcome '||n,'changes',
           now()-interval '1 day','Review note '||n
    FROM generate_series(6,1,-1) n`);
  const { body: first } = await get(reviewPath(submitted), lead).expect(200);
  expect(first.more).toBe(true);
  expect(first.items.map((r: { outcome: string }) => r.outcome)).toEqual(
    [1, 2, 3, 4, 5].map((n) => "Earlier outcome " + n)
  );
  const { body: last } = await get(
    reviewPath(submitted) + "&offset=5",
    lead
  ).expect(200);
  expect(last.more).toBe(false);
  expect(last.items).toMatchObject([
    {
      submittedBy: null,
      reviewedBy: null,
      outcome: "Earlier outcome 6",
      decision: "changes",
      note: "Review note 6",
    },
    { id: decision.reviewId, decision: null, outcome },
  ]);
});

it("withholds review history when the audit transaction fails", async () => {
  const { submitted } = await pendingTask();
  const transact = db.transaction.bind(db);
  const fail = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      throw new Error("Simulated commit failure");
    })
  );
  try {
    const { body } = await get(reviewPath(submitted), lead).expect(503);
    expect(body).toEqual({ message: "Unable to load review history." });
  } finally {
    fail.mockRestore();
  }
});

const turnaroundPath = followPath + "/turnaround";
const turnaround = async (days?: number) =>
  (
    await get(turnaroundPath + (days ? "?days=" + days : ""), lead)
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
const filteredTasks = async (queue: string, days = 30, offset = 0) =>
  (
    await get(
      followPath + "?queue=" + queue + "&days=" + days + "&offset=" + offset,
      lead
    )
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;

it("restricts turnaround reports, validates ranges, and audits empty reports without personal details", async () => {
  await request(app)
    .get("/api/admin/" + turnaroundPath)
    .expect(401);
  await get(turnaroundPath, mod).expect(403);
  await get(followPath + "?queue=pending", mod).expect(403);
  for (const params of ["days=14", "days=0", "days=7&days=90", "other=true"])
    await get(turnaroundPath + "?" + params, lead).expect(400);
  for (const params of [
    "days=7",
    "queue=invalid",
    "queue=pending&days=300",
    "queue=repeated&incidentId=" + lead.admin.id,
  ])
    await get(followPath + "?" + params, lead).expect(400);
  const report = await turnaround();
  expect(report).toEqual({
    asOf: expect.stringMatching(/Z$/),
    days: 30,
    pending: 0,
    longPending: 0,
    overdue: 0,
    oldestSeconds: null,
    changes: 0,
    approvals: 0,
    slowApprovals: 0,
    repeated: 0,
    medianSeconds: null,
    medianApprovalSeconds: null,
    trendBaseline: Array.from({ length: 7 }, () => ({
      weekStart: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      decisions: 0,
      medianSeconds: null,
      blockedShare: null,
    })),
    weeks: Array.from({ length: 8 }, () => ({
      weekStart: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      decisions: 0,
      medianSeconds: null,
      coveredSeconds: 0,
      blockedSeconds: 0,
      untrackedSeconds: 0,
      blockedShare: null,
    })),
    pendingCoverage: {
      coveredSeconds: 0,
      blockedSeconds: 0,
      untrackedSeconds: 0,
      gapCount: 0,
    },
    decisionCoverage: {
      coveredSeconds: 0,
      blockedSeconds: 0,
      untrackedSeconds: 0,
      gapCount: 0,
    },
  });
  const cutoff = new Date(report.asOf);
  cutoff.setUTCHours(0, 0, 0, 0);
  cutoff.setUTCDate(cutoff.getUTCDate() - ((cutoff.getUTCDay() + 6) % 7));
  for (const week of [...report.trendBaseline, ...report.weeks].reverse()) {
    cutoff.setUTCDate(cutoff.getUTCDate() - 7);
    expect(week.weekStart).toBe(cutoff.toISOString().slice(0, 10));
  }
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "view_incident_review_turnaround"));
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    details: { days: 30 },
    adminId: lead.admin.userId,
  });
});

it("counts all waiting submissions independently of the decision window and orders by wait", async () => {
  const { incidentId, submitted, decision } = await pendingTask();
  await db.execute(
    sql`UPDATE incident_follow_up_reviews SET submitted_at=now()-interval '95 days' WHERE id=${decision.reviewId}`
  );
  const { body: other } = await followPost({
    operation: "create",
    incidentId,
    ...assignment(),
    highRisk: true,
    acknowledgeNoReviewer: true,
    action: "Inspect outstanding sessions",
  }).expect(201);
  await followPost({
    ...other,
    operation: "submit",
    outcome,
    acknowledgeNoReviewer: true,
  }).expect(200);
  await markDue(other.id);
  const report = await turnaround(7);
  expect(report).toMatchObject({
    days: 7,
    pending: 2,
    longPending: 1,
    overdue: 1,
    medianSeconds: null,
  });
  expect(report.oldestSeconds).toBeGreaterThanOrEqual(95 * 86400);
  expect(JSON.stringify(report)).not.toMatch(
    /supervisor|sessions|reviewer|@test.example/
  );
  const page = await filteredTasks("pending", 7);
  expect(page.items).toMatchObject([
    { id: submitted.id, overdue: false, reviewSeconds: expect.any(Number) },
    { id: other.id, overdue: true },
  ]);
  expect(page.items[0].reviewSeconds).toBeGreaterThanOrEqual(
    report.oldestSeconds
  );
  expect((await filteredTasks("pending", 7, 1)).items).toMatchObject([
    { id: other.id },
  ]);
  const { actor: peer } = await reviewer("peer");
  await followPost(decision, peer).expect(200);
  expect(await turnaround(7)).toMatchObject({
    pending: 1,
    longPending: 0,
    approvals: 1,
    slowApprovals: 1,
  });
  expect((await filteredTasks("pending")).items).toMatchObject([
    { id: other.id },
  ]);
  expect((await filteredTasks("slowApprovals", 7)).items).toMatchObject([
    { id: submitted.id },
  ]);
});

it("measures each decision, includes slow approvals at 24 hours and counts repeated returns per task in the period", async () => {
  const { incidentId } = (await lockdown().expect(200)).body;
  const task = async (action: string) =>
    (
      await followPost({
        operation: "create",
        incidentId,
        ...assignment(),
        highRisk: true,
        acknowledgeNoReviewer: true,
        action,
      }).expect(201)
    ).body.id;
  const first = await task("Investigate privileged access");
  const second = await task("Verify administrator devices");
  const older = await task("Verify emergency response");
  const decide = async (
    id: string,
    decision: string,
    daysAgo: number,
    hours: number
  ) => {
    await db.execute(sql`
      INSERT INTO incident_follow_up_reviews(task_id,submitted_at,outcome,decision,reviewed_at,note)
      VALUES (${id},now()-${daysAgo} * interval '24 hours'-${hours} * interval '1 hour',
        'Sensitive completion note',${decision},now()-${daysAgo} * interval '24 hours','Confidential review note')`);
    if (decision === "approve")
      await db.execute(
        sql`UPDATE incident_follow_ups SET completed_at=now()-${daysAgo} * interval '24 hours' WHERE id=${id}`
      );
  };
  await decide(first, "changes", 10, 2);
  await decide(first, "changes", 6, 4);
  await decide(first, "approve", 2, 24);
  await decide(second, "approve", 1, 3);
  await decide(older, "approve", 60, 48);
  const report = await turnaround();
  expect(report).toMatchObject({
    approvals: 2,
    slowApprovals: 1,
    changes: 2,
    repeated: 1,
    medianSeconds: 3.5 * 3600,
    medianApprovalSeconds: 13.5 * 3600,
    decisionCoverage: {
      untrackedSeconds: 33 * 3600,
      blockedSeconds: 0,
      coveredSeconds: 0,
    },
    pending: 0,
  });
  expect(JSON.stringify(report)).not.toMatch(
    /Sensitive|Confidential|privileged/
  );
  expect(await turnaround(7)).toMatchObject({
    approvals: 2,
    changes: 1,
    repeated: 0,
    medianSeconds: 4 * 3600,
  });
  expect(await turnaround(90)).toMatchObject({
    approvals: 3,
    slowApprovals: 2,
    changes: 2,
    repeated: 1,
    medianApprovalSeconds: 86400,
  });
  expect((await filteredTasks("repeated", 7)).items).toHaveLength(0);
  expect((await filteredTasks("repeated")).items).toMatchObject([
    { id: first, changeRequests: 2, completedAt: expect.any(String) },
  ]);
  expect((await filteredTasks("slowApprovals", 90)).items).toMatchObject([
    { id: older, reviewSeconds: 48 * 3600 },
    { id: first, reviewSeconds: 86400 },
  ]);
  expect((await followList()).items).toHaveLength(0);
});

it("withholds turnaround data on audit transaction failure", async () => {
  const transact = db.transaction.bind(db);
  const fail = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      throw new Error("Simulated commit failure");
    })
  );
  try {
    const { body } = await get(turnaroundPath, lead).expect(503);
    expect(body).toEqual({ message: "Unable to load review turnaround." });
  } finally {
    fail.mockRestore();
  }
});

const ageSubmission = (id: string, hours: number) =>
  db.execute(
    sql`UPDATE incident_follow_up_reviews SET submitted_at=statement_timestamp()-${hours} * interval '1 hour' WHERE id=${id}`
  );
const escalationsFor = async (actor: Staff) =>
  (
    await get(followPath + "?queue=escalated", actor)
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body.items;
const escalationCount = async (actor: Staff) =>
  (await get("lockdown", actor).expect(200)).body.followUps.escalatedForYou;

it("escalates at 24 hours before the deadline only to eligible independent reviewers, once across workers", async () => {
  const { actor: peer } = await reviewer("peer");
  const { actor: suspended } = await reviewer("suspended");
  await staff("unready", "super_admin");
  const { submitted, decision } = await pendingTask();
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, suspended.admin.id));
  const send = vi.fn().mockResolvedValue(undefined);
  await ageSubmission(decision.reviewId, 23.99);
  await deliverFollowUpReminders(send);
  expect(send).not.toHaveBeenCalled();
  expect(await escalationCount(peer)).toBe(0);
  expect(await escalationsFor(peer)).toHaveLength(0);
  await ageSubmission(decision.reviewId, 24);
  expect(await escalationCount(lead)).toBe(0);
  expect(await escalationsFor(lead)).toHaveLength(0);
  expect(await escalationCount(peer)).toBe(1);
  expect(await escalationsFor(peer)).toMatchObject([
    { id: submitted.id, overdue: false, review: { canReview: true } },
  ]);
  await Promise.all([
    deliverFollowUpReminders(send),
    deliverFollowUpReminders(send),
  ]);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]).toEqual([
    "peer@test.example",
    expect.any(Date),
    false,
    expect.stringContaining(decision.reviewId),
    "escalated",
  ]);
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '31 days'`
  );
  await cleanupSafetyState();
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  const { actor: backup } = await reviewer("backup");
  await deliverFollowUpReminders(send);
  expect(send.mock.calls.map((call) => call[0])).toEqual([
    "peer@test.example",
    "backup@test.example",
  ]);
  await followPost(decision, backup).expect(200);
  expect(await escalationCount(peer)).toBe(0);
  expect(await escalationsFor(peer)).toHaveLength(0);
});

it("escalates in the panel without duplicating earlier overdue mail and resets on resubmission", async () => {
  const { actor: peer } = await reviewer("peer");
  const { submitted, decision } = await pendingTask();
  await markDue(submitted.id);
  const send = vi.fn().mockResolvedValue(undefined);
  await deliverFollowUpReminders(send);
  expect(send.mock.calls[0][4]).toBe(true);
  await ageSubmission(decision.reviewId, 25);
  expect(await escalationCount(peer)).toBe(1);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  const { body: returned } = await followPost(
    { ...decision, decision: "changes" },
    peer
  ).expect(200);
  expect(await escalationCount(peer)).toBe(0);
  const { body: edited } = await followPost({
    ...returned,
    operation: "update",
    ...assignment(),
  }).expect(200);
  await followPost({ ...edited, operation: "submit", outcome }).expect(200);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  const [next] = (await followList()).items;
  expect(await escalationCount(peer)).toBe(0);
  await ageSubmission(next.review.id, 25);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][3]).toContain(next.review.id);
  expect(send.mock.calls[1][4]).toBe("escalated");
});

it("retries a failed escalation with the same key and rechecks pending state between sends", async () => {
  const { decision } = await pendingTask();
  await ageSubmission(decision.reviewId, 26);
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  await deliverFollowUpReminders(send);
  expect(send).not.toHaveBeenCalled();
  const { actor: peer } = await reviewer("peer");
  await expect(deliverFollowUpReminders(send)).rejects.toThrow();
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await deliverFollowUpReminders(send);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  await reviewer("backup");
  await reviewer("another");
  const finish = vi.fn(async () => {
    await followPost(decision, peer).expect(200);
  });
  await deliverFollowUpReminders(finish);
  await deliverFollowUpReminders(finish);
  expect(finish).toHaveBeenCalledOnce();
});

it("orders escalations by wait and skips the next claim when the reviewer loses eligibility", async () => {
  const { actor: peer } = await reviewer("peer");
  const { incidentId, submitted, decision } = await pendingTask();
  await ageSubmission(decision.reviewId, 26);
  const { body: older } = await followPost({
    operation: "create",
    incidentId,
    ...assignment(),
    action: "Verify emergency session revocations",
    highRisk: true,
  }).expect(201);
  await followPost({ ...older, operation: "submit", outcome }).expect(200);
  const previous = (await followList()).items.find(
    (item: { id: string }) => item.id === older.id
  );
  await ageSubmission(previous.review.id, 72);
  await markDue(older.id);
  expect(await escalationsFor(peer)).toMatchObject([
    { id: older.id, overdue: true },
    { id: submitted.id, overdue: false },
  ]);
  const send = vi.fn(async () => {
    await db
      .update(admins)
      .set({ suspendedAt: new Date() })
      .where(eq(admins.id, peer.admin.id));
  });
  await deliverFollowUpReminders(send);
  await deliverFollowUpReminders(send);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    "peer@test.example",
    expect.any(Date),
    false,
    expect.stringContaining(previous.review.id),
    "escalated"
  );
});

it("flags missing reviewer coverage immediately and clears it when another super admin enrolls", async () => {
  await get(followPath + "?queue=uncovered", mod).expect(403);
  const peer = await staff("peer", "super_admin");
  const { submitted, decision } = await pendingTask();
  expect((await lockdownStatus()).followUps).toMatchObject({
    awaitingReview: 1,
    withoutReviewer: 1,
    escalatedForYou: 0,
    overdue: 0,
  });
  const list = await filteredTasks("uncovered");
  expect(list.items).toMatchObject([
    { id: submitted.id, review: { canReview: false, withoutReviewer: true } },
  ]);
  const send = vi.fn().mockResolvedValue(undefined);
  await Promise.all([
    deliverReviewerCoverageAlerts(send),
    deliverReviewerCoverageAlerts(send),
  ]);
  await deliverReviewerCoverageAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    "supervisor@test.example",
    expect.stringContaining(decision.reviewId + "/coverage/")
  );
  await followPost(decision).expect(409);
  await db
    .update(admins)
    .set({ twoStepEnabledAt: new Date() })
    .where(eq(admins.id, peer.admin.id));
  expect((await lockdownStatus()).followUps.withoutReviewer).toBe(0);
  expect((await filteredTasks("uncovered")).items).toHaveLength(0);
  expect((await followList()).items[0].review).toMatchObject({
    canReview: false,
    withoutReviewer: false,
  });
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, peer.admin.id));
  expect((await lockdownStatus()).followUps.withoutReviewer).toBe(1);
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '31 days'`
  );
  await cleanupSafetyState();
  await deliverReviewerCoverageAlerts(send);
  expect(send).toHaveBeenCalledOnce();
});

it("detects coverage loss mid-review and resumes overdue escalation without any self-approval", async () => {
  const { actor: peer } = await reviewer("peer");
  const { decision } = await pendingTask();
  const notice = vi.fn().mockResolvedValue(undefined);
  await ageSubmission(decision.reviewId, 30);
  await deliverReviewerCoverageAlerts(notice);
  expect(notice).not.toHaveBeenCalled();
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, peer.admin.id));
  await deliverReviewerCoverageAlerts(notice);
  expect(notice).toHaveBeenCalledOnce();
  expect((await lockdownStatus()).followUps).toMatchObject({
    withoutReviewer: 1,
    escalatedForYou: 0,
  });
  const { actor: backup } = await reviewer("backup");
  expect(await escalationCount(backup)).toBe(1);
  expect((await lockdownStatus()).followUps.withoutReviewer).toBe(0);
  const remind = vi.fn().mockResolvedValue(undefined);
  await deliverFollowUpReminders(remind);
  expect(remind).toHaveBeenCalledWith(
    "backup@test.example",
    expect.any(Date),
    false,
    expect.any(String),
    "escalated"
  );
  const { body: returned } = await followPost(
    { ...decision, decision: "changes" },
    backup
  ).expect(200);
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, backup.admin.id));
  expect((await lockdownStatus()).followUps.withoutReviewer).toBe(0);
  await followPost({
    ...returned,
    operation: "submit",
    outcome,
    acknowledgeNoReviewer: true,
  }).expect(200);
  await deliverReviewerCoverageAlerts(notice);
  expect(notice).toHaveBeenCalledTimes(2);
  expect(notice.mock.calls[1][1]).not.toBe(notice.mock.calls[0][1]);
});

it("lists coverage gaps oldest first and rechecks the roster before each notice", async () => {
  const { incidentId, submitted, decision } = await pendingTask();
  await ageSubmission(decision.reviewId, 30);
  const { body: other } = await followPost({
    operation: "create",
    incidentId,
    ...assignment(),
    highRisk: true,
    acknowledgeNoReviewer: true,
    action: "Check emergency credentials",
  }).expect(201);
  expect((await lockdownStatus()).followUps.withoutReviewer).toBe(1);
  await followPost({
    ...other,
    operation: "submit",
    outcome,
    acknowledgeNoReviewer: true,
  }).expect(200);
  const page = await filteredTasks("uncovered", 7);
  expect(page.items).toMatchObject([{ id: submitted.id }, { id: other.id }]);
  expect((await filteredTasks("uncovered", 30, 1)).items).toMatchObject([
    { id: other.id },
  ]);
  const send = vi.fn(async () => {
    await reviewer("backup");
  });
  await deliverReviewerCoverageAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    "supervisor@test.example",
    expect.stringContaining(submitted.id)
  );
  expect((await lockdownStatus()).followUps.withoutReviewer).toBe(0);
});

it("retries a coverage notice with a stable key and skips suspended staff", async () => {
  await pendingTask();
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  await expect(deliverReviewerCoverageAlerts(send)).rejects.toThrow();
  await deliverReviewerCoverageAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, lead.admin.id));
  await deliverReviewerCoverageAlerts(send);
  expect(send).toHaveBeenCalledOnce();
  await db
    .update(admins)
    .set({ suspendedAt: null })
    .where(eq(admins.id, lead.admin.id));
  await deliverReviewerCoverageAlerts(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
});

async function coverageFor(task: { id: string; revision: string }) {
  return (await get(reviewPath(task), lead).expect(200)).body.items.map(
    (r: any) => r.coverage
  );
}
const coverageRows = async (id: string) =>
  (
    await db.execute<{
      covered: boolean;
      started_at: string;
      ended_at: string | null;
    }>(
      sql`SELECT covered,started_at,ended_at FROM incident_review_coverage WHERE review_id=${id} ORDER BY started_at`
    )
  ).rows;

it("tracks coverage history at submission and on roster changes without polling, closing each attempt independently", async () => {
  const { submitted, decision } = await pendingTask();
  const [first] = await coverageFor(submitted);
  expect(first).toMatchObject({
    gapCount: 1,
    gaps: [{ startedAt: first.trackedFrom, endedAt: null }],
    untrackedSeconds: 0,
  });
  const { actor: peer } = await reviewer("peer");
  const { actor: backup } = await reviewer("backup");
  const suspend = async (actor: Staff, value: Date | null) =>
    db
      .update(admins)
      .set({ suspendedAt: value })
      .where(eq(admins.id, actor.admin.id));
  await suspend(peer, new Date());
  expect((await coverageRows(decision.reviewId)).map((r) => r.covered)).toEqual(
    [false, true]
  );
  await suspend(backup, new Date());
  await suspend(peer, null);
  const rows = await coverageRows(decision.reviewId);
  expect(rows.map((r) => r.covered)).toEqual([false, true, false, true]);
  for (let i = 1; i < rows.length; i++)
    expect(rows[i - 1].ended_at).toEqual(rows[i].started_at);
  expect(rows.at(-1)?.ended_at).toBeNull();
  const { body: returned } = await followPost(
    { ...decision, decision: "changes" },
    peer
  ).expect(200);
  const [ended] = await coverageFor(returned);
  expect(ended.gapCount).toBe(2);
  expect(ended.gaps.every((gap: any) => gap.endedAt)).toBe(true);
  expect((await coverageRows(decision.reviewId)).at(-1)?.ended_at).toBeTruthy();
  await suspend(peer, new Date());
  const { body: next } = await followPost({
    ...returned,
    operation: "submit",
    acknowledgeNoReviewer: true,
    outcome,
  }).expect(200);
  expect(await coverageFor(next)).toMatchObject([
    ended,
    { gapCount: 1, gaps: [{ endedAt: null }] },
  ]);
  await suspend(peer, null);
  const [task] = (await followList()).items;
  const { body: done } = await followPost(
    decisionFor(next, task.review.id),
    peer
  ).expect(200);
  const closed = await coverageFor(done);
  await suspend(peer, new Date());
  expect(await coverageFor(done)).toEqual(closed);
  expect((await turnaround()).decisionCoverage.gapCount).toBe(3);
});

it("separates recorded gaps from covered and untracked time in coverage history and turnaround", async () => {
  const { submitted, decision } = await pendingTask();
  await ageSubmission(decision.reviewId, 6);
  await db.execute(sql`UPDATE incident_review_coverage c SET started_at=r.submitted_at+interval '1 hour'
    FROM incident_follow_up_reviews r WHERE c.review_id=r.id AND r.id=${decision.reviewId}`);
  const { actor: peer } = await reviewer("peer");
  await db.execute(sql`UPDATE incident_review_coverage c
    SET started_at=CASE WHEN c.covered THEN r.submitted_at+interval '3 hours' ELSE c.started_at END,
        ended_at=CASE WHEN NOT c.covered THEN r.submitted_at+interval '3 hours' END
    FROM incident_follow_up_reviews r WHERE c.review_id=r.id AND r.id=${decision.reviewId}`);
  const totals = { blockedSeconds: 7200, untrackedSeconds: 3600, gapCount: 1 };
  const pending = await turnaround(7);
  expect(pending.pendingCoverage).toMatchObject(totals);
  expect(pending.pendingCoverage.coveredSeconds).toBeGreaterThanOrEqual(10800);
  expect(pending.decisionCoverage.gapCount).toBe(0);
  const { body: done } = await followPost(decision, peer).expect(200);
  const [history] = await coverageFor(done);
  const report = await turnaround(7);
  expect(report.pendingCoverage.gapCount).toBe(0);
  expect(report.decisionCoverage).toMatchObject(totals);
  expect(history).toMatchObject(report.decisionCoverage);
  expect(
    history.coveredSeconds + history.blockedSeconds + history.untrackedSeconds
  ).toBe(report.medianSeconds);
  expect(JSON.stringify(report)).not.toMatch(
    /peer|supervisor|privileged sessions/
  );
});

it("initializes coverage history for legacy pending work only once and rolls back failed eligibility changes", async () => {
  const { submitted, decision } = await pendingTask();
  await ageSubmission(decision.reviewId, 48);
  await db.execute(
    sql`DELETE FROM incident_review_coverage WHERE review_id=${decision.reviewId}`
  );
  await addSafetyTables();
  const before = await coverageRows(decision.reviewId);
  expect(before).toHaveLength(1);
  await addSafetyTables();
  expect(await coverageRows(decision.reviewId)).toEqual(before);
  const [history] = await coverageFor(submitted);
  expect(history.untrackedSeconds).toBeGreaterThanOrEqual(48 * 3600);
  expect(history.blockedSeconds).toBeLessThan(30);
  const { actor: peer } = await reviewer("peer");
  const previous = await coverageRows(decision.reviewId);
  await expect(
    db.transaction(async (tx) => {
      await tx
        .update(admins)
        .set({ role: "moderator" })
        .where(eq(admins.id, peer.admin.id));
      throw new Error("rollback");
    })
  ).rejects.toThrow("rollback");
  expect(await coverageRows(decision.reviewId)).toEqual(previous);
  await db.delete(admins).where(eq(admins.id, peer.admin.id));
  expect((await coverageFor(submitted))[0].gapCount).toBe(2);
});

it("serializes concurrent roster changes and bounds the displayed coverage history without losing totals", async () => {
  const { actor: a } = await reviewer("firstadmin");
  const { actor: b } = await reviewer("secondadmin");
  const { decision, submitted } = await pendingTask();
  const setSuspended = async (actor: Staff, value: Date | null) =>
    db
      .update(admins)
      .set({ suspendedAt: value })
      .where(eq(admins.id, actor.admin.id));
  await Promise.all([setSuspended(a, new Date()), setSuspended(b, new Date())]);
  expect((await coverageRows(decision.reviewId)).map((c) => c.covered)).toEqual(
    [true, false]
  );
  await Promise.all([setSuspended(a, null), setSuspended(b, null)]);
  expect((await coverageRows(decision.reviewId)).map((c) => c.covered)).toEqual(
    [true, false, true]
  );
  await setSuspended(a, new Date());
  await db.execute(sql`DO $$
    BEGIN
      FOR i IN 1..21 LOOP
        UPDATE admins SET suspended_at=clock_timestamp() WHERE email='secondadmin@test.example';
        UPDATE admins SET suspended_at=NULL WHERE email='secondadmin@test.example';
      END LOOP;
    END $$`);
  const [history] = await coverageFor(submitted);
  expect(history.gapCount).toBe(22);
  expect(history.gaps).toHaveLength(20);
  expect((await turnaround()).pendingCoverage.gapCount).toBe(22);
  expect(JSON.stringify(history)).not.toMatch(/secondadmin|firstadmin|@test/);
});

const weeklyPath = followPath + "/weekly-reviews";
const weekList = async (weekStart: string, metric: string, offset = 0) =>
  (
    await get(
      weeklyPath +
        "?weekStart=" +
        weekStart +
        "&metric=" +
        metric +
        "&offset=" +
        offset,
      lead
    )
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;

it("splits weekly coverage at UTC Mondays while counting the full wait once per decision", async () => {
  const { incidentId, decision } = await pendingTask();
  const { body: other } = await followPost({
    operation: "create",
    incidentId,
    ...assignment(),
    highRisk: true,
    acknowledgeNoReviewer: true,
    action: "Check earlier interventions",
  }).expect(201);
  const monday = sql`((date_trunc('week',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '168 hours')`;
  // A pending submission has one unknown hour followed by a gap across Monday.
  await db.execute(sql`UPDATE incident_follow_up_reviews SET submitted_at=${monday}-interval '2 hours'
    WHERE id=${decision.reviewId}`);
  await db.execute(sql`UPDATE incident_review_coverage SET started_at=${monday}-interval '1 hour',
    ended_at=${monday}+interval '2 hours', covered=false WHERE review_id=${decision.reviewId}`);
  await db.execute(sql`INSERT INTO incident_review_coverage(review_id, started_at, covered)
    VALUES (${decision.reviewId},${monday}+interval '2 hours',true)`);
  // Older attempts have no tracking history. A decision exactly at this
  // week's start belongs to the unfinished week, but its wait was last week.
  await db.execute(sql`INSERT INTO incident_follow_up_reviews(task_id,submitted_at,outcome,decision,reviewed_at)
    VALUES (${other.id},${monday}-interval '6 hours','A','changes',${monday}),
      (${other.id},${monday}+interval '6 hours','B','changes',${monday}+interval '8 hours'),
      (${other.id},${monday}+interval '165 hours','C','approve',${monday}+interval '168 hours')`);
  const { weeks } = await turnaround(7);
  expect(weeks[6]).toMatchObject({
    decisions: 0,
    medianSeconds: null,
    blockedSeconds: 3600,
    coveredSeconds: 0,
    blockedShare: 1,
    untrackedSeconds: 7 * 3600,
  });
  expect(weeks[7]).toMatchObject({
    decisions: 2,
    medianSeconds: 4 * 3600,
    blockedSeconds: 7200,
    coveredSeconds: 166 * 3600,
    untrackedSeconds: 5 * 3600,
  });
  expect(weeks[7].blockedShare).toBeCloseTo(2 / 168, 8);
  expect((await turnaround(90)).weeks).toEqual(weeks);
  expect((await weekList(weeks[6].weekStart, "blocked")).items).toMatchObject([
    {
      id: decision.reviewId,
      blockedSeconds: 3600,
      untrackedSeconds: 3600,
      coveredSeconds: 0,
    },
  ]);
  const last = weeks[7].weekStart;
  expect((await weekList(last, "decisions")).items).toMatchObject([
    {
      taskId: other.id,
      submissionNumber: 1,
      decision: "changes",
      decisionSeconds: 21600,
      untrackedSeconds: 0,
    },
    {
      taskId: other.id,
      submissionNumber: 2,
      decision: "changes",
      decisionSeconds: 7200,
      untrackedSeconds: 7200,
    },
  ]);
  expect((await weekList(last, "blocked")).items).toMatchObject([
    {
      id: decision.reviewId,
      blockedSeconds: 7200,
      coveredSeconds: 166 * 3600,
      decision: null,
      decisionSeconds: null,
    },
  ]);
  expect((await weekList(last, "waits")).items).toMatchObject([
    { id: decision.reviewId },
    {
      taskId: other.id,
      submissionNumber: 3,
      decision: null,
      decisionSeconds: null,
      untrackedSeconds: 10800,
    },
    {
      taskId: other.id,
      submissionNumber: 2,
      decision: "changes",
      untrackedSeconds: 7200,
    },
  ]);
});

it("includes each complete weekly wait for an older pending submission with no tracking", async () => {
  const { decision } = await pendingTask();
  await db.execute(sql`UPDATE incident_follow_up_reviews SET submitted_at=now()-interval '80 days'
    WHERE id=${decision.reviewId}`);
  const { weeks } = await turnaround();
  for (const week of weeks) {
    expect(week).toMatchObject({
      decisions: 0,
      medianSeconds: null,
      blockedSeconds: 0,
      coveredSeconds: 0,
      blockedShare: null,
      untrackedSeconds: 7 * 86400,
    });
  }
});

it("keeps the full duration of a weekly approval that started before the chart and separates zero blocking from missing coverage", async () => {
  const { decision } = await pendingTask();
  const monday = sql`((date_trunc('week',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1344 hours')`;
  await db.execute(sql`UPDATE incident_follow_up_reviews SET submitted_at=${monday}-interval '48 hours',
    reviewed_at=${monday}+interval '3 hours', decision='approve' WHERE id=${decision.reviewId}`);
  await db.execute(sql`UPDATE incident_review_coverage SET started_at=${monday}-interval '48 hours',
    ended_at=${monday}+interval '3 hours', covered=true WHERE review_id=${decision.reviewId}`);
  const report = await turnaround(7);
  expect(report.approvals).toBe(0);
  expect(report.weeks[0]).toMatchObject({
    decisions: 1,
    medianSeconds: 51 * 3600,
    blockedShare: 0,
    coveredSeconds: 3 * 3600,
    untrackedSeconds: 0,
    blockedSeconds: 0,
  });
  expect(report.weeks[1]).toMatchObject({
    decisions: 0,
    medianSeconds: null,
    blockedShare: null,
  });
});

it("restricts weekly reviews to super admins and complete chart weeks and audits only the page metadata", async () => {
  const { weeks } = await turnaround();
  const weekStart = weeks[7].weekStart;
  const valid = weeklyPath + "?weekStart=" + weekStart + "&metric=blocked";
  await request(app)
    .get("/api/admin/" + valid)
    .expect(401);
  await get(valid, mod).expect(403);
  const shift = (days: number) =>
    new Date(Date.parse(weekStart) + days * 86400000)
      .toISOString()
      .slice(0, 10);
  for (const url of [
    weeklyPath,
    valid + "&offset=-1",
    valid + "&metric=waits",
    valid + "&extra=1",
    valid.replace("blocked", "bad"),
    ...[shift(-56), shift(1), shift(7), "2026-02-31"].map((d) =>
      valid.replace(weekStart, d)
    ),
  ])
    await get(url, lead).expect(400);
  expect(await weekList(weekStart, "blocked")).toEqual({
    items: [],
    more: false,
  });
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "view_incident_weekly_reviews"));
  expect(logs).toHaveLength(1);
  expect(logs[0].details).toEqual({
    weekStart,
    metric: "blocked",
    count: 0,
    offset: 0,
  });
  const transact = db.transaction.bind(db);
  const fail = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      throw new Error("Simulated commit failure");
    })
  );
  try {
    const { body } = await get(valid, lead).expect(503);
    expect(body).toEqual({ message: "Unable to load weekly reviews." });
  } finally {
    fail.mockRestore();
  }
});

it("pages weekly reviews by attempt with stable ties and points to the matching history entry without returning notes", async () => {
  const { submitted } = await pendingTask();
  const monday = sql`((date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '168 hours')`;
  await db.execute(sql`INSERT INTO incident_follow_up_reviews(task_id,submitted_at,outcome,decision,reviewed_at,note)
    SELECT ${submitted.id},${monday}+n*interval '2 hours','Sensitive outcome','changes',
    ${monday}+n*interval '2 hours'+interval '1 hour','Sensitive note' FROM generate_series(1,7) n`);
  const week = (await turnaround()).weeks[7].weekStart;
  const first = await weekList(week, "decisions");
  const second = await weekList(week, "decisions", 5);
  expect(first.items).toHaveLength(5);
  expect(first.more).toBe(true);
  expect(second.items).toHaveLength(2);
  expect(second.more).toBe(false);
  const rows = [...first.items, ...second.items];
  const ids = rows.map((row) => row.id);
  expect(new Set(ids).size).toBe(7);
  expect(ids).toEqual([...ids].sort());
  expect(JSON.stringify(rows)).not.toMatch(/Sensitive|supervisor|@test/);
  const item = rows.find((row) => row.submissionNumber === 7);
  expect(item.revision).toBe(submitted.revision);
  const { body } = await get(reviewPath(submitted) + "&offset=5", lead).expect(
    200
  );
  expect(body.items[1].id).toBe(item.id);
  expect(await weekList(week, "blocked")).toEqual({ items: [], more: false });
});

async function slowWeeks() {
  const { submitted } = await pendingTask();
  // Exactly three decisions in each complete week. The median rises
  // from four to five hours, exactly meeting both thresholds.
  await db.execute(sql`WITH attempts AS (
    SELECT (date_trunc('week',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
      - n*interval '168 hours' + k*interval '12 hours' AS started, n
    FROM generate_series(1,2) n, generate_series(1,3) k
  ), reviews AS (
    INSERT INTO incident_follow_up_reviews(task_id,submitted_at,reviewed_at,outcome,decision,note)
    SELECT ${submitted.id}, started, started+(6-n)*interval '1 hour','Private outcome','changes','Private feedback'
    FROM attempts RETURNING id,submitted_at
  )
  INSERT INTO incident_review_coverage(review_id, started_at, ended_at, covered)
    SELECT id, submitted_at, submitted_at+interval '1 hour', false FROM reviews`);
  const {
    rows: [{ start }],
  } = await db.execute<{ start: string }>(
    sql`SELECT to_char(date_trunc('week', now() AT TIME ZONE 'UTC') - interval '7 days','YYYY-MM-DD') AS start`
  );
  return start;
}

it("limits weekly trend alerts to adjacent weeks with enough decisions or positive tracked gaps", () => {
  const week: ReviewWeek = {
    weekStart: "2026-12-07",
    medianSeconds: 14400,
    decisions: 3,
    coveredSeconds: 0,
    blockedSeconds: 0,
    untrackedSeconds: 14400,
    blockedShare: null,
  };
  const next = { ...week, weekStart: "2026-12-14", medianSeconds: 18000 };
  expect(reviewTrendAlert([week, next])).toEqual({
    weekStart: next.weekStart,
    slower: true,
    recurringGaps: false,
  });
  expect(
    reviewTrendAlert([week, { ...next, medianSeconds: 17999 }])
  ).toBeNull();
  expect(
    reviewTrendAlert([
      { ...week, medianSeconds: 18000 },
      { ...next, medianSeconds: 21600 },
    ])
  ).toBeNull();
  expect(
    reviewTrendAlert([
      { ...week, medianSeconds: 3600 },
      { ...next, medianSeconds: 5400 },
    ])
  ).toBeNull();
  expect(reviewTrendAlert([{ ...week, decisions: 2 }, next])).toBeNull();
  expect(reviewTrendAlert([{ ...week, medianSeconds: 0 }, next])).toBeNull();
  expect(reviewTrendAlert([week, { ...next, decisions: 2 }])).toBeNull();
  expect(
    reviewTrendAlert([week, { ...next, weekStart: "2026-12-21" }])
  ).toBeNull();
  const gap = {
    ...week,
    decisions: 0,
    medianSeconds: null,
    blockedSeconds: 60,
    blockedShare: 1,
  };
  expect(reviewTrendAlert([gap, next])).toBeNull();
  expect(reviewTrendAlert([gap, { ...next, blockedShare: 0 }])).toBeNull();
  expect(
    reviewTrendAlert([gap, { ...gap, weekStart: next.weekStart }])
  ).toEqual({ weekStart: next.weekStart, slower: false, recurringGaps: true });
});

it("shows weekly trend alerts with mail disabled, expires at Monday UTC and clears recovered signals", async () => {
  const weekStart = await slowWeeks();
  const alert = { weekStart, slower: true, recurringGaps: true };
  await refreshReviewTrends();
  expect((await lockdownStatus()).reviewTrendAlert).toEqual(alert);
  expect(
    (
      await db.execute(
        sql`SELECT key FROM moderation_deliveries WHERE key LIKE 'lockdown/review-trend/%'`
      )
    ).rows
  ).toHaveLength(0);
  const rollover = Date.parse(weekStart) + 14 * 86400000;
  expect(currentReviewTrend(rollover - 1)).toEqual(alert);
  expect(currentReviewTrend(rollover)).toBeNull();
  await db.execute(sql`UPDATE incident_review_coverage SET covered=true`);
  await refreshReviewTrends();
  expect((await lockdownStatus()).reviewTrendAlert).toEqual({
    ...alert,
    recurringGaps: false,
  });
  await db.execute(
    sql`UPDATE incident_follow_up_reviews SET reviewed_at=submitted_at+interval '2 hours' WHERE decision IS NOT NULL`
  );
  const send = vi.fn();
  await refreshReviewTrends(send);
  expect((await lockdownStatus()).reviewTrendAlert).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("combines weekly trend alerts, deduplicates overlapping workers and rechecks active two-step super admins", async () => {
  const weekStart = await slowWeeks();
  await staff("unready", "super_admin");
  const backup = await reviewer("backup");
  const send = vi.fn<typeof sendReviewTrendAlert>(async () => {
    await db.update(admins).set({ suspendedAt: new Date() });
  });
  await Promise.all([refreshReviewTrends(send), refreshReviewTrends(send)]);
  expect(send).toHaveBeenCalledOnce();
  const [address, alert, key] = send.mock.calls[0];
  const first = address === "backup@test.example" ? backup.actor : lead;
  expect(address).toBe(
    first === lead ? "supervisor@test.example" : "backup@test.example"
  );
  expect(alert).toEqual({ weekStart, slower: true, recurringGaps: true });
  expect(key).toBe("lockdown/review-trend/" + weekStart + "/" + first.admin.id);
  await db
    .update(admins)
    .set({ suspendedAt: null })
    .where(eq(admins.id, first.admin.id));
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await refreshReviewTrends(send);
  expect(send).toHaveBeenCalledOnce();
});

it("retries a failed weekly trend email with the same key without waiting for a panel visit", async () => {
  await slowWeeks();
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  await expect(refreshReviewTrends(send)).rejects.toThrow();
  expect(currentReviewTrend()?.slower).toBe(true);
  await refreshReviewTrends(send);
  expect(send).toHaveBeenCalledOnce();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await refreshReviewTrends(send);
  await refreshReviewTrends(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
});

const thresholdPath = "/api/admin/" + followPath + "/trend-thresholds";
const saveThresholds = (values: object, revision: string | null = null) =>
  request(app)
    .post(thresholdPath)
    .set(lead.headers)
    .send({
      revision,
      thresholds: { ...trendThresholds, ...values },
      confirmed: true,
    });

it("protects weekly thresholds, validates every field and audits exactly one concurrent change", async () => {
  const initial = (await lockdownStatus()).trendSettings;
  expect(initial).toEqual({ revision: null, thresholds: trendThresholds });
  await request(app).post(thresholdPath).send({}).expect(401);
  await request(app).post(thresholdPath).set(mod.headers).send({}).expect(403);
  await request(app)
    .post(thresholdPath)
    .set("Cookie", lead.headers.Cookie)
    .send({})
    .expect(403);
  await request(app)
    .post(thresholdPath)
    .set(lead.headers)
    .send(initial)
    .expect(400);
  for (const values of [
    { decisions: 0 },
    { increasePercent: 501 },
    { increaseHours: 169 },
    { coverageWeeks: 1 },
    { coverageWeeks: 9 },
    { blockedPercent: -1 },
    { blockedPercent: 101 },
    { decisions: 2.5 },
    { increaseHours: "2" },
    { bad: 22 },
  ])
    await saveThresholds(values).expect(400);
  const results = await Promise.all([
    saveThresholds({ decisions: 5 }),
    saveThresholds({ increasePercent: 30 }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const saved = results.find((r) => r.status === 200)!.body;
  expect(saved.revision).toEqual(expect.any(String));
  expect((await lockdownStatus()).trendSettings).toEqual(saved);
  await saveThresholds(saved.thresholds, saved.revision).expect(200);
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "set_review_trend_thresholds"));
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    adminId: lead.admin.userId,
    details: { old: trendThresholds, next: saved.thresholds },
  });
  const restored = await saveThresholds({}, saved.revision).expect(200);
  expect(restored.body.thresholds).toEqual(trendThresholds);
  await saveThresholds({ decisions: 8 }).expect(409);
});

it("rolls back weekly thresholds if the audit transaction fails", async () => {
  const transact = db.transaction.bind(db);
  const fail = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
    transact(async (tx) => {
      await fn(tx);
      throw new Error("Simulated audit failure");
    })
  );
  try {
    await saveThresholds({ decisions: 4 }).expect(503);
  } finally {
    fail.mockRestore();
  }
  expect((await lockdownStatus()).trendSettings).toEqual({
    revision: null,
    thresholds: trendThresholds,
  });
  expect(
    await db
      .select()
      .from(adminActionLogs)
      .where(eq(adminActionLogs.action, "set_review_trend_thresholds"))
  ).toHaveLength(0);
});

it("applies weekly settings to cached status and mail without duplicate delivery and respects lockdown", async () => {
  await slowWeeks();
  await refreshReviewTrends();
  const status = await lockdownStatus();
  expect(status.reviewTrendAlert).toMatchObject({
    slower: true,
    recurringGaps: true,
  });
  await saveThresholds({ decisions: 4 }).expect(423);
  await freshAuth();
  await lockdown({
    action: "end",
    revision: status.revision,
    minutes: undefined,
  }).expect(200);
  const off = await saveThresholds({ decisions: 4, coverageWeeks: 3 }).expect(
    200
  );
  expect((await lockdownStatus()).reviewTrendAlert).toBeNull();
  const send = vi.fn().mockResolvedValue(undefined);
  await refreshReviewTrends(send);
  expect(send).not.toHaveBeenCalled();
  const on = await saveThresholds(
    { increasePercent: 30, blockedPercent: 100 },
    off.body.revision
  ).expect(200);
  expect((await lockdownStatus()).reviewTrendAlert).toMatchObject({
    slower: false,
    recurringGaps: true,
  });
  await refreshReviewTrends(send);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][1]).toMatchObject({
    slower: false,
    recurringGaps: true,
  });
  await saveThresholds({}, on.body.revision).expect(200);
  await refreshReviewTrends(send);
  expect(send).toHaveBeenCalledOnce();
});

it("checks weekly coverage percentages in every consecutive week and can lower the slowdown floor", () => {
  const base: ReviewWeek = {
    weekStart: "2026-12-07",
    decisions: 1,
    medianSeconds: 3600,
    blockedSeconds: 1,
    coveredSeconds: 3,
    blockedShare: 0.25,
    untrackedSeconds: 0,
  };
  const weeks = [
    base,
    { ...base, weekStart: "2026-12-14" },
    { ...base, weekStart: "2026-12-21", medianSeconds: 4500 },
  ];
  const settings = {
    ...trendThresholds,
    decisions: 1,
    increaseHours: 0,
    coverageWeeks: 3,
    blockedPercent: 25,
  };
  expect(reviewTrendAlert(weeks, settings)).toMatchObject({
    slower: true,
    recurringGaps: true,
  });
  for (const earlier of [
    { blockedShare: 0.249 },
    { blockedShare: null },
    { weekStart: "2026-11-30" },
  ]) {
    expect(
      reviewTrendAlert([{ ...base, ...earlier }, ...weeks.slice(1)], settings)
    ).toMatchObject({ slower: true, recurringGaps: false });
  }
});

it("stops weekly deliveries already claimed under earlier thresholds after an edit", async () => {
  await slowWeeks();
  await freshAuth();
  await lockdown({
    action: "end",
    revision: (await lockdownStatus()).revision,
    minutes: undefined,
  }).expect(200);
  await reviewer("second");
  const send = vi.fn(async () => {
    await saveThresholds({ decisions: 10, coverageWeeks: 4 }).expect(200);
  });
  await refreshReviewTrends(send);
  expect(send).toHaveBeenCalledOnce();
  expect((await lockdownStatus()).reviewTrendAlert).toBeNull();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await refreshReviewTrends(send);
  expect(send).toHaveBeenCalledOnce();
});

it("provides enough aggregate history for the first weekly impact comparison without widening the report", async () => {
  const { decision, submitted } = await pendingTask();
  const start = sql`((date_trunc('week',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '2520 hours')`;
  await db.execute(
    sql`UPDATE incident_follow_up_reviews SET submitted_at=${start} WHERE id=${decision.reviewId}`
  );
  await db.execute(
    sql`UPDATE incident_review_coverage SET started_at=${start},covered=false WHERE review_id=${decision.reviewId}`
  );
  const report = await turnaround(7);
  expect(report.weeks).toHaveLength(8);
  expect(report.trendBaseline).toHaveLength(7);
  const history = [...report.trendBaseline, report.weeks[0]];
  expect(history.map((w) => w.blockedShare)).toEqual(Array(8).fill(1));
  expect(
    reviewTrendAlert(history, { ...trendThresholds, coverageWeeks: 8 })
  ).toEqual({
    weekStart: report.weeks[0].weekStart,
    slower: false,
    recurringGaps: true,
  });
  expect(JSON.stringify(report.trendBaseline)).not.toContain(submitted.id);
  expect(Object.keys(report.trendBaseline[0]).sort()).toEqual([
    "blockedShare",
    "decisions",
    "medianSeconds",
    "weekStart",
  ]);
  await get(
    weeklyPath +
      "?weekStart=" +
      report.trendBaseline[6].weekStart +
      "&metric=blocked",
    lead
  ).expect(400);
});

it("requires explicit acknowledgment before saving uncovered high-risk work and audits only actual gaps", async () => {
  const { incidentId } = (await lockdown().expect(200)).body;
  await staff("unenrolled", "super_admin");
  const create = {
    operation: "create",
    incidentId,
    ...assignment(),
    highRisk: true,
  };
  const ack = { acknowledgeNoReviewer: true };
  await followPost({ ...create, acknowledgeNoReviewer: "true" }).expect(400);
  const warning = await followPost(create).expect(409);
  expect(warning.body.code).toBe("REVIEWER_UNAVAILABLE");
  expect((await followList()).items).toHaveLength(0);
  const { body: task } = await followPost({ ...create, ...ack }).expect(201);
  const update = {
    operation: "update",
    ...task,
    ...assignment(),
    action: "Check emergency session controls",
  };
  expect((await followPost(update).expect(409)).body.code).toBe(
    "REVIEWER_UNAVAILABLE"
  );
  expect((await followList()).items[0].revision).toBe(task.revision);
  await reviewer("newpeer");
  await followPost(update).expect(200);
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.targetId, task.id));
  expect(logs).toHaveLength(2);
  expect(
    logs.find((row) => row.action === "create_incident_follow_up")?.details
  ).toMatchObject({ acknowledgedNoReviewer: true });
  expect(
    logs.find((row) => row.action === "update_incident_follow_up")?.details
  ).not.toHaveProperty("acknowledgedNoReviewer");
  expect(JSON.stringify(logs)).not.toContain(create.action);
});

it("rechecks coverage when a peer is suspended before submission and still forbids self-approval", async () => {
  const { actor: peer } = await reviewer("peer");
  const { incidentId } = (await lockdown().expect(200)).body;
  const { body: task } = await followPost({
    operation: "create",
    incidentId,
    ...assignment(peer.admin.id),
    highRisk: true,
  }).expect(201);
  expect((await followList(undefined, peer)).owners).toHaveLength(2);
  await db
    .update(admins)
    .set({ suspendedAt: new Date() })
    .where(eq(admins.id, lead.admin.id));
  const submit = { ...task, operation: "submit", outcome };
  expect((await followPost(submit, peer).expect(409)).body.code).toBe(
    "REVIEWER_UNAVAILABLE"
  );
  expect((await followList(undefined, peer)).items[0]).toMatchObject({
    revision: task.revision,
    review: null,
  });
  const { body: pending } = await followPost(
    { ...submit, acknowledgeNoReviewer: true },
    peer
  ).expect(200);
  const [item] = (await followList(undefined, peer)).items;
  expect(item.review).toMatchObject({
    withoutReviewer: true,
    canReview: false,
  });
  const decision = decisionFor(pending, item.review.id);
  await followPost(decision, peer).expect(409);
  await followPost({ ...decision, acknowledgeNoReviewer: true }, peer).expect(
    400
  );
  const { actor: backup } = await reviewer("backup");
  await followPost(decision, backup).expect(200);
});
