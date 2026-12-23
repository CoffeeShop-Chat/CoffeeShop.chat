import { describe, expect, it, vi } from 'vitest';
import { Admission, admissionLimit, pauseEnabled, setHold } from '../../server/admission';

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

  it('reports full while a hold is on, with or without a limit', () => {
    for (const limit of [0, 5]) {
      const gate = new Admission(limit, new Map());
      expect(gate.snapshot()).toMatchObject({ full: false, holds: [] });
      expect(gate.hold('slow')).toBe(true);
      expect(gate.hold('slow')).toBe(false);
      expect(gate.snapshot()).toMatchObject({ full: true, holds: ['slow'] });
      expect(gate.reserve()).toBeNull();
      expect(gate.hold('review')).toBe(true);
      expect(gate.release('slow')).toBe(true);
      expect(gate.release('slow')).toBe(false);
      expect(gate.snapshot()).toMatchObject({ full: true, holds: ['review'] });
      expect(gate.release('review')).toBe(true);
      expect(gate.snapshot()).toMatchObject({ full: false, holds: [] });
      const release = gate.reserve();
      expect(release).not.toBeNull();
      release!();
    }
  });

  it('notifies only on a change and keeps the hold when the notifier throws', () => {
    const gate = new Admission(0, new Map());
    const notify = vi.fn();
    expect(setHold(gate, 'review', true, notify, () => 'why')).toBe(true);
    expect(setHold(gate, 'review', true, notify, () => 'why')).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('review', 'held', 'why');
    expect(setHold(gate, 'review', false, notify, () => 'clear')).toBe(true);
    expect(notify).toHaveBeenLastCalledWith('review', 'released', 'clear');
    const broken = () => { throw new Error('mail down'); };
    expect(setHold(gate, 'slow', true, broken, () => 'x')).toBe(true);
    expect(gate.snapshot().holds).toEqual(['slow']);
  });

  it('treats only the exact word off as disabling a pause', () => {
    expect(pauseEnabled(undefined)).toBe(true);
    expect(pauseEnabled('')).toBe(true);
    expect(pauseEnabled('on')).toBe(true);
    expect(pauseEnabled('false')).toBe(true);
    expect(pauseEnabled(' off ')).toBe(false);
  });
});
