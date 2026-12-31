import {
  CHAT_PAGE,
  afterMessagesChanged,
  earlierState,
  newBelowHint,
  showEarlier,
  shownMessages,
} from './chatWindow';

const rows = (n: number) => Array.from({length: n}, (_, i) => `m${i}`);

describe('which messages a chat lays out', () => {
  it('shows the newest 50 of a long chat, in order', () => {
    const shown = shownMessages(rows(120), CHAT_PAGE);
    expect(shown).toHaveLength(50);
    expect(shown[0]).toBe('m70');
    expect(shown[49]).toBe('m119');
  });

  it('shows a short chat whole', () => {
    expect(shownMessages(rows(7), CHAT_PAGE)).toEqual(rows(7));
    expect(shownMessages([], CHAT_PAGE)).toEqual([]);
  });

  it('reveals 50 more with each "Show earlier messages", and never more than there are', () => {
    expect(showEarlier(120, 50)).toBe(100);
    expect(showEarlier(120, 100)).toBe(120);
    expect(showEarlier(120, 120)).toBe(120);
  });
});

describe('what stands above the oldest message shown', () => {
  it('offers the earlier ones while some are not shown', () => {
    expect(earlierState({total: 120, shown: 50, serverLimit: 500})).toBe('more');
  });

  it('says nothing in a chat that fits in the first 50', () => {
    expect(earlierState({total: 50, shown: 50, serverLimit: 500})).toBe('none');
    expect(earlierState({total: 3, shown: 50, serverLimit: 500})).toBe('none');
  });

  it('marks the beginning once everything of a longer chat is shown', () => {
    expect(earlierState({total: 120, shown: 120, serverLimit: 500})).toBe('beginning');
  });

  // The server returns the newest 500 and nothing before them. With 500 loaded
  // there may be more it cannot give: that is not the beginning.
  it('does not call it the beginning when the server may hold more than it returned', () => {
    expect(earlierState({total: 500, shown: 500, serverLimit: 500})).toBe('none');
    expect(earlierState({total: 512, shown: 512, serverLimit: 500})).toBe('none');
  });
});

describe('how many to show after the chat changed', () => {
  it('slides along at the newest message: the oldest rows leave as new ones arrive', () => {
    expect(afterMessagesChanged({shown: 50, prevTotal: 120, total: 123, atEnd: true})).toBe(50);
  });

  it('goes back to 50 at the newest message, even after earlier ones were opened', () => {
    expect(afterMessagesChanged({shown: 150, prevTotal: 200, total: 201, atEnd: true})).toBe(50);
  });

  it('keeps every row in place for someone reading further up: the list only grows below', () => {
    expect(afterMessagesChanged({shown: 150, prevTotal: 200, total: 203, atEnd: false})).toBe(153);
    expect(afterMessagesChanged({shown: 50, prevTotal: 120, total: 121, atEnd: false})).toBe(51);
  });

  it('does not grow when nothing was added, and never shows more than there are', () => {
    expect(afterMessagesChanged({shown: 150, prevTotal: 200, total: 200, atEnd: false})).toBe(150);
    // A reload came back shorter (a deleted conversation, a trimmed history).
    expect(afterMessagesChanged({shown: 150, prevTotal: 200, total: 80, atEnd: false})).toBe(80);
    expect(afterMessagesChanged({shown: 50, prevTotal: 0, total: 0, atEnd: true})).toBe(50);
  });

  it('fills up to 50 when a short chat grows', () => {
    expect(afterMessagesChanged({shown: 50, prevTotal: 3, total: 4, atEnd: true})).toBe(50);
    expect(afterMessagesChanged({shown: 50, prevTotal: 3, total: 4, atEnd: false})).toBe(50);
  });
});

describe('the marker for new messages below', () => {
  it('is read out as a whole sentence, singular and plural', () => {
    expect(newBelowHint(1)).toBe('1 new message. Go to the newest');
    expect(newBelowHint(3)).toBe('3 new messages. Go to the newest');
  });
});
