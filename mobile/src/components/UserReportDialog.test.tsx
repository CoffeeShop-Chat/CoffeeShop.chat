import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Alert} from 'react-native';
import {PaperProvider, Button, Checkbox, TextInput} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import {UserReportDialog} from './UserReportDialog';

const mockPost = jest.fn();
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {post: (...args: unknown[]) => mockPost(...args)},
}));

const onDismiss = jest.fn();
const onSubmitted = jest.fn();
let tree: renderer.ReactTestRenderer;
const mount = async (context: 'profile' | 'conversation') => {
  const client = new QueryClient({
    defaultOptions: {queries: {gcTime: Infinity}, mutations: {gcTime: Infinity}},
  });
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <PaperProvider theme={cafeLightTheme}>
          <UserReportDialog
            userId="target"
            username="Jamie"
            context={context}
            onDismiss={onDismiss}
            onSubmitted={onSubmitted}
          />
        </PaperProvider>
      </QueryClientProvider>,
    );
  });
};
const submit = () =>
  tree.root.findAllByType(Button).find(b => b.props.loading !== undefined)!;
const toggle = (label: string) =>
  act(() => {
    tree.root
      .findAllByType(Checkbox.Item)
      .find(c => c.props.label === label)!
      .props.onPress();
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.restoreAllMocks();
});

it('submits a chat report with an explicit block and confirms the server result', async () => {
  mockPost.mockResolvedValueOnce({blockApplied: true});
  await mount('conversation');
  expect(submit().props.disabled).toBe(true);
  toggle('Threats of violence or harm');
  toggle('Also block this person');
  await act(async () => submit().props.onPress());
  expect(mockPost).toHaveBeenCalledWith('/api/users/report', {
    reportedUserId: 'target',
    contextType: 'conversation',
    blockUser: true,
    reasons: ['Threats of violence or harm'],
    customReason: null,
  });
  expect(onSubmitted).toHaveBeenCalledWith(true);
  expect(onDismiss).toHaveBeenCalled();
});

it('requires details for Other, keeps input on failure and never infers a block', async () => {
  mockPost
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({success: true});
  await mount('profile');
  toggle('Something else (please explain below)');
  expect(submit().props.disabled).toBe(true);
  act(() => {
    tree.root.findByType(TextInput).props.onChangeText('  private details  ');
  });
  await act(async () => submit().props.onPress());
  expect(onDismiss).not.toHaveBeenCalled();
  expect(onSubmitted).not.toHaveBeenCalled();
  await act(async () => submit().props.onPress());
  expect(mockPost).toHaveBeenLastCalledWith(
    '/api/users/report',
    expect.objectContaining({
      contextType: 'profile',
      customReason: 'private details',
      blockUser: false,
    }),
  );
  expect(onSubmitted).toHaveBeenCalledWith(false);
});
