import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import request from "supertest";
import { sql } from "drizzle-orm";
import { anonymousSessions, csrfTokens, users } from "@shared/schema";
import { createApp } from "../../server/app";
import { sessionCsrf, storage } from "../../server/storage";
import { alertUrgent } from "../../server/moderationAlerts";
import { getPauses, setPause } from "../../server/incident";
import { moderationCounts } from "../../server/moderationQueue";
import { createAuthedUser } from "../helpers/auth";
import { seedAdminSession } from "../helpers/admin";
import { db, resetDb } from "../helpers/testDb";

// Never send real push or email notifications from the rehearsal.
vi.mock("../../server/notificationService", () => ({
  sendMessageNotification: vi.fn(), getPushProjectId: () => null,
}));
let ctx: Awaited<ReturnType<typeof createApp>>;
beforeAll(async () => {
  ctx = await createApp();
  ctx.server.listen(0, "127.0.0.1");
  await once(ctx.server, "listening");
});
beforeEach(resetDb);
afterAll(async () => {
  await new Promise<void>(done => ctx.server.close(() => done()));
  await resetDb();
});

// Seed real sessions in batches. Every request still passes through authentication,
// CSRF, the actual application limiters and database-backed moderation rules.
async function accounts(size: number) {
  const people = Array.from({length:size}, () => ({
    id:randomUUID(), sessionToken:randomUUID(), key:"v2:"+randomUUID(),
  }));
  const expiresAt = new Date(Date.now()+3600_000);
  const createdAt = new Date(Date.now()-7*86_400_000);
  for (let i=0;i<size;i+=200) {
    const chunk = people.slice(i,i+200);
    await db.insert(users).values(chunk.map(({id}) => ({id,username:"qa-"+id,createdAt})));
    await db.insert(anonymousSessions).values(chunk.map(({id,sessionToken}) => ({userId:id,sessionToken,expiresAt})));
    await db.insert(csrfTokens).values(chunk.map(({id,key}) => ({userId:id,token:key,expiresAt})));
  }
  return people;
}

type Person = Awaited<ReturnType<typeof accounts>>[number];
function post(a: Person, path: string, body: object) {
  return request(ctx.server).post(path).set("Cookie","sessionToken="+a.sessionToken)
    .set("X-CSRF-Token",sessionCsrf(a.key, a.sessionToken)).send(body);
}

async function traffic(n: number, hit: (i: number) => PromiseLike<{status:number}>) {
  let index = 0;
  const counts: Record<number,number> = {};
  const start = performance.now();
  await Promise.all(Array.from({length:Math.min(n,20)}, async () => {
    while (index < n) {
      const {status} = await hit(index++);
      counts[status] = (counts[status] ?? 0)+1;
    }
  }));
  console.log("Loopback requests", {n, counts, milliseconds:Math.round(performance.now()-start)});
  return counts;
}

it("consolidates repeat reports without penalizing the target of a coordinated burst", async () => {
  const target = await createAuthedUser();
  const people = await accounts(48);
  const submit = (i: number) => post(people[i % people.length], "/api/users/report", {
    reportedUserId:target.id, reasons:["Threats of violence or harm"], contextType:"conversation",
  });
  expect(await traffic(144,submit)).toEqual({200:144});
  const reports = await storage.getAllReports("pending");
  expect(reports).toHaveLength(48);
  expect(new Set(reports.map(r => r.reporterId)).size).toBe(48);
  expect(await storage.getReportEvidence(reports[0].id)).toHaveLength(0);
  expect(await storage.getActiveBan(target.id)).toBeFalsy();
  expect(await storage.getActiveRestriction(target.id)).toBeFalsy();
  expect(await storage.getModerationHistory(target.id)).toEqual([]);
  const send = vi.fn(async () => {});
  await Promise.all([alertUrgent(send),alertUrgent(send)]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(send.mock.calls)).not.toContain(target.id);
  expect((await moderationCounts(new Date(0),new Date())).urgent).toBe(48);
},30_000);

it("continues serving existing conversations and reports during concurrent feature pauses", async () => {
  const {admin} = await seedAdminSession();
  const people = await accounts(100);
  const [first,second] = people;
  await storage.createMessage({senderId:first.id, receiverId:second.id, content:"hello"});
  const toggles = await getPauses();
  await Promise.all(toggles.map(({feature}) => setPause({feature,minutes:15},admin.userId)));
  const work = [
    (a: Person) => post(a,"/api/posts",{content:"busy"}),
    (a: Person) => post(a,"/api/posts/"+randomUUID()+"/comments",{content:"busy"}),
    (a: Person) => post(a,"/api/friends/requests",{addresseeId:first.id}),
    (a: Person) => post(a,"/api/messages",{receiverId:first.id, content:"busy"}),
    () => request(ctx.server).post("/api/users/anonymous").send({}),
  ];
  expect(await traffic(200,i => work[i%5](people[2+i%98]))).toEqual({503:200});
  await post(first,"/api/messages",{receiverId:second.id, content:"still here"}).expect(200);
  await post(second,"/api/users/report",{reportedUserId:first.id,reasons:["Spam"]}).expect(200);
  expect((await db.execute(sql`SELECT count(*)::int n FROM messages`)).rows[0].n).toBe(2);
  await Promise.all(toggles.map(({feature}) => setPause({feature,minutes:0},admin.userId)));
  expect((await getPauses()).every(p=>p.until===null)).toBe(true);
  await post(people[2],"/api/messages",{receiverId:first.id,content:"open again"}).expect(200);
},30_000);

it("lets 2,000 established accounts sharing a single address each send a first message", async () => {
  const people = await accounts(2000);
  const counts = await traffic(people.length,i => post(people[i],"/api/messages",{
    receiverId: people[(i+1)%people.length].id, content:"good morning",
  }));
  expect(counts).toEqual({200:people.length});
  expect((await db.execute(sql`SELECT count(*)::int n FROM messages`)).rows[0].n).toBe(people.length);
},90_000);
