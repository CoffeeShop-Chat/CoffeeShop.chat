import { sql } from "drizzle-orm";
import type { Express } from "express";
import request from "supertest";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db, resetDb } from "../helpers/testDb";
import { reviewer, staff, type Staff } from "../helpers/adminStaff";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { createApp } from "../../server/app";
import { refreshReviewerEmergency } from "../../server/reviewerEmergency";
import {
  reviewerEmergencyContact,
  sendReviewerEmergencyAlert,
} from "../../server/emailService";
import { recordReviewerShortage } from "../../server/reviewerShortages";

vi.hoisted(() => {
  vi.stubEnv("RESEND_API_KEY", "re_fake_only");
});
const mailbox = "operator@example.org";
const send = vi.fn().mockResolvedValue(undefined);
const run = () => refreshReviewerEmergency(send);
const retry = () =>
  db.execute(
    sql`UPDATE reviewer_emergency_mail SET claimed_at=now()-interval '6 minutes'`
  );
const read = async (actor: Staff) =>
  (
    await request(app)
      .get("/api/admin/lockdown/follow-ups/readiness")
      .set(actor.headers)
      .expect(200)
  ).body;
let app: Express;
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  vi.stubEnv("FROM_EMAIL", "alerts@example.org");
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", mailbox);
  vi.stubEnv("MODERATION_ALERT_EMAIL", "moderation@example.org");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Unexpected request"))
  );
  send.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("starts a separate zero-admin clock, reminds once and reports the first returning admin even during an ongoing shortage", async () => {
  const { actor: lead } = await reviewer("lead");
  await staff("moderator", "moderator");
  await staff("unenrolled", "super_admin");
  await recordReviewerShortage();
  await db.execute(
    sql`UPDATE reviewer_shortage_events SET started_at=now()-interval '2 days'`
  );
  await run();
  expect(send).not.toHaveBeenCalled();
  await db.execute(
    sql`UPDATE admins SET suspended_at=now() WHERE id=${lead.admin.id}`
  );
  await Promise.all([run(), run()]);
  await run();
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    mailbox,
    "alert",
    expect.stringMatching(/^lockdown\/operator\//)
  );
  await db.execute(
    sql`UPDATE reviewer_emergencies SET started_at=now()-interval '23 hours'`
  );
  await run();
  expect(send).toHaveBeenCalledOnce();
  await db.execute(
    sql`UPDATE reviewer_emergencies SET started_at=now()-interval '24 hours'`
  );
  await Promise.all([run(), run()]);
  await retry();
  await run();
  expect(send).toHaveBeenCalledTimes(2);
  await db.execute(
    sql`UPDATE admins SET suspended_at=NULL WHERE id=${lead.admin.id}`
  );
  await Promise.all([run(), run()]);
  await run();
  expect(send.mock.calls.map((c) => c[1])).toEqual([
    "alert",
    "reminder",
    "recovery",
  ]);
  expect(new Set(send.mock.calls.map((c) => c[2])).size).toBe(3);
  const report = await read(lead);
  expect(report.emergencyStatus).toBe("ready");
  expect(report.emergencies).toHaveLength(1);
  expect(report.emergencies[0]).toMatchObject({
    startedAt: expect.any(String),
    restoredAt: expect.any(String),
  });
  expect(report.emergencies[0].notices.map((n: any) => n.stage).sort()).toEqual(
    ["alert", "recovery", "reminder"]
  );
  expect(JSON.stringify(report)).not.toMatch(
    /@|recipient_hash|lockdown\/operator/
  );
  await db.execute(
    sql`UPDATE admins SET two_step_enabled_at=NULL WHERE id=${lead.admin.id}`
  );
  await run();
  expect(send).toHaveBeenCalledTimes(4);
  expect(send.mock.calls[3][1]).toBe("alert");
  expect(send.mock.calls[3][2]).not.toBe(send.mock.calls[0][2]);
});

it("records outages without a valid contact or mail credentials and never redirects to the moderation address", async () => {
  for (const [addr, status] of [
    ["", "unset"],
    ["a@example.org,b@example.org", "invalid"],
    ["junk", "invalid"],
  ]) {
    vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", addr);
    expect(reviewerEmergencyContact().status).toBe(status);
    await run();
  }
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", mailbox);
  vi.stubEnv("FROM_EMAIL", "");
  expect(reviewerEmergencyContact().status).toBe("mailDisabled");
  await run();
  const { actor } = await reviewer("lead");
  await run();
  vi.stubEnv("FROM_EMAIL", "alerts@example.org");
  await run();
  expect(send).not.toHaveBeenCalled();
  expect((await read(actor)).emergencies).toEqual([
    {
      startedAt: expect.any(String),
      restoredAt: expect.any(String),
      notices: [],
    },
  ]);
});

it("keeps failed delivery history across a successful retry without storing error text", async () => {
  send.mockRejectedValueOnce(new Error("secret provider failure " + mailbox));
  await expect(run()).rejects.toThrow(/^Emergency operator email failed$/);
  await run();
  expect(send).toHaveBeenCalledOnce();
  await retry();
  await Promise.all([run(), run()]);
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  expect(send).toHaveBeenCalledTimes(2);
  const { actor } = await reviewer("lead");
  await run();
  const { emergencies, emergencyHealth } = await read(actor);
  expect(emergencyHealth).toMatchObject({
    lastAlertAcceptedAt: expect.any(String),
    lastAlertFailedAt: expect.any(String),
    lastTestAcceptedAt: null,
    lastTestFailedAt: null,
    due: true,
    tests: [],
  });
  expect(emergencies[0].notices).toContainEqual({
    stage: "alert",
    sentAt: expect.any(String),
    failures: 1,
    lastFailedAt: expect.any(String),
  });
  expect(JSON.stringify(emergencies)).not.toMatch(/@|secret|hash|provider/);
});

it("only confirms recovery to the current contact if previously notified and skips expired recoveries", async () => {
  await run();
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", "replacement@example.org");
  await reviewer("lead");
  await run();
  expect(send).toHaveBeenCalledOnce();
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", mailbox);
  await db.execute(
    sql`UPDATE reviewer_emergencies SET restored_at=now()-interval '25 hours'`
  );
  await run();
  expect(send).toHaveBeenCalledOnce();
});

it("sends private operator mail only to the designated mailbox, with stable provider keys", async () => {
  const transport = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ id: "synthetic" })
  );
  vi.stubGlobal("fetch", transport);
  await expect(
    sendReviewerEmergencyAlert("wrong@example.org", "alert", "key")
  ).rejects.toThrow();
  for (const stage of ["alert", "reminder", "recovery"] as const) {
    const key = "lockdown/operator/private-id/" + stage;
    await sendReviewerEmergencyAlert(mailbox, stage, key);
    const [url, init] = transport.mock.calls.at(-1)!;
    const req = new Request(url, init);
    expect(req.headers.get("Idempotency-Key")).toBe(key);
    const body = await req.json();
    expect(body.to).toBe(mailbox);
    expect(body.subject).toContain(
      {
        alert: "No eligible",
        reminder: "24 hours",
        recovery: "available again",
      }[stage]
    );
    expect(body.text).not.toMatch(
      /https?:|@|\/|private-id|moderation|username|case/i
    );
    expect(body.html).toBeUndefined();
  }
  expect(transport).toHaveBeenCalledTimes(3);
});

const testPath = "/api/admin/lockdown/follow-ups/readiness/test-email";
const sendTest = (actor: Staff, body: object = { confirmed: true }) =>
  request(app).post(testPath).set(actor.headers).send(body);
const acceptTests = () => {
  const transport = vi.fn(
    async (_url: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ id: "fake" })
  );
  vi.stubGlobal("fetch", transport);
  return transport;
};

it("requires super admin, CSRF, explicit confirmation and the dedicated emergency configuration for each test", async () => {
  const { actor: lead } = await reviewer("lead");
  const moderator = await staff("mod", "moderator");
  const transport = acceptTests();
  await request(app).post(testPath).send({ confirmed: true }).expect(401);
  await sendTest(moderator).expect(403);
  await request(app)
    .post(testPath)
    .set("Cookie", lead.adminCookie)
    .send({ confirmed: true })
    .expect(403);
  await sendTest(lead, {}).expect(400);
  await sendTest(lead, { confirmed: true, to: "other@example.org" }).expect(
    400
  );
  await sendTest(lead).query({ message: "redirect" }).expect(400);
  for (const dest of ["", "bad"]) {
    vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", dest);
    await sendTest(lead).expect(409);
    expect((await read(lead)).emergencyHealth.due).toBe(false);
  }
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", mailbox);
  vi.stubEnv("FROM_EMAIL", "");
  await sendTest(lead).expect(409);
  expect(transport).not.toHaveBeenCalled();
  expect((await read(lead)).emergencyHealth.tests).toHaveLength(0);
});

it("serializes tests across admins, records the initiator and keeps the real alert and roster unchanged", async () => {
  const { actor: lead } = await reviewer("lead");
  const { actor: peer } = await reviewer("peer");
  const transport = acceptTests();
  const before = await read(lead);
  expect(before.emergencyHealth).toMatchObject({
    due: true,
    retryAt: null,
    tests: [],
  });
  const results = await Promise.all([sendTest(lead), sendTest(peer)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 429]);
  expect(
    Number(results.find((r) => r.status === 429)?.headers["retry-after"])
  ).toBeGreaterThan(890);
  expect(transport).toHaveBeenCalledOnce();
  const [url, init] = transport.mock.calls[0];
  const req = new Request(url, init);
  const body = await req.json();
  expect(body.to).toBe(mailbox);
  expect(body.subject).toContain("[TEST]");
  // Check the generated code format separately. A random four-character
  // group can legitimately spell an administrator's name.
  const receipt = /RCPT-(?:[A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}/;
  expect(body.text).toMatch(receipt);
  expect(body.text.replace(receipt, "")).not.toMatch(
    /@|https?:|lead|peer|case|lockdown/i
  );
  expect(req.headers.get("Idempotency-Key")).toMatch(
    /^lockdown\/operator-test\//
  );
  const after = await read(lead);
  expect(after.reviewers).toEqual(before.reviewers);
  expect(after.emergencies).toEqual([]);
  expect(after.shortages).toEqual([]);
  expect(after.emergencyHealth).toMatchObject({
    due: false,
    retryAt: expect.any(String),
    lastTestAcceptedAt: expect.any(String),
    lastTestFailedAt: null,
    lastAlertAcceptedAt: null,
    lastAlertFailedAt: null,
    tests: [
      {
        administrator: results[0].status === 200 ? "lead" : "peer",
        outcome: "accepted",
        finishedAt: expect.any(String),
      },
    ],
  });
  expect(JSON.stringify(after.emergencyHealth)).not.toMatch(
    /@|recipient|hash|operator-test/i
  );
  await addSafetyTables();
  await sendTest(lead).expect(429);
  expect(transport).toHaveBeenCalledOnce();
  const rows =
    await db.execute(sql`SELECT t.outcome,l.admin_id FROM reviewer_emergency_tests t JOIN admin_action_logs l USING(id)
    WHERE l.action='test_reviewer_emergency_mail'`);
  expect(rows.rows).toEqual([
    {
      outcome: "accepted",
      admin_id: (results[0].status === 200 ? lead : peer).admin.userId,
    },
  ]);
});

it("recommends another test after 30 days or a mailbox change and retains failed attempts without provider details", async () => {
  const { actor } = await reviewer("lead");
  const transport = acceptTests();
  await sendTest(actor).expect(200);
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", "new@example.org");
  expect((await read(actor)).emergencyHealth).toMatchObject({
    lastTestAcceptedAt: null,
    due: true,
  });
  await sendTest(actor).expect(429);
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", mailbox);
  await db.execute(
    sql`UPDATE reviewer_emergency_tests SET started_at=now()-interval '29 days',finished_at=now()-interval '29 days'`
  );
  expect((await read(actor)).emergencyHealth.due).toBe(false);
  await db.execute(
    sql`UPDATE reviewer_emergency_tests SET started_at=now()-interval '30 days',finished_at=now()-interval '30 days'`
  );
  expect((await read(actor)).emergencyHealth.due).toBe(true);
  transport.mockResolvedValueOnce(
    Response.json(
      { message: "private provider failure " + mailbox },
      { status: 500 }
    )
  );
  const response = await sendTest(actor).expect(502);
  await sendTest(actor).expect(429);
  const { emergencyHealth } = await read(actor);
  expect(emergencyHealth).toMatchObject({
    lastTestAcceptedAt: expect.any(String),
    lastTestFailedAt: expect.any(String),
    due: true,
    tests: [{ outcome: "failed" }, { outcome: "accepted" }],
  });
  expect(JSON.stringify([response.body, emergencyHealth])).not.toMatch(
    /@|private provider failure/
  );
  expect(transport).toHaveBeenCalledTimes(2);
});

it("never sends if the durable test audit cannot be started", async () => {
  const { actor } = await reviewer("lead");
  const transport = acceptTests();
  const failed = vi
    .spyOn(db, "transaction")
    .mockRejectedValueOnce(new Error("db unavailable"));
  try {
    await sendTest(actor).expect(503);
  } finally {
    failed.mockRestore();
  }
  expect(transport).not.toHaveBeenCalled();
});

it("keeps delivery health visible but blocks test sends during emergency lockdown", async () => {
  const { actor } = await reviewer("lead");
  const transport = acceptTests();
  await db.execute(sql`INSERT INTO server_settings(key,value)
    VALUES ('admin_lockdown',jsonb_build_object('until',now()+interval '1 hour'))`);
  await sendTest(actor).expect(423);
  expect(transport).not.toHaveBeenCalled();
  expect((await read(actor)).emergencyHealth).toMatchObject({
    due: true,
    tests: [],
    retryAt: null,
  });
});

const receiptPath = "/api/admin/lockdown/follow-ups/readiness/confirm-receipt";
const confirmReceipt = (actor: Staff, testId: string, code: string) =>
  request(app).post(receiptPath).set(actor.headers).send({ testId, code });
async function issueReceipt(actor: Staff) {
  const transport = acceptTests();
  const result = await sendTest(actor).expect(200);
  const [url, init] = transport.mock.calls[0];
  const body = await new Request(url, init).json();
  const code = body.text.match(
    /RCPT-(?:[A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}/
  )?.[0] as string;
  expect(code).toBeTruthy();
  const { emergencyHealth } = await read(actor);
  const test = emergencyHealth.tests[0];
  expect(body.text).toContain(test.id.slice(0, 8).toUpperCase());
  expect(body.text).toContain("30 minutes");
  expect(test).toMatchObject({
    outcome: "accepted",
    attemptsRemaining: 5,
    confirmedAt: null,
  });
  expect(Date.parse(test.receiptExpiresAt) - Date.parse(test.finishedAt)).toBe(
    1800000
  );
  expect(JSON.stringify([result.body, emergencyHealth])).not.toContain(code);
  return { id: test.id as string, code };
}

it("confirms a matching receipt exactly once across admins and keeps the receipt out of storage and audit history", async () => {
  const { actor: lead } = await reviewer("lead");
  const { actor: peer } = await reviewer("peer");
  const { id, code } = await issueReceipt(lead);
  await addSafetyTables();
  const before = await db.execute(
    sql`SELECT * FROM reviewer_emergency_tests WHERE id=${id}`
  );
  expect(JSON.stringify(before.rows)).not.toContain(code);
  const replies = await Promise.all([
    confirmReceipt(peer, id, code.toLowerCase().replaceAll("-", " ")),
    confirmReceipt(lead, id, code),
  ]);
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  await confirmReceipt(lead, id, code).expect(409);
  const { emergencyHealth, emergencies, shortages } = await read(lead);
  expect(emergencies).toEqual([]);
  expect(shortages).toEqual([]);
  const winner = replies[0].status === 200 ? "peer" : "lead";
  expect(emergencyHealth.tests[0]).toMatchObject({
    administrator: "lead",
    confirmedBy: winner,
    confirmedAt: expect.any(String),
    outcome: "confirmed",
    attemptsRemaining: null,
  });
  expect(emergencyHealth.lastConfirmedAt).toBe(
    emergencyHealth.tests[0].confirmedAt
  );
  const logs = await db.execute(
    sql`SELECT admin_id,target_id,details FROM admin_action_logs WHERE action='confirm_reviewer_emergency_mail'`
  );
  expect(logs.rows).toEqual([
    {
      admin_id: winner === "peer" ? peer.admin.userId : lead.admin.userId,
      target_id: id,
      details: { outcome: "confirmed" },
    },
  ]);
  const after = await db.execute(
    sql`SELECT receipt_hash FROM reviewer_emergency_tests WHERE id=${id}`
  );
  expect(after.rows[0].receipt_hash).toBeNull();
  expect(JSON.stringify([logs.rows, emergencyHealth])).not.toContain(code);
});

it("links each code to its test and mailbox, including two overlapping 30-minute windows", async () => {
  const { actor } = await reviewer("lead");
  const first = await issueReceipt(actor);
  await db.execute(
    sql`UPDATE reviewer_emergency_tests SET started_at=now()-interval '16 minutes'`
  );
  const second = await issueReceipt(actor);
  expect(second.code).not.toBe(first.code);
  await confirmReceipt(actor, second.id, first.code).expect(422);
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", "changed@example.org");
  await confirmReceipt(actor, first.id, first.code).expect(409);
  expect(
    (await read(actor)).emergencyHealth.tests[0].attemptsRemaining
  ).toBeNull();
  vi.stubEnv("REVIEWER_EMERGENCY_EMAIL", mailbox);
  await confirmReceipt(actor, first.id, first.code).expect(200);
  await confirmReceipt(actor, second.id, second.code).expect(200);
});

it("locks the receipt after five wrong attempts shared by all admins", async () => {
  const { actor } = await reviewer("lead");
  const { actor: peer } = await reviewer("peer");
  const { id, code } = await issueReceipt(actor);
  const wrong = code.slice(0, -1) + (code.endsWith("A") ? "B" : "A");
  const attempts = await Promise.all(
    Array.from({ length: 6 }, (_, n) =>
      confirmReceipt(n % 2 ? actor : peer, id, wrong)
    )
  );
  expect(attempts.map((r) => r.status).sort()).toEqual([
    409, 422, 422, 422, 422, 429,
  ]);
  await confirmReceipt(peer, id, code).expect(409);
  const report = await read(actor);
  expect(report.emergencyHealth.tests[0]).toMatchObject({
    outcome: "locked",
    confirmedAt: null,
    attemptsRemaining: null,
  });
  const row = await db.execute(
    sql`SELECT receipt_attempts,receipt_hash FROM reviewer_emergency_tests WHERE id=${id}`
  );
  expect(row.rows[0]).toEqual({ receipt_attempts: 5, receipt_hash: null });
  const logs = await db.execute(
    sql`SELECT details FROM admin_action_logs WHERE action='confirm_reviewer_emergency_mail'`
  );
  expect(logs.rows).toHaveLength(5);
  expect(JSON.stringify(logs.rows)).not.toContain(wrong);
});

it("rejects an expired receipt even before cleanup and keeps its provider acceptance", async () => {
  const { actor } = await reviewer("lead");
  const { id, code } = await issueReceipt(actor);
  await db.execute(
    sql`UPDATE reviewer_emergency_tests SET receipt_expires_at=now() WHERE id=${id}`
  );
  await confirmReceipt(actor, id, code).expect(409);
  const { cleanupSafetyState } = await import("../../server/moderationAlerts");
  await cleanupSafetyState();
  const report = await read(actor);
  expect(report.emergencyHealth).toMatchObject({
    lastTestAcceptedAt: expect.any(String),
    lastConfirmedAt: null,
    tests: [{ outcome: "expired", attemptsRemaining: null }],
  });
  const row = await db.execute(
    sql`SELECT receipt_hash FROM reviewer_emergency_tests WHERE id=${id}`
  );
  expect(row.rows[0].receipt_hash).toBeNull();
});

it("requires an eligible super admin, CSRF, unlocked panel and a properly formatted code", async () => {
  const { actor } = await reviewer("lead");
  const mod = await staff("staff", "moderator");
  const { id, code } = await issueReceipt(actor);
  await request(app).post(receiptPath).send({ testId: id, code }).expect(401);
  await confirmReceipt(mod, id, code).expect(403);
  await request(app)
    .post(receiptPath)
    .set("Cookie", actor.adminCookie)
    .send({ testId: id, code })
    .expect(403);
  await confirmReceipt(actor, id, "123456").expect(400);
  await confirmReceipt(actor, id, code).query({ extra: true }).expect(400);
  await db.execute(
    sql`INSERT INTO server_settings(key,value) VALUES ('admin_lockdown',jsonb_build_object('until',now()+interval '1 hour'))`
  );
  await confirmReceipt(actor, id, code).expect(423);
  expect((await read(actor)).emergencyHealth.tests[0].attemptsRemaining).toBe(
    5
  );
});
