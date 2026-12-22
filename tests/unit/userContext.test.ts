/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserWithInterests } from '@shared/schema';

vi.mock('@/lib/analytics', () => ({
  trackUserCreated: vi.fn(),
  setUserProperties: vi.fn(),
  analyticsUserProperties: vi.fn(() => ({ user_type: 'anonymous' })),
}));
vi.mock('@/lib/queryClient', () => ({
  queryClient: { clear: vi.fn() },
}));
vi.mock('@/lib/webPush', () => ({
  disableWebPush: vi.fn(async () => undefined),
}));

import { UserProvider, useUser } from '../../client/src/contexts/UserContext';

const returningUser = {
  id: 'returning-user',
  username: 'returning_user',
  interests: [],
} as UserWithInterests;

let root: Root | undefined;
let latestContext: ReturnType<typeof useUser> | undefined;
const storedValues = new Map<string, string>();
const storageMock: Storage = {
  get length() { return storedValues.size; },
  clear: () => storedValues.clear(),
  getItem: (key) => storedValues.get(key) ?? null,
  key: (index) => Array.from(storedValues.keys())[index] ?? null,
  removeItem: (key) => { storedValues.delete(key); },
  setItem: (key, value) => { storedValues.set(key, value); },
};

function Probe() {
  latestContext = useUser();
  return null;
}

function fakeResponse(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('localStorage', storageMock);
  storageMock.clear();
  latestContext = undefined;
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = undefined;
  }
  vi.unstubAllGlobals();
});

describe('UserProvider session restoration', () => {
  it('restores a cookie session when localStorage has no cached user', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      if (input === '/api/users/me') {
        return fakeResponse(200, returningUser);
      }
      return fakeResponse(200, { csrfToken: 'csrf-token' });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const container = document.createElement('div');
    root = createRoot(container);

    await act(async () => {
      root?.render(React.createElement(UserProvider, null, React.createElement(Probe)));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(fetchImpl).toHaveBeenCalledWith('/api/users/me', expect.objectContaining({
      credentials: 'include',
    }));
    expect(latestContext?.user).toEqual(returningUser);
    expect(latestContext?.authReady).toBe(true);
    expect(JSON.parse(localStorage.getItem('user') ?? 'null')).toEqual(returningUser);
  });
});
