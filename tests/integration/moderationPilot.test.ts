import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import request from "supertest";
import type { Express } from "express";
import {
  admins,
  messages,
  moderationPilotJobs,
  moderationPilotReviews,
  moderationObservations,
  userReports,
  users,
} from "@shared/schema";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { configuredPilot, processOnePilot, purgePilot } from "../../server/moderationPilot";
import { queueMessageFlag, waitForPendingFlags } from "../../server/contentFlagReports";
import { flagQuality, queuePage } from "../../server/moderationQueue";
import { hasSafetyHold } from "../../server/safetyReview";
import { seedAdminSession } from "../helpers/admin";
import { createAuthedUser, cookie } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";

let app: Express;
let server: Awaited<ReturnType<typeof createApp>>["server"];
let staff: Awaited<ReturnType<typeof seedAdminSession>>;
let sender: Awaited<ReturnType<typeof createAuthedUser>>;
let peer: typeof sender;
let token: string;
const endpoint = "/api/admin/moderation/pilot";
const transport = vi.fn();
const reply = (label: string) => Response.json({ message: { content: JSON.stringify({ label }) } });
const metrics = () => request(app).get(endpoint).set("Cookie", staff.adminCookie);
const control = (release: unknown) =>
  request(app).put(endpoint).set("Cookie", staff.adminCookie).set("X-CSRF-Token", token).send({ release });
const start = () => control(configuredPilot()).expect(200);
const jobs = () => db.select().from(moderationPilotJobs);
const reports = () => db.select().from(userReports);
const feedback = { category: "banter", language: "Banglish" };
const action = (id: string, body: object) =>
  request(app)
    .patch("/api/admin/reports/" + id + "/action")
    .set("Cookie", staff.adminCookie)
    .set("X-CSRF-Token", token)
    .send({ action: "dismiss", ...body });
const view = (id: string) =>
  request(app)
    .get("/api/admin/reports/" + id + "/evidence")
    .set("Cookie", staff.adminCookie)
    .expect(200);

async function sample(suffix = "ffff", person = sender, other = peer, content = "mojar chole bollam") {
  const id = "0001" + randomUUID().slice(4, -4) + suffix;
  await db
    .insert(messages)
    .values({ id, senderId: person.id, receiverId: other.id, content, createdAt: new Date() });
  queueMessageFlag({ kind: "text", itemId: id, userId: person.id, receiverId: other.id, text: content });
  await waitForPendingFlags();
  return id;
}
async function review(label = "insults_or_ignores_stop", suffix = "ffff") {
  await start();
  await sample(suffix);
  transport.mockResolvedValueOnce(reply(label));
  expect(await processOnePilot()).toBe(true);
  return (await reports())[0].id;
}
beforeAll(async () => {
  await addSafetyTables();
  await addSafetyTables();
  ({ app, server } = await createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
});
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});
beforeEach(async () => {
  await resetDb();
  await initializeSupportbot();
  staff = await seedAdminSession();
  token = await storage.generateCsrfToken(staff.admin.userId);
  [sender, peer] = await Promise.all([createAuthedUser(), createAuthedUser()]);
  vi.stubEnv("MODERATION_AI_PILOT", "1");
  vi.stubEnv("MODERATION_OBSERVE", "1");
  vi.stubEnv("OLLAMA_NO_CLOUD", "1");
  vi.stubEnv("MODERATION_LOCAL_MODEL", "test:1");
  vi.stubEnv("MODERATION_PILOT_REVISION", "r1");
  vi.stubGlobal("fetch", transport);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  transport.mockReset();
  vi.restoreAllMocks();
});

it("requires offline configuration, matching release, super admin and CSRF", async () => {
  await sample();
  expect(await jobs()).toEqual([]);
  await request(app).get(endpoint).expect(401);
  await request(app)
    .put(endpoint)
    .set("Cookie", staff.adminCookie)
    .send({ release: configuredPilot() })
    .expect(403);
  await control({ ...configuredPilot(), version: "stale" }).expect(409);
  vi.stubEnv("OLLAMA_NO_CLOUD", "0");
  expect((await metrics()).body.mode).toBe("unconfigured");
  vi.stubEnv("OLLAMA_NO_CLOUD", "1");
  await start();
  expect((await metrics()).body.mode).toBe("active");
  vi.stubEnv("MODERATION_AI_PILOT", "");
  await sample();
  expect(await processOnePilot()).toBe(false);
  expect(await jobs()).toEqual([]);
  expect(transport).not.toHaveBeenCalled();
  await db.update(admins).set({ role: "moderator" });
  await metrics().expect(403);
  await control(null).expect(403);
});

function sampleNextMessage() {
  const create = storage.createMessage.bind(storage);
  vi.spyOn(storage, "createMessage").mockImplementationOnce(async (data) => {
    const m = await create(data);
    const id = "0001" + m.id.slice(4);
    await db.update(messages).set({ id }).where(eq(messages.id, m.id));
    return { ...m, id };
  });
}

it("samples a WebSocket send only after saving it, without waiting for the model", async () => {
  await start();
  sampleNextMessage();
  const port = (server.address() as AddressInfo).port;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    origin: "http://localhost:5000",
    headers: { Cookie: cookie(sender) },
  });
  const receive = async () => JSON.parse(String((await once(socket, "message"))[0]));
  try {
    expect((await receive()).type).toBe("authenticated");
    socket.send(
      JSON.stringify({
        type: "sendMessage",
        receiverId: peer.id,
        content: "hello friend",
        clientId: "pilot-1",
      })
    );
    const ack = await receive();
    expect(ack).toMatchObject({ type: "messageSent", message: { content: "hello friend" } });
    await waitForPendingFlags();
    expect(await jobs()).toMatchObject([{ messageId: ack.message.id, state: "queued" }]);
    expect(transport).not.toHaveBeenCalled();
  } finally {
    socket.terminate();
  }
});

it("delivers a real HTTP message before any inference, preserves ordinary safety rules", async () => {
  await start();
  sampleNextMessage();
  const send = async (content: string) =>
    request(app)
      .post("/api/messages")
      .set("Cookie", cookie(sender))
      .set("X-CSRF-Token", await storage.generateCsrfToken(sender.id, sender.sessionToken))
      .send({ receiverId: peer.id, content });
  expect((await send("Good morning")).status).toBe(200);
  await waitForPendingFlags();
  expect(await jobs()).toHaveLength(1);
  expect(transport).not.toHaveBeenCalled();
  expect((await send("I am 16 years old")).status).toBeGreaterThanOrEqual(400);
  expect(await hasSafetyHold(sender.id)).toBe(true);
  expect(await jobs()).toHaveLength(1);
});

it("bounds context, keeps predictions blind and never applies a hold, even for urgent results", async () => {
  await start();
  const prior = (content: string, ms: number, from = peer.id, messageType = "text") =>
    db.insert(messages).values({
      content,
      senderId: from,
      receiverId: sender.id,
      createdAt: new Date(Date.now() + ms),
      messageType,
    });
  await prior("private elsewhere", -5000, staff.admin.userId);
  await prior("before cutoff", -1900000);
  await prior("future", 10000);
  await prior("voice", -2000, peer.id, "audio");
  await prior("previous turn", -3000);
  const id = await sample("ffff", sender, peer, "a".repeat(650));
  queueMessageFlag({ userId: sender.id, receiverId: peer.id, itemId: id, kind: "text", text: "duplicate" });
  await waitForPendingFlags();
  expect(await jobs()).toHaveLength(1);
  transport.mockResolvedValueOnce(reply("seeks_child_abuse"));
  await Promise.all([processOnePilot(), processOnePilot()]);
  expect(transport).toHaveBeenCalledTimes(1);
  const [url, init] = transport.mock.calls[0];
  expect(url).toBe("http://127.0.0.1:11434/api/chat");
  expect(JSON.parse(JSON.parse(init.body).messages.at(-1).content)).toEqual([
    { speaker: "PEER", text: "previous turn" },
    { speaker: "TARGET", text: "a".repeat(600) },
  ]);
  const [r] = await reports();
  expect(r).toMatchObject({ contextType: "pilot", status: "pending" });
  expect(JSON.stringify(r)).not.toContain("exploitation");
  expect((await queuePage(0))[0]).toMatchObject({ kind: "pilot", priority: "urgent" });
  expect(await hasSafetyHold(sender.id)).toBe(false);
  expect(await storage.getModerationHistory(sender.id)).toEqual([]);
  expect(await storage.getActiveBan(sender.id)).toBeFalsy();
  expect((await view(r.id)).body.evidence).toHaveLength(2);
  expect((await metrics()).body.history).toEqual([]);
  await control(null).expect(200);
  vi.stubEnv("MODERATION_AI_PILOT", "");
  vi.stubEnv("MODERATION_OBSERVE", "");
  await request(app)
    .post("/api/admin/moderation/user/" + r.id + "/summary")
    .set("Cookie", staff.adminCookie)
    .set("X-CSRF-Token", token)
    .send({})
    .expect(404);
  await action(r.id, { feedback }).expect(200);
  expect(transport).toHaveBeenCalledTimes(1);
});

it("requires evidence and a separate human classification, with only aggregate feedback and expiring labels", async () => {
  const id = await review();
  await action(id, { feedback }).expect(409);
  await view(id);
  await action(id, {}).expect(400);
  await action(id, { feedback, action: "ban_user" }).expect(400);
  await action(id, { feedback, flagAssessment: "confirmed" }).expect(400);
  await action(id, { feedback: { ...feedback, language: "secret" } }).expect(400);
  await action(id, { feedback, adminNotes: "private note" }).expect(200);
  await action(id, { feedback }).expect(409);
  const result = await metrics().expect(200);
  expect(result.headers["cache-control"]).toBe("no-store");
  expect(result.body.history[0].buckets).toEqual([{ ...feedback, prediction: "harassment", count: 1 }]);
  for (const value of [sender.id, id, "mojar", "private note", staff.admin.userId])
    expect(result.text).not.toContain(value);
  expect(await flagQuality()).toEqual({ confirmed: 0, falsePositives: 0, unassessed: 0 });
  expect(await db.select().from(moderationObservations)).toEqual([]);
  await db.update(moderationPilotReviews).set({ reviewedAt: new Date(0) });
  await db.update(moderationPilotJobs).set({ createdAt: new Date(0) });
  await purgePilot();
  expect(await jobs()).toEqual([]);
  expect(await db.select().from(moderationPilotReviews)).toEqual([]);
  expect(await reports()).toHaveLength(1);
});

it("samples independent checks, limits workload and records missed issues even if dismissed", async () => {
  await start();
  transport.mockImplementation(async () => reply("ordinary"));
  await sample();
  await processOnePilot();
  expect(await reports()).toHaveLength(0);
  for (let i = 0; i < 3; i++) {
    await sample("0000", await createAuthedUser());
    await processOnePilot();
  }
  expect(await reports()).toHaveLength(2);
  const [first] = await reports();
  await view(first.id);
  await action(first.id, { feedback: { category: "threat", language: "Bengali" } }).expect(200);
  expect((await metrics()).body.history[0].buckets[0]).toMatchObject({
    category: "threat",
    prediction: "clear",
  });
  expect((await metrics()).body.jobs.capped).toBe(1);
  expect(await storage.getModerationHistory(first.reportedUserId)).toEqual([]);
  vi.stubEnv("MODERATION_PILOT_REVISION", "r2");
  expect((await metrics()).body.mode).toBe("ready");
  expect((await metrics()).body.history[0].version).toMatch(/r1$/);
});

it("prevents the escalating reviewer from resolving, and atomically enforces only a second moderator's decision", async () => {
  const id = await review();
  await view(id);
  await action(id, { action: "escalate" }).expect(200);
  expect((await queuePage(0))[0].priority).toBe("urgent");
  await action(id, { feedback }).expect(409);
  await db.update(users).set({ username: "first_admin" }).where(eq(users.id, staff.admin.userId));
  await db.update(admins).set({ email: "first@example.com" });
  staff = await seedAdminSession();
  token = await storage.generateCsrfToken(staff.admin.userId);
  await action(id, { feedback }).expect(409);
  await view(id);
  const enforce = () =>
    action(id, { feedback: { ...feedback, category: "harassment" }, action: "restrict_user" });
  const results = await Promise.all([enforce(), enforce()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await storage.getModerationHistory(sender.id)).toMatchObject([
    { action: "restrict", source: "admin", createdBy: staff.admin.userId },
  ]);
});

it("drops stopped, deleted and stale work, and isolates model failures from delivery", async () => {
  await start();
  const bot = await storage.getBotUser("supportbot");
  await sample("0000", sender, bot!);
  expect(await jobs()).toHaveLength(0);
  const id = await sample();
  await db.delete(messages).where(eq(messages.id, id));
  expect(await jobs()).toMatchObject([{ messageId: null }]);
  expect(await processOnePilot()).toBe(false);
  await sample();
  transport.mockResolvedValueOnce(reply("ban_user"));
  await processOnePilot();
  expect((await metrics()).body.jobs.failed).toBe(1);
  await sample();
  transport.mockImplementationOnce(async () => {
    await control(null).expect(200);
    return reply("makes_violent_threat");
  });
  await processOnePilot();
  expect(await reports()).toHaveLength(0);
  await start();
  await sample();
  vi.stubEnv("MODERATION_LOCAL_MODEL", "other:2");
  expect(await processOnePilot()).toBe(false);
  await start();
  expect(await processOnePilot()).toBe(false);
  expect(await reports()).toEqual([]);
  expect((await storage.getConversation(peer.id, sender.id)).length).toBeGreaterThan(0);
});

it("keeps the daily budget across deletions, stops and reapprovals", async () => {
  await start();
  await sample();
  const [first] = await jobs();
  await db
    .insert(moderationPilotJobs)
    .values(Array.from({ length: 199 }, () => ({ generation: first.generation, state: "finished" })));
  await control(null).expect(200);
  await start();
  await sample();
  expect(await jobs()).toHaveLength(200);
  expect(await processOnePilot()).toBe(false);
  expect(transport).not.toHaveBeenCalled();
});

it("limits concurrent flags for one sender and preserves earlier release results on rollback", async () => {
  await start();
  await sample();
  await sample();
  transport.mockImplementation(async () => reply("makes_violent_threat"));
  await Promise.all([processOnePilot(), processOnePilot()]);
  expect(await reports()).toHaveLength(1);
  const [first] = await reports();
  await view(first.id);
  await action(first.id, { feedback }).expect(200);
  await sample();
  expect(await processOnePilot()).toBe(false);
  await control(null).expect(200);
  vi.stubEnv("MODERATION_PILOT_REVISION", "r2");
  await start();
  await sample("ffff", await createAuthedUser());
  await processOnePilot();
  const second = (await reports()).find((r) => r.status === "pending")!;
  await view(second.id);
  await action(second.id, { feedback: { ...feedback, category: "threat" } }).expect(200);
  const versions = (await metrics()).body.history.map((r: { version: string }) => r.version);
  expect(versions).toHaveLength(2);
  expect(new Set(versions).size).toBe(2);
  await control(null).expect(200);
  vi.stubEnv("MODERATION_PILOT_REVISION", "r1");
  expect((await metrics()).body.mode).toBe("ready");
  await start();
  expect((await metrics()).body.release.version).toMatch(/r1$/);
  expect((await metrics()).body.history).toHaveLength(2);
});
