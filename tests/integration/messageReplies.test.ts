import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { once } from 'events';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'net';
import { eq } from 'drizzle-orm';

// Replying to one particular message. The reply stores only the id of the
// message it answers; the quoted words every client shows are built by the
// server from the stored original, so nobody can attribute words to someone
// who did not write them, and only a message from the same conversation can be
// quoted.
vi.mock('../../server/notificationService', () => ({
  sendMessageNotification: vi.fn(), getPushProjectId: () => null,
}));

import { createApp } from '../../server/app';
import { storage } from '../../server/storage';
import { db } from '../../server/db';
import { messages } from '../../shared/schema';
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

type Sent = { id: string; content: string; replyToId: string | null; replyTo: null | {
  id: string; senderId: string; preview: string; kind: string } };

async function send(from: TestUser, to: TestUser, content: string, extra: Record<string, unknown> = {}) {
  const res = await request(ctx.app).post('/api/messages').set('Cookie', cookie(from))
    .set('X-CSRF-Token', await csrf(from)).send({ receiverId: to.id, content, ...extra });
  expect(res.status).toBe(200);
  return res.body as Sent;
}

async function history(viewer: TestUser, other: TestUser) {
  const res = await request(ctx.app).get(`/api/messages/${other.id}`).set('Cookie', cookie(viewer));
  expect(res.status).toBe(200);
  return res.body as Sent[];
}

async function connect(user: TestUser) {
  const port = (ctx.server.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    origin: 'http://localhost:5000', headers: { Cookie: cookie(user) },
  });
  sockets.push(ws);
  const frames: Array<{ type: string; message?: Sent; [key: string]: unknown }> = [];
  ws.on('message', data => frames.push(JSON.parse(String(data))));
  await vi.waitFor(() => expect(frames.some(f => f.type === 'authenticated')).toBe(true));
  return { ws, frames };
}

describe('replying to a message', () => {
  it('quotes the original for both people, in the reply and in the history', async () => {
    const [a, b] = [await createAuthedUser(), await createAuthedUser()];
    const original = await send(a, b, 'Doors at 7, first round at 7:30.');
    expect(original.replyTo).toBeNull();

    const reply = await send(b, a, "I'll be there by 7.", { replyToId: original.id });
    const quote = { id: original.id, senderId: a.id, preview: 'Doors at 7, first round at 7:30.', kind: 'text' };
    expect(reply.replyToId).toBe(original.id);
    expect(reply.replyTo).toEqual(quote);

    for (const [viewer, other] of [[a, b], [b, a]] as const) {
      const list = await history(viewer, other);
      expect(list.map(m => m.replyTo)).toEqual([null, quote]);
    }
  });

  it('builds the quote from the stored message, never from words the client sends', async () => {
    const [a, b] = [await createAuthedUser(), await createAuthedUser()];
    const original = await send(a, b, 'See you at the cafe.');
    const reply = await send(b, a, 'ok', {
      replyToId: original.id,
      replyTo: { id: original.id, senderId: a.id, preview: 'I owe you money.', kind: 'text' },
    });
    expect(reply.replyTo?.preview).toBe('See you at the cafe.');
    expect((await history(a, b))[1].replyTo?.preview).toBe('See you at the cafe.');
  });

  it('cannot quote a message from another conversation', async () => {
    const [a, b, c] = [await createAuthedUser(), await createAuthedUser(), await createAuthedUser()];
    const secret = await send(c, a, 'For your eyes only.');
    // b was never part of that conversation; the message is still sent, unquoted.
    const reply = await send(b, a, 'hello', { replyToId: secret.id });
    expect(reply.replyToId).toBeNull();
    expect(reply.replyTo).toBeNull();
    expect(JSON.stringify(await history(a, b))).not.toContain('For your eyes only.');
  });

  it('sends the message without a quote when the reply target is not a message id', async () => {
    const [a, b] = [await createAuthedUser(), await createAuthedUser()];
    for (const replyToId of ['not-an-id', 42, { id: 'x' }, '00000000-0000-4000-8000-000000000000']) {
      const sent = await send(a, b, 'hello', { replyToId });
      expect(sent.replyToId).toBeNull();
      expect(sent.replyTo).toBeNull();
    }
  });

  it('cuts a long original to one short line', async () => {
    const [a, b] = [await createAuthedUser(), await createAuthedUser()];
    const original = await send(a, b, `first line\n\nsecond   line ${'x'.repeat(300)}`);
    const reply = await send(b, a, 'ok', { replyToId: original.id });
    expect(reply.replyTo?.preview.startsWith('first line second line xxx')).toBe(true);
    expect(reply.replyTo?.preview.length).toBe(140);
    expect(reply.replyTo?.preview.endsWith('…')).toBe(true);
  });

  it('keeps the reply, without its quote, when the original is deleted', async () => {
    const [a, b] = [await createAuthedUser(), await createAuthedUser()];
    const original = await send(a, b, 'gone soon');
    const reply = await send(b, a, 'still here', { replyToId: original.id });
    await db.delete(messages).where(eq(messages.id, original.id));

    const list = await history(a, b);
    expect(list.map(m => m.id)).toEqual([reply.id]);
    expect(list[0].replyToId).toBeNull();
    expect(list[0].replyTo).toBeNull();
  });

  it('carries the quote on the live connection, to the receiver and back to the sender', async () => {
    const [a, b] = [await createAuthedUser(), await createAuthedUser()];
    const original = await send(a, b, 'Doors at 7.');
    const [aConn, bConn] = [await connect(a), await connect(b)];

    bConn.ws.send(JSON.stringify({
      type: 'sendMessage', receiverId: a.id, content: 'On my way', clientId: 'c1', replyToId: original.id,
    }));
    const quote = { id: original.id, senderId: a.id, preview: 'Doors at 7.', kind: 'text' };
    await vi.waitFor(() => {
      expect(aConn.frames.find(f => f.type === 'newMessage')?.message?.replyTo).toEqual(quote);
      expect(bConn.frames.find(f => f.type === 'messageSent')?.message?.replyTo).toEqual(quote);
    });
  });
});
