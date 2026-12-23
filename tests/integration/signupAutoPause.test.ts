import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../../server/app';
import type { Admission } from '../../server/admission';
import { cookie, createAuthedUser } from '../helpers/auth';
import { resetDb } from '../helpers/testDb';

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
