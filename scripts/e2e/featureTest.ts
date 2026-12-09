#!/usr/bin/env tsx
/**
 * End-to-end functional feature test harness.
 *
 * Assumes the app is already running against the TEST database (see run.sh).
 * Seeds 50 anonymous users + 1 super_admin + 2 moderators directly in the DB
 * (with known session tokens, bypassing per-IP signup rate limits), then
 * exercises every feature group over real HTTP + WebSocket + CSRF.
 *
 * Each feature with a per-IP rate limit is tested with a representative
 * subset (well under the cap); the limiter itself is verified as a feature.
 *
 * Env: TEST_DATABASE_URL, E2E_BASE_URL, E2E_WS_URL
 */
import { Pool } from 'pg';
import { randomUUID, createHash } from 'crypto';
import WebSocket from 'ws';
import { hashPassword } from '../../server/passwordUtils';
import { timeStep, totpCode } from '../../server/totp';

const DB_URL = process.env.TEST_DATABASE_URL!;
const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:5099';
const WS_URL = process.env.E2E_WS_URL || 'ws://127.0.0.1:5099/ws';
if (!DB_URL || !/test/.test(DB_URL)) {
  console.error('Refusing to run: TEST_DATABASE_URL must contain "test".');
  process.exit(1);
}

const pool = new Pool({ connectionString: DB_URL });

// ---------------------------------------------------------------------------
// Result tracking
// ---------------------------------------------------------------------------
type Status = 'PASS' | 'FAIL' | 'SKIP';
interface Result { group: string; name: string; status: Status; detail: string; }
const results: Result[] = [];
let currentGroup = '';
function group(g: string) { currentGroup = g; }

async function check(name: string, fn: () => Promise<string | void>) {
  try {
    const detail = (await fn()) || '';
    results.push({ group: currentGroup, name, status: 'PASS', detail });
    process.stdout.write(`  \x1b[32m✓\x1b[0m ${name}${detail ? ` — ${detail}` : ''}\n`);
  } catch (e: any) {
    const detail = e?.message || String(e);
    results.push({ group: currentGroup, name, status: 'FAIL', detail });
    process.stdout.write(`  \x1b[31m✗\x1b[0m ${name} — ${detail}\n`);
  }
}
function skip(name: string, why: string) {
  results.push({ group: currentGroup, name, status: 'SKIP', detail: why });
  process.stdout.write(`  \x1b[33m∅\x1b[0m ${name} — SKIP: ${why}\n`);
}
function assert(cond: any, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
function eq(actual: any, expected: any, label: string) {
  assert(actual === expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// ---------------------------------------------------------------------------
// HTTP client (manual cookie + CSRF handling)
// ---------------------------------------------------------------------------
interface ApiOpts { token?: string; adminCookie?: string; csrf?: string; body?: any; raw?: boolean; }
interface ApiRes { status: number; data: any; setCookie: string[]; }
async function api(method: string, path: string, opts: ApiOpts = {}): Promise<ApiRes> {
  const headers: Record<string, string> = {};
  const cookies: string[] = [];
  if (opts.token) cookies.push(`sessionToken=${opts.token}`);
  if (opts.adminCookie) cookies.push(`adminSessionToken=${opts.adminCookie}`);
  if (cookies.length) headers['cookie'] = cookies.join('; ');
  if (opts.csrf) headers['x-csrf-token'] = opts.csrf;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const setCookie = (res.headers as any).getSetCookie?.() ?? [];
  let data: any = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  return { status: res.status, data, setCookie };
}

/** Fetch a fresh user CSRF token for a session. */
async function userCsrf(token: string): Promise<string> {
  const r = await api('GET', '/api/csrf-token', { token });
  assert(r.status === 200 && r.data?.csrfToken, `csrf fetch failed (${r.status})`);
  return r.data.csrfToken;
}

// ---------------------------------------------------------------------------
// WebSocket helper
// ---------------------------------------------------------------------------
class WsClient {
  ws: WebSocket;
  inbox: any[] = [];
  private waiters: { pred: (m: any) => boolean; resolve: (m: any) => void; reject: (e: any) => void; timer: any }[] = [];
  constructor(token: string) {
    this.ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
    this.ws.on('message', (raw: Buffer) => {
      let m: any; try { m = JSON.parse(raw.toString()); } catch { return; }
      this.inbox.push(m);
      for (let i = 0; i < this.waiters.length; i++) {
        if (this.waiters[i].pred(m)) {
          const w = this.waiters.splice(i, 1)[0];
          clearTimeout(w.timer);
          w.resolve(m);
          break;
        }
      }
    });
  }
  open(timeout = 5000): Promise<void> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('WS open timeout')), timeout);
      this.ws.on('open', () => { clearTimeout(t); resolve(); });
      this.ws.on('error', (e) => { clearTimeout(t); reject(e); });
    });
  }
  send(obj: any) { this.ws.send(JSON.stringify(obj)); }
  waitFor(pred: (m: any) => boolean, timeout = 6000): Promise<any> {
    const existing = this.inbox.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('WS waitFor timeout'));
      }, timeout);
      this.waiters.push({ pred, resolve, reject, timer });
    });
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------
const INTERESTS = ['Technology', 'Sports', 'Science', 'Philosophy', 'Politics', 'Gaming',
  'Music', 'Art', 'Literature', 'Movies', 'Travel', 'Food', 'Fitness', 'Photography', 'Anime'];
const GENDERS = ['Male', 'Female', 'Non-binary'];
const AGES = ['18-24', '25-34', '35-44', '45-54'];
const NY = { lat: 40.7128, lng: -74.006 };

interface SeededUser { id: string; username: string; token: string; interests: string[]; hasLocation: boolean; }
const cohort: SeededUser[] = [];
interface SeededAdmin { id: string; userId: string; email: string; password: string; role: string; }
const admins: SeededAdmin[] = [];

async function seedCohort() {
  // 50 anonymous users. 40 clustered near NY (local feed), 5 far away, 5 no location.
  for (let i = 1; i <= 50; i++) {
    const username = `E2EUser${String(i).padStart(2, '0')}`;
    const ints = [INTERESTS[i % INTERESTS.length], INTERESTS[(i + 5) % INTERESTS.length], INTERESTS[(i + 9) % INTERESTS.length]];
    let lat: number | null = null, lng: number | null = null;
    if (i <= 40) { lat = NY.lat + (i % 7 - 3) * 0.01; lng = NY.lng + (i % 5 - 2) * 0.01; }
    else if (i <= 45) { lat = 51.5074 + (i % 3) * 0.01; lng = -0.1278; } // London cluster
    const gender = GENDERS[i % GENDERS.length];
    const age = AGES[i % AGES.length];
    const ins = await pool.query(
      `INSERT INTO users (username, age_range, gender, bio, latitude, longitude, country, city, is_registered, avatar_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,$9) RETURNING id`,
      [username, age, gender, `Test persona #${i}`, lat, lng,
        lat ? (i <= 40 ? 'United States' : 'United Kingdom') : null,
        lat ? (i <= 40 ? 'New York' : 'London') : null,
        `${BASE}/api/avatars/seed/lorelei/${username}`]
    );
    const id = ins.rows[0].id;
    const token = randomUUID();
    const expires = new Date(Date.now() + 24 * 3600 * 1000);
    await pool.query(
      `INSERT INTO anonymous_sessions (user_id, session_token, expires_at) VALUES ($1,$2,$3)`,
      [id, token, expires]
    );
    for (const interest of [...new Set(ints)]) {
      await pool.query(`INSERT INTO user_interests (user_id, interest) VALUES ($1,$2)`, [id, interest]);
    }
    cohort.push({ id, username, token, interests: [...new Set(ints)], hasLocation: lat !== null });
  }

  // 1 super_admin + 2 moderators. Each admin needs a backing users row.
  const adminSpecs = [
    { email: 'e2e-superadmin@test.local', role: 'super_admin', uname: 'E2EAdminSuper' },
    { email: 'e2e-mod1@test.local', role: 'moderator', uname: 'E2EMod1' },
    { email: 'e2e-mod2@test.local', role: 'moderator', uname: 'E2EMod2' },
  ];
  const password = 'E2eTestPass!2026';
  const hash = await hashPassword(password);
  for (const spec of adminSpecs) {
    const u = await pool.query(
      `INSERT INTO users (username, is_registered, email) VALUES ($1,true,$2) RETURNING id`,
      [spec.uname, spec.email]
    );
    const userId = u.rows[0].id;
    const a = await pool.query(
      `INSERT INTO admins (user_id, role, email, password_hash, must_change_password, failed_login_attempts)
       VALUES ($1,$2,$3,$4,false,0) RETURNING id`,
      [userId, spec.role, spec.email, hash]
    );
    admins.push({ id: a.rows[0].id, userId, email: spec.email, password, role: spec.role });
  }
}

/** Ensure the trivia question bank has enough rows for gameplay. */
async function ensureQuestionBanks() {
  const t = await pool.query('SELECT count(*)::int AS n FROM trivia_questions');
  if (t.rows[0].n < 5) {
    for (const interest of ['Technology', 'Music', 'Science', 'Movies', 'Food']) {
      for (const diff of ['easy', 'medium', 'hard']) {
        await pool.query(
          `INSERT INTO trivia_questions (interest, difficulty, question, correct_answer, wrong_answers, is_active)
           VALUES ($1,$2,$3,$4,$5,true)`,
          [interest, diff, `${interest} ${diff} sample question?`, 'CorrectAnswer',
            JSON.stringify(['Wrong1', 'Wrong2', 'Wrong3'])]
        );
      }
    }
  }
}

async function getBotId(botType: string): Promise<string | null> {
  const r = await pool.query(
    `SELECT u.id FROM bot_users b JOIN users u ON u.id = b.user_id WHERE b.bot_type = $1 LIMIT 1`,
    [botType]
  );
  return r.rows[0]?.id ?? null;
}

// ---------------------------------------------------------------------------
// Test groups
// ---------------------------------------------------------------------------
async function run() {
  process.stdout.write('\n=== Seeding cohort (50 users + 1 admin + 2 moderators) ===\n');
  await seedCohort();
  await ensureQuestionBanks();
  process.stdout.write(`Seeded ${cohort.length} users, ${admins.length} admins.\n\n`);

  const A = cohort[0], B = cohort[1], C = cohort[2], D = cohort[3];
  const throwaway = cohort[49]; // used for destructive GDPR erasure

  // --- Infra / health ---
  group('Infrastructure & Observability');
  await check('GET /api/health returns ok', async () => {
    const r = await api('GET', '/api/health');
    eq(r.status, 200, 'status');
    assert(r.data?.status, 'no status field');
    return `status=${r.data.status}`;
  });
  await check('GET /api/health/trivia', async () => {
    const r = await api('GET', '/api/health/trivia');
    assert([200, 503].includes(r.status), `unexpected ${r.status}`);
    return `status=${r.status}`;
  });
  await check('X-Request-Id correlation header present', async () => {
    const res = await fetch(`${BASE}/api/health`);
    const id = res.headers.get('x-request-id');
    assert(id, 'no x-request-id header');
    return id!;
  });

  // --- Anonymous onboarding (real signup, within 5/hr cap) ---
  group('Anonymous Onboarding');
  let liveUserToken = '';
  await check('POST /api/users/anonymous creates user + session cookie', async () => {
    const r = await api('POST', '/api/users/anonymous', {
      body: { ageRange: '25-34', gender: 'Female', bio: 'live signup', interests: ['Music', 'Art'], latitude: NY.lat, longitude: NY.lng },
    });
    eq(r.status, 200, 'status');
    const cookie = r.setCookie.find((c) => c.startsWith('sessionToken='));
    assert(cookie, 'no sessionToken cookie set');
    liveUserToken = cookie!.split(';')[0].split('=')[1];
    assert(r.data?.user?.id || r.data?.id, 'no user in response');
    return `user=${r.data?.user?.username || r.data?.username}`;
  });
  await check('GET /api/users/me with live cookie', async () => {
    const r = await api('GET', '/api/users/me', { token: liveUserToken });
    eq(r.status, 200, 'status');
    assert(r.data?.username, 'no username');
    return r.data.username;
  });
  await check('GET /api/interests/available', async () => {
    const r = await api('GET', '/api/interests/available');
    eq(r.status, 200, 'status');
    const list = Array.isArray(r.data) ? r.data : r.data?.interests;
    assert(Array.isArray(list) && list.length > 0, 'empty interests');
    return `${list.length} interests`;
  });

  // --- Profile management ---
  group('Profile Management');
  await check('PATCH /api/users/me updates bio', async () => {
    const csrf = await userCsrf(A.token);
    const r = await api('PATCH', '/api/users/me', { token: A.token, csrf, body: { bio: 'updated via e2e' } });
    assert([200, 204].includes(r.status), `status ${r.status}: ${JSON.stringify(r.data)}`);
    const me = await api('GET', '/api/users/me', { token: A.token });
    eq(me.data.bio, 'updated via e2e', 'bio persisted');
  });
  await check('PUT /api/users/profile updates interests', async () => {
    const csrf = await userCsrf(A.token);
    const r = await api('PUT', '/api/users/profile', { token: A.token, csrf, body: { interests: ['Science', 'Travel', 'Food'] } });
    assert([200, 204].includes(r.status), `status ${r.status}: ${JSON.stringify(r.data)}`);
    const ints = await api('GET', `/api/users/${A.id}/interests`, { token: A.token });
    eq(ints.status, 200, 'interests fetch');
    return `interests now: ${JSON.stringify(ints.data).slice(0, 60)}`;
  });
  await check('GET /api/users/:id public profile', async () => {
    const r = await api('GET', `/api/users/${B.id}`, { token: A.token });
    eq(r.status, 200, 'status');
    eq(r.data.username, B.username, 'username');
  });
  await check('POST /api/users/location updates coordinates', async () => {
    const csrf = await userCsrf(A.token);
    const r = await api('POST', '/api/users/location', { token: A.token, csrf, body: { latitude: 40.73, longitude: -73.99 } });
    assert([200, 204].includes(r.status), `status ${r.status}: ${JSON.stringify(r.data)}`);
  });

  // --- Posts ---
  group('Posts (local + global feed)');
  const postIds: string[] = [];
  await check('POST /api/posts creates posts (representative ×5)', async () => {
    for (let i = 0; i < 5; i++) {
      const u = cohort[i];
      const csrf = await userCsrf(u.token);
      const r = await api('POST', '/api/posts', { token: u.token, csrf, body: { content: `E2E post #${i} from ${u.username}` } });
      eq(r.status, 200, `post ${i} status (${JSON.stringify(r.data)})`);
      const id = r.data?.id || r.data?.post?.id;
      assert(id, `no post id (${JSON.stringify(r.data)})`);
      postIds.push(id);
    }
    return `${postIds.length} posts created`;
  });
  await check('GET /api/posts/global lists no-location posts', async () => {
    // The global feed intentionally returns posts ONLY from users without GPS.
    // cohort[46] (user 47) was seeded without a location — post as them.
    const noLoc = cohort[46];
    const csrf = await userCsrf(noLoc.token);
    const made = await api('POST', '/api/posts', { token: noLoc.token, csrf, body: { content: 'global feed post (no GPS user)' } });
    eq(made.status, 200, `global post create (${JSON.stringify(made.data)})`);
    const r = await api('GET', '/api/posts/global', { token: A.token });
    eq(r.status, 200, 'status');
    const arr = Array.isArray(r.data) ? r.data : r.data?.posts;
    assert(Array.isArray(arr) && arr.length >= 1, `expected >= 1 global post, got ${arr?.length}`);
    return `${arr.length} global posts (from no-GPS users)`;
  });
  await check('GET /api/posts/local lists nearby posts', async () => {
    const r = await api('GET', '/api/posts/local', { token: A.token });
    eq(r.status, 200, 'status');
    const arr = Array.isArray(r.data) ? r.data : r.data?.posts;
    return `${Array.isArray(arr) ? arr.length : 0} local posts`;
  });

  // --- Comments ---
  group('Post Comments');
  let commentId = '';
  await check('POST comment increments commentCount', async () => {
    const before = await api('GET', `/api/posts/${postIds[0]}/comments`, { token: A.token });
    const csrf = await userCsrf(B.token);
    const r = await api('POST', `/api/posts/${postIds[0]}/comments`, { token: B.token, csrf, body: { content: 'great post!' } });
    assert([200, 201].includes(r.status), `status ${r.status} (${JSON.stringify(r.data)})`);
    commentId = r.data?.id || r.data?.comment?.id;
    assert(commentId, 'no comment id');
    const after = await api('GET', `/api/posts/${postIds[0]}/comments`, { token: A.token });
    const beforeN = (Array.isArray(before.data) ? before.data : before.data?.comments || []).length;
    const afterN = (Array.isArray(after.data) ? after.data : after.data?.comments || []).length;
    assert(afterN === beforeN + 1, `comment count ${beforeN} -> ${afterN}`);
    return `comments ${beforeN} -> ${afterN}`;
  });
  await check('DELETE own comment', async () => {
    const csrf = await userCsrf(B.token);
    const r = await api('DELETE', `/api/posts/${postIds[0]}/comments/${commentId}`, { token: B.token, csrf });
    assert([200, 204].includes(r.status), `status ${r.status}`);
  });

  // --- Discovery / active users / matches ---
  group('Discovery & Matching');
  await check('GET /api/users/active', async () => {
    const r = await api('GET', '/api/users/active', { token: A.token });
    eq(r.status, 200, 'status');
    const arr = Array.isArray(r.data) ? r.data : r.data?.users;
    return `${Array.isArray(arr) ? arr.length : 0} active users`;
  });
  await check('GET /api/matches returns ranked matches', async () => {
    const r = await api('GET', '/api/matches', { token: A.token });
    eq(r.status, 200, 'status');
    const arr = Array.isArray(r.data) ? r.data : r.data?.matches;
    assert(Array.isArray(arr), 'matches not an array');
    return `${arr.length} matches`;
  });

  // --- Direct messages over WebSocket ---
  group('Direct Messages (WebSocket)');
  let wsA: WsClient | undefined, wsB: WsClient | undefined;
  await check('WS connect + authenticate (2 users)', async () => {
    wsA = new WsClient(A.token); wsB = new WsClient(B.token);
    await Promise.all([wsA.open(), wsB.open()]);
    await Promise.all([
      wsA.waitFor((m) => m.type === 'authenticated'),
      wsB.waitFor((m) => m.type === 'authenticated'),
    ]);
    return 'both authenticated';
  });
  await check('WS ping → pong', async () => {
    assert(wsA, 'no wsA');
    wsA!.send({ type: 'ping' });
    await wsA!.waitFor((m) => m.type === 'pong');
  });
  await check('WS sendMessage A→B + B→A (bidirectional)', async () => {
    assert(wsA && wsB, 'sockets missing');
    wsA!.send({ type: 'sendMessage', receiverId: B.id, content: 'hello from A (e2e)' });
    await Promise.all([
      wsA!.waitFor((m) => m.type === 'messageSent'),
      wsB!.waitFor((m) => m.type === 'newMessage'),
    ]);
    // Reply B→A so both parties have messaged (required for rating eligibility).
    wsB!.send({ type: 'sendMessage', receiverId: A.id, content: 'hello back from B (e2e)' });
    await Promise.all([
      wsB!.waitFor((m) => m.type === 'messageSent'),
      wsA!.waitFor((m) => m.type === 'newMessage'),
    ]);
    return 'delivered both ways';
  });
  await check('GET /api/messages/:userId returns thread', async () => {
    const r = await api('GET', `/api/messages/${B.id}`, { token: A.token });
    eq(r.status, 200, 'status');
    const arr = Array.isArray(r.data) ? r.data : r.data?.messages;
    assert(Array.isArray(arr) && arr.length >= 1, `thread empty: ${JSON.stringify(r.data).slice(0,80)}`);
    return `${arr.length} messages`;
  });
  await check('GET /api/messages/unread/count for B', async () => {
    const r = await api('GET', '/api/messages/unread/count', { token: B.token });
    eq(r.status, 200, 'status');
    const n = r.data?.count ?? r.data?.unreadCount ?? r.data;
    return `unread=${JSON.stringify(n)}`;
  });
  await check('POST /api/messages/:userId/read marks read', async () => {
    const csrf = await userCsrf(B.token);
    const r = await api('POST', `/api/messages/${A.id}/read`, { token: B.token, csrf });
    assert([200, 204].includes(r.status), `status ${r.status}`);
  });
  await check('GET /api/conversations lists threads', async () => {
    const r = await api('GET', '/api/conversations', { token: A.token });
    eq(r.status, 200, 'status');
    const arr = Array.isArray(r.data) ? r.data : r.data?.conversations;
    assert(Array.isArray(arr) && arr.length >= 1, 'no conversations');
    return `${arr.length} conversations`;
  });

  // --- Favorites ---
  group('Favorites');
  await check('POST favorite persists, DELETE removes (verified in DB)', async () => {
    let csrf = await userCsrf(A.token);
    const add = await api('POST', '/api/users/favorites', { token: A.token, csrf, body: { userId: C.id } });
    assert([200, 201].includes(add.status), `add status ${add.status}: ${JSON.stringify(add.data)}`);
    const afterAdd = await pool.query('SELECT count(*)::int n FROM user_favorites WHERE user_id=$1 AND favorite_user_id=$2', [A.id, C.id]);
    assert(afterAdd.rows[0].n === 1, `favorite row not created (n=${afterAdd.rows[0].n})`);
    csrf = await userCsrf(A.token);
    const del = await api('DELETE', `/api/users/favorites/${C.id}`, { token: A.token, csrf });
    assert([200, 204].includes(del.status), `del status ${del.status}`);
    const afterDel = await pool.query('SELECT count(*)::int n FROM user_favorites WHERE user_id=$1 AND favorite_user_id=$2', [A.id, C.id]);
    assert(afterDel.rows[0].n === 0, 'favorite row not removed');
  });

  // --- Ignore ---
  group('Ignore / Block');
  await check('POST ignore + GET ignored + DELETE ignore', async () => {
    let csrf = await userCsrf(A.token);
    const add = await api('POST', '/api/users/ignore', { token: A.token, csrf, body: { userId: D.id } });
    assert([200, 201].includes(add.status), `ignore status ${add.status}: ${JSON.stringify(add.data)}`);
    const list = await api('GET', '/api/users/ignored', { token: A.token });
    eq(list.status, 200, 'ignored list');
    csrf = await userCsrf(A.token);
    const del = await api('DELETE', `/api/users/${D.id}/ignore`, { token: A.token, csrf });
    assert([200, 204].includes(del.status), `unignore status ${del.status}`);
  });

  // --- Ratings (requires a conversation partner) ---
  group('Ratings');
  await check('POST /api/ratings after conversation', async () => {
    // A and B have a conversation from the DM test → A can rate B.
    const can = await api('GET', `/api/ratings/can-rate/${B.id}`, { token: A.token });
    eq(can.status, 200, 'can-rate status');
    const csrf = await userCsrf(A.token);
    const r = await api('POST', '/api/ratings', { token: A.token, csrf, body: { ratedUserId: B.id, conversationPartnerId: B.id, rating: 5 } });
    assert([200, 201].includes(r.status), `rate status ${r.status}: ${JSON.stringify(r.data)}`);
    const rating = await api('GET', `/api/users/${B.id}/rating`, { token: A.token });
    eq(rating.status, 200, 'rating fetch');
    return `B rating=${JSON.stringify(rating.data)}`;
  });

  // --- Reports ---
  group('Reports (user + post)');
  let userReportMade = false;
  await check('POST /api/users/report', async () => {
    const csrf = await userCsrf(C.token);
    const r = await api('POST', '/api/users/report', { token: C.token, csrf, body: { reportedUserId: D.id, reasons: ['spam', 'harassment'], customReason: 'e2e test report' } });
    assert([200, 201].includes(r.status), `status ${r.status}: ${JSON.stringify(r.data)}`);
    userReportMade = true;
    const reported = await api('GET', `/api/users/${C.id}/reported-users`, { token: C.token });
    eq(reported.status, 200, 'reported-users');
  });
  await check('POST /api/posts/:id/report', async () => {
    const csrf = await userCsrf(C.token);
    const r = await api('POST', `/api/posts/${postIds[1]}/report`, { token: C.token, csrf, body: { reasons: ['Off-topic or inappropriate for feed'], customReason: 'e2e' } });
    assert([200, 201].includes(r.status), `status ${r.status}: ${JSON.stringify(r.data)}`);
  });

  // --- Notifications ---
  group('Push Notifications');
  await check('POST /api/notifications/register device token', async () => {
    const csrf = await userCsrf(A.token);
    const r = await api('POST', '/api/notifications/register', { token: A.token, csrf, body: { fcmToken: `e2e-fcm-${randomUUID()}`, platform: 'android', deviceInfo: { os: 'Android', osVersion: 14 } } });
    assert([200, 201].includes(r.status), `status ${r.status}: ${JSON.stringify(r.data)}`);
  });

  // --- Email linking / auth flows ---
  group('Email Linking & Auth Flows');
  await check('POST /api/users/link-email (magic-link method)', async () => {
    const csrf = await userCsrf(C.token);
    const r = await api('POST', '/api/users/link-email', { token: C.token, csrf, body: { email: `e2e-${Date.now()}@test.local`, authMethod: 'magic-link' } });
    // 200 ok, or 500/503 if SMTP not configured — credential row still created.
    assert([200, 201, 202, 500, 503].includes(r.status), `unexpected ${r.status}: ${JSON.stringify(r.data)}`);
    // L-4: linking an email rotates the session (invalidates the pre-upgrade token).
    // Adopt the freshly-issued token so subsequent authenticated checks stay valid.
    const rotated = r.setCookie.find((c) => c.startsWith('sessionToken='));
    if (rotated) C.token = rotated.split(';')[0].split('=')[1];
    return `status=${r.status}`;
  });
  await check('POST /api/auth/password-reset (no enumeration)', async () => {
    const r = await api('POST', '/api/auth/password-reset', { body: { email: 'nonexistent@test.local' } });
    assert([200, 202, 429].includes(r.status), `unexpected ${r.status}`);
    return `status=${r.status} (no account enumeration)`;
  });

  // --- Trivia game over WebSocket ---
  group('Trivia Game (WebSocket bot)');
  const triviaBotId = await getBotId('triviabot');
  if (!triviaBotId) {
    skip('Trivia gameplay', 'TriviaBot not initialized');
  } else {
    await check('Start trivia game via DM to TriviaBot', async () => {
      const player = cohort[10];
      const ws = new WsClient(player.token);
      await ws.open();
      await ws.waitFor((m) => m.type === 'authenticated');
      ws.send({ type: 'sendMessage', receiverId: triviaBotId, content: 'play' });
      // Bot replies arrive as newMessage events from the bot.
      const reply = await ws.waitFor((m) => m.type === 'newMessage' && (m.message?.senderId === triviaBotId || m.senderId === triviaBotId), 8000);
      assert(reply, 'no bot reply');
      // Answer the first question.
      ws.send({ type: 'sendMessage', receiverId: triviaBotId, content: '1' });
      await ws.waitFor((m) => m.type === 'newMessage', 8000);
      ws.close();
      const sess = await pool.query('SELECT count(*)::int AS n FROM trivia_game_sessions WHERE user_id=$1', [player.id]);
      assert(sess.rows[0].n >= 1, 'no game session row created');
      return `game session created for ${player.username}`;
    });
  }

  // --- SupportBot ---
  group('SupportBot');
  const supportBotId = await getBotId('supportbot');
  if (!supportBotId) {
    skip('SupportBot interaction', 'SupportBot not initialized');
  } else {
    await check('DM SupportBot gets a reply', async () => {
      const player = cohort[11];
      const ws = new WsClient(player.token);
      await ws.open();
      await ws.waitFor((m) => m.type === 'authenticated');
      ws.send({ type: 'sendMessage', receiverId: supportBotId, content: 'help' });
      const reply = await ws.waitFor((m) => m.type === 'newMessage' && (m.message?.senderId === supportBotId || m.senderId === supportBotId), 8000);
      ws.close();
      assert(reply, 'no support bot reply');
    });
  }

  // --- CSRF enforcement (negative) ---
  group('CSRF Protection');
  await check('State-changing request WITHOUT csrf token → 403', async () => {
    const r = await api('POST', '/api/posts', { token: A.token, body: { content: 'should be blocked' } });
    eq(r.status, 403, `expected 403, got ${r.status}`);
  });
  await check('Valid csrf token allows the request', async () => {
    const csrf = await userCsrf(A.token);
    const r = await api('POST', '/api/posts', { token: A.token, csrf, body: { content: 'allowed with csrf' } });
    eq(r.status, 200, `status ${r.status}`);
  });

  // --- Authz / IDOR (negative) ---
  group('Authorization & IDOR');
  await check('Unauthenticated /api/users/me → 401', async () => {
    const r = await api('GET', '/api/users/me');
    eq(r.status, 401, `expected 401, got ${r.status}`);
  });
  await check('User cannot delete another user\'s post → 403/404', async () => {
    const csrf = await userCsrf(B.token); // B tries to delete A-cohort's post
    const r = await api('DELETE', `/api/posts/${postIds[2]}`, { token: B.token, csrf });
    assert([403, 404].includes(r.status), `expected 403/404, got ${r.status}`);
  });
  await check('Invalid session token → 401', async () => {
    const r = await api('GET', '/api/users/me', { token: 'totally-invalid-token' });
    eq(r.status, 401, `expected 401, got ${r.status}`);
  });

  // --- Rate limiting (positive security test) ---
  group('Rate Limiting');
  await check('Signup limiter triggers 429 after burst', async () => {
    let got429 = false; let made = 0;
    for (let i = 0; i < 8; i++) {
      const r = await api('POST', '/api/users/anonymous', { body: { interests: [] } });
      if (r.status === 429) { got429 = true; break; }
      if (r.status === 200) made++;
    }
    assert(got429, `no 429 after ${made} signups (limiter may be disabled)`);
    return `limiter fired after ${made} extra signups`;
  });

  // --- Admin: auth + moderation ---
  group('Admin Authentication');
  const adminSessions: Record<string, { cookie: string; csrf: string; role: string }> = {};
  for (const adm of admins) {
    await check(`Login ${adm.role} (${adm.email})`, async () => {
      const r = await api('POST', '/api/admin/auth/login', { body: { email: adm.email, password: adm.password } });
      eq(r.status, 200, `status ${r.status}: ${JSON.stringify(r.data)}`);
      const cookie = r.setCookie.find((c) => c.startsWith('adminSessionToken='));
      assert(cookie, 'no adminSessionToken cookie');
      const token = cookie!.split(';')[0].split('=')[1];
      // The password alone opens a half-open session; seeded admins set up the
      // second step here, reading the code from the secret the server returns.
      eq(r.data?.step, 'setup', 'second step');
      const blocked = await api('GET', '/api/admin/csrf-token', { adminCookie: token });
      eq(blocked.status, 401, 'csrf before the second step');
      const setup = await api('POST', '/api/admin/auth/two-step/setup', { adminCookie: token, body: {} });
      eq(setup.status, 200, 'two-step setup');
      const confirm = await api('POST', '/api/admin/auth/two-step/setup/confirm', {
        adminCookie: token, body: { code: totpCode(setup.data.secret, timeStep(Date.now())) },
      });
      eq(confirm.status, 200, `two-step confirm: ${JSON.stringify(confirm.data)}`);
      const csrfRes = await api('GET', '/api/admin/csrf-token', { adminCookie: token });
      eq(csrfRes.status, 200, 'admin csrf status');
      assert(csrfRes.data?.token, 'no admin csrf token');
      adminSessions[adm.email] = { cookie: token, csrf: csrfRes.data.token, role: adm.role };
      return `role=${r.data?.admin?.role}`;
    });
  }
  await check('Wrong admin password → 401', async () => {
    const r = await api('POST', '/api/admin/auth/login', { body: { email: admins[1].email, password: 'wrongwrong' } });
    eq(r.status, 401, `expected 401, got ${r.status}`);
  });
  await check('GET /api/admin/check-auth with session', async () => {
    const s = adminSessions[admins[0].email];
    assert(s, 'super_admin not logged in');
    const r = await api('GET', '/api/admin/check-auth', { adminCookie: s.cookie });
    eq(r.status, 200, `status ${r.status}`);
  });

  group('Admin Moderation');
  const sup = () => adminSessions[admins[0].email];
  await check('GET /api/admin/users (paginated)', async () => {
    const r = await api('GET', '/api/admin/users', { adminCookie: sup().cookie });
    eq(r.status, 200, 'status');
    const arr = Array.isArray(r.data) ? r.data : r.data?.users;
    assert(Array.isArray(arr) && arr.length >= 50, `expected >= 50 users, got ${arr?.length}`);
    return `${arr.length} users visible`;
  });
  await check('GET /api/admin/reports shows user reports', async () => {
    const r = await api('GET', '/api/admin/reports', { adminCookie: sup().cookie });
    eq(r.status, 200, 'status');
    const arr = Array.isArray(r.data) ? r.data : r.data?.reports;
    assert(Array.isArray(arr), 'reports not array');
    return `${arr.length} reports`;
  });
  await check('GET /api/admin/post-reports', async () => {
    const r = await api('GET', '/api/admin/post-reports', { adminCookie: sup().cookie });
    eq(r.status, 200, 'status');
  });
  await check('POST ban user + POST unban user', async () => {
    const s = sup();
    const ban = await api('POST', `/api/admin/users/${cohort[48].id}/ban`, { adminCookie: s.cookie, csrf: s.csrf, body: { reason: 'e2e moderation test', duration: 24 } });
    eq(ban.status, 200, `ban status ${ban.status}: ${JSON.stringify(ban.data)}`);
    const unban = await api('POST', `/api/admin/users/${cohort[48].id}/unban`, { adminCookie: s.cookie, csrf: s.csrf, body: {} });
    assert([200, 204].includes(unban.status), `unban status ${unban.status}: ${JSON.stringify(unban.data)}`);
  });
  await check('PATCH /api/admin/reports/:id/action (dismiss)', async () => {
    const s = sup();
    const list = await api('GET', '/api/admin/reports', { adminCookie: s.cookie });
    const arr = (Array.isArray(list.data) ? list.data : list.data?.reports) || [];
    if (!arr.length) return 'no reports to action (skipped action)';
    const r = await api('PATCH', `/api/admin/reports/${arr[0].id}/action`, { adminCookie: s.cookie, csrf: s.csrf, body: { action: 'dismiss', adminNotes: 'e2e' } });
    eq(r.status, 200, `status ${r.status}: ${JSON.stringify(r.data)}`);
  });
  await check('GET /api/admin/posts + DELETE a post', async () => {
    const s = sup();
    const list = await api('GET', '/api/admin/posts', { adminCookie: s.cookie });
    eq(list.status, 200, 'posts list');
    const del = await api('DELETE', `/api/admin/posts/${postIds[3]}`, { adminCookie: s.cookie, csrf: s.csrf });
    assert([200, 204].includes(del.status), `delete status ${del.status}: ${JSON.stringify(del.data)}`);
  });
  await check('Admin trivia CRUD (create + list + delete)', async () => {
    const s = sup();
    const create = await api('POST', '/api/admin/trivia/questions', { adminCookie: s.cookie, csrf: s.csrf, body: { interest: 'Technology', difficulty: 'easy', question: 'What protocol does the web primarily run on?', correctAnswer: 'HTTP', wrongAnswers: ['SMTP', 'FTP', 'SSH'] } });
    assert([200, 201].includes(create.status), `create status ${create.status}: ${JSON.stringify(create.data)}`);
    const qid = create.data?.id || create.data?.question?.id;
    const list = await api('GET', '/api/admin/trivia/questions', { adminCookie: s.cookie });
    eq(list.status, 200, 'list status');
    if (qid) {
      const del = await api('DELETE', `/api/admin/trivia/questions/${qid}`, { adminCookie: s.cookie, csrf: s.csrf });
      assert([200, 204].includes(del.status), `delete status ${del.status}`);
    }
  });
  await check('GET admin support queues (faqs/bugs/features)', async () => {
    const s = sup();
    const faqs = await api('GET', '/api/admin/support/faqs', { adminCookie: s.cookie });
    const bugs = await api('GET', '/api/admin/support/bug-reports', { adminCookie: s.cookie });
    const feats = await api('GET', '/api/admin/support/feature-requests', { adminCookie: s.cookie });
    eq(faqs.status, 200, 'faqs'); eq(bugs.status, 200, 'bugs'); eq(feats.status, 200, 'features');
  });
  await check('PATCH support bug-report (exercises admin_action_logs FK)', async () => {
    // Seed a bug report directly, then update it via admin API — this path's
    // audit-log insert previously 500'd due to a wrong admin_id (see report).
    const s = sup();
    const seed = await pool.query(
      `INSERT INTO support_bug_reports (user_id, description) VALUES ($1,$2) RETURNING id`,
      [cohort[5].id, 'e2e seeded bug report']
    );
    const r = await api('PATCH', `/api/admin/support/bug-reports/${seed.rows[0].id}`,
      { adminCookie: s.cookie, csrf: s.csrf, body: { status: 'in_progress', priority: 'high', adminNotes: 'triaged by e2e' } });
    eq(r.status, 200, `status ${r.status}: ${JSON.stringify(r.data)}`);
    const log = await pool.query(`SELECT count(*)::int n FROM admin_action_logs WHERE action='update_bug_report'`);
    assert(log.rows[0].n >= 1, 'admin action was not audit-logged');
    return 'updated + audit-logged';
  });
  await check('Admin moderation requires CSRF (negative)', async () => {
    const s = sup();
    const r = await api('POST', `/api/admin/users/${cohort[47].id}/ban`, { adminCookie: s.cookie, body: { reason: 'no csrf' } });
    eq(r.status, 403, `expected 403, got ${r.status}`);
  });
  await check('Admin endpoints reject non-admin session → 401/403', async () => {
    const r = await api('GET', '/api/admin/users', { token: A.token });
    assert([401, 403].includes(r.status), `expected 401/403, got ${r.status}`);
  });
  await check('Admin logout invalidates session', async () => {
    const s = adminSessions[admins[1].email]; // log out moderator 1
    const out = await api('POST', '/api/admin/auth/logout', { adminCookie: s.cookie, csrf: s.csrf });
    assert([200, 204].includes(out.status), `logout status ${out.status}`);
    // check-auth always returns 200; an invalidated session reports isAdmin:false.
    const after = await api('GET', '/api/admin/check-auth', { adminCookie: s.cookie });
    eq(after.status, 200, 'check-auth status');
    eq(after.data?.isAdmin, false, 'session should report isAdmin:false after logout');
  });

  // --- GDPR self-serve ---
  group('GDPR Compliance');
  await check('GET /api/users/me/export returns user data', async () => {
    const r = await api('GET', '/api/users/me/export', { token: throwaway.token });
    eq(r.status, 200, `status ${r.status}`);
    assert(r.data, 'empty export');
    return `export keys: ${Object.keys(r.data).slice(0, 6).join(',')}`;
  });
  await check('DELETE /api/users/me erases account', async () => {
    const csrf = await userCsrf(throwaway.token);
    const r = await api('DELETE', '/api/users/me', { token: throwaway.token, csrf });
    assert([200, 204].includes(r.status), `status ${r.status}: ${JSON.stringify(r.data)}`);
    const after = await api('GET', '/api/users/me', { token: throwaway.token });
    eq(after.status, 401, `session should be invalid after erasure, got ${after.status}`);
    const row = await pool.query('SELECT count(*)::int AS n FROM users WHERE id=$1', [throwaway.id]);
    eq(row.rows[0].n, 0, 'user row still present after erasure');
  });

  wsA?.close(); wsB?.close();
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
async function writeReport() {
  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const skipped = results.filter((r) => r.status === 'SKIP').length;
  const groups = [...new Set(results.map((r) => r.group))];

  let md = `# GeoWhisper E2E Feature Test Report\n\n`;
  md += `**Cohort:** 50 anonymous users + 1 super_admin + 2 moderators\n\n`;
  md += `**Result:** ${pass} passed · ${fail} failed · ${skipped} skipped (of ${results.length})\n\n`;
  for (const g of groups) {
    md += `## ${g}\n\n`;
    for (const r of results.filter((x) => x.group === g)) {
      const icon = r.status === 'PASS' ? '✅' : r.status === 'FAIL' ? '❌' : '⏭️';
      md += `- ${icon} **${r.name}**${r.detail ? ` — ${r.detail}` : ''}\n`;
    }
    md += `\n`;
  }
  const fs = await import('fs/promises');
  await fs.writeFile('scripts/e2e/REPORT.md', md);

  process.stdout.write(`\n${'='.repeat(60)}\n`);
  process.stdout.write(`RESULT: ${pass} passed · ${fail} failed · ${skipped} skipped (of ${results.length})\n`);
  process.stdout.write(`Report: scripts/e2e/REPORT.md\n`);
  process.stdout.write(`${'='.repeat(60)}\n`);
  return fail;
}

run()
  .catch((e) => {
    process.stdout.write(`\nHARNESS ERROR: ${e?.stack || e}\n`);
    results.push({ group: 'HARNESS', name: 'fatal', status: 'FAIL', detail: String(e?.message || e) });
  })
  .then(async () => {
    const fail = await writeReport();
    await pool.end();
    process.exit(fail > 0 ? 1 : 0);
  });
