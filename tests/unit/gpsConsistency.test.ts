import { expect, it } from 'vitest';
import { GpsConsistency } from '../../server/gpsConsistency';

it('expires on time without extending the wait on refused attempts', () => {
  const gps = new GpsConsistency();
  const here = {latitude: 23.81, longitude: 90.41};
  const far = {latitude: 51.5, longitude: -0.12};
  gps.record('a',here,1000);
  expect(gps.retrySeconds('a',here,far,1000)).toBe(60);
  expect(gps.retrySeconds('a',here,far,60999)).toBe(1);
  expect(gps.retrySeconds('a',here,far,61000)).toBe(0);
});

it('allows nearby, date-line, manual, unknown and cleared locations', () => {
  const gps = new GpsConsistency();
  const a = {latitude: 0, longitude: 179.9};
  const b = {latitude: 0, longitude: -179.9};
  const c = {latitude: 0, longitude: 5};
  gps.record('a',a);
  expect(gps.retrySeconds('a',a,b)).toBe(0);
  expect(gps.retrySeconds('a',a,{...c,city:'Paris'})).toBe(0);
  expect(gps.retrySeconds('b',a,c)).toBe(0);
  gps.forget('a');
  expect(gps.retrySeconds('a',a,c)).toBe(0);
});
