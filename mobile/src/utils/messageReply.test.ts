import {
  REPLY_PREVIEW_LENGTH,
  SWIPE_REPLY_DISTANCE,
  SWIPE_REPLY_MAX,
  canReplyTo,
  claimsSwipe,
  localReplyPreview,
  quoteAccessibilityLabel,
  quoteName,
  quoteText,
  replyBarLabel,
  shouldStartReply,
  swipeOffset,
} from './messageReply';

const message = (over: Record<string, unknown> = {}) =>
  ({
    id: 'm1',
    senderId: 'them',
    receiverId: 'me',
    content: 'Doors at 7.',
    messageType: 'text',
    ...over,
  }) as any;

describe('the swipe that starts a reply', () => {
  it('is claimed only by a clearly sideways drag to the right', () => {
    expect(claimsSwipe(20, 2)).toBe(true);
    // Scrolling the chat, a small wobble, or a drag to the left are not a reply.
    expect(claimsSwipe(20, 18)).toBe(false);
    expect(claimsSwipe(6, 0)).toBe(false);
    expect(claimsSwipe(-40, 0)).toBe(false);
  });

  it('starts the reply once the bubble has moved far enough', () => {
    expect(shouldStartReply(SWIPE_REPLY_DISTANCE - 1)).toBe(false);
    expect(shouldStartReply(SWIPE_REPLY_DISTANCE)).toBe(true);
  });

  it('moves the bubble with the finger, within limits', () => {
    expect(swipeOffset(-30)).toBe(0);
    expect(swipeOffset(40)).toBe(40);
    expect(swipeOffset(500)).toBe(SWIPE_REPLY_MAX);
  });
});

describe('canReplyTo', () => {
  const person = {botChat: false, paused: false};

  it('allows a delivered message in a conversation with a person', () => {
    expect(canReplyTo(message(), person)).toBe(true);
  });

  it('refuses in a bot chat, a paused conversation, or for a message still being sent', () => {
    expect(canReplyTo(message(), {...person, botChat: true})).toBe(false);
    expect(canReplyTo(message(), {...person, paused: true})).toBe(false);
    expect(canReplyTo(message({id: 'temp-1'}), person)).toBe(false);
  });
});

describe('what a quote says', () => {
  it('names the author: You for your own message, otherwise the other person', () => {
    expect(quoteName({senderId: 'me'}, 'me', 'WildLion10')).toBe('You');
    expect(quoteName({senderId: 'them'}, 'me', 'WildLion10')).toBe('WildLion10');
  });

  it('shows the line, or names a voice message', () => {
    expect(quoteText({preview: 'Doors at 7.', kind: 'text'})).toBe('Doors at 7.');
    expect(quoteText({preview: '', kind: 'voice'})).toBe('Voice message');
  });

  it('labels the bar above the text box', () => {
    expect(replyBarLabel(message(), 'me', 'WildLion10')).toBe('Replying to WildLion10');
    expect(replyBarLabel(message({senderId: 'me'}), 'me', 'WildLion10')).toBe('Replying to yourself');
  });

  it('reads as one sentence to a screen reader', () => {
    expect(
      quoteAccessibilityLabel({senderId: 'them', preview: 'Doors at 7.', kind: 'text'}, 'me', 'WildLion10'),
    ).toBe('Go to the message from WildLion10: Doors at 7.');
    expect(
      quoteAccessibilityLabel({senderId: 'me', preview: '', kind: 'voice'}, 'me', 'WildLion10'),
    ).toBe('Go to your message: Voice message');
  });
});

// Shown only until the server's copy of the sent message arrives; it must read
// the same so the bubble does not visibly change.
describe('localReplyPreview', () => {
  it('matches what the server builds', () => {
    expect(localReplyPreview(message({content: ' a\n\n b  c '}))).toEqual({
      id: 'm1',
      senderId: 'them',
      preview: 'a b c',
      kind: 'text',
    });
    const long = localReplyPreview(message({content: 'x'.repeat(400)})).preview;
    expect(long).toHaveLength(REPLY_PREVIEW_LENGTH);
    expect(long.endsWith('…')).toBe(true);
    expect(localReplyPreview(message({messageType: 'audio', content: '[Voice Message]'}))).toEqual({
      id: 'm1',
      senderId: 'them',
      preview: '',
      kind: 'voice',
    });
  });
});
