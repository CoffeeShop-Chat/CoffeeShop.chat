import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';

jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'me', username: 'me', interests: []}}),
}));
jest.mock('./AddFriend', () => ({AddFriend: () => null}));
jest.mock('./BadgeChip', () => ({BadgeChip: () => null}));
jest.mock('./ClickableStarRating', () => ({ClickableStarRating: () => null}));

import {UserCard} from './UserCard';

let tree: renderer.ReactTestRenderer | null = null;

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

const texts = (username: string) => {
  const user = {
    id: 'u1',
    username,
    bio: 'hello there',
    interests: ['Fitness', 'Sports', 'Art', 'Music', 'Movies'],
    matchPercentage: 40,
  } as any;
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <UserCard user={user} onPress={() => {}} />
      </PaperProvider>,
    );
  });
  return tree!.root
    .findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string')
    .map(node => node.props.children as string);
};

// The two bots are given every interest so that they match everyone. Listing
// those on their card says nothing about them (reported 2026-12-25).
describe('UserCard interests', () => {
  it('lists a person’s interests', () => {
    const shown = texts('WildLion10');
    expect(shown).toEqual(expect.arrayContaining(['Fitness', 'Sports', 'Art', 'Music']));
  });

  it('lists none for a bot', () => {
    const shown = texts('TriviaBot');
    expect(shown).toContain('TriviaBot');
    for (const interest of ['Fitness', 'Sports', 'Art', 'Music', 'Movies']) {
      expect(shown).not.toContain(interest);
    }
    expect(shown.some(text => /^\+\d+$/.test(text))).toBe(false);
  });
});
