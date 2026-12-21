import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { moderationDeliveries, userReports } from "@shared/schema";
import { db, resetDb } from "../helpers/testDb";
import { storage } from "../../server/storage";
import request from "supertest";
import { createAuthedUser, cookie } from "../helpers/auth";

// Supply a fake key before emailService is loaded and intercept the real
// SDK's HTTP transport. No external delivery or real mailbox is used.
vi.hoisted(() => {
  vi.stubEnv("RESEND_API_KEY", "re_qa_only");
});
import { deliverUrgentAlerts, lastDelivery, mailEnabled, startModerationAlerts } from "../../server/moderationAlerts";
import { sendModerationEmail } from "../../server/emailService";

const sent: unknown[] = [];
const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  sent.push(await request.json());
  return Response.json({id:"synthetic-id"});
});

beforeEach(async () => {
  vi.stubEnv("FROM_EMAIL", "alerts@example.com");
  vi.stubEnv("MODERATION_ALERT_EMAIL", "staff@example.com");
  vi.stubEnv("APP_URL", "https://qa.example.com/");
  vi.stubEnv("ADMIN_PANEL_PATH", "/qa-panel");
  vi.stubGlobal("fetch", transport);
  await resetDb();
  const reporter = await createAuthedUser();
  const target = await createAuthedUser();
  await storage.reportUserDetailed(reporter.id,target.id,["Doxxing"],"private text");
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  sent.length = 0;
  transport.mockClear();
  await resetDb();
});

it("retries provider errors and sends only the count and configured admin link", async () => {
  expect(mailEnabled()).toBe(true);
  transport.mockResolvedValueOnce(Response.json({name:"application_error",message:"offline"},{status:500}));
  await expect(deliverUrgentAlerts()).rejects.toThrow("Moderation email failed");
  expect(await lastDelivery()).toBeNull();
  await deliverUrgentAlerts();
  expect(transport).toHaveBeenCalledTimes(1);
  await db.update(moderationDeliveries).set({claimedAt:new Date(0)});
  await Promise.all([deliverUrgentAlerts(),deliverUrgentAlerts()]);
  expect(await lastDelivery()).toBeTruthy();
  expect(transport).toHaveBeenCalledTimes(2);
  expect(sent).toEqual([{
    from:"Coffee Shop <alerts@example.com>",to:"staff@example.com",
    subject:"Urgent safety reports need review",
    text:"New urgent cases awaiting review — 1.\n\nOpen the moderation queue at https://qa.example.com/qa-panel",
  }]);
});

it("batches overdue and approaching deadlines in one counts-only email", async () => {
  const [urgent] = await db.update(userReports).set({
    reportTimestamp: new Date(Date.now() - 25 * 3600_000),
  }).returning();
  await db.insert(userReports).values({
    reporterId: urgent.reporterId, reportedUserId: urgent.reportedUserId,
    reasons: ["Spam"], reportTimestamp: new Date(Date.now() - 100 * 3600_000),
  });
  await deliverUrgentAlerts();
  await deliverUrgentAlerts();
  expect(sent).toEqual([{
    from: "Coffee Shop <alerts@example.com>", to: "staff@example.com",
    subject: "Overdue moderation cases",
    text: "Overdue — 1 case (1 urgent).\nDue soon — 1 case (0 urgent).\n\nOpen the moderation queue at https://qa.example.com/qa-panel",
  }]);
});

it("leaves urgent cases unclaimed without a valid destination or sender", async () => {
  vi.stubEnv("MODERATION_ALERT_EMAIL","invalid");
  await deliverUrgentAlerts();
  vi.stubEnv("MODERATION_ALERT_EMAIL","staff@example.com");
  vi.stubEnv("FROM_EMAIL","");
  await deliverUrgentAlerts();
  expect(await db.select().from(moderationDeliveries)).toEqual([]);
  expect(transport).not.toHaveBeenCalled();
});

it("omits the admin link when the public origin is absent or unsuitable", async () => {
  for (const url of ["", "http://localhost:5000", "https://qa.example.com/?secret=1"]) {
    vi.stubEnv("APP_URL",url);
    await sendModerationEmail("[TEST]", "Two synthetic cases.");
  }
  expect(sent).toHaveLength(3);
  for (const payload of sent) expect(payload).toMatchObject({text:"Two synthetic cases."});
});

it("wakes on an HTTP report after startup and does not resend on the next sweep", async () => {
  const { createApp } = await import("../../server/app");
  const { app } = await createApp();
  const reporter = await createAuthedUser();
  const target = await createAuthedUser();
  const token = await storage.generateCsrfToken(reporter.id, reporter.sessionToken);
  const accepted = async () => (await db.select().from(moderationDeliveries))
    .filter(row => row.key.startsWith("urgent/") && row.sentAt);
  const stop = startModerationAlerts();
  try {
    // The report seeded before startup must be marked sent first. The next
    // one can only reach the mailer within 5s via the wakeup (sweep is 30s).
    await vi.waitFor(async () => expect(await accepted()).toHaveLength(1), { timeout: 5000 });
    const { body } = await request(app).post("/api/users/report")
      .set("Cookie", cookie(reporter))
      .set("X-CSRF-Token", token)
      .send({ reportedUserId: target.id, reasons: ["Doxxing"], customReason: "private report" })
      .expect(200);
    await vi.waitFor(async () => {
      expect((await accepted()).map(row => row.key)).toContain("urgent/" + body.report.id);
    }, { timeout: 5000 });
    await deliverUrgentAlerts();
    const expected = {
      from: "Coffee Shop <alerts@example.com>", to: "staff@example.com",
      subject: "Urgent safety reports need review",
      text: "New urgent cases awaiting review — 1.\n\nOpen the moderation queue at https://qa.example.com/qa-panel",
    };
    // The independent daily digest may also run, depending on Dhaka time.
    expect(sent.filter(message => (message as {subject:string}).subject !== "Daily moderation summary"))
      .toEqual([expected, expected]);
  } finally {
    stop();
  }
});
