import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';

jest.mock('@services/apiClient', () => {
  const client = {get: jest.fn(), post: jest.fn()};
  return {__esModule: true, default: client, apiClient: client};
});

import {ClickableStarRating} from './ClickableStarRating';
import {RateUserDialog} from './RateUserDialog';

const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;
let tree: renderer.ReactTestRenderer;
let client: QueryClient;

const settle = () => act(async () => { await new Promise<void>(resolve => setTimeout(() => resolve(), 20)); });
const texts = () => tree.root
  .findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string')
  .map(node => node.props.children as string);

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
});

// Seen on a Pixel, 2026-12-26: a rating given from the person sheet was saved,
// and the card behind it went on saying "No ratings yet".
it('shows a rating given in the Rate dialog without being mounted again', async () => {
  let stored = {rating: 0, count: 0};
  get.mockImplementation(async (url: string) => (url.includes('can-rate') ? {canRate: true} : stored));
  post.mockImplementation(async () => { stored = {rating: 4, count: 1}; return {success: true}; });
  client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity, staleTime: Infinity}, mutations: {gcTime: Infinity}}});
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <PaperProvider theme={cafeLightTheme}>
          <ClickableStarRating userId="lion" currentUserId="me" />
          <RateUserDialog visible userId="lion" username="WildLion10" onDismiss={() => {}} />
        </PaperProvider>
      </QueryClientProvider>,
    );
  });
  await settle();
  expect(texts()).toContain('No ratings yet');

  const star = tree.root.findAll(node => node.props.testID === 'rate-4' && typeof node.props.onPress === 'function')[0];
  await act(async () => { star.props.onPress(); });
  await settle();
  expect(texts()).toContain('4.0');
  expect(texts()).not.toContain('No ratings yet');
});
