import { expect, it } from 'vitest';
import { CityCapacity } from '../../server/cityCapacity';

it('holds a single place for multiple sessions, expires idle accounts and releases on logout', () => {
  let now = 0;
  const sockets = new Map();
  const seats = new CityCapacity(sockets, () => now);
  const a = { city: 'Dhaka', country: 'Bangladesh', id: 'a' };
  const b = { ...a, id: 'b' };
  seats.configure('Bangladesh/Dhaka', 1);
  expect(seats.visit(a)).toBe('ok');
  expect(seats.visit(a)).toBe('ok');
  sockets.set(a.id, true);
  now += 121000;
  expect(seats.visit(b)).toBe('full');
  sockets.delete(a.id);
  expect(seats.visit(b)).toBe('ok');
  seats.release(b.id);
  expect(seats.visit(a)).toBe('ok');
});

it('prevents parallel switches and releases reservations after a failed write', () => {
  const seats = new CityCapacity(new Map());
  seats.configure('Bangladesh/Dhaka', 1);
  const finish = seats.reserve('Bangladesh/Dhaka', 'a');
  if (typeof finish !== 'function') throw new Error('Expected reservation');
  expect(seats.reserve('Bangladesh/Dhaka')).toBe('full');
  expect(seats.reserve(null, 'a')).toBe('busy');
  finish();
  finish();
  expect(seats.snapshot().find(c => c.city === 'Dhaka')).toMatchObject({ pending: 0, active: 0 });
});

it('grants reconnect grace from disconnect and enforces a lower limit after expiry', () => {
  let now = 0;
  const sockets = new Map();
  const seats = new CityCapacity(sockets, () => now);
  const user = { id: 'me', city: 'Dhaka', country: 'Bangladesh' };
  seats.visit(user);
  sockets.set(user.id, true);
  now += 200000;
  seats.configure('Bangladesh/Dhaka', 0);
  seats.disconnect(user.id);
  sockets.clear();
  now += 119000;
  expect(seats.visit(user)).toBe('ok');
  now += 121000;
  expect(seats.visit(user)).toBe('full');
});
