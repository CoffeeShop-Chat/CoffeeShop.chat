import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db, resetDb } from "../helpers/testDb";
import { reviewer, staff } from "../helpers/adminStaff";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { cleanupSafetyState } from "../../server/moderationAlerts";
import { refreshReviewerShortages } from "../../server/incidentFollowUpMail";

beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
});
beforeEach(async () => {
  await resetDb();
});

const events = async () =>
  (
    await db.execute(sql`
  SELECT level, escalated, eligible, episode, cardinality(sent_at) AS sent
  FROM reviewer_shortage_events ORDER BY id`)
  ).rows;
const suspend = (name: string, suspended = true) =>
  db.execute(
    sql`UPDATE admins SET suspended_at=${
      suspended ? sql`now()` : sql`NULL`
    } WHERE email=${name + "@test.example"}`
  );
const age = (hours: number) =>
  db.execute(
    sql`UPDATE reviewer_shortage_events SET started_at=now()-${hours}::int * interval '1 hour'`
  );
const sendMock = () => vi.fn().mockResolvedValue(undefined);

it("warns before any task exists, escalates once across severity changes and recovers only to notified, eligible staff", async () => {
  await reviewer("lead");
  await reviewer("backup");
  await reviewer("third");
  await staff("moderator", "moderator");
  await staff("unenrolled", "super_admin");
  const send = sendMock();
  const run = () => refreshReviewerShortages(send);
  await run();
  expect(await events()).toEqual([]);
  await suspend("third");
  await Promise.all([run(), run()]);
  await run();
  expect(send.mock.calls.map((c) => c[0]).sort()).toEqual([
    "backup@test.example",
    "lead@test.example",
  ]);
  expect(send.mock.calls.map((c) => c[1])).toEqual(["warning", "warning"]);
  await age(23);
  await suspend("backup");
  await run();
  expect(send).toHaveBeenLastCalledWith(
    "lead@test.example",
    "critical",
    expect.any(String)
  );
  await age(24);
  await Promise.all([run(), run()]);
  expect(send).toHaveBeenLastCalledWith(
    "lead@test.example",
    "escalation",
    expect.any(String)
  );
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '31 days'`
  );
  await cleanupSafetyState();
  await run();
  expect(send).toHaveBeenCalledTimes(4);
  await suspend("third", false);
  await reviewer("fresh");
  await run();
  await run();
  expect(send).toHaveBeenCalledTimes(5);
  expect(send).toHaveBeenLastCalledWith(
    "lead@test.example",
    "recovered",
    expect.any(String)
  );
  const rows = await events();
  expect(rows).toMatchObject([
    { level: "warning", eligible: 2, escalated: false, sent: 2 },
    { level: "critical", eligible: 1, escalated: false, sent: 1 },
    { level: "critical", eligible: 1, escalated: true, sent: 1 },
    { level: "recovered", eligible: 3, escalated: false, sent: 1 },
  ]);
  expect(new Set(rows.map((r) => r.episode)).size).toBe(1);
  await suspend("third");
  await run();
  expect(send).toHaveBeenCalledTimes(7);
  expect((await events()).at(-1)?.episode).not.toBe(rows[0].episode);
});

it("tracks without mail and retries only current notices with stable keys", async () => {
  const send = sendMock();
  await refreshReviewerShortages();
  await reviewer("lead");
  await refreshReviewerShortages();
  expect(await events()).toMatchObject([{ level: "critical", sent: 0 }]);
  send.mockRejectedValueOnce(new Error("offline"));
  await expect(refreshReviewerShortages(send)).rejects.toThrow();
  await refreshReviewerShortages(send);
  expect(send).toHaveBeenCalledOnce();
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await refreshReviewerShortages(send);
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  expect(await events()).toMatchObject([{ level: "critical", sent: 1 }]);
  await reviewer("second");
  await refreshReviewerShortages();
  await reviewer("third");
  await refreshReviewerShortages();
  expect(await events()).toMatchObject([
    { level: "critical" },
    { level: "warning" },
    { level: "recovered", sent: 0 },
  ]);
  await db.execute(
    sql`UPDATE reviewer_shortage_events SET occurred_at=now()-interval '25 hours'`
  );
  await refreshReviewerShortages(send);
  expect(send).toHaveBeenCalledTimes(2);
});

it("rechecks live eligibility before each message and suppresses repeated levels within a shortage", async () => {
  await reviewer("lead");
  await reviewer("second");
  const send = sendMock().mockImplementationOnce(async () => {
    await reviewer("third");
  });
  await refreshReviewerShortages(send);
  expect(send).toHaveBeenCalledOnce();
  await suspend("third");
  await refreshReviewerShortages(send);
  await suspend("second");
  await refreshReviewerShortages(send);
  await suspend("second", false);
  await db.execute(
    sql`UPDATE moderation_deliveries SET claimed_at=now()-interval '6 minutes'`
  );
  await refreshReviewerShortages(send);
  expect(send.mock.calls.map((c) => c[1]).sort()).toEqual([
    "critical",
    "warning",
    "warning",
  ]);
});

it("honors owner and submitter exclusions and credits a simultaneous blocked-review email", async () => {
  const { actor: owner } = await reviewer("lead");
  const { actor: submitter } = await reviewer("second");
  await reviewer("third");
  const incident = randomUUID(),
    task = randomUUID();
  await db.execute(sql`INSERT INTO admin_lockdown_incidents(id,started_at,until,moderators,sessions,pending)
    VALUES (${incident},now(),now(),0,0,0)`);
  await db.execute(sql`INSERT INTO incident_follow_ups(id,incident_id,owner_id,action,due_at,high_risk)
    VALUES (${task},${incident},${owner.admin.id},'private action',now(),true)`);
  await db.execute(sql`INSERT INTO incident_follow_up_reviews(task_id,submitted_by,outcome)
    VALUES (${task},${submitter.admin.userId},'private outcome')`);
  const send = sendMock(),
    coverage = sendMock();
  await refreshReviewerShortages(send);
  expect(send).toHaveBeenCalledTimes(3);
  await suspend("third");
  await refreshReviewerShortages(send, coverage);
  expect(coverage).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(3);
  expect(await events()).toMatchObject([
    { level: "warning", sent: 3 },
    { level: "critical", sent: 2 },
  ]);
});

it("still warns of losing the final reviewer after a 24-hour warning escalation", async () => {
  await reviewer("lead");
  await reviewer("backup");
  const send = sendMock();
  await refreshReviewerShortages(send);
  await age(25);
  await refreshReviewerShortages(send);
  await suspend("backup");
  await refreshReviewerShortages(send);
  await refreshReviewerShortages(send);
  expect(send.mock.calls.map((c) => c[1])).toEqual([
    "warning",
    "warning",
    "escalation",
    "escalation",
    "critical",
  ]);
});
