import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, TextInput} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import {MessageInput} from './MessageInput';

let tree: renderer.ReactTestRenderer | undefined;
afterEach(async () => {
  await act(async () => tree?.unmount());
  tree = undefined;
});

const view = (restore: {text: string} | null) => (
  <PaperProvider theme={cafeLightTheme}>
    <MessageInput onSend={jest.fn()} restore={restore} />
  </PaperProvider>
);
const box = () => tree!.root.findByType(TextInput).props;

it('takes back a message that was not sent, each time one fails', async () => {
  await act(async () => { tree = renderer.create(view(null)); });
  expect(box().value).toBe('');
  await act(async () => tree!.update(view({text: 'hello'})));
  expect(box().value).toBe('hello');

  await act(async () => box().onChangeText(''));
  await act(async () => tree!.update(view({text: 'hello'})));
  expect(box().value).toBe('hello');
});

it('keeps what was typed since, below it', async () => {
  await act(async () => { tree = renderer.create(view(null)); });
  await act(async () => box().onChangeText('and another'));
  await act(async () => tree!.update(view({text: 'hello'})));
  expect(box().value).toBe('hello\nand another');
});
