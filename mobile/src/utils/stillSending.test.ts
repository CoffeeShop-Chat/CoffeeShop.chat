import {withStillSending} from './stillSending';

const row = (id: string, content: string, senderId = 'me') => ({id, senderId, content});

describe('withStillSending', () => {
  it('leaves the loaded chat as it is when nothing is being sent', () => {
    const fresh = [row('a', 'hi')];
    expect(withStillSending(fresh, [row('a', 'hi')])).toBe(fresh);
    expect(withStillSending(fresh, undefined)).toBe(fresh);
  });

  it('keeps a row the server does not have yet', () => {
    const temp = row('temp-1', '3');
    expect(withStillSending([row('a', 'hi')], [row('a', 'hi'), temp])).toEqual([row('a', 'hi'), temp]);
  });

  it('does not take an older message with the same text for it', () => {
    const shown = [row('a', '3'), row('temp-1', '3')];
    expect(withStillSending([row('a', '3')], shown)).toEqual(shown);
  });

  it('does not take the other person saying the same for it', () => {
    const fresh = [row('b', '3', 'them')];
    expect(withStillSending(fresh, [row('temp-1', '3')])).toHaveLength(2);
  });

  it('replaces one temporary row for each that arrived', () => {
    const shown = [row('temp-1', '3'), row('temp-2', '3')];
    expect(withStillSending([row('a', '3')], shown).map(m => m.id)).toEqual(['a', 'temp-2']);
  });
});
