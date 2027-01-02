import { describe, expect, it } from 'vitest';
import { setAppActive, wantsPush } from '../../server/pushPresence';

const OPEN = 1;
const CLOSED = 3;

describe('wantsPush', () => {
  it('is true when the recipient has no connection, or none that is open', () => {
    expect(wantsPush([])).toBe(true);
    expect(wantsPush([{ readyState: CLOSED }])).toBe(true);
  });

  it('is false for an open connection that has said nothing (older apps)', () => {
    expect(wantsPush([{ readyState: OPEN }])).toBe(false);
  });

  it('is true for an open connection whose app has left the screen, until it returns', () => {
    const connection = { readyState: OPEN };
    setAppActive(connection, false);
    expect(wantsPush([connection])).toBe(true);
    setAppActive(connection, true);
    expect(wantsPush([connection])).toBe(false);
  });

  it('is false as long as one device is on screen, and true once none is', () => {
    const phone = { readyState: OPEN };
    const laptop = { readyState: OPEN };
    setAppActive(phone, false);
    expect(wantsPush([phone, laptop])).toBe(false);
    setAppActive(laptop, false);
    expect(wantsPush([phone, laptop])).toBe(true);
  });
});
