import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq, sql } from "drizzle-orm";
import { admins, moderationDeliveries, serverSettings, userReports } from "@shared/schema";
import { createApp } from "../../server/app";
import { alertUrgent, dailySummary, lastDelivery, cleanupSafetyState } from "../../server/moderationAlerts";
import { createInviteRequest, denyInviteRequest, listInviteRequests } from "../../server/inviteRequests";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { flagContent } from "../../server/contentFlagReports";
import { storage } from "../../server/storage";
import { createAuthedUser, cookie } from "../helpers/auth";
import { seedAdminSession } from "../helpers/admin";
import { db, resetDb } from "../helpers/testDb";

let app: Express;
let auth: Awaited<ReturnType<typeof seedAdminSession>>;
let csrf: string;
const base = "/api/admin/moderation";
const get = () => request(app).get(base).set("Cookie",auth.adminCookie).expect(200);
const pause = (feature: string, minutes = 15) =>
  request(app).put(base+"/pauses").set("Cookie",auth.adminCookie).set("X-CSRF-Token",csrf).send({feature, minutes});
beforeAll(async () => { await addSafetyTables(); ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  auth = await seedAdminSession();
  csrf = await storage.generateCsrfToken(auth.admin.userId);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("central moderation queue", () => {
  it("orders every source by severity, keeps the oldest visible and omits private data", async () => {
    const [a,b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const first = await storage.reportUserDetailed(a.id,b.id,["Spam"],"sensitive details");
    await db.update(userReports).set({reportTimestamp:new Date(0)}).where(eq(userReports.id,first.id));
    const post = await storage.createPost({userId:b.id,content:"sensitive post"} as any);
    const second = await storage.reportPost(a.id,post.id,["Bullying or harassment"]);
    await initializeSupportbot();
    await flagContent({userId:b.id,kind:"text",itemId:post.id,text:"তোমাকে মেরে ফেলবো"});
    const { body } = await get();
    expect(body.counts).toMatchObject({urgent:1, high:1, pending:3, closed:0});
    expect(body.items.map((r:any) => r.kind)).toEqual(["auto","post","profile"]);
    expect(body.oldest.id).toBe(first.id);
    expect(JSON.stringify(body)).not.toContain("sensitive");
    expect(JSON.stringify(body)).not.toContain(b.id);
    await storage.reportUserDetailed(a.id,b.id,["Threats of violence or harm"]);
    expect((await get()).body.items[0]).toMatchObject({id:first.id,priority:"urgent"});
    const byId = await request(app).get("/api/admin/reports?status=pending&id="+first.id).set("Cookie",auth.adminCookie).expect(200);
    expect(byId.body.map((r:any)=>r.id)).toEqual([first.id]);
    const postById = await request(app).get("/api/admin/post-reports?status=pending&id="+second.id).set("Cookie",auth.adminCookie).expect(200);
    expect(postById.body[0].post.content).toBe("sensitive post");
    await request(app).patch("/api/admin/reports/"+first.id+"/action").set("Cookie",auth.adminCookie)
      .set("X-CSRF-Token",csrf).send({action:"dismiss"}).expect(200);
    expect((await get()).body.counts).toMatchObject({pending:2, closed:1, urgent:1});
    await request(app).patch("/api/admin/reports/"+first.id+"/action").set("Cookie",auth.adminCookie)
      .set("X-CSRF-Token",csrf).send({action:"ban_user"}).expect(409);
    expect(await storage.getActiveBan(b.id)).toBeFalsy();
    await request(app).post("/api/posts/"+post.id+"/report").set("Cookie",cookie(a))
      .set("X-CSRF-Token", await storage.generateCsrfToken(a.id, a.sessionToken)).send({reasons:["Child abuse or exploitation"]}).expect(200);
    expect((await get()).body.counts).toMatchObject({pending:2, urgent:2});
  });
  it("rejects public access, malformed input, missing CSRF and moderator changes", async () => {
    await request(app).get(base).expect(401);
    await request(app).put(base+"/pauses").set("Cookie",auth.adminCookie).send({feature:"posts",minutes:15}).expect(403);
    await pause("reports").expect(400);
    await pause("posts",999999).expect(400);
    await db.update(admins).set({role:"moderator"});
    await get();
    await pause("posts").expect(403);
  });
  it("pauses independently, logs changes, preserves reporting and expires automatically", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const token = await storage.generateCsrfToken(a.id, a.sessionToken);
    const write = (path:string) => request(app).post(path).set("Cookie",cookie(a)).set("X-CSRF-Token",token);
    for (const feature of ["registrations","posts","comments","friendRequests"]) await pause(feature).expect(200);
    await request(app).post("/api/users/anonymous").send({}).expect(503);
    await write("/api/users/link-email").send({}).expect(503);
    await write("/api/posts").send({content:"hello"}).expect(503);
    await write("/api/posts/anything/comments").send({}).expect(503);
    await write("/api/friends/requests").send({addresseeId:b.id}).expect(503);
    await write("/api/users/report").send({reportedUserId:b.id,reasons:["Spam"]}).expect(200);
    await pause("posts",0).expect(200);
    await write("/api/posts").send({content:"hello"}).expect(200);
    await write("/api/posts/anything/comments").send({}).expect(503);
    expect((await storage.getAdminActions()).filter(x=>x.action.endsWith("_feature"))).toHaveLength(5);
    await db.update(serverSettings).set({value:"2020-01-01T00:00:00.000Z"}).where(eq(serverSettings.key,"pause_comments"));
    expect((await get()).body.pauses.find((p:any)=>p.feature==="comments").until).toBeNull();
  });
});

describe("delivery", () => {
  it("groups simultaneous alerts, retries failed leases and skips resolved cases", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const report = await storage.reportUserDetailed(a.id,b.id,["Spam"]);
    const send = vi.fn(async () => {});
    await alertUrgent(send);
    expect(send).not.toHaveBeenCalled();
    await storage.reportUserDetailed(a.id,b.id,["Doxxing"],"sensitive details");
    await expect(alertUrgent(async () => {throw new Error("offline");})).rejects.toThrow();
    await alertUrgent(send);
    expect(send).not.toHaveBeenCalled();
    await db.update(moderationDeliveries).set({claimedAt:new Date(0)});
    await Promise.all([alertUrgent(send),alertUrgent(send)]);
    await cleanupSafetyState();
    await alertUrgent(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls)).not.toContain("sensitive");
    expect(await lastDelivery()).toBeTruthy();
    await db.update(userReports).set({status:"dismissed"}).where(eq(userReports.id,report.id));
    await db.update(moderationDeliveries).set({claimedAt:new Date(0)});
    await cleanupSafetyState();
    expect(await db.select().from(moderationDeliveries)).toHaveLength(0);
    await alertUrgent(send);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("sends one digest for the previous Dhaka day at 9am even across workers", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.reportUserDetailed(a.id,b.id,["Spam"]);
    await db.execute(sql`UPDATE user_reports SET report_timestamp = '2026-12-18 18:01:00'`);
    const send = vi.fn(async () => {});
    await dailySummary(send,new Date("2026-12-20T02:59:59Z"));
    expect(send).not.toHaveBeenCalled();
    const tick = () => dailySummary(send,new Date("2026-12-20T03:00:00Z"));
    await Promise.all([tick(),tick()]);
    expect(send).toHaveBeenCalledExactlyOnceWith("Daily moderation summary",expect.stringContaining("2026-12-19 — 1 opened"));
  });
  it("counts the waiting invitation requests in the digest, without addresses or notes", async () => {
    await createInviteRequest("first@example.com","let me in");
    await createInviteRequest("second@example.com");
    await createInviteRequest("refused@example.com");
    const refused = (await listInviteRequests("pending")).find(r => r.email === "refused@example.com")!;
    await denyInviteRequest(refused.id);
    const send = vi.fn<(subject: string, body: string) => Promise<void>>(async () => {});
    await dailySummary(send,new Date("2026-12-20T03:00:00Z"));
    const body = send.mock.calls[0][1];
    expect(body).toContain("Invitation requests waiting — 2. Decide on them in the Invites tab.");
    expect(body).not.toMatch(/example\.com|let me in/);
  });
  it("leaves the line out of the digest when no invitation request is waiting", async () => {
    const send = vi.fn<(subject: string, body: string) => Promise<void>>(async () => {});
    await dailySummary(send,new Date("2026-12-20T03:00:00Z"));
    expect(send.mock.calls[0][1]).toContain("Review deadlines");
    expect(send.mock.calls[0][1]).not.toContain("Invitation");
  });
});

it("runs opt-in AI review only on captured excerpts, audits it and allows no action from the response", async () => {
  const a = await createAuthedUser();
  const b = await createAuthedUser();
  const r = await storage.reportUserDetailed(a.id,b.id,["Spam"],"private note",undefined,"conversation");
  await storage.createMessage({senderId:b.id,receiverId:a.id,content:"hello"});
  await storage.captureReportEvidence(r.id,a.id,b.id);
  const review = () => request(app).post(base+"/user/"+r.id+"/summary")
    .set("Cookie",auth.adminCookie).set("X-CSRF-Token",csrf).send({});
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch",fetchMock);
  vi.stubEnv("MODERATION_LOCAL_MODEL","");
  await review().expect(503);
  vi.stubEnv("MODERATION_LOCAL_MODEL","model:cloud");
  vi.stubEnv("OLLAMA_NO_CLOUD","1");
  await review().expect(503);
  expect(fetchMock).not.toHaveBeenCalled();
  vi.stubEnv("MODERATION_LOCAL_MODEL","local:1");
  const answer = {context:"Greeting",uncertainty:"Very little context"};
  const respond = (v: object) => Response.json({message:{content:JSON.stringify(v)}});
  fetchMock.mockResolvedValueOnce(respond(answer)).mockResolvedValueOnce(respond({...answer,action:"ban_user"}));
  await review().expect(200,answer);
  const [url,options] = fetchMock.mock.calls[0];
  expect(url).toBe("http://127.0.0.1:11434/api/chat");
  expect(options.body).toContain("hello");
  for (const value of [a.id,b.id,"private note"]) expect(options.body).not.toContain(value);
  expect((await storage.getAdminActions())[0].action).toBe("request_local_summary");
  await review().expect(503);
  expect((await storage.getReportById(r.id))?.status).toBe("pending");
  expect(await storage.getActiveBan(b.id)).toBeFalsy();
});

it("counts only explicit assessments on resolved automatic cases", async () => {
  const [reporter, a, b, c] = await Promise.all(Array.from({length:4},()=>createAuthedUser()));
  const human = await storage.reportUserDetailed(reporter.id,a.id,["Spam"]);
  const flags = await db.insert(userReports).values([a,b,c].map(u=>({
    reporterId:reporter.id,reportedUserId:u.id,contextType:"auto",reasons:["auto: link"],
  }))).returning();
  const assess = (id: string, flagAssessment?: string, action="dismiss") =>
    request(app).patch("/api/admin/reports/"+id+"/action").set("Cookie",auth.adminCookie)
      .set("X-CSRF-Token",csrf).send({action,flagAssessment});
  await assess(human.id,"false_positive").expect(400);
  await assess(human.id).expect(200);
  await assess(flags[0].id,"false_positive","ban_user").expect(400);
  await assess(flags[0].id,"false_positive").expect(200);
  await assess(flags[1].id,"confirmed").expect(200);
  await assess(flags[2].id).expect(200);
  expect((await get()).body.flagQuality).toEqual({confirmed:1,falsePositives:1,unassessed:1});
  await db.update(userReports).set({reviewedAt:new Date(0)}).where(eq(userReports.id,flags[0].id));
  expect((await get()).body.flagQuality).toEqual({confirmed:1,falsePositives:0,unassessed:1});
});

it("limits duel observation to super admins", async () => {
  await request(app).get(base+"/duels").expect(401);
  await request(app).get(base+"/duels").set("Cookie",auth.adminCookie)
    .expect(200, {eligible:0,matches:0,players:[]});
  await db.update(admins).set({role:"moderator"});
  await request(app).get(base+"/duels").set("Cookie",auth.adminCookie).expect(403);
});
