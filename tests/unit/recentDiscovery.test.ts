import { expect, it, vi } from 'vitest';
import { RecentDiscovery, WINDOW_SIZE, windowCandidates, type RecentRow } from '../../server/recentDiscovery';
import { DISCOVERY_CANDIDATE_CAP as cap } from '../../server/locationPrivacy';

const viewer = { city: 'Dhaka', country: 'Bangladesh', district: null, latitude: 23.8, longitude: 90.4 };
const row: RecentRow = { ...viewer, id: 'a', active_ms: 1000, created_ms: 0, is_registered: false, interests: [] };

it('applies independent city and GPS caps to the same ordered window', () => {
  const rows = Array.from({ length: WINDOW_SIZE }, (_, i) =>
    ({ ...row, id: String(i), latitude: i < cap - 1 ? 0 : row.latitude }));
  const result = windowCandidates(rows, viewer, 50, 1000)!;
  expect(result.filter(r => r.local)).toHaveLength(cap);
  expect(result.filter(r => r.gps)).toHaveLength(cap);
  expect(result.filter(r => r.gps && r.local).map(r => r.id)).toEqual([String(cap - 1)]);
  expect(result).toHaveLength(2 * cap - 1);
});

it('requires a SQL fallback for sparse truncated windows and district discovery', () => {
  const full = Array(WINDOW_SIZE).fill(row);
  expect(windowCandidates(full, { ...viewer, city: 'Paris' }, 50, 1000)).toBeNull();
  expect(windowCandidates(full, { ...viewer, latitude: 0 }, 50, 1000)).toBeNull();
  expect(windowCandidates([row], { ...viewer, city: null, district: 'Dhaka' }, 50, 1000)).toBeNull();
  expect(windowCandidates([row], viewer, 50, 3601000)).toEqual([]);
});

it('keeps antimeridian candidates and separates unlocated users', () => {
  const empty = { city: null, country: null, latitude: null, longitude: null, district: null };
  const rows = [{ ...row, longitude: -179.99 }, { ...row, ...empty, id: 'b' }];
  expect(windowCandidates(rows, { ...empty, latitude: 23.8, longitude: 179.99 }, 50, 1000)?.map(r => r.id)).toEqual(['a']);
  expect(windowCandidates(rows, empty, 50, 1000)?.map(r => r.id)).toEqual(['b']);
});

it('shares concurrent reads for one second and retries failed reads', async () => {
  const cache = new RecentDiscovery();
  const load = vi.fn(async () => [row]);
  await Promise.all([cache.get(load, 0), cache.get(load, 0)]);
  await cache.get(load, 999);
  expect(load).toHaveBeenCalledTimes(1);
  await expect(cache.get(async () => { throw Error('offline'); }, 1000)).rejects.toThrow('offline');
  await cache.get(load, 1001);
  expect(load).toHaveBeenCalledTimes(2);
  cache.invalidate();
});

it('does not evict a replacement when an invalidated load fails late', async () => {
  const cache = new RecentDiscovery();
  let fail!: (e: Error) => void;
  const pending = cache.get(() => new Promise((_, reject) => { fail = reject; }));
  cache.invalidate();
  await cache.get(async () => []);
  fail(Error('old'));
  await expect(pending).rejects.toThrow('old');
  expect(await cache.get(async () => [row])).toEqual([]);
  cache.invalidate();
});

it('finds a smaller city behind newer arrivals without reducing either candidate cap', () => {
  const rows = Array.from({length: WINDOW_SIZE}, (_, i) =>
    ({ ...row, id: String(i), city: i % 5 ? 'Sylhet' : viewer.city,
      latitude: i % 5 ? 24.89 : viewer.latitude }));
  const selected = windowCandidates(rows, viewer, 50, 1000)!;
  expect(selected).toHaveLength(cap);
  expect(selected.every(item => item.local && item.gps)).toBe(true);
});
