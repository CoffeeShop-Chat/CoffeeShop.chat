import { randomUUID } from "node:crypto";
import type { Express } from "express";
import pg from "pg";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { adminActionLogs } from "@shared/schema";
import { db, resetDb } from "../helpers/testDb";
import { reviewer, staff, type Staff } from "../helpers/adminStaff";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { createApp } from "../../server/app";

let app: Express, lead: Staff;
const tasks = "/api/admin/lockdown/follow-ups";
const path = tasks + "/readiness";
const get = (url = path) => request(app).get(url).set(lead.headers);
const report = async () =>
  (
    await get()
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
const incident = randomUUID();
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  ({ actor: lead } = await reviewer("leadadmin"));
  await db.execute(
    sql`INSERT INTO admin_lockdown_incidents (id,started_at,until,moderators,sessions,pending) VALUES (${incident},now(),now(),0,0,0)`
  );
});

async function task(hours: number, submittedBy?: Staff) {
  const id = randomUUID();
  await db.execute(sql`INSERT INTO incident_follow_ups(id,incident_id,owner_id,action,due_at,high_risk)
 VALUES (${id},${incident},${lead.admin.id},${
    "Sensitive task " + id
  },now()+make_interval(hours=>${hours}::int),true)`);
  if (submittedBy)
    await db.execute(
      sql`INSERT INTO incident_follow_up_reviews(task_id,submitted_at,submitted_by,outcome) VALUES (${id},now(),${submittedBy.admin.userId},'Sensitive outcome')`
    );
  return id;
}

it("protects readiness and audits aggregate counts without disclosing case or enrollment details", async () => {
  const mod = await staff("moderator", "moderator");
  await staff("unenrolled", "super_admin");
  await request(app).get(path).expect(401);
  await request(app).get(path).set(mod.headers).expect(403);
  await get(path + "?days=7").expect(400);
  await task(2, lead);
  await task(1);
  const data = await report();
  expect(data).toEqual({
    asOf: expect.any(String),
    staffMailEnabled: expect.any(Boolean),
    shortages: [],
    emergencyStatus: expect.any(String),
    emergencyHealth: expect.objectContaining({ tests: [], retryAt: null }),
    emergencies: [],
    pending: 1,
    blocked: 1,
    atRisk: 1,
    reviewers: [
      {
        username: "leadadmin",
        mine: true,
        solePending: 0,
        soleUpcoming: 0,
        owned: 2,
      },
    ],
  });
  const logs = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "view_reviewer_readiness"));
  expect(logs).toHaveLength(1);
  expect(logs[0].details).toEqual({
    eligible: 1,
    pending: 1,
    blocked: 1,
    atRisk: 1,
  });
  const failure = vi
    .spyOn(db, "transaction")
    .mockRejectedValueOnce(new Error("audit unavailable"));
  try {
    await get().expect(503, { message: "Unable to check reviewer readiness." });
  } finally {
    failure.mockRestore();
  }
});

it("matches risk and blocked queues as coverage changes, excluding closed and standard work", async () => {
  const submitted = await task(5, lead),
    open = await task(1);
  const standard = await task(0),
    closed = await task(-1);
  await db.execute(
    sql`UPDATE incident_follow_ups SET high_risk=false WHERE id=${standard}`
  );
  await db.execute(
    sql`UPDATE incident_follow_ups SET completed_at=now() WHERE id=${closed}`
  );
  const risks = async () =>
    (await get(tasks + "?queue=atRisk").expect(200)).body.items;
  expect(await risks()).toMatchObject([{ id: open, eligibleReviewers: 0 }]);
  expect(
    (await get(tasks + "?queue=uncovered").expect(200)).body.items
  ).toMatchObject([{ id: submitted }]);
  const { actor: peer } = await reviewer("peer");
  expect(await report()).toMatchObject({
    atRisk: 2,
    blocked: 0,
    pending: 1,
    reviewers: [
      { owned: 2 },
      {
        username: "peer",
        mine: false,
        solePending: 1,
        soleUpcoming: 1,
        owned: 0,
      },
    ],
  });
  expect(await risks()).toMatchObject([
    { id: open, eligibleReviewers: 1 },
    { id: submitted, eligibleReviewers: 1 },
  ]);
  await reviewer("backup");
  expect((await report()).atRisk).toBe(0);
  expect(await risks()).toEqual([]);
  await db.execute(
    sql`UPDATE incident_follow_ups SET owner_id=${peer.admin.id} WHERE id=${submitted}`
  );
  expect(await risks()).toMatchObject([
    { id: submitted, eligibleReviewers: 1 },
  ]);
  expect((await report()).reviewers[0]).toMatchObject({
    username: "backup",
    solePending: 1,
  });
  await db.execute(
    sql`UPDATE incident_follow_ups SET owner_id=NULL WHERE id=${open}`
  );
  expect(await risks()).toMatchObject([
    { id: open, ownerEligible: false },
    { id: submitted },
  ]);
});

it.each([
  "UPDATE admins SET suspended_at=now()",
  "UPDATE admins SET two_step_enabled_at=NULL",
  "UPDATE admins SET role='moderator'",
  "DELETE FROM admins",
])(
  "warns without vetoing loss of the sole reviewer via %s",
  async (operation) => {
    const { actor: peer } = await reviewer("peer");
    const { actor: backup } = await reviewer("backup");
    await task(1, lead);
    await task(2);
    const client = new pg.Client({
      connectionString: process.env.DATABASE_URL,
    });
    await client.connect();
    const warnings: string[] = [];
    client.on("notice", (n) => {
      if (n.severity === "WARNING") warnings.push(n.message ?? "");
    });
    try {
      await client.query(operation + " WHERE id=$1", [backup.admin.id]);
      expect(warnings).toEqual([]);
      await client.query(operation + " WHERE id=$1", [peer.admin.id]);
    } finally {
      await client.end();
    }
    expect(warnings).toEqual([
      expect.stringContaining(
        "only independent reviewer. Pending reviews affected: 1. Unsubmitted tasks affected: 1."
      ),
    ]);
    expect(await report()).toMatchObject({ blocked: 1, pending: 1, atRisk: 1 });
  }
);

it("previews a staff change for operators without exposing identities or changing eligibility", async () => {
  const { spawnSync } = await import("node:child_process");
  const { reviewerImpact } = await import("../../server/reviewerReadiness");
  await reviewer("peer");
  await task(1, lead);
  await task(2);
  const check = () =>
    spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/checkReviewerCoverage.ts",
        "--email",
        "peer@test.example",
      ],
      { encoding: "utf8", env: { ...process.env } }
    );
  const result = check();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain(
    "Pending reviews that would become blocked: 1"
  );
  expect(result.stdout).toContain(
    "Unsubmitted tasks losing their only reviewer: 1"
  );
  expect(result.stderr).toContain("Coverage warning");
  expect(result.stdout + result.stderr).not.toMatch(
    /leadadmin|peer@test|Sensitive/
  );
  expect(await report()).toMatchObject({ pending: 1, blocked: 0 });
  expect(await reviewerImpact("nobody@test.example")).toBeUndefined();
  const { actor: backup } = await reviewer("backup");
  expect(await reviewerImpact("peer@test.example")).toMatchObject({
    eligible: true,
    remaining: 2,
    solePending: 0,
    soleUpcoming: 0,
  });
  await db.execute(
    sql`UPDATE admins SET suspended_at=now() WHERE id=${backup.admin.id}`
  );
  expect(await reviewerImpact("backup@test.example")).toMatchObject({
    eligible: false,
  });
});

it("limits shortage history to ten newest observations with acceptance times and no recipient identifiers", async () => {
  const { refreshReviewerShortages } = await import(
    "../../server/incidentFollowUpMail"
  );
  await db.execute(sql`INSERT INTO reviewer_shortage_events(episode,started_at,occurred_at,level,escalated,eligible)
    SELECT gen_random_uuid(), now()-interval '2 days', now()-n*interval '1 hour','recovered',false,3
    FROM generate_series(10,1,-1) n`);
  const send = vi.fn().mockResolvedValue(undefined);
  await refreshReviewerShortages(send);
  expect(send).toHaveBeenCalledOnce();
  const { shortages } = await report();
  expect(shortages).toHaveLength(10);
  expect(shortages[0]).toEqual({
    level: "critical",
    eligible: 1,
    escalated: false,
    startedAt: expect.any(String),
    occurredAt: expect.any(String),
    sentAt: [expect.any(String)],
  });
  expect(Date.parse(shortages[0].sentAt[0])).toBeGreaterThanOrEqual(
    Date.parse(shortages[0].occurredAt)
  );
  expect(shortages[1].level).toBe("recovered");
  expect(Date.parse(shortages[1].occurredAt)).toBeGreaterThan(
    Date.parse(shortages[9].occurredAt)
  );
  expect(JSON.stringify(shortages)).not.toMatch(
    /leadadmin|@|lockdown|episode|recipient/
  );
});
