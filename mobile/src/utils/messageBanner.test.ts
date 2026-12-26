import {
  BANNER_VISIBLE_MS,
  bannerLabel,
  bannerPlacement,
  nextBanner,
  shouldShowBanner,
  type BannerState,
} from './messageBanner';

const from = (id: string, username: string, over: Record<string, unknown> = {}) => ({
  id: `m-${Math.random()}`,
  senderId: id,
  receiverId: 'me',
  content: 'hello there',
  messageType: 'text',
  sender: {id, username, avatarUrl: null},
  ...over,
});

describe('shouldShowBanner', () => {
  const base = {myId: 'me', route: {name: 'FeedList'}};

  it('shows for a message from someone else while another screen is open', () => {
    expect(shouldShowBanner({...base, message: from('u2', 'WildLion10')})).toBe(true);
  });

  it('never shows for the conversation that is open', () => {
    const route = {name: 'Chat', params: {userId: 'u2'}};
    expect(shouldShowBanner({myId: 'me', route, message: from('u2', 'WildLion10')})).toBe(false);
    // ...but does for someone else while that chat is open.
    expect(shouldShowBanner({myId: 'me', route, message: from('u3', 'QuietMug214')})).toBe(true);
  });

  it('never shows for my own message, or one without a sender', () => {
    expect(shouldShowBanner({...base, message: from('me', 'me')})).toBe(false);
    expect(shouldShowBanner({...base, message: {id: 'x', senderId: 'u2', content: 'hi'}})).toBe(false);
  });

  it('never shows to someone who is not signed in', () => {
    expect(shouldShowBanner({myId: null, route: {name: 'FeedList'}, message: from('u2', 'A')})).toBe(false);
  });
});

describe('nextBanner', () => {
  it('starts with one message: who, and a preview', () => {
    expect(nextBanner(null, from('u2', 'WildLion10', {content: 'Are you coming?'}))).toEqual({
      kind: 'one',
      senderId: 'u2',
      username: 'WildLion10',
      avatarUrl: null,
      preview: 'Are you coming?',
      isVoice: false,
      isBot: false,
      count: 1,
    });
  });

  it('marks a voice message and a bot', () => {
    const voice = nextBanner(null, from('u2', 'QuietMug214', {messageType: 'audio', content: '[Voice Message]'}));
    expect(voice).toMatchObject({isVoice: true, preview: 'Voice message'});
    expect(nextBanner(null, from('b1', 'TriviaBot'))).toMatchObject({isBot: true});
  });

  it('keeps one banner for more messages from the same person: newest text, a count', () => {
    let state: BannerState = nextBanner(null, from('u2', 'WildLion10', {content: 'one'}));
    state = nextBanner(state, from('u2', 'WildLion10', {content: 'two'}));
    state = nextBanner(state, from('u2', 'WildLion10', {content: 'three'}));
    expect(state).toMatchObject({kind: 'one', senderId: 'u2', preview: 'three', count: 3});
  });

  it('turns into one banner for several people, counting each person once', () => {
    let state: BannerState = nextBanner(null, from('u2', 'WildLion10'));
    state = nextBanner(state, from('u3', 'QuietMug214'));
    expect(state).toEqual({kind: 'many', senderIds: ['u2', 'u3']});
    state = nextBanner(state, from('u2', 'WildLion10'));
    state = nextBanner(state, from('u4', 'BraveOtter72'));
    expect(state).toEqual({kind: 'many', senderIds: ['u2', 'u3', 'u4']});
  });

  it('flattens a preview to one line', () => {
    expect(nextBanner(null, from('u2', 'A', {content: 'line one\n\nline two'}))).toMatchObject({
      preview: 'line one line two',
    });
  });
});

describe('bannerLabel', () => {
  it('reads out what the banner means', () => {
    expect(bannerLabel(nextBanner(null, from('u2', 'WildLion10')))).toBe('New message from WildLion10');
    let state: BannerState = nextBanner(null, from('u2', 'WildLion10'));
    state = nextBanner(state, from('u2', 'WildLion10'));
    expect(bannerLabel(state)).toBe('2 new messages from WildLion10');
    expect(bannerLabel(nextBanner(state, from('u3', 'QuietMug214')))).toBe(
      'New messages from 2 people. Opens Chats.',
    );
    expect(bannerLabel(nextBanner(null, from('u2', 'Q', {messageType: 'audio'})))).toBe('Voice message from Q');
  });
});

describe('bannerPlacement', () => {
  it('sits under the status bar on a tab', () => {
    for (const name of ['Discover', 'ConversationsList', 'FeedList', 'DuelsHub', 'ProfileView']) {
      expect(bannerPlacement({name})).toEqual({form: 'full', offset: 8});
    }
  });

  it('sits under the header on a pushed screen, so Back stays free', () => {
    expect(bannerPlacement({name: 'PostDetails'})).toEqual({form: 'full', offset: 64});
    expect(bannerPlacement({name: 'Chat', params: {userId: 'u9'}})).toEqual({form: 'full', offset: 64});
    expect(bannerPlacement(undefined)).toEqual({form: 'full', offset: 64});
  });

  it('is only a quiet marker during a duel', () => {
    expect(bannerPlacement({name: 'Duel'})).toEqual({form: 'compact', offset: 8});
  });
});

describe('timing', () => {
  it('stays up about four seconds', () => {
    expect(BANNER_VISIBLE_MS).toBe(4000);
  });
});
