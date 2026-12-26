import { describe, expect, it } from 'vitest';
import { setAppActive, wantsPush } from '../../server/pushPresence';

const OPEN = 1;
const CLOSED = 3;

describe('wantsPush', () => {
  it('is true when the recipient has no connection, or one that is not open', () => {
    expect(wantsPush(undefined)).toBe(true);
    expect(wantsPush({ readyState: CLOSED })).toBe(true);
  });

  it('is false for an open connection that has said nothing (older apps, the web)', () => {
    expect(wantsPush({ readyState: OPEN })).toBe(false);
  });

  it('is true for an open connection whose app has left the screen, until it returns', () => {
    const connection = { readyState: OPEN };
    setAppActive(connection, false);
    expect(wantsPush(connection)).toBe(true);
    setAppActive(connection, true);
    expect(wantsPush(connection)).toBe(false);
  });

  it('keeps each connection apart', () => {
    const away = { readyState: OPEN };
    const here = { readyState: OPEN };
    setAppActive(away, false);
    expect(wantsPush(here)).toBe(false);
    expect(wantsPush(away)).toBe(true);
  });
});
