// k6 scenario that behaves like the web client's polling (client/src):
//   discovery GET /api/users/active             every 60 s (ActiveUsersTab)
//   feed      GET /api/posts/local               every 45 s (FeedTab)
//   unread    GET /api/messages/unread/count     every 60 s (TabNavigation)
//   duels     GET /api/duels/pending-count       every 60 s (TabNavigation)
//   chats     GET /api/conversations             every 90 s (ChatTab)
//   one WebSocket per user with a ping every 30 s; half the users send one
//   message per 2-minute session.
// Set FRESH=1 on a disposable open-signup instance to create one new account
// per VU and keep it across reconnects. Otherwise each VU is one seeded user (session token lt_<VU>, see seed.sql) on its own
// client IP (X-Forwarded-For, which the app trusts as the single proxy hop that
// Caddy is in production).
//
// LOCAL ONLY. It refuses any BASE_URL that is not localhost.
//   BASE_URL=http://localhost:5055 k6 run scripts/loadtest/web-client.js
//   STAGES=100,500 HOLD=1m k6 run ...   (shorter run)
/* global __ENV, __VU */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { WebSocket } from 'k6/websockets';
import { setTimeout, setInterval, clearInterval } from 'k6/timers';
import { Trend, Rate, Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://localhost:5055';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  throw new Error('This load test only runs against localhost.');
}
const WS_BASE = BASE.replace('http', 'ws');
const SESSION_MS = 120000;

const STAGES = (__ENV.STAGES || '100,500,1000,2000').split(',').map(Number);
const HOLD = __ENV.HOLD || '2m';
const stages = [];
for (const target of STAGES) {
  stages.push({ duration: '30s', target }, { duration: HOLD, target });
}
stages.push({ duration: '20s', target: 0 });

export const options = {
  maxRedirects: 0,
  thresholds: {
    checks: ['rate==1'],
    http_req_duration: ['p(95)<1000'],
    http_req_failed: ['rate<0.01'],
    ws_errors: ['rate<0.01'],
    messages_sent: ['count>0'],
  },
  scenarios: {
    web: { executor: 'ramping-vus', startVUs: 0, stages, gracefulRampDown: '5s', gracefulStop: '10s' },
  },
  summaryTrendStats: ['p(50)', 'p(95)', 'p(99)', 'max', 'count'],
};

const wsConnect = new Trend('ws_connect_ms', true);
const wsErrors = new Rate('ws_errors');
const sends = new Counter('messages_sent');

// k6 isolates these variables per virtual user.
let session;
let partner;
function headers(vu) {
  return {
    Cookie: `sessionToken=${session || 'lt_' + vu}`,
    'X-Forwarded-Proto': 'https',
    'X-Forwarded-For': `10.${(vu >> 16) & 255}.${(vu >> 8) & 255}.${vu & 255}`,
  };
}

// With FRESH=1 MIXED_CITIES=1, each block of 100 arrivals has 50 Dhaka,
// 30 Chattogram and 20 Sylhet visits, half manual in each city.
function locationFor(vu) {
  if (__ENV.MIXED_CITIES !== '1') return { country: 'Bangladesh', city: 'Dhaka' };
  const n = (vu - 1) % 100;
  const [city, latitude, longitude] = n < 50 ? ['Dhaka', 23.81, 90.41]
    : n < 80 ? ['Chattogram', 22.36, 91.78] : ['Sylhet', 24.89, 91.87];
  return vu % 2 ? {country: 'Bangladesh', city} : {latitude, longitude};
}

function join(vu) {
  const h = headers(vu);
  delete h.Cookie;
  const landing = http.get(`${BASE}/`, { headers: h, tags: { name: 'homepage' } });
  if (!check(landing, { 'landing page available': r => r.status === 200 })) return false;
  const signup = http.post(`${BASE}/api/users/anonymous`, JSON.stringify({
    username: `lt_n_${String(Date.now()).slice(-5)}${vu}`,
    ageAttested: true, interests: ['Music', 'Sports', 'Movies'],
    ...locationFor(vu),
  }), { headers: { ...h, 'Content-Type': 'application/json' }, tags: { name: 'signup' } });
  if (!check(signup, { 'signup succeeded': r => r.status === 200 && !!r.cookies.sessionToken?.length })) return false;
  session = signup.cookies.sessionToken[0].value;
  return true;
}

function synthetic(username) {
  return username && (username.startsWith('lt_user_') || username.startsWith('lt_n_'));
}

function get(path, name, vu) {
  // Sample real payloads so an empty feed or a bots-only list can't look fast.
  const sample = (vu % 20 === 0 || (__ENV.MIXED_CITIES === '1' && vu % 20 === 1)) && (name === 'feed_local' || name === 'discovery');
  const response = http.get(`${BASE}${path}`, {
    headers: headers(vu), tags: { name }, responseType: sample ? 'text' : 'none',
  });
  if (sample) {
    check(response, {
      [name + ' contains seeded records']: r => {
        if (r.status !== 200) return false;
        const rows = name === 'discovery' ? r.json('users') : r.json();
        return Array.isArray(rows) && rows.some(row =>
          synthetic(name === 'discovery' ? row.username : row.author?.username));
      },
    });
  }
  return response;
}

export default function () {
  const vu = __VU;
  if (__ENV.FRESH === '1' && !session && !join(vu)) {
    sleep(60); // Do not spin on a full instance.
    return;
  }
  const h = headers(vu);
  let csrf = null;
  if (vu % 2 === 0) {
    const r = http.get(`${BASE}/api/csrf-token`, { headers: h, tags: { name: 'csrf' } });
    try { csrf = JSON.parse(r.body).csrfToken; } catch (_) { csrf = null; }
  }

  const started = Date.now();
  const ws = new WebSocket(`${WS_BASE}/ws`, null, {
    headers: { Cookie: h.Cookie, 'X-Forwarded-For': h['X-Forwarded-For'] },
  });
  let ping = null;
  ws.onopen = () => {
    wsConnect.add(Date.now() - started);
    wsErrors.add(false);
    ping = setInterval(() => ws.send(JSON.stringify({ type: 'ping' })), 30000);
  };
  let authenticated = false;
  ws.onmessage = event => {
    if (!authenticated && JSON.parse(event.data).type === 'authenticated') authenticated = true;
  };
  ws.onerror = () => { wsErrors.add(true); };

  // Stagger each VU's schedule so they don't all poll on the same tick.
  const offset = Math.floor(Math.random() * 10000);
  const at = (ms, fn) => setTimeout(fn, offset + ms);
  for (let t = 0; t < SESSION_MS; t += 60000) {
    at(t, () => {
      get('/api/users/active', 'discovery', vu);
      get('/api/messages/unread/count', 'unread', vu);
      get('/api/duels/pending-count', 'duels_pending', vu);
    });
  }
  for (let t = 0; t < SESSION_MS; t += 45000) at(t + 5000, () => get('/api/posts/local', 'feed_local', vu));
  for (let t = 0; t < SESSION_MS; t += 90000) at(t + 10000, () => get('/api/conversations', 'conversations', vu));
  if (csrf) {
    at(45000, () => {
      // Reuse the conversation across reconnects, as a real chat would.
      // Continually starting new conversations can hit the first-day cap.
      const other = 1 + ((vu * 7) % 5000);
      if (!partner) {
        const peer = http.get(`${BASE}/api/users/active`, { headers: h, tags: { name: 'discovery' } });
        if (peer.status === 200) {
          const pick = peer.json('users').filter(u => synthetic(u.username));
          if (pick.length) partner = pick[other % pick.length].id;
        }
      }
      if (partner) {
        const sent = http.post(`${BASE}/api/messages`, JSON.stringify({ receiverId: partner, content: 'load test hello' }), {
          headers: Object.assign({ 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, h),
          tags: { name: 'send_message' },
        });
        if (sent.status >= 200 && sent.status < 300) sends.add(1);
      }
    });
  }
  setTimeout(() => {
    check(authenticated, { 'WebSocket authenticated': ok => ok });
    if (ping) clearInterval(ping);
    ws.close();
  }, offset + SESSION_MS);
}
