import { describe, expect, it } from 'vitest';
import { Admission, admissionLimit } from '../../server/admission';

describe('signup capacity', () => {
  it('is opt-in and rejects an invalid configured limit', () => {
    expect(admissionLimit('')).toBe(0);
    expect(admissionLimit(' 25 ')).toBe(25);
    for (const value of ['0', '1.1', '-2', '3e2', 'foo']) {
      expect(() => admissionLimit(value)).toThrow(/SIGNUP_ACTIVE_LIMIT/);
    }
    expect(new Admission(0, new Map([['a', true]])).snapshot().full).toBe(false);
  });

  it('counts unique current sockets, recent accounts and pending signups once each', () => {
    const connected = new Map([['a', true]]);
    const gate = new Admission(3, connected);
    const now = Date.now();
    gate.touch('a', now);
    gate.touch('b', now);
    const release = gate.reserve()!;
    expect(gate.snapshot()).toMatchObject({ active: 2, pending: 1, full: true });
    expect(gate.reserve()).toBeNull();
    release();
    release(); // the signup handler also releases in finally
    expect(gate.snapshot()).toMatchObject({ pending: 0, full: false });
    gate.touch('b', now + 60000);
    connected.clear();
    expect(gate.snapshot(now + 120000).active).toBe(1);
    expect(gate.snapshot(now + 180000).active).toBe(0);
  });
});
