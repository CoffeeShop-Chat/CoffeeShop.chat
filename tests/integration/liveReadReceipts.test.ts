import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { once } from 'events';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'net';

// When the other person reads a message, the sender's open chat should show it
// at once. The server used to record the read and tell nobody, so the ticks
// changed only when the sender left the chat and came back (reported from two
// phones, 2026-12-25).
vi.mock('../../server/notificationService', () => ({
  sendMessageNotification: vi.fn(), getPushProjectId: () => null,
}));

import { createApp } from '../../server/app';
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
beforeEach(resetDb);
afterAll(() => {
  sockets.forEach(ws => ws.terminate());
  ctx.server.close();
});

const csrf = (u: TestUser) => storage.generateCsrfToken(u.id, u.sessionToken);

async function send(from: TestUser, to: TestUser, content = 'hello') {
  const res = await request(ctx.app).post('/api/messages').set('Cookie', cookie(from))
    .set('X-CSRF-Token', await csrf(from)).send({ receiverId: to.id, content });
  expect(res.status).toBe(200);
  return res.body as { id: string };
}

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

/** Frames only arrive in order, so a pong after the request proves nothing else is on its way. */
async function settled(conn: Awaited<ReturnType<typeof connect>>) {
  const before = conn.frames.filter(f => f.type === 'pong').length;
  conn.ws.send(JSON.stringify({ type: 'ping' }));
  await vi.waitFor(() => expect(conn.frames.filter(f => f.type === 'pong').length).toBe(before + 1));
}

const readFrames = (conn: { frames: Array<{ type: string }> }) => conn.frames.filter(f => f.type === 'messagesRead');

describe('live read notice', () => {
  it('tells the sender when the other person marks the conversation read', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const sender = await connect(a);
    await send(a, b);

    const res = await request(ctx.app).post(`/api/messages/${a.id}/read`).set('Cookie', cookie(b))
      .set('X-CSRF-Token', await csrf(b)).send({});
    expect(res.status).toBe(200);

    await vi.waitFor(() => expect(readFrames(sender)).toEqual([{ type: 'messagesRead', readerId: b.id }]));
  });

  it('tells the sender when the other person opens the conversation', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const sender = await connect(a);
    await send(a, b);

    expect((await request(ctx.app).get(`/api/messages/${a.id}`).set('Cookie', cookie(b))).status).toBe(200);

    await vi.waitFor(() => expect(readFrames(sender)).toEqual([{ type: 'messagesRead', readerId: b.id }]));
  });

  it('tells the sender when one message is marked read', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const sender = await connect(a);
    const message = await send(a, b);

    const res = await request(ctx.app).put(`/api/messages/${message.id}/read`).set('Cookie', cookie(b))
      .set('X-CSRF-Token', await csrf(b)).send({});
    expect(res.status).toBe(200);

    await vi.waitFor(() => expect(readFrames(sender)).toEqual([{ type: 'messagesRead', readerId: b.id }]));
  });

  it('says nothing when there was nothing new to read', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const sender = await connect(a);
    await send(a, b);
    const read = async () => request(ctx.app).post(`/api/messages/${a.id}/read`).set('Cookie', cookie(b))
      .set('X-CSRF-Token', await csrf(b)).send({});

    await read();
    await vi.waitFor(() => expect(readFrames(sender)).toHaveLength(1));
    await read();
    await request(ctx.app).get(`/api/messages/${a.id}`).set('Cookie', cookie(b));
    await settled(sender);

    expect(readFrames(sender)).toHaveLength(1);
  });

  it('tells only the sender, never the reader or anyone else', async () => {
    const [a, b, c] = await Promise.all([createAuthedUser(), createAuthedUser(), createAuthedUser()]);
    const reader = await connect(b);
    const bystander = await connect(c);
    await send(a, b);

    await request(ctx.app).post(`/api/messages/${a.id}/read`).set('Cookie', cookie(b))
      .set('X-CSRF-Token', await csrf(b)).send({});
    await settled(reader);
    await settled(bystander);

    expect(readFrames(reader)).toEqual([]);
    expect(readFrames(bystander)).toEqual([]);
  });

  it('cannot be triggered by someone who did not receive the message', async () => {
    const [a, b, c] = await Promise.all([createAuthedUser(), createAuthedUser(), createAuthedUser()]);
    const sender = await connect(a);
    const message = await send(a, b);

    await request(ctx.app).put(`/api/messages/${message.id}/read`).set('Cookie', cookie(c))
      .set('X-CSRF-Token', await csrf(c)).send({});
    await request(ctx.app).post(`/api/messages/${a.id}/read`).set('Cookie', cookie(c))
      .set('X-CSRF-Token', await csrf(c)).send({});
    await settled(sender);

    expect(readFrames(sender)).toEqual([]);
  });
});
