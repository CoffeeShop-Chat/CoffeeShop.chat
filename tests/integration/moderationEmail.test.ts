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
import { sendReviewerShortageAlert, sendReviewTrendAlert, sendReviewerCoverageAlert, sendFollowUpReminder, sendLockdownAlert, sendAccessAlert, sendInactivityWarning, inactivityMailEnabled, sendModerationEmail } from "../../server/emailService";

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

it("sends the deadline to the moderator only and keeps the private panel URL out of the email",async()=>{
  vi.stubEnv("MODERATION_ALERT_EMAIL","");
  expect(inactivityMailEnabled()).toBe(true);
  const deadline=new Date("2027-01-10T12:00:00Z");
  const key="inactivity/test-case/7";
  await sendInactivityWarning("moderator@example.com",deadline,key);
  expect(sent).toEqual([expect.objectContaining({
    to:"moderator@example.com",from:"Coffee Shop <alerts@example.com>",
    text:expect.stringContaining(deadline.toUTCString()),
  })]);
  expect(JSON.stringify(sent)).not.toMatch(/qa-panel|qa\.example|private text/);
  const [url,init]=transport.mock.calls[0];
  expect(new Request(url,init).headers.get("Idempotency-Key")).toBe(key);
  await db.insert(moderationDeliveries).values({key,sentAt:new Date()});
  expect(await lastDelivery()).toBeNull();
  vi.stubEnv("FROM_EMAIL","");
  expect(inactivityMailEnabled()).toBe(false);
  await expect(sendInactivityWarning("moderator@example.com",deadline,key)).rejects.toThrow();
  expect(transport).toHaveBeenCalledOnce();
});

it("keeps access alert email separate from the moderation inbox and excludes links and staff details", async () => {
  vi.stubEnv("MODERATION_ALERT_EMAIL", "");
  const deadline = new Date("2027-01-10T12:00:00Z");
  for (const stage of ["pending", "soon", "rejected"] as const) {
    const key = "access/request/recipient/" + stage;
    await sendAccessAlert("recipient@example.com", stage, deadline, key);
    const [url, init] = transport.mock.calls.at(-1)!;
    expect(new Request(url, init).headers.get("Idempotency-Key")).toBe(key);
    await db.insert(moderationDeliveries).values({ key, sentAt: new Date() });
  }
  expect(sent).toHaveLength(3);
  for (const message of sent)
    expect(message).toMatchObject({
      to: "recipient@example.com",
      text: expect.stringContaining("Moderator access"),
    });
  expect(sent[0]).toMatchObject({
    subject: expect.stringContaining("awaiting review"),
    text: expect.stringContaining(deadline.toUTCString()),
  });
  expect(sent[1]).toMatchObject({
    subject: expect.stringContaining("expiring soon"),
  });
  expect(sent[2]).toMatchObject({
    subject: expect.stringContaining("rejected"),
    text: expect.not.stringContaining(deadline.toUTCString()),
  });
  expect(JSON.stringify(sent)).not.toMatch(
    /qa-panel|qa\.example|private text|access\/request|https?:/
  );
  expect(await lastDelivery()).toBeNull();
  await expect(
    sendAccessAlert("bad", "pending", deadline, "key")
  ).rejects.toThrow();
  vi.stubEnv("FROM_EMAIL", "");
  await expect(
    sendAccessAlert("recipient@example.com", "pending", deadline, "key")
  ).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(3);
});

it("sends private lockdown notifications without panel links, identities or incident identifiers", async () => {
  const occurredAt = "2026-12-21T11:22:33.000Z";
  const deadline = "2026-12-21T12:22:33.000Z";
  for (const kind of ["start", "extend", "end", "expired", "spike"] as const) {
    const key = "lockdown/private-id/" + kind;
    await sendLockdownAlert(
      "lead@example.com",
      {
        id: "private-id",
        kind,
        occurredAt,
        deadline: ["start", "extend"].includes(kind) ? deadline : null,
      },
      key
    );
    const [url, init] = transport.mock.calls.at(-1)!;
    expect(new Request(url, init).headers.get("Idempotency-Key")).toBe(key);
    await db.insert(moderationDeliveries).values({ key, sentAt: new Date() });
  }
  for (const m of sent)
    expect(m).toMatchObject({
      to: "lead@example.com",
      text: expect.stringContaining(new Date(occurredAt).toUTCString()),
    });
  expect(sent[1]).toMatchObject({
    text: expect.stringContaining(new Date(deadline).toUTCString()),
  });
  expect(sent[4]).toMatchObject({
    text: expect.stringContaining("10 requests"),
  });
  expect(JSON.stringify(sent)).not.toMatch(
    /qa-panel|qa\.example|private-id|staff@example|https?:/
  );
  expect(await lastDelivery()).toBeNull();
  vi.stubEnv("FROM_EMAIL", "");
  await expect(
    sendLockdownAlert(
      "lead@example.com",
      { id: "", kind: "end", occurredAt, deadline: null },
      "key"
    )
  ).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(5);
});

it("labels lockdown acknowledgment reminders and omits internal incident data", async () => {
  const alert = {
    id: "private-alert",
    kind: "spike" as const,
    occurredAt: "2026-12-21T11:22:33.000Z",
    deadline: null,
  };
  const key = "lockdown/private-alert/private-staff/reminder";
  const ackDueAt = "2026-12-21T11:37:33.000Z";
  await sendLockdownAlert("lead@example.com", { ...alert, ackDueAt }, "initial");
  expect(sent[0]).toMatchObject({
    text: expect.stringContaining(new Date(ackDueAt).toUTCString()),
  });
  await sendLockdownAlert("lead@example.com", alert, key, true);
  const [url, init] = transport.mock.calls.at(-1)!;
  expect(new Request(url, init).headers.get("Idempotency-Key")).toBe(key);
  expect(sent[1]).toMatchObject({
    subject: expect.stringContaining("Acknowledgment needed"),
    text: expect.stringContaining("acknowledge it for the team"),
  });
  expect(JSON.stringify(sent)).not.toMatch(
    /qa-panel|private-alert|private-staff|https?:/
  );
});

it("keeps incident follow-up reminders private and distinct from the general inbox", async () => {
  const due = new Date("2026-12-11T00:00:00Z");
  for (const unassigned of [false, true]) {
    const key = "lockdown/followup/private-id/" + String(unassigned);
    await sendFollowUpReminder("owner@example.com", due, unassigned, key);
    const [url, init] = transport.mock.calls.at(-1)!;
    expect(new Request(url, init).headers.get("Idempotency-Key")).toBe(key);
    await db.insert(moderationDeliveries).values({ key, sentAt: new Date() });
  }
  expect(sent[0]).toMatchObject({
    to: "owner@example.com",
    text: expect.stringContaining(due.toUTCString()),
  });
  expect(sent[1]).toMatchObject({
    subject: expect.stringContaining("needs an owner"),
  });
  await sendFollowUpReminder("peer@example.com", due, false, "lockdown/followup/private-id/review", true);
  expect(sent[2]).toMatchObject({
    subject: expect.stringContaining("independent review"),
    text: expect.stringContaining(due.toUTCString()),
  });
  expect(JSON.stringify(sent)).not.toMatch(
    /private-id|staff@example|qa-panel|https?:/
  );
  expect(await lastDelivery()).toBeNull();
  vi.stubEnv("FROM_EMAIL", "");
  await expect(
    sendFollowUpReminder("owner@example.com", due, false, "key")
  ).rejects.toThrow();
});

it("keeps a 24-hour escalation private and avoids labeling a future deadline overdue", async () => {
  const due = new Date(Date.now() + 86400000);
  const key = "lockdown/followup/private-id/submission-id/review/deadline/peer";
  await sendFollowUpReminder("peer@example.com", due, false, key, "escalated");
  const [url, init] = transport.mock.calls.at(-1)!;
  expect(new Request(url, init).headers.get("Idempotency-Key")).toBe(key);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: "peer@example.com",
    subject: expect.stringContaining("independent review"),
    text: expect.stringContaining("at least 24 hours"),
  });
  expect(JSON.stringify(sent)).toContain(due.toUTCString());
  expect(JSON.stringify(sent)).not.toMatch(/overdue|deadline was|private-id|submission-id|qa-panel|staff@example|https?:/i);
});

it("keeps reviewer coverage notices private and distinct from review requests", async () => {
  const key = "lockdown/followup/private-id/review-id/coverage/recipient";
  await sendReviewerCoverageAlert("owner@example.com", key);
  const [url, init] = transport.mock.calls.at(-1)!;
  expect(new Request(url, init).headers.get("Idempotency-Key")).toBe(key);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: "owner@example.com",
    subject: expect.stringContaining("Independent reviewer needed"),
    text: expect.stringContaining("cannot approve"),
  });
  expect(JSON.stringify(sent)).not.toMatch(/private-id|review-id|qa-panel|staff@example|https?:/i);
  vi.stubEnv("FROM_EMAIL", "");
  await expect(sendReviewerCoverageAlert("owner@example.com", key)).rejects.toThrow();
});

it("sends one private weekly trend email to a staff address with both reasons and a stable delivery key", async () => {
  const key = "lockdown/review-trend/2026-12-14/private-recipient-id";
  const alert = { weekStart: "2026-12-14", slower: true, recurringGaps: true };
  await sendReviewTrendAlert("lead@example.com", alert, key);
  const [url, init] = transport.mock.calls.at(-1)!;
  expect(new Request(url, init).headers.get("Idempotency-Key")).toBe(key);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: "lead@example.com",
    subject: expect.stringContaining("Weekly high-risk review"),
    text: expect.stringContaining("2026-12-14 UTC"),
  });
  expect(JSON.stringify(sent)).toMatch(/median.*independent reviewer.*View weekly trends/);
  expect(JSON.stringify(sent)).not.toMatch(/private|qa-panel|staff@example|https?:/i);
  await sendReviewTrendAlert("lead@example.com", { ...alert, slower: false }, key + "-2");
  expect(JSON.stringify(sent[1])).not.toContain("median");
  await expect(sendReviewTrendAlert("invalid", alert, key)).rejects.toThrow();
  vi.stubEnv("FROM_EMAIL", "");
  await expect(sendReviewTrendAlert("lead@example.com", alert, key)).rejects.toThrow();
  expect(sent).toHaveLength(2);
});

it("sends private reviewer shortage notices with a distinct subject and delivery key per stage", async () => {
  const stages = ["warning","critical","escalation","recovered"] as const;
  for (const stage of stages) {
    const key = "lockdown/shortage/private-episode/" + stage + "/private-recipient";
    await sendReviewerShortageAlert("lead@example.com", stage, key);
    const [url, init] = transport.mock.calls.at(-1)!;
    expect(new Request(url, init).headers.get("Idempotency-Key")).toBe(key);
    expect(sent.at(-1)).toMatchObject({to:"lead@example.com",text:expect.stringContaining("Reviewer readiness")});
  }
  expect(sent.map(row => (row as {subject:string}).subject)).toEqual([
    expect.stringContaining("Only one"),expect.stringContaining("Critical"),
    expect.stringContaining("24 hours"),expect.stringContaining("restored")
  ]);
  expect(JSON.stringify(sent)).not.toMatch(/private-|qa-panel|staff@example|https?:/i);
  await expect(sendReviewerShortageAlert("invalid","warning","key")).rejects.toThrow();
  expect(sent).toHaveLength(4);
});
