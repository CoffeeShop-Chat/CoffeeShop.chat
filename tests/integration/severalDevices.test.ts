import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { once } from "events";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";

// One person in the app and on the website at once, or in two tabs. There was
// room for one live connection per person: a second closed the first, both
// clients connected again, and so on every few seconds until the account had
// used up its requests (founder's question, measured 2027-01-02).
const { sendMessageNotification } = vi.hoisted(() => ({ sendMessageNotification: vi.fn() }));
vi.mock("../../server/notificationService", () => ({ sendMessageNotification, getPushProjectId: () => null }));

import { createApp } from "../../server/app";
import { closeForReview, disconnectUser, isUserOnline, receiverWantsPush } from "../../server/routes";
import { CLOSE_TOO_MANY, MAX_CONNECTIONS_PER_PERSON } from "../../server/liveConnections";
import { storage } from "../../server/storage";
import { initializeSupportbot } from "../../server/initializeSupportbot";
import { cookie, createAuthedUser, type TestUser } from "../helpers/auth";
import { seedAdminSession } from "../helpers/admin";
import { resetDb } from "../helpers/testDb";

let ctx: Awaited<ReturnType<typeof createApp>>;
const sockets: WebSocket[] = [];
type Frame = { type: string; message?: any; [key: string]: unknown };
type Device = { ws: WebSocket; frames: Frame[]; closed?: [number, string] };

beforeAll(async () => {
  ctx = await createApp();
  ctx.server.listen(0, "127.0.0.1");
  await once(ctx.server, "listening");
});
beforeEach(async () => {
  sockets.splice(0).forEach((ws) => ws.terminate());
  await resetDb();
  sendMessageNotification.mockReset();
});
afterAll(() => {
  sockets.forEach((ws) => ws.terminate());
  ctx.server.close();
});

/** A second sign-in of the same person: another device. */
async function signInAgain(user: TestUser): Promise<TestUser> {
  const sessionToken = `second-${user.id}-${Math.random()}`;
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 3_600_000) });
  return { ...user, sessionToken };
}
async function connect(user: TestUser, query = ""): Promise<Device> {
  const port = (ctx.server.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${query}`, { origin: "http://localhost:5000", headers: { Cookie: cookie(user) } });
  sockets.push(ws);
  const device: Device = { ws, frames: [] };
  ws.on("message", (data) => device.frames.push(JSON.parse(String(data))));
  ws.on("close", (code, reason) => { device.closed = [code, String(reason)]; });
  await vi.waitFor(() => expect(device.frames.some((f) => f.type === "authenticated")).toBe(true));
  return device;
}
const connectApp = (user: TestUser) => connect(user, `?token=${encodeURIComponent(user.sessionToken)}`);
const connectTab = (user: TestUser, tab = `tab-${Math.random().toString(36).slice(2)}`) => connect(user, `?heartbeat=1&tab=${tab}`);
/** Frames arrive in order: after the pong, everything sent before it is here. */
async function settled(device: Device) {
  const pongs = () => device.frames.filter((f) => f.type === "pong").length;
  const before = pongs();
  device.ws.send(JSON.stringify({ type: "ping" }));
  await vi.waitFor(() => expect(pongs()).toBe(before + 1));
}
const of = (device: Device, type: string) => device.frames.filter((f) => f.type === type);
const words = (device: Device, type = "newMessage") => of(device, type).map((f) => f.message.content);
const post = async (user: TestUser, path: string, body: object = {}) => {
  const res = await request(ctx.app).post(path).set("Cookie", cookie(user))
    .set("X-CSRF-Token", await storage.generateCsrfToken(user.id, user.sessionToken)).send(body);
  expect(res.status).toBe(200);
  return res;
};
const write = (from: TestUser, to: { id: string }, content: string) => post(from, "/api/messages", { receiverId: to.id, content });
const say = (device: Device, to: { id: string }, content: string) =>
  device.ws.send(JSON.stringify({ type: "sendMessage", receiverId: to.id, clientId: "c1", content }));

/** Ann in the app and on the website; Ben writes with her. */
async function annTwiceAndBen() {
  const [ann, ben] = await Promise.all([createAuthedUser(), createAuthedUser()]);
  const annWeb = await signInAgain(ann);
  return { ann, annWeb, ben, app: await connectApp(ann), web: await connectTab(annWeb) };
}

describe("one person on several devices", () => {
  it("keeps both connected, and both get a message from someone else", async () => {
    const { ann, ben, app, web } = await annTwiceAndBen();
    await write(ben, ann, "hello both");
    await Promise.all([settled(app), settled(web)]);
    expect(words(app)).toEqual(["hello both"]);
    expect(words(web)).toEqual(["hello both"]);
    expect([app.closed, web.closed]).toEqual([undefined, undefined]);
  });

  it("shows on the app what was written on the website, and only confirms it there", async () => {
    const { ann, ben, app, web } = await annTwiceAndBen();
    const other = await connect(ben);
    say(web, ben, "from the website");
    await vi.waitFor(() => expect(of(web, "messageSent")).toHaveLength(1));
    await Promise.all([settled(app), settled(web), settled(other)]);
    expect(words(app)).toEqual(["from the website"]);
    expect(of(app, "newMessage")[0].message).toMatchObject({ id: of(web, "messageSent")[0].message.id, senderId: ann.id, receiverId: ben.id });
    expect(words(web)).toEqual([]);
    expect(of(app, "messageSent")).toEqual([]);
    expect(words(other)).toEqual(["from the website"]);
  });

  it("shows on the website what was written in the app, and sends nothing back to the app", async () => {
    const { ann, ben, app, web } = await annTwiceAndBen();
    await write(ann, ben, "from the app");
    await Promise.all([settled(app), settled(web)]);
    expect(words(web)).toEqual(["from the app"]);
    expect(words(app)).toEqual([]);
  });

  it("tells none of a person's own devices anything they should not know about the other one", async () => {
    const { ann, ben, app } = await annTwiceAndBen();
    say(app, ben, "hi");
    await vi.waitFor(() => expect(of(app, "messageSent")).toHaveLength(1));
    const web2 = await connectTab(ann);
    await write(ann, ben, "again");
    await settled(web2);
    const sender = of(web2, "newMessage")[0].message.sender;
    expect(sender.id).toBe(ann.id);
    for (const secret of ["latitude", "longitude", "signupIpHash", "email"]) expect(sender).not.toHaveProperty(secret);
  });

  it("brings a bot's answer, and the question, to both", async () => {
    await initializeSupportbot();
    const { app, web } = await annTwiceAndBen();
    const bot = (await storage.getBotUser("supportbot"))!;
    say(web, bot, "help");
    await vi.waitFor(() => expect(of(web, "newMessage")).toHaveLength(1));
    await Promise.all([settled(app), settled(web)]);
    expect(words(app)).toEqual(["help", words(web)[0]]);
    expect(of(app, "newMessage")[1].message.senderId).toBe(bot.id);
  });

  it("shows on the website what was asked a bot in the app, and the answer on both", async () => {
    await initializeSupportbot();
    const { ann, app, web } = await annTwiceAndBen();
    await write(ann, (await storage.getBotUser("supportbot"))!, "help");
    await Promise.all([settled(app), settled(web)]);
    expect(words(app)).toHaveLength(1);
    expect(words(web)).toEqual(["help", words(app)[0]]);
  });

  it("tells the other device when a chat was read, and the writer on all of theirs", async () => {
    const { ann, annWeb, ben, app, web } = await annTwiceAndBen();
    const [ben1, ben2] = [await connect(ben), await connect(ben)];
    await write(ben, ann, "read me");
    await post(annWeb, `/api/messages/${ben.id}/read`);
    await Promise.all([app, web, ben1, ben2].map(settled));
    expect(of(app, "conversationRead")).toEqual([{ type: "conversationRead", userId: ben.id }]);
    expect(of(web, "conversationRead")).toHaveLength(1);
    for (const device of [ben1, ben2]) expect(of(device, "messagesRead")).toEqual([{ type: "messagesRead", readerId: ann.id }]);

    // Nothing new to read: nothing to tell.
    await post(annWeb, `/api/messages/${ben.id}/read`);
    await settled(app);
    expect(of(app, "conversationRead")).toHaveLength(1);
  });

  it("passes on that someone is typing to both", async () => {
    const { ann, ben, app, web } = await annTwiceAndBen();
    await write(ben, ann, "one");
    const other = await connect(ben);
    other.ws.send(JSON.stringify({ type: "typing", receiverId: ann.id, active: true }));
    await vi.waitFor(() => expect(of(app, "typing")).toHaveLength(1));
    await vi.waitFor(() => expect(of(web, "typing")).toHaveLength(1));
  });

  it("is online until the last device is gone", async () => {
    const { ann, app, web } = await annTwiceAndBen();
    app.ws.close();
    await vi.waitFor(() => expect(app.closed).toBeDefined());
    await settled(web);
    expect(isUserOnline(ann.id)).toBe(true);
    web.ws.close();
    await vi.waitFor(() => expect(isUserOnline(ann.id)).toBe(false));
  });
});

describe("which connections take each other's place", () => {
  it("an app or a tab that connects again replaces its own earlier connection only", async () => {
    const { ann, annWeb, app, web } = await annTwiceAndBen();
    const tab = await connectTab(annWeb, "the-same-tab");
    const appAgain = await connectApp(ann);
    await vi.waitFor(() => expect(app.closed).toEqual([1000, "Replaced by a newer connection"]));
    await connectTab(annWeb, "the-same-tab");
    await vi.waitFor(() => expect(tab.closed).toEqual([1000, "Replaced by a newer connection"]));
    expect([appAgain.closed, web.closed]).toEqual([undefined, undefined]);
  });

  it("the oldest goes when there are too many", async () => {
    const ann = await createAuthedUser();
    const first = await connectTab(ann);
    for (let i = 0; i < MAX_CONNECTIONS_PER_PERSON; i++) await connectTab(ann);
    await vi.waitFor(() => expect(first.closed?.[0]).toBe(CLOSE_TOO_MANY));
  });
});

describe("push with several devices", () => {
  const screen = async (device: Device, active: boolean) => {
    device.ws.send(JSON.stringify({ type: "appState", active }));
    await settled(device);
  };

  it("stays silent while one device is on screen, and goes out once none is", async () => {
    const { ann, ben, app, web } = await annTwiceAndBen();
    await screen(app, false);
    await write(ben, ann, "the website is in front of her");
    expect(sendMessageNotification).not.toHaveBeenCalled();

    await screen(web, false);
    await write(ben, ann, "nobody looks");
    expect(sendMessageNotification).toHaveBeenCalledTimes(1);

    await screen(web, true);
    await write(ben, ann, "back");
    expect(sendMessageNotification).toHaveBeenCalledTimes(1);
  });

  it("goes out again when the visible website is closed and the app is off screen", async () => {
    const { ann, app, web } = await annTwiceAndBen();
    await screen(app, false);
    web.ws.close();
    await vi.waitFor(() => expect(receiverWantsPush(ann.id)).toBe(true));
  });
});

describe("ending connections", () => {
  it("a ban closes every device", async () => {
    const { ann, app, web } = await annTwiceAndBen();
    disconnectUser(ann.id);
    await vi.waitFor(() => expect([app.closed, web.closed]).toEqual([[1008, "Account banned"], [1008, "Account banned"]]));
    expect(isUserOnline(ann.id)).toBe(false);
  });

  it("a safety review closes every device, and says why on each", async () => {
    const { ann, app, web } = await annTwiceAndBen();
    closeForReview(ann.id);
    await vi.waitFor(() => expect([app.closed, web.closed]).toEqual([[1008, "Safety review"], [1008, "Safety review"]]));
    for (const device of [app, web]) expect(of(device, "error")[0]).toMatchObject({ code: "SAFETY_REVIEW" });
  });

  it("signing out on one device leaves the other connected, and ends what used that sign-in", async () => {
    const { ann, app, web } = await annTwiceAndBen();
    await request(ctx.app).post("/api/logout").set("Cookie", cookie(ann)).expect(200);
    await vi.waitFor(() => expect(app.closed?.[0]).toBe(1008));
    await settled(web);
    expect(web.closed).toBeUndefined();
  });

  it("a password reset ends them all: a stolen sign-in must not go on listening", async () => {
    const { ann, app, web } = await annTwiceAndBen();
    await storage.createUserCredential({
      userId: ann.id, email: "ann@example.org", passwordHash: "x", emailVerified: true,
      passwordResetToken: "reset-token", passwordResetTokenExpiresAt: new Date(Date.now() + 60_000),
    });
    await request(ctx.app).post("/api/auth/password-reset/reset-token").send({ newPassword: "Str0ng!Passw0rd9" }).expect(200);
    await vi.waitFor(() => expect([app.closed?.[0], web.closed?.[0]]).toEqual([1008, 1008]));
  });

  it("nor slip in while the reset happens", async () => {
    const ann = await createAuthedUser();
    vi.spyOn(storage, "updateUserLastActive").mockImplementationOnce(async () => { await storage.deleteUserSessions(ann.id); });
    const port = (ctx.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: "http://localhost:5000", headers: { Cookie: cookie(ann) } });
    sockets.push(ws);
    const [code] = await once(ws, "close");
    expect(code).toBe(1008);
    expect(isUserOnline(ann.id)).toBe(false);
  });

  it("linking an email ends other sign-ins, and this one goes on", async () => {
    const { ann, app, web } = await annTwiceAndBen();
    await request(ctx.app).post("/api/users/link-email").set("Cookie", cookie(ann))
      .set("X-CSRF-Token", await storage.generateCsrfToken(ann.id, ann.sessionToken))
      .send({ email: "ann@example.org", authMethod: "magic-link" });
    await vi.waitFor(() => expect(web.closed?.[0]).toBe(1008));
    await settled(app);
    expect(app.closed).toBeUndefined();
  });

  it("deleting the account ends the other devices", async () => {
    const { ann, web } = await annTwiceAndBen();
    await request(ctx.app).delete("/api/users/me").set("Cookie", cookie(ann))
      .set("X-CSRF-Token", await storage.generateCsrfToken(ann.id, ann.sessionToken)).expect(200);
    await vi.waitFor(() => expect(web.closed?.[0]).toBe(1008));
  });

  it("an admin deleting the account ends them all", async () => {
    const { ann, app, web } = await annTwiceAndBen();
    const { admin, adminCookie } = await seedAdminSession();
    await request(ctx.app).delete(`/api/admin/users/${ann.id}`).set("Cookie", adminCookie)
      .set("X-CSRF-Token", await storage.generateCsrfToken(admin.userId)).send({}).expect(200);
    await vi.waitFor(() => expect([app.closed?.[0], web.closed?.[0]]).toEqual([1008, 1008]));
  });
});
