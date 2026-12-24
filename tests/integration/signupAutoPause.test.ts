import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { userReports } from '@shared/schema';
import { createApp } from '../../server/app';
import type { Admission } from '../../server/admission';
import { checkReviewHold, reviewLoad } from '../../server/reviewHold';
import { storage } from '../../server/storage';
import { cookie, createAuthedUser } from '../helpers/auth';
import { db, resetDb } from '../helpers/testDb';

beforeEach(async () => { await resetDb(); });
afterEach(() => { vi.unstubAllEnvs(); });

const signup = '/api/users/anonymous';
const person = (username: string) => ({ username, interests: ['Music'], ageAttested: true });

it('closes sign-up and the landing page while a hold is on, with no active-account limit set', async () => {
  vi.stubEnv('SIGNUP_ACTIVE_LIMIT', '');
  vi.stubEnv('INVITE_GATE_ENABLED', 'false');
  const { app } = await createApp();
  const gate = app.locals.admission as Admission;
  const existing = await createAuthedUser();

  gate.hold('slow');
  const refused = await request(app).post(signup).send(person('HeldOut')).expect(503);
  expect(refused.body.code).toBe('SIGNUP_BUSY');
  expect(refused.headers['retry-after']).toBe('60');
  await request(app).get('/').expect(503).expect(/All tables are full/);
  await request(app).get('/api/users/active').set('Cookie', cookie(existing)).expect(200);
  await request(app).get('/api/health').expect(200);

  gate.release('slow');
  await request(app).post(signup).send(person('LetIn')).expect(200);
  const landing = await request(app).get('/');
  expect(landing.status).not.toBe(503);
});

it('pauses sign-up while an urgent report is overdue and reopens once it is reviewed', async () => {
  vi.stubEnv('SIGNUP_ACTIVE_LIMIT', '');
  vi.stubEnv('INVITE_GATE_ENABLED', 'false');
  const { app } = await createApp();
  const gate = app.locals.admission as Admission;
  const notify = vi.fn();
  const reporter = await createAuthedUser();
  const target = await createAuthedUser();
  await storage.reportUserDetailed(reporter.id, target.id, ['Doxxing'], 'private text');

  // A fresh urgent report is not a reason to pause.
  expect(await reviewLoad()).toEqual({ pending: 1, overdueUrgent: 0 });
  await checkReviewHold(gate, notify, 50);
  expect(gate.snapshot().holds).toEqual([]);

  // The backlog rule alone, and its off switch.
  await checkReviewHold(gate, notify, 0);
  expect(gate.snapshot().holds).toEqual([]);

  // 25 hours later nobody has reviewed it.
  await db.update(userReports).set({ reportTimestamp: new Date(Date.now() - 25 * 3600_000) });
  expect(await reviewLoad()).toEqual({ pending: 1, overdueUrgent: 1 });
  await checkReviewHold(gate, notify, 50);
  await checkReviewHold(gate, notify, 50);
  expect(gate.snapshot().holds).toEqual(['review']);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0].slice(0, 2)).toEqual(['review', 'held']);
  expect(notify.mock.calls[0][2]).not.toContain('private text');

  const refused = await request(app).post(signup).send(person('TooSoon')).expect(503);
  expect(refused.body.code).toBe('SIGNUP_BUSY');
  await request(app).get('/').expect(503).expect(/All tables are full/);
  await request(app).get('/api/users/active').set('Cookie', cookie(reporter)).expect(200);

  // A failed check keeps the pause.
  await checkReviewHold(gate, notify, 50, async () => { throw new Error('database away'); });
  expect(gate.snapshot().holds).toEqual(['review']);

  // Reviewed: the next check reopens.
  await db.update(userReports).set({ status: 'reviewed' });
  await checkReviewHold(gate, notify, 50);
  expect(gate.snapshot().holds).toEqual([]);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.calls[1].slice(0, 2)).toEqual(['review', 'released']);
  await request(app).post(signup).send(person('Welcome')).expect(200);
});

it('pauses on a backlog and still holds when the notifier throws', async () => {
  const { app } = await createApp();
  const gate = app.locals.admission as Admission;
  const reporter = await createAuthedUser();
  const first = await createAuthedUser();
  const second = await createAuthedUser();
  await storage.reportUserDetailed(reporter.id, first.id, ['Spam'], null);
  await storage.reportUserDetailed(reporter.id, second.id, ['Spam'], null);
  expect(await reviewLoad()).toEqual({ pending: 2, overdueUrgent: 0 });
  await checkReviewHold(gate, () => { throw new Error('mail down'); }, 1);
  expect(gate.snapshot().holds).toEqual(['review']);
  await checkReviewHold(gate, () => {}, 2);
  expect(gate.snapshot().holds).toEqual([]);
});

it('tells anyone whether sign-up is full, and nothing else', async () => {
  vi.stubEnv('SIGNUP_ACTIVE_LIMIT', '');
  const { app } = await createApp();
  const gate = app.locals.admission as Admission;
  const open = await request(app).get('/api/signup/status').expect(200);
  expect(open.body).toEqual({ full: false });
  expect(open.headers['cache-control']).toBe('no-store');
  gate.hold('slow');
  expect((await request(app).get('/api/signup/status').expect(200)).body).toEqual({ full: true });
  gate.release('slow');
  expect((await request(app).get('/api/signup/status').expect(200)).body).toEqual({ full: false });
});

it('keeps answering the status poll well past the general API budget of one address', async () => {
  const { app } = await createApp();
  const statuses = new Set<number>();
  // The general budget is 400 per 15 minutes per address; a few sign-up
  // screens behind one carrier address pass that within minutes.
  for (let batch = 0; batch < 9; batch++) {
    const replies = await Promise.all(Array.from({ length: 50 }, () => request(app).get('/api/signup/status')));
    replies.forEach((r) => statuses.add(r.status));
  }
  expect([...statuses]).toEqual([200]);
});
