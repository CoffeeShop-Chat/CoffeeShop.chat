import {sessionFromCookie} from "../helpers/auth";
import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../server/app';
import { storage } from '../../server/storage';
import { resetDb } from '../helpers/testDb';
import { cookie, createAuthedUser } from '../helpers/auth';
import { seedAdminSession } from '../helpers/admin';

const path = '/api/admin/city-capacity';
const city = { country: 'Bangladesh', city: 'Dhaka' };
const second = { country: 'Bangladesh', city: 'Chattogram' };
const gps = { latitude: 23.8, longitude: 90.4 };
const endpoint = '/api/users/anonymous';
beforeEach(resetDb);
// Other suites may load persisted city limits at app startup, before their
// first beforeEach reset. Do not leave Dhaka paused for the next suite.
afterAll(resetDb);

async function setup() {
  const { app } = await createApp();
  const { admin, adminCookie } = await seedAdminSession();
  const csrf = await storage.generateCsrfToken(admin.userId);
  const save = (values: object) => request(app).put(path).set('Cookie', adminCookie).set('X-CSRF-Token', csrf).send(values);
  const stats = () => request(app).get(path).set('Cookie', adminCookie).expect(200);
  return { app, save, stats, adminCookie };
}

it('requires admin, CSRF, valid country and integer limits and persists a paused city', async () => {
  const { app, save, adminCookie } = await setup();
  await request(app).get(path).expect(401);
  await request(app).put(path).set('Cookie', adminCookie).send(city).expect(403);
  for (const limit of [-1, 1.2, '1']) await save({...city, limit}).expect(400);
  await save({...city, country: 'Australia', limit: 1}).expect(400);
  await save({...city, limit: 0}).expect(200);
  const next = await createApp();
  const r = await request(next.app).post(endpoint).send({...city, ...gps, ageAttested: true}).expect(429);
  expect(r.body.code).toBe('CITY_FULL');
  expect(r.headers['retry-after']).toBe('60');
  await request(next.app).post(endpoint).send({...gps, ageAttested: true}).expect(200);
  await request(next.app).post(endpoint).send({ageAttested: true}).expect(200);
  await request(next.app).post(endpoint).send({...second, ageAttested: true}).expect(200);
});

it('reserves the last place once and protects the previous city on a failed switch', async () => {
  const { app, save, stats } = await setup();
  await save({...city, limit: 1}).expect(200);
  await save({...second, limit: 0}).expect(200);
  const r = await Promise.all(['DemoOne','DemoTwo'].map(username =>
    request(app).post(endpoint).send({ ...city, username, ageAttested: true })));
  expect(r.map(v => v.status).sort()).toEqual([200, 429]);
  const winner = r.find(v => v.status === 200)!;
  const auth = 'sessionToken=' + sessionFromCookie(winner);
  const csrf = await storage.generateCsrfToken(winner.body.user.id, sessionFromCookie(winner));
  const patch = (values: object) => request(app).patch('/api/users/me').set('Cookie', auth).set('X-CSRF-Token', csrf).send(values);
  await patch(city).expect(200);
  await patch(second).expect(429);
  await patch({...city, country: 'invalid'}).expect(400);
  await request(app).get('/api/users/active').set('Cookie', auth).expect(200);
  const current = (await stats()).body.find((v: any) => v.city === city.city);
  expect(current).toEqual({...city, active: 1, pending: 0, refused: 1, limit: 1});
  await request(app).post('/api/users/location').set('Cookie', auth).set('X-CSRF-Token', csrf).send(gps).expect(200);
  expect((await stats()).body.find((v: any) => v.city === city.city).active).toBe(0);
  await patch(city).expect(200);
  await patch({ latitude: null, longitude: null, city: null, country: null }).expect(200);
  await request(app).post(endpoint).send({...city, ageAttested: true}).expect(200);
});

it('keeps login and conversations available when returning to a full city', async () => {
  const { app, save } = await setup();
  const user = await createAuthedUser(city);
  await save({...city, limit: 0}).expect(200);
  for (const url of ['/api/users/me','/api/conversations']) await request(app).get(url).set('Cookie',cookie(user)).expect(200);
  for (const url of ['/api/posts/local','/api/users/active','/api/matches']) await request(app).get(url).set('Cookie',cookie(user)).expect(429);
  await save({...city, limit: null}).expect(200);
  await request(app).get('/api/users/active').set('Cookie',cookie(user)).expect(200);
});

it('holds a large immediate GPS jump across both update routes and still offers manual choices', async () => {
  const { app, save } = await setup();
  await save({...city, limit: 0}).expect(200);
  const first = await request(app).post(endpoint).send({...gps,ageAttested:true}).expect(200);
  const auth = 'sessionToken=' + sessionFromCookie(first);
  const csrf = await storage.generateCsrfToken(first.body.user.id, sessionFromCookie(first));
  const patch = (values: object) => request(app).patch('/api/users/me').set('Cookie',auth).set('X-CSRF-Token',csrf).send(values);
  const far = {latitude: 48.85, longitude: 2.35};
  const denied = await patch(far).expect(429);
  expect(denied.body.code).toBe('LOCATION_RETRY');
  expect(Number(denied.headers['retry-after'])).toBeGreaterThan(0);
  await request(app).post('/api/users/location').set('Cookie',auth).set('X-CSRF-Token',csrf).send(far).expect(429);
  expect((await storage.getUser(first.body.user.id))?.latitude).toBeCloseTo(gps.latitude,1);
  // Even repeated retries must leave the manual fallback available.
  for (let i = 0; i < 10; i++) expect((await patch(far).expect(429)).body.code).toBe('LOCATION_RETRY');
  expect((await patch(city).expect(429)).body.code).toBe('CITY_FULL');
  await patch(second).expect(200);
  await patch({city:null, country:null, latitude:null, longitude:null}).expect(200);
  await patch(far).expect(200);
  await request(app).post(endpoint).send({latitude:20, ageAttested:true}).expect(400);
});
