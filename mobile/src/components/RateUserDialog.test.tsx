import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '@/theme/cafeQuotidien';

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('@services/apiClient', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
}));

import {RateUserDialog} from './RateUserDialog';
import {notYetMessage, rateErrorMessage, savedMessage} from '@utils/rateUser';

const mounted: {tree: renderer.ReactTestRenderer; client: QueryClient}[] = [];
afterEach(() => {
  for (const {tree, client} of mounted.splice(0)) {
    act(() => tree.unmount());
    client.clear();
  }
});
beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
});

const flush = async () => {
  await act(async () => {
    await new Promise<void>(resolve => setTimeout(() => resolve(), 0));
  });
};

const open = async (onDismiss = jest.fn()) => {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}, mutations: {retry: false, gcTime: 0}}});
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <PaperProvider theme={cafeLightTheme}>
          <RateUserDialog visible userId="u2" username="WildLion10" onDismiss={onDismiss} />
        </PaperProvider>
      </QueryClientProvider>,
    );
  });
  mounted.push({tree, client});
  await flush();
  await flush();
  const text = (testID: string) => {
    const found = tree.root.findAll(node => node.props.testID === testID && typeof node.type === 'string');
    return found.length ? found[0].props.children : null;
  };
  const has = (testID: string) => tree.root.findAll(node => node.props.testID === testID).length > 0;
  const press = async (testID: string) => {
    const target = tree.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0];
    await act(async () => target.props.onPress());
    await flush();
    await flush();
  };
  return {text, has, press, onDismiss};
};

// The sheet's "Rate" used Alert.prompt: iOS only, so nothing happened on
// Android, and on iOS the rating was never sent (found 2026-12-25).
describe('RateUserDialog', () => {
  it('someone you have chatted with: five choices, and the pick is sent to the server', async () => {
    mockGet.mockResolvedValue({canRate: true});
    mockPost.mockResolvedValue({success: true});
    const {text, has, press} = await open();
    expect(mockGet).toHaveBeenCalledWith('/api/ratings/can-rate/u2');
    expect(text('rate-title')).toBe('Rate WildLion10');
    for (const stars of [1, 2, 3, 4, 5]) expect(has(`rate-${stars}`)).toBe(true);
    await press('rate-4');
    expect(mockPost).toHaveBeenCalledWith('/api/ratings', {ratedUserId: 'u2', conversationPartnerId: 'u2', rating: 4});
    expect(text('rate-message')).toBe('You rated WildLion10 4 stars.');
    expect(has('rate-4')).toBe(false);
  });

  it('someone you have not chatted with yet: says why, and offers no stars', async () => {
    mockGet.mockResolvedValue({canRate: false});
    const {text, has} = await open();
    expect(text('rate-message')).toBe('You can rate WildLion10 once the two of you have chatted.');
    expect(has('rate-5')).toBe(false);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('a refusal or a failure is said in the dialog, and the stars stay for another try', async () => {
    mockGet.mockResolvedValue({canRate: true});
    mockPost.mockRejectedValue(Object.assign(new Error('nope'), {status: 500}));
    const {text, has, press} = await open();
    await press('rate-5');
    expect(text('rate-message')).toBe('Your rating was not saved. Check your connection and try again.');
    expect(has('rate-5')).toBe(true);
  });

  it('closes on request', async () => {
    mockGet.mockResolvedValue({canRate: true});
    const {press, onDismiss} = await open();
    await press('rate-close');
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('the words', () => {
  it('explain a refusal by its cause', () => {
    expect(rateErrorMessage({status: 403}, 'A')).toBe(notYetMessage('A'));
    expect(rateErrorMessage({status: 429}, 'A')).toBe('You have rated a lot in a short time. Try again later.');
    expect(rateErrorMessage(new Error('x'), 'A')).toBe('Your rating was not saved. Check your connection and try again.');
  });
  it('count stars in words', () => {
    expect(savedMessage(1, 'A')).toBe('You rated A 1 star.');
    expect(savedMessage(5, 'A')).toBe('You rated A 5 stars.');
  });
});

describe('the sheet\'s Rate action', () => {
  const fs = require('fs');
  const path = require('path');
  const src = path.resolve(path.dirname(expect.getState().testPath as string), '..');
  const read = (file: string): string => fs.readFileSync(path.join(src, file), 'utf8');

  it('opens this dialog from Discover and from the chat, never an iOS-only prompt', () => {
    const discover = read('screens/main/ActiveUsersScreen.tsx');
    expect(discover).not.toMatch(/Alert\.prompt\(/);
    expect(discover).toContain('<RateUserDialog');
    expect(discover).toMatch(/const handleRate = \(\) => \{[\s\S]*?setRateOpen\(true\);/);
    const chat = read('screens/main/ChatScreen.tsx');
    expect(chat).toContain('onRate={() => setRateOpen(true)}');
    expect(chat).toContain('<RateUserDialog');
  });
});
