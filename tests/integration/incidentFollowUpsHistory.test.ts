import { staff, reviewer, type Staff } from "../helpers/adminStaff";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { adminActionLogs } from "@shared/schema";
import { trendThresholds } from "@shared/incidentFollowUps";
import { db, resetDb } from "../helpers/testDb";
import { createApp } from "../../server/app";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { timeStep, totpCode } from "../../server/totp";

let app: Express;
let lead: Staff, mod: Staff, secret: string;
beforeAll(async () => {
  await addSafetyTables();
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  mod = await staff("caseworker", "moderator");
  ({ actor: lead, key: secret } = await reviewer("supervisor"));
});
const lockdown = () =>
  request(app)
    .post("/api/admin/lockdown")
    .set(lead.headers)
    .send({
      action: "start",
      minutes: 60,
      revision: null,
      confirmed: true,
      code: totpCode(secret, timeStep(Date.now())),
      reason: "Investigating suspicious staff activity",
    });
const lockdownStatus = async () =>
  (await request(app).get("/api/admin/lockdown").set(lead.headers).expect(200))
    .body;
const thresholdPath = "/api/admin/lockdown/follow-ups/trend-thresholds";
const saveThresholds = (values: object, revision: string | null = null) =>
  request(app)
    .post(thresholdPath)
    .set(lead.headers)
    .send({
      revision,
      thresholds: { ...trendThresholds, ...values },
      confirmed: true,
    });

const historyUrl = thresholdPath + "/history";
const rollbackUrl = thresholdPath + "/rollback";
const trendHistory = async (offset = 0) =>
  (
    await request(app)
      .get(historyUrl + "?offset=" + offset)
      .set(lead.headers)
      .expect("cache-control", /no-store/)
      .expect(200)
  ).body;
const restoreTrend = (
  changeId: string,
  revision: string | null,
  actor = lead
) =>
  request(app)
    .post(rollbackUrl)
    .set(actor.headers)
    .send({ changeId, revision, confirmed: true });

it("shows attributed weekly threshold history and restores the complete previous snapshot as a new revision", async () => {
  const { actor: other } = await reviewer("second");
  expect(await trendHistory()).toEqual({
    items: [],
    more: false,
    revision: null,
  });
  const first = (await saveThresholds({ decisions: 5 }).expect(200)).body;
  const next = (
    await saveThresholds(
      { coverageWeeks: 4, blockedPercent: 20 },
      first.revision
    ).expect(200)
  ).body;
  const page = await trendHistory();
  expect(page.revision).toBe(next.revision);
  expect(page.items).toEqual([
    {
      id: expect.any(String),
      at: expect.stringMatching(/Z$/),
      administrator: "supervisor",
      before: first.thresholds,
      after: next.thresholds,
      rollbackOf: null,
    },
    {
      id: expect.any(String),
      at: expect.stringMatching(/Z$/),
      administrator: "supervisor",
      before: trendThresholds,
      after: first.thresholds,
      rollbackOf: null,
    },
  ]);
  expect(JSON.stringify(page)).not.toMatch(/test.example|ipAddress|adminId/);
  const source = page.items[1].id;
  const rollback = (
    await restoreTrend(source, next.revision, other).expect(200)
  ).body;
  expect(rollback.thresholds).toEqual(trendThresholds);
  expect(rollback.revision).not.toBe(next.revision);
  expect((await lockdownStatus()).trendSettings).toEqual(rollback);
  const after = await trendHistory();
  expect(after.items[0]).toMatchObject({
    administrator: "second",
    before: next.thresholds,
    after: trendThresholds,
    rollbackOf: source,
  });
  expect(after.items.slice(1)).toEqual(page.items);
  await restoreTrend(source, rollback.revision).expect(200);
  expect((await trendHistory()).items).toHaveLength(3);
  const redo = await restoreTrend(after.items[0].id, rollback.revision).expect(
    200
  );
  expect(redo.body.thresholds).toEqual(next.thresholds);
  const reads = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "view_review_trend_threshold_history"));
  expect(
    reads.some((r) => r.adminId === lead.admin.userId && r.details?.count === 3)
  ).toBe(true);
});

it("restricts weekly threshold history and rollback, rejects unrelated records, stale edits and forged values", async () => {
  await request(app).get(historyUrl).expect(401);
  await request(app).get(historyUrl).set(mod.headers).expect(403);
  for (const q of [
    "offset=-1",
    "offset=1000000",
    "page=2",
    "offset=2&offset=3",
  ])
    await request(app)
      .get(historyUrl + "?" + q)
      .set(lead.headers)
      .expect(400);
  const { revision } = (await saveThresholds({ decisions: 8 }).expect(200))
    .body;
  const { id: changeId } = (await trendHistory()).items[0];
  const input = { revision, changeId, confirmed: true };
  await request(app).post(rollbackUrl).send(input).expect(401);
  await request(app)
    .post(rollbackUrl)
    .set("Cookie", lead.headers.Cookie)
    .send(input)
    .expect(403);
  await restoreTrend(changeId, revision, mod).expect(403);
  for (const extra of [
    { thresholds: trendThresholds },
    { confirmed: false },
    { changeId: "bad" },
  ])
    await request(app)
      .post(rollbackUrl)
      .set(lead.headers)
      .send({ ...input, ...extra })
      .expect(400);
  const [read] = await db
    .select()
    .from(adminActionLogs)
    .where(eq(adminActionLogs.action, "view_review_trend_threshold_history"));
  await restoreTrend(read.id, revision).expect(404);
  await restoreTrend(changeId, null).expect(409);
  await lockdown().expect(200);
  await restoreTrend(changeId, revision).expect(423);
  expect((await trendHistory()).items).toHaveLength(1);
  expect((await lockdownStatus()).trendSettings.revision).toBe(revision);
});

it("paginates weekly threshold history, limits returned details and blocks invalid historical snapshots", async () => {
  const [bad] = await db
    .insert(adminActionLogs)
    .values({
      adminId: lead.admin.userId,
      action: "set_review_trend_thresholds",
      targetType: "server_settings",
      targetId: lead.admin.userId,
      details: {
        old: { ...trendThresholds, decisions: 0 },
        next: trendThresholds,
        private: "Private text",
      },
    })
    .returning();
  let revision = null;
  for (let n = 4; n < 10; n++)
    revision = (await saveThresholds({ decisions: n }, revision).expect(200))
      .body.revision;
  const first = await trendHistory(),
    second = await trendHistory(5);
  expect(first.items.map((item: any) => item.after.decisions)).toEqual([
    9, 8, 7, 6, 5,
  ]);
  expect(first.more).toBe(true);
  expect(second.items).toMatchObject([{ after: { decisions: 4 } }, null]);
  expect(second.more).toBe(false);
  expect(JSON.stringify(second)).not.toContain("Private text");
  await restoreTrend(bad.id, revision).expect(404);
});

it("serializes weekly rollbacks with edits and fails closed when audit transactions fail", async () => {
  const { revision } = (await saveThresholds({ decisions: 8 }).expect(200))
    .body;
  const { id } = (await trendHistory()).items[0];
  const transact = db.transaction.bind(db);
  for (const url of [historyUrl, rollbackUrl]) {
    const fail = vi.spyOn(db, "transaction").mockImplementationOnce((fn) =>
      transact(async (tx) => {
        await fn(tx);
        throw new Error("Simulated audit failure");
      })
    );
    try {
      const res = await (url === historyUrl
        ? request(app).get(url).set(lead.headers)
        : restoreTrend(id, revision)
      ).expect(503);
      expect(res.body.items).toBeUndefined();
    } finally {
      fail.mockRestore();
    }
  }
  expect((await lockdownStatus()).trendSettings.revision).toBe(revision);
  const responses = await Promise.all([
    restoreTrend(id, revision),
    saveThresholds({ decisions: 6 }, revision),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await trendHistory()).items).toHaveLength(2);
});
