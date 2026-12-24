import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { once } from 'events';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'net';

// "… is typing": one person's app says it is typing to another, and the server
// passes that on. It is a presence signal, so it goes only to someone the
// sender already has a conversation with, and never across an ignore.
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

async function send(from: TestUser, to: TestUser) {
  const res = await request(ctx.app).post('/api/messages').set('Cookie', cookie(from))
    .set('X-CSRF-Token', await storage.generateCsrfToken(from.id, from.sessionToken))
    .send({ receiverId: to.id, content: 'hello' });
  expect(res.status).toBe(200);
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
type Conn = Awaited<ReturnType<typeof connect>>;

/**
 * The server answers one connection's frames in order, so when the sender's
 * ping is answered its typing frame has been dealt with; the relay to the
 * other connection is sent before that answer, and a ping on that connection
 * then shows nothing more is on its way.
 */
async function settled(...conns: Conn[]) {
  for (const conn of conns) {
    const before = conn.frames.filter(f => f.type === 'pong').length;
    conn.ws.send(JSON.stringify({ type: 'ping' }));
    await vi.waitFor(() => expect(conn.frames.filter(f => f.type === 'pong').length).toBe(before + 1));
  }
}

const typing = (conn: Conn) => conn.frames.filter(f => f.type === 'typing');
const errors = (conn: Conn) => conn.frames.filter(f => f.type === 'error');

describe('typing relay', () => {
  it('tells the other person in an existing conversation, and when it stops', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    await send(a, b);
    const typer = await connect(a);
    const other = await connect(b);

    typer.ws.send(JSON.stringify({ type: 'typing', receiverId: b.id }));
    await vi.waitFor(() => expect(typing(other)).toEqual([{ type: 'typing', senderId: a.id, active: true }]));

    typer.ws.send(JSON.stringify({ type: 'typing', receiverId: b.id, active: false }));
    await vi.waitFor(() => expect(typing(other)).toHaveLength(2));
    expect(typing(other)[1]).toEqual({ type: 'typing', senderId: a.id, active: false });
    expect(errors(typer)).toEqual([]);
  });

  it('works in both directions of a conversation', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    await send(a, b);
    const first = await connect(a);
    const replier = await connect(b);

    replier.ws.send(JSON.stringify({ type: 'typing', receiverId: a.id }));
    await vi.waitFor(() => expect(typing(first)).toEqual([{ type: 'typing', senderId: b.id, active: true }]));
  });

  it('tells nobody the sender has no conversation with', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    const typer = await connect(a);
    const stranger = await connect(b);

    typer.ws.send(JSON.stringify({ type: 'typing', receiverId: b.id }));
    await settled(typer, stranger);

    expect(typing(stranger)).toEqual([]);
    // Silent: the sender learns nothing about why.
    expect(errors(typer)).toEqual([]);
  });

  it('is not passed on across an ignore, in either direction', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    await send(a, b);
    await send(b, a);
    await storage.ignoreUser(b.id, a.id);
    const ignored = await connect(a);
    const ignorer = await connect(b);

    ignored.ws.send(JSON.stringify({ type: 'typing', receiverId: b.id }));
    await settled(ignored, ignorer);
    ignorer.ws.send(JSON.stringify({ type: 'typing', receiverId: a.id }));
    await settled(ignorer, ignored);

    expect(typing(ignorer)).toEqual([]);
    expect(typing(ignored)).toEqual([]);
  });

  it('ignores a frame that names nobody, or the sender', async () => {
    const [a, b] = await Promise.all([createAuthedUser(), createAuthedUser()]);
    await send(a, b);
    const typer = await connect(a);
    const other = await connect(b);

    typer.ws.send(JSON.stringify({ type: 'typing' }));
    typer.ws.send(JSON.stringify({ type: 'typing', receiverId: 42 }));
    typer.ws.send(JSON.stringify({ type: 'typing', receiverId: a.id }));
    await settled(typer, other);

    expect(typing(other)).toEqual([]);
    expect(typing(typer)).toEqual([]);
    expect(errors(typer)).toEqual([]);
  });
});
