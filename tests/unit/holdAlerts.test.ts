import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdNotifier, holdSubject } from '../../server/holdAlerts';

afterEach(() => { vi.restoreAllMocks(); });

describe('hold alerts', () => {
  it('names each event', () => {
    expect(holdSubject('slow', 'held')).toBe('Sign-ups paused: server slow');
    expect(holdSubject('slow', 'released')).toBe('Sign-ups reopened: server recovered');
    expect(holdSubject('review', 'held')).toBe('Sign-ups paused: reports waiting');
    expect(holdSubject('review', 'released')).toBe('Sign-ups reopened: review queue clear');
  });

  it('sends one message per event with the given detail', () => {
    const deliver = vi.fn(async () => {});
    holdNotifier(deliver, () => true)('review', 'held', '3 reports are waiting.');
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledWith('Sign-ups paused: reports waiting', '3 reports are waiting.');
  });

  it('sends nothing when mail is not configured', () => {
    const deliver = vi.fn(async () => {});
    holdNotifier(deliver, () => false)('slow', 'held', 'x');
    expect(deliver).not.toHaveBeenCalled();
  });

  it('swallows a failed send and logs without the message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const deliver = vi.fn(async () => { throw new Error('provider said no to staff@example.com'); });
    expect(() => holdNotifier(deliver, () => true)('slow', 'held', 'x')).not.toThrow();
    await new Promise(resolve => setImmediate(resolve));
    expect(error).toHaveBeenCalledWith('[capacity] Hold alert failed');
  });
});
