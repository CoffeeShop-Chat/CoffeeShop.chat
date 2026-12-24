/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const status = vi.hoisted(() => ({ full: false, calls: 0 }));
vi.mock('@/lib/signupHold', () => ({
  fetchSignupFull: async () => {
    status.calls++;
    return status.full;
  },
}));

import { TablesFullNotice } from '../../client/src/components/onboarding/TablesFullNotice';

let root: Root | undefined;
let container: HTMLDivElement;
const notice = () => container.querySelector('[data-testid="notice-tables-full"]');
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const after = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('React', React);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  status.full = false;
  status.calls = 0;
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('stays hidden while there is room', async () => {
  await act(async () => { root?.render(React.createElement(TablesFullNotice)); });
  await settle();
  expect(status.calls).toBe(1);
  expect(notice()).toBeNull();
});

it('appears when the server is full and goes away when a place opens', async () => {
  status.full = true;
  await act(async () => { root?.render(React.createElement(TablesFullNotice)); });
  await settle();
  expect(notice()?.textContent).toBe("All tables are full right now. Carry on — we'll seat you as soon as one opens.");
  expect(notice()?.getAttribute('role')).toBe('status');

  status.full = false;
  await after(29_000);
  expect(notice()).not.toBeNull();
  await after(1_000);
  expect(status.calls).toBe(2);
  expect(notice()).toBeNull();
});

it('does not ask while the tab is hidden, and asks again when it returns', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  status.full = true;
  await act(async () => { root?.render(React.createElement(TablesFullNotice)); });
  await after(60_000);
  expect(status.calls).toBe(0);
  expect(notice()).toBeNull();

  visibility.mockReturnValue('visible');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await settle();
  expect(status.calls).toBe(1);
  expect(notice()).not.toBeNull();
  visibility.mockRestore();
});

it('stops asking once it is removed from the page', async () => {
  await act(async () => { root?.render(React.createElement(TablesFullNotice)); });
  await settle();
  await act(async () => { root?.unmount(); });
  root = undefined;
  await after(120_000);
  expect(status.calls).toBe(1);
});
