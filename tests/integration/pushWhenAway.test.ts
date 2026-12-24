import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { once } from 'events';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'net';

// A push must go out when the recipient cannot see the message arrive: no
// connection at all, or a connection whose app has left the screen. Found on
// real phones (2026-12-23): a backgrounded app keeps its connection, so the old
// rule ("push only when no connection is open") left it with no notification.
const { sendMessageNotification } = vi.hoisted(() => ({ sendMessageNotification: vi.fn() }));
vi.mock('../../server/notificationService', () => ({
  sendMessageNotification, getPushProjectId: () => null,
}));

import { createApp } from '../../server/app';
import { receiverWantsPush } from '../../server/routes';
import { storage } from '../../server/storage';
import { cookie, createAuthedUser, type TestUser } from '../helpers/auth';
import { resetDb } from '../helpers/testDb';

let ctx: Awaited<ReturnType<typeof createApp>>;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  ctx = await createApp();
  ctx.server.listen(0, '127.0.0.1');
  await once(ctx.server, 'listening');
});
beforeEach(async () => {
  await resetDb();
  sendMessageNotification.mockReset();
});
afterAll(() => {
  sockets.forEach(ws => ws.terminate());
  ctx.server.close();
});

async function send(from: TestUser, to: TestUser, content = 'hello') {
  return request(ctx.app).post('/api/messages').set('Cookie', cookie(from))
    .set('X-CSRF-Token', await storage.generateCsrfToken(from.id, from.sessionToken))
    .send({ receiverId: to.id, content });
}

/** Open a live connection for `user`; `frames` collects everything it is sent. */
async function connect(user: TestUser) {
  const port = (ctx.server.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    origin: 'http://localhost:5000', headers: { Cookie: cookie(user) },
  });
  sockets.push(ws);
  const frames: Array<{ type: string; [key: string]: unknown }> = [];
  ws.on('message', data => frames.push(JSON.parse(String(data))));
  await vi.waitFor(() => expect(frames.some(f => f.type === 'authenticated')).toBe(true));
  return { ws, frames };
}

/** Tell the server the app left or returned, and wait until it has taken note. */
async function setActive(user: TestUser, ws: WebSocket, active: boolean) {
  ws.send(JSON.stringify({ type: 'appState', active }));
  await vi.waitFor(() => expect(receiverWantsPush(user.id)).toBe(!active));
}

describe('push for a new message', () => {
  it('is sent when the recipient has no connection', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    expect((await send(a, b, 'are you there')).status).toBe(200);
    expect(sendMessageNotification).toHaveBeenCalledTimes(1);
    expect(sendMessageNotification).toHaveBeenCalledWith(b.id, a.username, 'are you there', a.id);
  });

  it('is not sent to an open connection that has said nothing', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const { frames } = await connect(b);
    expect((await send(a, b)).status).toBe(200);
    await vi.waitFor(() => expect(frames.some(f => f.type === 'newMessage')).toBe(true));
    expect(sendMessageNotification).not.toHaveBeenCalled();
  });

  it('is sent, as well as the live message, once the app says it left the screen', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const { ws, frames } = await connect(b);
    await setActive(b, ws, false);

    expect((await send(a, b, 'ping')).status).toBe(200);
    await vi.waitFor(() => expect(frames.some(f => f.type === 'newMessage')).toBe(true));
    expect(sendMessageNotification).toHaveBeenCalledTimes(1);
    expect(sendMessageNotification).toHaveBeenCalledWith(b.id, a.username, 'ping', a.id);
  });

  it('stops again when the app says it is back', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const { ws } = await connect(b);
    await setActive(b, ws, false);
    await setActive(b, ws, true);

    expect((await send(a, b)).status).toBe(200);
    expect(sendMessageNotification).not.toHaveBeenCalled();
  });

  it('ignores an appState frame without a yes or no', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const { ws, frames } = await connect(b);
    ws.send(JSON.stringify({ type: 'appState', active: 'no' }));
    ws.send(JSON.stringify({ type: 'ping' }));
    await vi.waitFor(() => expect(frames.some(f => f.type === 'pong')).toBe(true));

    expect(receiverWantsPush(b.id)).toBe(false);
    expect((await send(a, b)).status).toBe(200);
    expect(sendMessageNotification).not.toHaveBeenCalled();
  });

  it('follows the same rule when the message itself arrives over a live connection', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const sender = await connect(a);
    const receiver = await connect(b);
    await setActive(b, receiver.ws, false);

    sender.ws.send(JSON.stringify({ type: 'sendMessage', receiverId: b.id, clientId: 't1', content: 'over the socket' }));
    await vi.waitFor(() => expect(sender.frames.some(f => f.type === 'messageSent')).toBe(true));
    expect(receiver.frames.some(f => f.type === 'newMessage')).toBe(true);
    expect(sendMessageNotification).toHaveBeenCalledTimes(1);
    expect(sendMessageNotification).toHaveBeenCalledWith(b.id, a.username, 'over the socket', a.id);
  });

  it('a new connection starts as on screen, whatever the previous one said', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const first = await connect(b);
    await setActive(b, first.ws, false);
    await connect(b); // replaces the first connection
    await vi.waitFor(() => expect(receiverWantsPush(b.id)).toBe(false));

    expect((await send(a, b)).status).toBe(200);
    expect(sendMessageNotification).not.toHaveBeenCalled();
  });
});
