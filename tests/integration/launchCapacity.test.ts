import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { users, posts } from '@shared/schema';
import { createApp } from '../../server/app';
import { RecentDiscovery } from '../../server/recentDiscovery';
import { DatabaseStorage, storage } from '../../server/storage';
import { cookie, createAuthedUser } from '../helpers/auth';
import { db, resetDb } from '../helpers/testDb';

beforeEach(async () => { await resetDb(); });
afterEach(() => { vi.unstubAllEnvs(); });

it('admits only one concurrent signup, releases a failed reservation and keeps existing sessions usable', async () => {
  vi.stubEnv('SIGNUP_ACTIVE_LIMIT', '1');
  vi.stubEnv('INVITE_GATE_ENABLED', 'false');
  const { app } = await createApp();
  const signup = '/api/users/anonymous';
  const existing = await createAuthedUser();
  await request(app).post(signup).send({ ageAttested: false }).expect(400);
  const responses = await Promise.all(['First', 'Second'].map(username =>
    request(app).post(signup).send({ username, interests: ['Music'], ageAttested: true })));
  expect(responses.map(r => r.status).sort()).toEqual([200, 503]);
  const busy = responses.find(r => r.status === 503)!;
  expect(busy.headers['retry-after']).toBe('60');
  expect(busy.body.code).toBe('SIGNUP_BUSY');
  expect(await db.select({ id: users.id }).from(users)).toHaveLength(2);
  await request(app).get('/').expect(503).expect(/All tables are full/);
  await request(app).get('/index.html').expect(503);
  await request(app).post(signup).set('Cookie', cookie(existing)).expect(503);
  await request(app).get('/api/users/active').set('Cookie', cookie(existing)).expect(200);
  await request(app).get('/api/health').expect(200);
  await request(app).get('/api/admin/capacity').expect(401);
});

const city = { country: 'Bangladesh', city: 'Dhaka' };
const here = { latitude: 23.8, longitude: 90.4 };
const nearby = { latitude: 23.85, longitude: 90.4 };
const far = { latitude: 22, longitude: 91 };

async function person(values: Partial<typeof users.$inferInsert>) {
  const user = await createAuthedUser();
  await db.update(users).set(values).where(eq(users.id, user.id));
  return user;
}

it('ranks the union of GPS and city matches once, with interest filtering, privacy and pagination', async () => {
  const { app } = await createApp();
  const me = await person({ ...city, ...here });
  const both = await person({ ...city, ...nearby });
  const onlyCity = await person({ ...city, ...far });
  const onlyGps = await person({ ...here });
  const hidden = await person({ ...city, ...nearby });
  const ignored = await person({ ...city, ...nearby });
  const away = await person({ ...far }); // 200 km off: listed only because few people are near
  await person({ ...city, ...here, ghostMode: true });
  await person({ ...city, lastActive: new Date(0) });
  await storage.ignoreUser(hidden.id, me.id);
  await storage.ignoreUser(me.id, ignored.id);
  for (const u of [me, both]) await storage.setUserInterests(u.id, ['Music', 'Sports']);
  const list = (suffix: string) => request(app).get('/api/users/active' + suffix).set('Cookie', cookie(me)).expect(200);
  const all = (await list('')).body;
  expect(all.pagination.total).toBe(4);
  expect(all.users.map((u: {id: string}) => u.id).slice(0, 3).sort()).toEqual([both.id, onlyCity.id, onlyGps.id].sort());
  expect(all.users[3]).toMatchObject({ id: away.id, section: 'around' });
  expect(all.users[0]).toMatchObject({ id: both.id, matchPercentage: 100 });
  expect(all.users[0].distance).toBe(10) // the band's upper edge, never 5.56;
  for (const key of ['latitude', 'longitude', 'signupIpHash', 'email']) expect(all.users[0]).not.toHaveProperty(key);
  expect((await list('?interests=Music')).body.pagination.total).toBe(1);
  expect((await list('?page=2&limit=1')).body.users[0].id).toBe(all.users[1].id);
});

it('filters by selected city before applying the page limit', async () => {
  const me = await person({ ...city, ...here });
  for (const [index, data] of [{...city, ...nearby}, far, {...city, ...far}, nearby].entries()) {
    await db.insert(posts).values({ userId: me.id, content: String(index), ...data, createdAt: new Date(index * 1000) });
  }
  const feed = await storage.getLocalPosts(here.latitude, here.longitude, 50, 2, city.country, city.city);
  expect(feed.map(p => p.content)).toEqual(['2', '0']);
});

it('matches live discovery and respects profile changes and ignores while a snapshot is warm', async () => {
  const me = await person({ ...city, ...here });
  const other = await person({ ...nearby });
  await person({ ...far, ...city });
  await person({ latitude: 24.2, longitude: 90.8 }); // box corner outside the circle
  await person({ ...here, ghostMode: true });
  await storage.setUserInterests(other.id, ['Music', 'Music']);
  const viewer = (await storage.getUser(me.id))!;
  const recent = new RecentDiscovery();
  const cached = new DatabaseStorage(recent);
  const sorted = async (source: DatabaseStorage) =>
    (await source.getDiscoveryCandidates(viewer, 50)).sort((a, b) => a.id.localeCompare(b.id));
  const baseline = await sorted(storage);
  expect(baseline).toHaveLength(3);
  expect(await sorted(cached)).toEqual(baseline);
  await cached.ignoreUser(other.id, me.id);
  expect(await cached.getHiddenUserIds(me.id)).toEqual(new Set([other.id]));
  expect(await cached.getHiddenUserIds(other.id)).toEqual(new Set([me.id]));
  await cached.updateUserInterests(other.id, ['Sports']);
  expect((await sorted(cached)).find(row => row.id === other.id)?.interests).toEqual(['Sports']);
  await cached.updateUser(other.id, far);
  expect(await sorted(cached)).toHaveLength(2);
  await cached.updateUser(other.id, nearby);
  expect(await sorted(cached)).toHaveLength(3);
  await cached.setGhostMode(other.id, true);
  expect(await cached.getDiscoveryProfiles([other.id])).toEqual([]);
  expect(await sorted(cached)).toHaveLength(2);
  recent.invalidate();
});

it('finds older sparse GPS and city matches without duplicating the recent page', async () => {
  const author = await person(here);
  // For a two-post page, the recent window covers 16 posts. Both older
  // matches must still be considered, in order, when the window is sparse.
  const rows = [{...here}, {...city, ...far}, ...Array.from({length: 18}, () => far), {...city, ...here}];
  await db.insert(posts).values(rows.map((point, i) => ({
    ...point, userId: author.id, content: String(i), createdAt: new Date(i * 1000),
  })));
  const gps = await storage.getLocalPosts(here.latitude, here.longitude, 50, 2);
  const mixed = await storage.getLocalPosts(here.latitude, here.longitude, 50, 2, city.country, city.city);
  expect(gps.map(p => p.content)).toEqual(['20', '0']);
  expect(mixed.map(p => p.content)).toEqual(['20', '1']);
});

it('keeps the same tie-break order on a full recent GPS page', async () => {
  const author = await person(here);
  const rows = await db.insert(posts).values(Array.from({length: 20}, () => ({
    ...here, userId: author.id, content: 'same timestamp', createdAt: new Date(1000),
  }))).returning({ id: posts.id });
  const page = await storage.getLocalPosts(here.latitude, here.longitude, 50, 2);
  expect(page.map(p => p.id)).toEqual(rows.map(p => p.id).sort().reverse().slice(0, 2));
});

it('applies new and lifted bans immediately on a warm session', async () => {
  const { app } = await createApp();
  const viewer = await createAuthedUser();
  const staff = await createAuthedUser();
  const me = () => request(app).get('/api/users/me').set('Cookie', cookie(viewer));
  await me().expect(200);
  const expiresAt = new Date(Date.now() + 60000);
  await storage.banUser({userId: viewer.id, bannedBy: staff.id, reason: 'test ban', expiresAt});
  const denied = await me().expect(403);
  expect(denied.body).toMatchObject({banned: true, code: 'ACCOUNT_BANNED'});
  expect(denied.text).not.toContain('test ban');
  expect(denied.body).not.toHaveProperty('banReason');
  await storage.unbanUser(viewer.id);
  await me().expect(200);
});

it('finishes signup together and rolls profile changes back on a session collision', async () => {
  const me = await createAuthedUser();
  const expires = new Date(Date.now() + 3600000);
  await expect(storage.finishAnonymousSignup(me.id, 'avatar', ['Music'], me.sessionToken, expires)).rejects.toThrow();
  expect((await storage.getUser(me.id))?.avatarUrl).toBeNull();
  expect(await storage.getUserInterests(me.id)).toEqual([]);
  const token = me.sessionToken + '-new';
  await storage.finishAnonymousSignup(me.id, 'avatar', ['Music', 'Music'], token, expires);
  expect((await storage.getUserBySessionToken(token))?.avatarUrl).toBe('avatar');
  expect(await storage.getUserInterests(me.id)).toEqual(['Music']);
  expect((await storage.getAnonymousSession(token))?.expiresAt).toEqual(expires);
});

it('generates distinct production script nonces when reusing the header middleware', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DISABLE_HTTPS_REDIRECT', 'true');
  const { app, server } = await createApp();
  try {
    const nonce = async () => {
      const res = await request(app).get('/api/health').expect(200);
      const script = res.headers['content-security-policy'].split(';').find((x: string) => x.trim().startsWith('script-src '));
      expect(script).not.toContain("'unsafe-inline'");
      expect(script).toMatch(/'nonce-[A-Za-z0-9+/]{22}=='/);
      return script;
    };
    expect(await nonce()).not.toEqual(await nonce());
  } finally {
    server.close();
  }
});
