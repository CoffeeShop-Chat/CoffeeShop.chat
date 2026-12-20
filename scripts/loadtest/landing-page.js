// First visits to a local production build, with no warm browser cache.
// Default: HTML and both entry assets. Set ASSETS_ONLY=1 alongside a
// FRESH=1 web-client.js run to fetch the assets while that client signs up.
// The two scenarios use independent arrival schedules and measure different
// parts of the visit. No third-party URL is ever requested.
/* global __ENV */
import http from 'k6/http';
import { check } from 'k6';
import { Trend } from 'k6/metrics';

const base = __ENV.BASE_URL || 'http://127.0.0.1:5055';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
  throw new Error('This load test only runs against localhost.');
}
const assetsOnly = __ENV.ASSETS_ONLY === '1';
const metric = assetsOnly ? 'entry_pair_ms' : 'landing_transfer_ms';
const visit = new Trend(metric, true);
const params = { headers: { 'X-Forwarded-Proto': 'https', 'Accept-Encoding': 'gzip' } };

export const options = {
  maxRedirects: 0,
  scenarios: {
    arrivals: {
      executor: 'constant-arrival-rate', rate: 1000, timeUnit: '30s', duration: '30s',
      preAllocatedVUs: 60, maxVUs: 200,
    },
  },
  thresholds: {
    checks: ['rate==1'],
    dropped_iterations: ['count==0'],
    http_req_failed: ['rate==0'],
    [metric]: ['p(95)<1000'],
  },
};

function entryFiles() {
  const page = http.get(base + '/', params);
  const html = page.body || '';
  // Fetch only the local hashed entry files, never any third-party scripts.
  const js = html.match(/src="(\/assets\/index-[\w-]+\.js)"/);
  const css = html.match(/href="(\/assets\/index-[\w-]+\.css)"/);
  if (!check(page, { 'HTML with entry assets': r => r.status === 200 && !!js && !!css })) return;
  return [base + js[1], base + css[1]];
}

export function setup() {
  if (!assetsOnly) return null;
  const files = entryFiles();
  if (!files) throw new Error('Cannot locate the entry assets');
  return files;
}

export default function (files) {
  const start = Date.now();
  const urls = assetsOnly ? files : entryFiles();
  if (!urls) return;
  const [script, style] = http.batch([
    ['GET', urls[0], null, params],
    ['GET', urls[1], null, params],
  ]);
  check(script, { 'JavaScript delivered': r =>
    r.status === 200 && /javascript/i.test(r.headers['Content-Type']) && !!r.body });
  check(style, { 'CSS delivered': r =>
    r.status === 200 && /text\/css/i.test(r.headers['Content-Type']) && !!r.body });
  visit.add(Date.now() - start);
}
