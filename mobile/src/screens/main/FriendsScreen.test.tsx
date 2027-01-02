import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '@/theme/cafeQuotidien';

// Friends → three dots → Remove friend, and the button of someone who may not ask.

const mockGet = jest.fn();
const mockDelete = jest.fn();
const mockPost = jest.fn();
jest.mock('@services/apiClient', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}));
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()})}));

import {AddFriend} from '@components/AddFriend';
import {FriendsScreen} from './FriendsScreen';

const person = (id: string, username: string) => ({
  id, username, avatarUrl: null, city: null, country: null, averageRating: 0, ratingCount: 0, isPro: false, interests: [],
});
let friends: ReturnType<typeof person>[];
let status: object;
let tree: renderer.ReactTestRenderer;
let client: QueryClient;

const flush = async (ms = 0) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};
const mount = async (element: React.ReactElement) => {
  client = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <PaperProvider theme={cafeLightTheme}>{element}</PaperProvider>
      </QueryClientProvider>,
    );
  });
  await flush(500);
};
/** Every text and label on screen, one after the other. */
const shown = () =>
  tree.root
    .findAll(node => typeof node.type === 'string')
    .flatMap(node => [node.props.accessibilityLabel, ...node.children])
    .filter(part => typeof part === 'string')
    .join('|');
const press = async (match: (props: any) => boolean) => {
  const target = tree.root.findAll(node => match(node.props) && typeof node.props.onPress === 'function')[0];
  await act(async () => {
    target.props.onPress();
  });
  await flush(500);
};
const askToRemove = async (username: string) => {
  await press(props => props.accessibilityLabel === `More options for ${username}`);
  await press(props => props.title === 'Remove friend');
};

beforeEach(() => {
  jest.useFakeTimers();
  friends = [person('u1', 'CopperKettle-42'), person('u2', 'SwiftPhoenix63')];
  status = {status: 'none', canRequest: true};
  mockPost.mockReset();
  mockGet.mockReset().mockImplementation(async (url: string) =>
    url === '/api/friends' ? {friends} : url === '/api/friends/requests' ? {requests: []} : status,
  );
  mockDelete.mockReset().mockImplementation(async () => {
    friends = friends.filter(friend => friend.id !== 'u2');
    return {ok: true};
  });
});
afterEach(async () => {
  await act(async () => tree.unmount());
  client.clear();
  jest.useRealTimers();
});

it('asks first, and Cancel changes nothing', async () => {
  await mount(<FriendsScreen />);
  await askToRemove('SwiftPhoenix63');
  expect(shown()).toContain('Remove SwiftPhoenix63 as a friend?');
  expect(mockDelete).not.toHaveBeenCalled();
  await press(props => props.testID === 'remove-friend-cancel');
  expect(shown()).not.toContain('as a friend?');
  expect(mockDelete).not.toHaveBeenCalled();
});

it('removes the person, says so for a while, and the card is gone', async () => {
  await mount(<FriendsScreen />);
  await askToRemove('SwiftPhoenix63');
  await press(props => props.testID === 'remove-friend-confirm');
  expect(mockDelete).toHaveBeenCalledWith('/api/friends/u2');
  expect(shown()).not.toContain('More options for SwiftPhoenix63');
  expect(shown()).toContain('More options for CopperKettle-42');
  expect(shown()).toContain('SwiftPhoenix63 is no longer on your friends list.');
  await flush(6000);
  expect(shown()).not.toContain('no longer on your friends list');
});

it('a failure stays in the dialog and can be tried again', async () => {
  mockDelete.mockRejectedValueOnce(new Error('Network request failed'));
  await mount(<FriendsScreen />);
  await askToRemove('SwiftPhoenix63');
  await press(props => props.testID === 'remove-friend-confirm');
  expect(shown()).toContain('Couldn’t remove SwiftPhoenix63.');
  expect(shown()).toContain('More options for SwiftPhoenix63');
  await press(props => props.testID === 'remove-friend-confirm');
  expect(shown()).not.toContain('More options for SwiftPhoenix63');
});

describe('Add friend', () => {
  const addButton = () =>
    tree.root.findAll(node => node.props.icon === 'account-plus' && 'disabled' in node.props)[0];

  it('is greyed out, with the reason, when only the other person may ask', async () => {
    status = {status: 'none', canRequest: false};
    await mount(<AddFriend userId="u2" username="SwiftPhoenix63" />);
    expect(addButton().props.disabled).toBe(true);
    expect(shown()).toContain('Only SwiftPhoenix63 can send a request.');
  });

  it.each([{status: 'none', canRequest: true}, {status: 'none'}])('can be used with %j', async reply => {
    status = reply;
    await mount(<AddFriend userId="u2" username="SwiftPhoenix63" />);
    expect(addButton().props.disabled).toBe(false);
    expect(shown()).not.toContain('can send a request');
  });

  it('greys itself out when the server refuses', async () => {
    await mount(<AddFriend userId="u2" username="SwiftPhoenix63" />);
    status = {status: 'none', canRequest: false};
    mockPost.mockRejectedValueOnce(new Error('403: Only SwiftPhoenix63 can send a friend request.'));
    await press(props => props.icon === 'account-plus');
    expect(addButton().props.disabled).toBe(true);
  });
});
