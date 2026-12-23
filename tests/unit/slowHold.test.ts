import { describe, expect, it, vi } from 'vitest';
import { Admission } from '../../server/admission';
import { applySlowMinute, badMinute, slowDetail, SlowWatch, type MinuteSample } from '../../server/slowHold';

const good: MinuteSample = { requests: 500, failed: 0, p95ms: 40 };
const slow: MinuteSample = { requests: 500, failed: 0, p95ms: 1001 };
const failing: MinuteSample = { requests: 500, failed: 6, p95ms: 40 };
const quiet: MinuteSample = { requests: 19, failed: 19, p95ms: 9000 };
const idle: MinuteSample = { requests: 0, failed: 0, p95ms: null };

describe('slowness watcher', () => {
  it('judges one minute', () => {
    expect(badMinute(good)).toBe(false);
    expect(badMinute(slow)).toBe(true);
    expect(badMinute({ requests: 500, failed: 0, p95ms: 1000 })).toBe(false);
    expect(badMinute(failing)).toBe(true);
    expect(badMinute({ requests: 500, failed: 5, p95ms: 40 })).toBe(false);
    expect(badMinute(quiet)).toBe(false);
    expect(badMinute(idle)).toBe(false);
  });

  it('holds on the second bad minute in a row, not the first', () => {
    const watch = new SlowWatch();
    expect(watch.minute(slow)).toBeNull();
    expect(watch.minute(good)).toBeNull();
    expect(watch.minute(failing)).toBeNull();
    expect(watch.minute(quiet)).toBeNull();
    expect(watch.minute(slow)).toBeNull();
    expect(watch.minute(failing)).toBe('held');
    expect(watch.minute(slow)).toBeNull();
  });

  it('releases on the tenth good minute in a row and restarts the count on a bad one', () => {
    const watch = new SlowWatch();
    watch.minute(slow);
    expect(watch.minute(slow)).toBe('held');
    for (let i = 0; i < 9; i++) expect(watch.minute(good)).toBeNull();
    expect(watch.minute(slow)).toBeNull();
    for (let i = 0; i < 9; i++) expect(watch.minute(i % 2 ? idle : good)).toBeNull();
    expect(watch.minute(quiet)).toBe('released');
    expect(watch.minute(slow)).toBeNull();
    expect(watch.minute(slow)).toBe('held');
  });

  it('applies the verdict to the gate and tells the operator once per change', () => {
    const gate = new Admission(0, new Map());
    const watch = new SlowWatch();
    const notify = vi.fn();
    applySlowMinute(watch, gate, slow, notify);
    expect(gate.snapshot().holds).toEqual([]);
    applySlowMinute(watch, gate, failing, notify);
    expect(gate.snapshot().holds).toEqual(['slow']);
    applySlowMinute(watch, gate, slow, notify);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('slow', 'held', slowDetail('held', failing));
    for (let i = 0; i < 10; i++) applySlowMinute(watch, gate, good, notify);
    expect(gate.snapshot().holds).toEqual([]);
    expect(notify).toHaveBeenLastCalledWith('slow', 'released', slowDetail('released', good));
  });

  it('describes the minute with numbers only', () => {
    expect(slowDetail('held', failing)).toBe(
      'In the last minute, 95% of 500 requests finished within 40 ms and 1.2% failed. ' +
      'New sign-ups are paused and reopen after ten stable minutes. Signed-in users are not affected.');
    expect(slowDetail('released', good)).toBe(
      'The server has been stable for ten minutes. New sign-ups are open again.');
  });
});
