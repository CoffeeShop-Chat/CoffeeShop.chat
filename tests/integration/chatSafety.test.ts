import { beforeAll, beforeEach, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { once } from "events";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { cookie, createAuthedUser, type TestUser } from "../helpers/auth";
import { chatDismissals } from "@shared/schema";
import { db, resetDb } from "../helpers/testDb";
import { addSafetyTables } from "../../server/migrations/addSafetyTables";
import { chatSignal, scanText } from "../../server/contentFlagger";
import { setPause } from "../../server/incident";
import { waitForPendingFlags } from "../../server/contentFlagReports";

let ctx: Awaited<ReturnType<typeof createApp>>;
beforeAll(async () => {
  await addSafetyTables();
  ctx = await createApp();
  ctx.server.listen(0, "127.0.0.1");
  await once(ctx.server, "listening");
});
beforeEach(resetDb);
afterAll(() => ctx.server.close());

async function send(user: TestUser, target: TestUser, content = "hello") {
  return request(ctx.app).post("/api/messages").set("Cookie", cookie(user))
    .set("X-CSRF-Token", await storage.generateCsrfToken(user.id, user.sessionToken)).send({ receiverId: target.id, content });
}
async function privacy(user: TestUser, allowNewDms: unknown) {
  return request(ctx.app).put("/api/users/me/dm-privacy").set("Cookie", cookie(user))
    .set("X-CSRF-Token", await storage.generateCsrfToken(user.id, user.sessionToken)).send({ allowNewDms });
}
async function dismiss(user: TestUser, id: string) {
  return request(ctx.app).post(`/api/messages/${id}/dismiss-prompt`).set("Cookie", cookie(user))
    .set("X-CSRF-Token", await storage.generateCsrfToken(user.id, user.sessionToken)).send({});
}
function history(user: TestUser, other: TestUser) {
  return request(ctx.app).get(`/api/messages/${other.id}`).set("Cookie", cookie(user)).expect(200);
}

describe("DM privacy", () => {
  it("defaults open and requires actual outgoing contact even in an existing one-sided thread", async () => {
    const [a,b,c] = await Promise.all([createAuthedUser(), createAuthedUser(), createAuthedUser()]);
    await request(ctx.app).get("/api/users/me/dm-privacy").set("Cookie", cookie(a)).expect({ allowNewDms: true });
    expect((await send(b,a)).status).toBe(200);
    expect((await privacy(a,"false")).status).toBe(400);
    expect((await privacy(a,false)).status).toBe(200);
    await request(ctx.app).get("/api/users/me/dm-privacy").set("Cookie", cookie(a)).expect({ allowNewDms: false });
    expect((await send(b,a)).body.message).toBe("this user doesn't accept direct message");
    await request(ctx.app).post("/api/conversations").set("Cookie", cookie(c))
      .set("X-CSRF-Token", await storage.generateCsrfToken(c.id, c.sessionToken)).send({recipientId:a.id}).expect(403);
    expect((await send(a,b)).status).toBe(200);
    expect((await send(b,a)).status).toBe(200);
    expect((await send(c,a)).status).toBe(403);
    await storage.ignoreUser(a.id,b.id);
    expect((await send(b,a)).status).toBe(403);
    await privacy(a,true);
    expect((await send(c,a)).status).toBe(200);
  });

  it("checks existing sockets on each send and returns the rejected client id", async () => {
    const [a,b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const port = (ctx.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      origin: "http://localhost:5000", headers: { Cookie: cookie(b) },
    });
    const receive = async () => JSON.parse(String((await once(ws,"message"))[0]));
    try {
      expect((await receive()).type).toBe("authenticated");
      await privacy(a,false);
      ws.send(JSON.stringify({ type:"sendMessage", receiverId:a.id, clientId:"temp-1", content:"hello" }));
      expect(await receive()).toMatchObject({ type:"error", clientId:"temp-1", message:"this user doesn't accept direct message" });
      expect(await storage.hasConversation(a.id,b.id)).toBe(false);
    } finally { ws.terminate(); }
  });

  it("pausing new conversations leaves existing conversations independent of privacy", async () => {
    const [a,b,c] = await Promise.all([createAuthedUser(), createAuthedUser(), createAuthedUser()]);
    await send(a,b);
    await setPause({feature:"conversations", minutes:15}, a.id);
    expect((await send(a,b)).status).toBe(200);
    expect((await send(b,a)).status).toBe(200);
    expect((await send(a,c)).status).toBe(503);
    await setPause({feature:"conversations", minutes:0}, a.id);
    expect((await send(a,c)).status).toBe(200);
  });
});

describe("private language check-ins", () => {
  it.each(["fuck you!", "তুই একটা হারামজাদা", "Tui ekta bokachoda"])("recognizes directed language in %s", text => {
    expect(chatSignal(text)).toBe("language");
  });
  it.each(["fuck", "the words ‘fuck you’", "what the fuck?", "fuck your homework"])("ignores %s", text => {
    expect(chatSignal(text)).toBeUndefined();
  });
  it.each(["I'll kill you", "তোকে মেরে ফেলব", "toke mere felbo"])("escalates a new threat in %s", text => {
    expect(chatSignal(text)).toBe("threat");
    expect(scanText(text)?.categories).toContain("direct_threat");
  });
  it("does not hide, report or mark a whole conversation safe", async () => {
    const [a,b,c] = await Promise.all([createAuthedUser(), createAuthedUser(), createAuthedUser()]);
    const first = await send(a,b,"Fuck you!");
    expect(first.body.safetyPrompt).toBeUndefined();
    expect((await history(a,b)).body[0].safetyPrompt).toBeUndefined();
    expect((await history(b,a)).body[0]).toMatchObject({ content:"Fuck you!", safetyPrompt:"language" });
    expect((await dismiss(c,first.body.id)).status).toBe(404);
    expect((await dismiss(b,first.body.id)).status).toBe(200);
    expect((await storage.exportUserData(b.id)).dmPrivacy).toMatchObject({dismissals:[{senderId:a.id}]});
    expect((await storage.exportUserData(a.id)).dmPrivacy).toMatchObject({dismissals:[]});
    await send(a,b,"fuck you");
    expect((await history(b,a)).body.every((m:any) => !m.safetyPrompt)).toBe(true);
    expect(await storage.getAllReports()).toHaveLength(0);
    await db.update(chatDismissals).set({dismissedAt:new Date(0)});
    expect((await history(b,a)).body.at(-1).safetyPrompt).toBe("language");
    await send(a,b,"I will kill you");
    await waitForPendingFlags();
    expect((await history(b,a)).body.at(-1).safetyPrompt).toBe("threat");
  });
});

it("after No, respects a new request to stop in this direction only, on history and live delivery", async () => {
  const [a,b,c] = await Promise.all([createAuthedUser(), createAuthedUser(), createAuthedUser()]);
  const first = await send(a,b,"Fuck you!");
  await dismiss(b,first.body.id);
  await send(b,c,"Stop insulting me");
  await send(a,b,"Fuck you!");
  expect((await history(b,a)).body.at(-1).safetyPrompt).toBeUndefined();
  await send(b,a,"গালি দিস না");
  const again = await send(a,b,"Fuck you!");
  expect((await history(b,a)).body.at(-1).safetyPrompt).toBe("boundary");
  const latest = (await storage.getConversation(b.id,a.id)).at(-1)!;
  const {recipientMessages} = await import("../../server/chatSafety");
  expect((await recipientMessages([latest],b.id,a.id))[0]).toMatchObject({safetyPrompt:"boundary"});
  expect(again.body.safetyPrompt).toBeUndefined();
  await dismiss(b,again.body.id);
  await send(a,b,"Fuck you!");
  expect((await history(b,a)).body.at(-1).safetyPrompt).toBeUndefined();
  expect(await storage.getAllReports()).toHaveLength(0);
  await send(a,b,"I will kill you");
  await waitForPendingFlags();
  expect((await history(b,a)).body.at(-1).safetyPrompt).toBe("threat");
});
