import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {ChatScreen} from './ChatScreen';
import {ChatPersonHeader} from '@components/ChatPersonHeader';
import {RemoveFriendDialog} from '@components/RemoveFriendDialog';

// The person's card in a chat: "Remove friend" for friends only, and never from
// an old answer. The app keeps answers for ever by default, and no event says
// that the other person ended the friendship (found in review, 2027-01-02).

const mockStatus = jest.fn();
jest.mock('@services/friendsApi', () => ({
  friendStatusQuery: (id: string) => ({queryKey: ['friend-status', id], queryFn: () => mockStatus(id)}),
}));
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {get: async () => [], post: async () => ({}), delete: jest.fn()},
}));
jest.mock('@contexts/UserContext', () => ({useUser: () => ({user: {id: 'me', username: 'me'}})}));
jest.mock('@services/personCardApi', () => ({
  personCardApi: {get: async () => ({id: 'u2', username: 'SwiftPhoenix63', interests: []})},
}));
const mockSheet: {props: any} = {props: null};
jest.mock('@components/UserActionsMenu', () => ({
  UserActionsMenu: (props: any) => {
    mockSheet.props = props;
    return null;
  },
}));
jest.mock('@components/RemoveFriendDialog', () => ({RemoveFriendDialog: () => null}));
jest.mock('@components/ChatPersonHeader', () => ({ChatPersonHeader: () => null}));
jest.mock('@components/AddFriend', () => ({AddFriend: () => null}));
jest.mock('@components/MessageBubble', () => ({MessageBubble: () => null}));
jest.mock('@components/MessageInput', () => ({MessageInput: () => null}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
  useIsFocused: () => true,
  useRoute: () => ({params: {userId: 'u2', username: 'SwiftPhoenix63'}}),
}));
jest.mock('@contexts/WebSocketContext', () => {
  const value = {
    isConnected: true, onMessage: () => () => {}, onMessagesRead: () => () => {}, onTyping: () => () => {},
    sendTyping: () => {}, checkConnection: () => {},
  };
  return {useWebSocket: () => value};
});
jest.mock('@services/analytics', () => ({
  trackScreenView: jest.fn(), trackChatSessionStart: jest.fn(), trackChatMessage: jest.fn(),
}));
jest.mock('../../hooks/useAudioPlayer', () => ({
  useAudioPlayer: () => ({isPlaying: false, currentPosition: 0, play: jest.fn(), pause: jest.fn(), currentlyPlayingId: null}),
}));

let tree: renderer.ReactTestRenderer;
let client: QueryClient;
const settle = (ms = 200) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const openCard = async () => {
  await act(async () => tree.root.findByType(ChatPersonHeader).props.onPress());
  await settle();
};

beforeEach(async () => {
  jest.useFakeTimers();
  mockStatus.mockReset().mockResolvedValue({status: 'friends'});
  client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <PaperProvider theme={cafeLightTheme}><ChatScreen /></PaperProvider>
      </QueryClientProvider>,
    );
  });
  await settle();
});
afterEach(async () => {
  await act(async () => tree.unmount());
  client.clear();
  jest.useRealTimers();
});

it('asks nothing until the card is open, then offers it to friends', async () => {
  expect(mockStatus).not.toHaveBeenCalled();
  await openCard();
  await act(async () => mockSheet.props.onRemoveFriend());
  expect(tree.root.findByType(RemoveFriendDialog).props).toMatchObject({userId: 'u2', username: 'SwiftPhoenix63'});
});

it('does not offer it once the other person has ended the friendship', async () => {
  await openCard();
  expect(mockSheet.props.onRemoveFriend).toBeDefined();
  await act(async () => mockSheet.props.onDismiss());
  mockStatus.mockResolvedValue({status: 'none', canRequest: false});
  await settle(60000);
  await openCard();
  expect(mockSheet.props.onRemoveFriend).toBeUndefined();
});
