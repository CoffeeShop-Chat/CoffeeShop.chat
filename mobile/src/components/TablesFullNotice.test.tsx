import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';

const mockStatus = {full: false, calls: 0};
let mockActive = true;
jest.mock('@services/signupStatusApi', () => ({
  fetchSignupFull: async () => {
    mockStatus.calls++;
    return mockStatus.full;
  },
}));
jest.mock('@/hooks/useAppActive', () => ({useAppActive: () => mockActive}));

import {TablesFullNotice} from './TablesFullNotice';

let tree: renderer.ReactTestRenderer | undefined;
const element = () => (
  <PaperProvider theme={cafeLightTheme}>
    <TablesFullNotice />
  </PaperProvider>
);
const mount = async () => {
  await act(async () => {
    tree = renderer.create(element());
  });
};
const notice = () => tree!.root.findAll(n => n.props.testID === 'notice-tables-full');
const after = (ms: number) => act(async () => {
  jest.advanceTimersByTime(ms);
});

beforeEach(() => {
  jest.useFakeTimers();
  mockStatus.full = false;
  mockStatus.calls = 0;
  mockActive = true;
});

afterEach(async () => {
  await act(async () => {
    tree?.unmount();
  });
  tree = undefined;
  jest.useRealTimers();
});

it('stays hidden while there is room', async () => {
  await mount();
  expect(mockStatus.calls).toBe(1);
  expect(notice()).toHaveLength(0);
});

it('appears when the server is full and goes away when a place opens', async () => {
  mockStatus.full = true;
  await mount();
  expect(notice().length).toBeGreaterThan(0);
  expect(JSON.stringify(tree!.toJSON())).toContain("All tables are full right now. Carry on — we'll seat you as soon as one opens.");

  mockStatus.full = false;
  await after(29_000);
  expect(notice().length).toBeGreaterThan(0);
  await after(1_000);
  expect(mockStatus.calls).toBe(2);
  expect(notice()).toHaveLength(0);
});

it('does not ask while the app is in the background, and asks again when it returns', async () => {
  mockActive = false;
  mockStatus.full = true;
  await mount();
  await after(120_000);
  expect(mockStatus.calls).toBe(0);
  expect(notice()).toHaveLength(0);

  mockActive = true;
  await act(async () => {
    tree!.update(element());
  });
  expect(mockStatus.calls).toBe(1);
  expect(notice().length).toBeGreaterThan(0);
});

it('asks once per interval however many screens show it', async () => {
  mockStatus.full = true;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <TablesFullNotice />
        <TablesFullNotice />
        <TablesFullNotice />
      </PaperProvider>,
    );
  });
  expect(mockStatus.calls).toBe(1);
  expect(tree!.root.findAll(n => n.props.testID === 'notice-tables-full' && typeof n.type === 'string')).toHaveLength(3);
  await after(30_000);
  expect(mockStatus.calls).toBe(2);
});

it('stops asking once it is removed', async () => {
  await mount();
  await act(async () => {
    tree?.unmount();
  });
  tree = undefined;
  await after(120_000);
  expect(mockStatus.calls).toBe(1);
});
