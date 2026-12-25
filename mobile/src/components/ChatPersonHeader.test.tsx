import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';
import {ChatPersonHeader} from './ChatPersonHeader';
import {ChatIntroCard} from './ChatIntroCard';

let tree: renderer.ReactTestRenderer | null = null;
afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

const mount = (element: React.ReactElement) => {
  act(() => {
    tree = renderer.create(<PaperProvider theme={cafeLightTheme}>{element}</PaperProvider>);
  });
  const root = tree!.root;
  const text = (testID: string) => {
    const found = root.findAll(node => node.props.testID === testID && typeof node.type === 'string');
    return found.length ? found[0].props.children : null;
  };
  const has = (testID: string) => root.findAll(node => node.props.testID === testID).length > 0;
  return {root, text, has};
};

const otter = {
  id: 'u2',
  username: 'QuietOtter58',
  avatarUrl: null,
  ageRange: '26-35',
  gender: 'Female',
  bio: 'Night-shift nurse. Talks about films and football.',
  interests: ['Movies', 'Sports', 'Travel'],
  sharedInterests: ['Movies'],
  matchPercentage: 60,
  distance: 10,
  distanceBand: 'under10' as const,
  averageRating: 480, // the stored form: the average times 100
  ratingCount: 12,
  lastActive: new Date().toISOString(),
} as any;

// The chat window used to show a name and nothing else: to remember who that
// was you had to go back to Discover (founder, 2026-12-25).
describe('ChatPersonHeader', () => {
  it('shows who this is: name, one line of facts, and the online dot', () => {
    const {text, has} = mount(<ChatPersonHeader username="QuietOtter58" person={otter} onPress={() => {}} />);
    expect(text('chat-header-name')).toBe('QuietOtter58');
    expect(text('chat-header-line')).toBe('26-35 · Female · 60% match');
    expect(has('chat-header-online')).toBe(true);
    expect(has('chat-header-bot')).toBe(false);
  });

  it('is one button that opens the card', () => {
    const onPress = jest.fn();
    const {root} = mount(<ChatPersonHeader username="QuietOtter58" person={otter} onPress={onPress} />);
    const button = root.findAll(node => node.props.testID === 'chat-header-person' && typeof node.props.onPress === 'function')[0];
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('QuietOtter58, 26-35, Female, 60% match. Show profile');
    act(() => button.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('no dot for someone who hides their status or has been away', () => {
    expect(mount(<ChatPersonHeader username="QuietOtter58" person={{...otter, lastActive: null}} onPress={() => {}} />).has('chat-header-online')).toBe(false);
    act(() => tree?.unmount());
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    expect(mount(<ChatPersonHeader username="QuietOtter58" person={{...otter, lastActive: hourAgo}} onPress={() => {}} />).has('chat-header-online')).toBe(false);
  });

  it('before the card has loaded: the name alone, and nothing to press', () => {
    const {text, has} = mount(<ChatPersonHeader username="QuietOtter58" person={null} onPress={() => {}} />);
    expect(text('chat-header-name')).toBe('QuietOtter58');
    expect(has('chat-header-line')).toBe(false);
    expect(has('chat-header-person')).toBe(false);
  });

  it('a bot shows its stamp and what it does, and has no card', () => {
    const {text, has} = mount(<ChatPersonHeader username="TriviaBot" person={null} onPress={() => {}} />);
    expect(text('chat-header-bot')).toBe('BOT');
    expect(text('chat-header-line')).toBe('Trivia games · always here');
    expect(has('chat-header-person')).toBe(false);
    expect(has('chat-header-online')).toBe(false);
  });
});

describe('ChatIntroCard', () => {
  it('opens a new conversation with the whole card', () => {
    const {text, root} = mount(<ChatIntroCard person={otter} />);
    expect(text('chat-intro-where')).toBe('26-35 · Female · under 10 km');
    expect(text('chat-intro-bio')).toBe('Night-shift nurse. Talks about films and football.');
    expect(text('chat-intro-hint')).toBe('You both like Movies. Say hello.');
    const words = root.findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string').map(node => node.props.children);
    expect(words).toEqual(expect.arrayContaining(['QuietOtter58', '4.8 from 12 ratings', 'Movies', 'Sports', 'Travel']));
  });

  it('marks the interests the two people share', () => {
    const {root} = mount(<ChatIntroCard person={otter} />);
    const shared = root.findAll(node => node.props.testID === 'chat-intro-shared' && typeof node.type === 'string');
    const others = root.findAll(node => node.props.testID === 'chat-intro-interest' && typeof node.type === 'string');
    expect(shared).toHaveLength(1);
    expect(others).toHaveLength(2);
  });

  it('says only what is known: no bio, no location, nothing shared', () => {
    const {text, has} = mount(
      <ChatIntroCard person={{...otter, ageRange: 'Prefer not to say', gender: null, bio: null, distance: null, distanceBand: null, sharedInterests: [], ratingCount: 0, averageRating: 0}} />,
    );
    expect(tree!.root.findAllByProps({testID: 'chat-intro-where'})).toHaveLength(0);
    expect(has('chat-intro-bio')).toBe(false);
    expect(text('chat-intro-hint')).toBe('Say hello.');
  });
});
