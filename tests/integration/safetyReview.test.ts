import { createHmac, randomUUID } from "node:crypto";
import { hashPassword } from "../../server/passwordUtils";
import { afterEach, describe, vi, afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import request from "supertest";
import { once } from "node:events";
import { WebSocket } from "ws";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import { ageChecks, userCredentials, moderationActions, users } from "@shared/schema";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { checkBeforePublish, hasSafetyHold } from "../../server/safetyReview";
import { flagContent, waitForPendingFlags } from "../../server/contentFlagReports";
import { queuePage } from "../../server/moderationQueue";
import { alertUrgent } from "../../server/moderationAlerts";
import { db, resetDb } from "../helpers/testDb";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { seedAdminSession } from "../helpers/admin";

let ctx: Awaited<ReturnType<typeof createApp>>;
let a: TestUser, b: TestUser;
beforeAll(async () => {
  ctx = await createApp();
  ctx.server.listen(0, "127.0.0.1");
  await once(ctx.server, "listening");
});
beforeEach(async () => {
  await waitForPendingFlags();
  await resetDb();
  await initializeSupportbot();
  [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
});
afterAll(async () => {
  await waitForPendingFlags();
  await new Promise<void>((resolve) => ctx.server.close(() => resolve()));
});

async function submit(user: TestUser, path: string, body: object, method: "post" | "put" | "patch" = "post") {
  return request(ctx.app)[method](path)
    .set("Cookie", cookie(user))
    .set("X-CSRF-Token", await storage.generateCsrfToken(user.id, user.sessionToken))
    .send(body);
}
const send = (from: TestUser, to: TestUser, content: string) =>
  submit(from, "/api/messages", { receiverId: to.id, content });
const me = (user: TestUser) => request(ctx.app).get("/api/users/me").set("Cookie", cookie(user));
async function reviewer() {
  const { admin, adminCookie } = await seedAdminSession();
  const csrf = await storage.generateCsrfToken(admin.userId);
  return (id: string, action: string) =>
    request(ctx.app)
      .patch("/api/admin/reports/" + id + "/action")
      .set("Cookie", adminCookie)
      .set("X-CSRF-Token", csrf)
      .send({ action });
}

it.each(["I'm 16", "আমার বয়স ১৬", "Amar boyosh 16"])(
  "holds only the speaker and withholds %s before delivery",
  async (text) => {
    await me(a).expect(200);
    const result = await send(a, b, text);
    expect(result.status).toBe(403);
    expect(result.body.code).toBe("SAFETY_REVIEW");
    expect(await storage.hasEverMessaged(a.id, b.id)).toBe(false);
    await me(a).expect(403);
    await me(b).expect(200);
    expect((await submit(a, "/api/users/me", { bio: "test" }, "patch")).status).toBe(403);
    expect((await send(a, b, "Testing")).status).toBe(403);
    await request(ctx.app).get("/api/users/me/export").set("Cookie", cookie(a)).expect(200);
    await request(ctx.app).get("/api/csrf-token").set("Cookie", cookie(a)).expect(200);
    const [report] = await storage.getAllReports("pending");
    expect(report).toMatchObject({
      reportedUserId: a.id,
      contextType: "auto",
      reasons: ["safety: age_disclosure"],
    });
    expect(await queuePage(0)).toMatchObject([{ id: report.id, priority: "urgent" }]);
    expect(await storage.getReportEvidence(report.id)).toMatchObject([{ content: text, senderId: a.id }]);
    expect(await storage.getActiveBan(a.id)).toBeFalsy();
    expect(await storage.getModerationHistory(a.id)).toMatchObject([
      { source: "auto", action: "restrict", reportId: report.id },
    ]);
    const act = await reviewer();
    await act(report.id, "warn_user").expect(400);
    await act(report.id, "dismiss").expect(200);
    await act(report.id, "ban_user").expect(409);
    await me(a).expect(200);
    expect((await send(a, b, "Hello")).status).toBe(200);
    expect(await storage.getActiveBan(a.id)).toBeFalsy();
  }
);

it("prioritizes a suspected underage account report without acting on either participant", async () => {
  const result = await submit(a, "/api/users/report", {
    reportedUserId: b.id,
    reasons: ["Suspected underage account"],
    contextType: "conversation",
  });
  expect(result.status).toBe(200);
  expect(await queuePage(0)).toMatchObject([{ kind: "conversation", priority: "urgent" }]);
  await me(a).expect(200);
  await me(b).expect(200);
});

it("keeps a manual restriction and independent flags intact on dismissal", async () => {
  await flagContent({ userId: a.id, kind: "bio", itemId: a.id, text: "whatsapp me" });
  const { admin, adminCookie } = await seedAdminSession();
  await storage.createModerationAction({
    userId: a.id,
    action: "restrict",
    source: "admin",
    createdBy: admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
    reason: "separate issue",
  });
  await Promise.all(
    Array.from({ length: 4 }, () => checkBeforePublish(a.id, "text", "looking for jailbait"))
  );
  await flagContent({ userId: a.id, kind: "bio", itemId: a.id, text: "telegram me" });
  const cases = await storage.getAllReports("pending");
  expect(cases).toHaveLength(2);
  const held = cases.find((c) => c.reasons[0] === "safety: exploitation")!;
  expect(await storage.getReportEvidence(held.id)).toHaveLength(1);
  expect(await hasSafetyHold(a.id)).toBe(true);
  await request(ctx.app)
    .patch("/api/admin/reports/" + held.id + "/action")
    .set("Cookie", adminCookie)
    .set("X-CSRF-Token", await storage.generateCsrfToken(admin.userId))
    .send({ action: "dismiss" })
    .expect(200);
  expect(await hasSafetyHold(a.id)).toBe(false);
  expect((await storage.getActiveRestriction(a.id))?.source).toBe("admin");
  expect(await storage.getAllReports("pending")).toHaveLength(1);
});

it("escalates a peer age answer and subsequent solicitation separately, with attributed evidence", async () => {
  expect((await send(a, b, "How old are you?")).status).toBe(200);
  expect((await send(b, a, "১৬")).status).toBe(200);
  expect(await hasSafetyHold(b.id)).toBe(false);
  expect((await send(a, b, "send nudes")).status).toBe(403);
  const cases = await storage.getAllReports("pending");
  expect(cases).toHaveLength(2);
  expect(cases.find((r) => r.reportedUserId === b.id)?.reasons).toEqual(["safety: age_review"]);
  const held = cases.find((r) => r.reportedUserId === a.id)!;
  expect(held.reasons).toEqual(["safety: grooming"]);
  const evidence = await storage.getReportEvidence(held.id);
  expect(evidence.map((e) => e.senderId)).toEqual([a.id, b.id, a.id]);
  expect(await storage.getConversation(a.id, b.id)).toHaveLength(2);
  expect(await hasSafetyHold(a.id)).toBe(true);
  await db
    .update(moderationActions)
    .set({ expiresAt: new Date(Date.now() + 60000) })
    .where(eq(moderationActions.reportId, held.id));
  expect(await hasSafetyHold(a.id)).toBe(true);
  await db
    .update(moderationActions)
    .set({ expiresAt: new Date(0) })
    .where(eq(moderationActions.reportId, held.id));
  expect(await hasSafetyHold(a.id)).toBe(false);
  expect(await storage.getAllReports("pending")).toHaveLength(2);
});

it("does not act on an age answer in another conversation, a stale exchange or a fabricated report", async () => {
  const c = await createAuthedUser();
  await storage.createMessage({ senderId: a.id, receiverId: b.id, content: "How old are you?" });
  await storage.createMessage({ senderId: b.id, receiverId: a.id, content: "15" });
  await storage.reportUserDetailed(b.id, a.id, ["safety: age_disclosure"]);
  expect(await hasSafetyHold(a.id)).toBe(false);
  expect(await checkBeforePublish(a.id, "text", "send nudes", c.id)).toBeUndefined();
  await db.execute(sql`UPDATE messages SET created_at = (now() AT TIME ZONE 'UTC') - interval '1 hour'`);
  expect(await checkBeforePublish(a.id, "text", "send nudes", b.id)).toBeUndefined();
  expect(await storage.getModerationHistory(a.id)).toHaveLength(0);
});

it("keeps explicit risk out of delivery, preserves the first evidence and requires staff to ban", async () => {
  expect((await send(a, b, "looking for jailbait")).status).toBe(403);
  const [report] = await storage.getAllReports("pending");
  expect(report.reasons).toEqual(["safety: exploitation"]);
  expect((await storage.getActiveRestriction(a.id))?.source).toBe("auto");
  expect(await storage.getActiveBan(a.id)).toBeFalsy();
  const sent: string[] = [];
  await alertUrgent(async (_, body) => {
    sent.push(body);
  });
  expect(sent).toEqual(["New urgent cases awaiting review — 1."]);
  const act = await reviewer();
  const results = await Promise.all([act(report.id, "ban_user"), act(report.id, "ban_user")]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await storage.getActiveBan(a.id)).toBeTruthy();
  expect(await hasSafetyHold(a.id)).toBe(false);
  expect((await storage.getModerationHistory(a.id)).filter((m) => m.action === "ban")).toMatchObject([
    { source: "admin" },
  ]);
  await me(a).expect(403);
});

it.each(["post", "comment", "patch", "put"])("prevents publication through %s", async (kind) => {
  const text = "I'm 16";
  const post = await storage.createPost({ userId: b.id, content: "ordinary post" } as any);
  const result =
    kind === "post"
      ? await submit(a, "/api/posts", { content: text })
      : kind === "comment"
      ? await submit(a, "/api/posts/" + post.id + "/comments", { content: text })
      : await submit(
          a,
          kind === "patch" ? "/api/users/me" : "/api/users/profile",
          { bio: text },
          kind as "patch" | "put"
        );
  expect(result.body.code).toBe("SAFETY_REVIEW");
  expect((await storage.getUser(a.id))?.bio).not.toBe(text);
  expect((await db.execute(sql`SELECT 1 FROM posts WHERE user_id = ${a.id}`)).rows).toHaveLength(0);
  expect(await storage.getPostComments(post.id)).toHaveLength(0);
});

it("rejects a fabricated signup age range even with the checkbox selected", async () => {
  await request(ctx.app)
    .post("/api/users/anonymous")
    .send({
      username: "qa_invalid_age",
      ageAttested: true,
      ageRange: "13-17",
      interests: [],
    })
    .expect(400);
  expect(await storage.getUserByUsername("qa_invalid_age")).toBeFalsy();
});

it("keeps split quotes in review and respects an earlier chat dismissal without exempting age", async () => {
  expect((await send(a, b, "She said:")).status).toBe(200);
  expect((await send(a, b, "I'm 12")).status).toBe(200);
  expect((await storage.getAllReports("pending"))[0].reasons).toEqual(["safety: age_review"]);
  const insult = await send(a, b, "Fuck you!");
  expect((await submit(b, "/api/messages/" + insult.body.id + "/dismiss-prompt", {})).status).toBe(200);
  expect((await send(a, b, "I'm 16")).status).toBe(403);
  expect(await hasSafetyHold(a.id)).toBe(true);
  expect(await hasSafetyHold(b.id)).toBe(false);
});

it("rejects an inconsistent signup before saving a new profile", async () => {
  await request(ctx.app)
    .post("/api/users/anonymous")
    .send({
      username: "age_test_person",
      ageAttested: true,
      bio: "I'm 16",
      interests: [],
    })
    .expect(403);
  expect(await db.select().from(users).where(eq(users.username, "age_test_person"))).toHaveLength(0);
});

it("fails closed without the staff reporter and stores no unreviewable hold", async () => {
  await db.execute(sql`DELETE FROM bot_users`);
  expect((await send(a, b, "I'm 16")).status).toBe(503);
  expect(await storage.hasEverMessaged(a.id, b.id)).toBe(false);
  expect(await hasSafetyHold(a.id)).toBe(false);
});

it("rejects a live socket submission, closes the connection and refuses reconnection", async () => {
  const port = (ctx.server.address() as AddressInfo).port;
  const connect = () =>
    new WebSocket("ws://127.0.0.1:" + port + "/ws", {
      origin: "http://localhost:5000",
      headers: { Cookie: cookie(a) },
    });
  const ws = connect();
  expect(JSON.parse(String((await once(ws, "message"))[0])).type).toBe("authenticated");
  const close = once(ws, "close");
  const frame = once(ws, "message");
  ws.send(
    JSON.stringify({ type: "sendMessage", receiverId: b.id, clientId: "sample", content: "আমি ১৬ বছরের" })
  );
  expect(JSON.parse(String((await frame)[0]))).toMatchObject({
    type: "error",
    code: "SAFETY_REVIEW",
    clientId: "sample",
  });
  expect((await close)[0]).toBe(1008);
  const next = connect();
  const denied = once(next, "close");
  expect(JSON.parse(String((await once(next, "message"))[0])).code).toBe("SAFETY_REVIEW");
  expect((await denied)[0]).toBe(1008);
  expect(await storage.hasEverMessaged(a.id, b.id)).toBe(false);
});

it("pauses inbound contact until review while keeping reports available", async () => {
  const contact = () => request(ctx.app).get("/api/messages/"+a.id+"/contact").set("Cookie", cookie(b));
  expect((await send(a,b,"Hello")).status).toBe(200);
  expect((await submit(a, "/api/friends/requests", {addresseeId:b.id})).status).toBe(200);
  expect((await send(a,b,"I'm 16")).status).toBe(403);
  expect((await contact()).body).toEqual({paused:true});
  expect((await send(b,a,"Hello")).status).toBe(403);
  expect((await submit(b, "/api/friends/requests", {addresseeId:a.id})).status).toBe(400);
  expect((await submit(b, "/api/friends/requests/"+a.id+"/accept", {})).status).toBe(404);
  expect((await submit(b, "/api/duels", {opponentId:a.id})).status).toBe(404);
  const [report] = await storage.getAllReports("pending");
  expect((await submit(b,"/api/users/report",{reportedUserId:a.id,reasons:["Suspected underage account"],contextType:"conversation"})).status).toBe(200);
  await (await reviewer())(report.id, "dismiss").expect(200);
  expect((await contact()).body).toEqual({paused:false});
  expect((await send(b,a,"Hello")).status).toBe(200);
});

it("flags separate age-related conversations for review without penalizing the speaker", async () => {
  const c = await createAuthedUser();
  for (const peer of [b,c]) {
    await storage.createMessage({senderId:peer.id,receiverId:a.id,content:"age: 16"});
    expect(await checkBeforePublish(a.id, "text", "hide your age", peer.id)).toBeUndefined();
    expect(await checkBeforePublish(a.id, "text", "message me on telegram", peer.id)).toBeUndefined();
  }
  const pending = await queuePage(0);
  expect(pending).toHaveLength(2);
  expect(pending.every(row => row.repeated && row.priority === "urgent")).toBe(true);
  expect(await hasSafetyHold(a.id)).toBe(false);
  expect(await storage.getActiveBan(a.id)).toBeFalsy();
  await (await reviewer())(pending[0].id, "dismiss").expect(200);
  expect((await queuePage(0))[0].repeated).toBe(false);
});

describe("targeted age verification", () => {
  const endpoint = "/api/age-verification";
  const start = (u: TestUser) => submit(u, endpoint + "/start", {continueToProvider:true});
  const check = (u: TestUser) => request(ctx.app).get(endpoint).set("Cookie",cookie(u));
  const signature = (value:string) => createHmac("sha256", "test-secret").update(value).digest("hex");
  const api = vi.fn();
  function signed(verification: unknown) {
    const body = JSON.stringify({status:"success", verification});
    return new Response(body, {headers:{"x-auth-client":"test-key", "x-hmac-signature":signature(body)}});
  }
  beforeEach(() => {
    vi.stubEnv("AGE_VERIFICATION_PROVIDER","veriff");
    vi.stubEnv("VERIFF_AGE_ONLY_18_CONFIRMED","true");
    vi.stubEnv("VERIFF_AGE_API_ORIGIN","https://test.veriff.com");
    vi.stubEnv("VERIFF_AGE_HOSTED_ORIGIN","https://test.veriff.me");
    vi.stubEnv("VERIFF_AGE_KEY","test-key");
    vi.stubEnv("VERIFF_AGE_SECRET","test-secret");
    api.mockReset();
    vi.stubGlobal("fetch",api);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function staff() {
    const {admin,adminCookie} = await seedAdminSession();
    const csrf = await storage.generateCsrfToken(admin.userId);
    const post = (id:string, action="request") => request(ctx.app)
      .post("/api/admin/reports/"+id+"/age-verification").set("Cookie",adminCookie)
      .set("X-CSRF-Token",csrf).send({action, reviewedAgeEvidence:true});
    const dismiss = (id:string) => request(ctx.app).patch("/api/admin/reports/"+id+"/action")
      .set("Cookie",adminCookie).set("X-CSRF-Token",csrf).send({action:"dismiss"});
    const list = () => request(ctx.app).get("/api/admin/reports").set("Cookie",adminCookie);
    return {post,dismiss,list};
  }
  async function open() {
    await send(a,b,"I'm 16");
    const [r] = await storage.getAllReports("pending");
    const admin = await staff();
    await admin.post(r.id).expect(200);
    return {...admin,id:r.id};
  }
  function mockSession() {
    const id = randomUUID();
    api.mockImplementationOnce((_url:string,opts:RequestInit) => {
      const {endUserId} = JSON.parse(String(opts.body)).verification;
      return signed({id, endUserId, url:"https://test.veriff.me/check"});
    });
    return id;
  }

  it("requires a reviewed age report, a configured provider, and the subject's own confirmation", async () => {
    await check(a).expect(200,{check:null});
    expect((await start(a)).status).toBe(409);
    await submit(b,"/api/users/report",{reportedUserId:a.id,reasons:["Suspected underage account"],contextType:"conversation"});
    const [r] = await storage.getAllReports("pending");
    await me(a).expect(200);
    expect((await start(a)).status).toBe(409);
    const admin = await staff();
    expect((await submit(b,"/api/admin/reports/"+r.id+"/age-verification",{action:"request",reviewedAgeEvidence:true})).status).toBeGreaterThanOrEqual(400);
    vi.stubEnv("VERIFF_AGE_ONLY_18_CONFIRMED","false");
    await admin.post(r.id).expect(409);
    await me(a).expect(200);
    vi.stubEnv("VERIFF_AGE_ONLY_18_CONFIRMED","true");
    await admin.post(r.id).expect(200);
    await admin.post(r.id).expect(409);
    await me(a).expect(403);
    await me(b).expect(200);
    expect((await send(b,a,"hey")).status).toBe(403);
    expect((await check(a)).body.check.canStart).toBe(true);
    expect((await submit(a,endpoint+"/start",{})).status).toBe(400);
    expect((await start(b)).status).toBe(409);
    await request(ctx.app).post(endpoint+"/start").set("Cookie",cookie(a)).send({continueToProvider:true}).expect(403);
    expect(api).not.toHaveBeenCalled();
    await admin.dismiss(r.id).expect(200);
    await me(a).expect(200);
    await admin.post(r.id).expect(409);
  });

  it("never offers verification for an exploitation hold", async () => {
    await checkBeforePublish(a.id,"text","looking for jailbait");
    const [r] = await storage.getAllReports("pending");
    await (await staff()).post(r.id).expect(409);
    await check(a).expect(200,{check:null});
    expect((await start(a)).status).toBe(409);
    expect(api).not.toHaveBeenCalled();
  });

  it("binds a signed decision to one check and leaves release to the moderator", async () => {
    const admin = await open();
    const id = mockSession();
    const csrf = await storage.generateCsrfToken(a.id, a.sessionToken);
    const starts = await Promise.all([1,2].map(() => request(ctx.app).post(endpoint+"/start")
      .set("Cookie",cookie(a)).set("X-CSRF-Token",csrf).send({continueToProvider:true})));
    expect(starts.map(r=>r.status).sort()).toEqual([200,409]);
    const [row] = await db.select().from(ageChecks);
    expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({verification:{endUserId:row.challenge}});
    api.mockResolvedValueOnce(signed({id,endUserId:row.challenge,status:"approved",code:9001}));
    await admin.post(admin.id,"refresh").expect(200);
    expect(api.mock.calls[1][1].headers["x-hmac-signature"]).toBe(signature(id));
    expect((await check(a)).body.check.state).toBe("verified");
    const list = await admin.list();
    expect(list.body[0].ageCheck.state).toBe("verified");
    expect(list.text).not.toContain(id);
    expect((await db.select().from(ageChecks))[0].sessionId).toBeNull();
    await me(a).expect(403);
    await admin.dismiss(admin.id).expect(200);
    expect(await db.select().from(ageChecks)).toHaveLength(0);
    await me(a).expect(200);
  });

  it("rejects substituted or unsigned decisions and expires attempts without banning", async () => {
    await open();
    const id = mockSession();
    expect((await start(a)).status).toBe(200);
    api.mockResolvedValueOnce(signed({id,endUserId:randomUUID(),status:"approved",code:9001}));
    expect((await submit(a,endpoint+"/refresh",{verified:true})).status).toBe(503);
    await db.update(ageChecks).set({lastPoll:null});
    api.mockResolvedValueOnce(new Response('{"status":"success"}'));
    expect((await submit(a,endpoint+"/refresh",{})).status).toBe(503);
    expect((await check(a)).body.check.state).toBe("pending");
    await db.update(ageChecks).set({expiresAt:new Date(0)});
    mockSession();
    expect((await start(a)).status).toBe(200);
    const [row] = await db.select().from(ageChecks);
    api.mockResolvedValueOnce(signed({id:row.sessionId,endUserId:row.challenge,status:"declined",code:9102}));
    expect((await submit(a,endpoint+"/refresh",{})).body.check.state).toBe("unconfirmed");
    expect((await start(a)).status).toBe(409);
    expect(await storage.getActiveBan(a.id)).toBeFalsy();
    await me(a).expect(403);
  });

  it("ignores a signed approval that arrives after the case was dismissed", async () => {
    const admin = await open();
    const id = mockSession();
    expect((await start(a)).status).toBe(200);
    const [row] = await db.select().from(ageChecks);
    api.mockImplementationOnce(async () => {
      await admin.dismiss(admin.id).expect(200);
      return signed({id, endUserId:row.challenge, status:"approved", code:9001});
    });
    expect((await submit(a,endpoint+"/refresh",{})).status).toBe(409);
    expect(await db.select().from(ageChecks)).toHaveLength(0);
    await me(a).expect(200);
  });

  it("lets returning account holders resume only the assigned check",async () => {
    await open();
    const email = "check@example.com", password = "TestPassword1!";
    await db.insert(userCredentials).values({userId:a.id,email,passwordHash:await hashPassword(password),emailVerified:true});
    const agent = request.agent(ctx.app);
    const res = await agent.post("/api/auth/login").send({email,password}).expect(403);
    expect(res.body.reviewSession).toBe(true);
    expect(res.body.user).toBeUndefined();
    await agent.get("/api/users/me").expect(403);
    expect((await agent.get(endpoint)).body.check.canStart).toBe(true);
  });
});
