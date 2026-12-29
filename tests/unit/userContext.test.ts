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

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { UserProvider, useUser } from '../../client/src/contexts/UserContext';
import { queryClient } from '@/lib/queryClient';
import { disableWebPush } from '@/lib/webPush';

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

// Launch review R21 (2026-12-26): after a successful account deletion the page
// went on to call the normal sign-out, and every request that then came back
// 401 called it again — on production, three POST /api/logout answered 401
// after one DELETE /api/users/me. The server has already ended the session by
// then, so there is nothing to sign out of.
describe('UserProvider: ending a session', () => {
  type Answers = { me?: () => Response; logout?: () => Response | Promise<Response> };
  let sent: string[];

  async function renderProvider(answers: Answers = {}) {
    sent = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(`${init?.method ?? 'GET'} ${String(input)}`);
      if (input === '/api/users/me') return answers.me?.() ?? fakeResponse(200, returningUser);
      if (input === '/api/logout') return (await answers.logout?.()) ?? fakeResponse(200, { message: 'ok' });
      return fakeResponse(200, { csrfToken: 'csrf-token', userId: returningUser.id });
    }));
    root = createRoot(document.createElement('div'));
    await act(async () => {
      root?.render(React.createElement(UserProvider, null, React.createElement(Probe)));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  const signOutRequests = () => sent.filter((call) => call === 'POST /api/logout').length;

  beforeEach(() => {
    vi.mocked(disableWebPush).mockClear();
    vi.mocked(queryClient.clear).mockReset();
  });

  it('forgets a deleted account without asking the server to sign out', async () => {
    await renderProvider();
    expect(latestContext?.user).toEqual(returningUser);

    await act(async () => { latestContext?.forgetSession(); });

    expect(signOutRequests()).toBe(0);
    expect(disableWebPush).not.toHaveBeenCalled();
    expect(latestContext?.user).toBeNull();
    expect(latestContext?.csrfToken).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
    expect(queryClient.clear).toHaveBeenCalled();
  });

  // Changing the address is handled at once (React treats "hashchange" as
  // urgent), ahead of an ordinary state change made a moment earlier. So the
  // signed-in screens drew one more time against the emptied cache, and asked
  // for the feed, the unread count and the duel count with a dead session:
  // three 401s after every deletion and sign-out, seen on production.
  it('has the signed-in screens gone before it returns', async () => {
    await renderProvider();
    let userRightAfter: unknown = 'not read';

    await act(async () => {
      latestContext?.forgetSession();
      userRightAfter = latestContext?.user;
    });

    expect(userRightAfter).toBeNull();
  });

  it('empties the cache only after the signed-in screens are gone', async () => {
    await renderProvider();
    let userWhenCacheEmptied: unknown = 'never emptied';
    vi.mocked(queryClient.clear).mockImplementation(() => { userWhenCacheEmptied = latestContext?.user; });

    await act(async () => { latestContext?.forgetSession(); });

    expect(userWhenCacheEmptied).toBeNull();
  });

  it('does not sign out when a request comes back 401 after the account was deleted', async () => {
    await renderProvider();
    await act(async () => { latestContext?.forgetSession(); });

    // What the session-expired handler does for each late 401.
    await act(async () => { await latestContext?.logout(); await latestContext?.logout(); });

    expect(signOutRequests()).toBe(0);
  });

  it('sends one sign-out request when several are asked for at once', async () => {
    const unanswered: Array<(response: Response) => void> = [];
    await renderProvider({ logout: () => new Promise<Response>((resolve) => { unanswered.push(resolve); }) });

    await act(async () => {
      const first = latestContext?.logout();
      const second = latestContext?.logout();
      const third = latestContext?.logout();
      await new Promise((resolve) => setTimeout(resolve, 0));
      unanswered.forEach((answer) => answer(fakeResponse(200, { message: 'ok' })));
      await Promise.all([first, second, third]);
    });

    expect(signOutRequests()).toBe(1);
    expect(latestContext?.user).toBeNull();
  });

  it('does not sign out again when a request comes back 401 after a finished sign-out', async () => {
    await renderProvider();
    await act(async () => { await latestContext?.logout(); });
    expect(signOutRequests()).toBe(1);

    await act(async () => { await latestContext?.logout(); });

    expect(signOutRequests()).toBe(1);
  });

  it('signs out on the server again once someone has signed in again', async () => {
    await renderProvider();
    await act(async () => { await latestContext?.logout(); });
    await act(async () => { latestContext?.setUser(returningUser); });

    await act(async () => { await latestContext?.logout(); });

    expect(signOutRequests()).toBe(2);
    expect(latestContext?.user).toBeNull();
  });

  it('still signs out on the server when the account is under review and no profile is loaded', async () => {
    await renderProvider({ me: () => fakeResponse(403, { code: 'SAFETY_REVIEW' }) });
    expect(latestContext?.user).toBeNull();
    expect(latestContext?.underReview).toBe(true);

    await act(async () => { await latestContext?.logout(); });

    expect(signOutRequests()).toBe(1);
    expect(latestContext?.underReview).toBe(false);
  });

  // A second open tab learned that the session was over only from its next
  // request: a 401, then one more sign-out request answered 401. Each tab now
  // tells the others through localStorage, which only other tabs hear.
  describe('with a second tab open', () => {
    const fromAnotherTab = (key: string, newValue: string | null) =>
      act(async () => { window.dispatchEvent(new StorageEvent('storage', { key, newValue })); });

    it('tells the other tabs when the session ends here', async () => {
      await renderProvider();
      expect(localStorage.getItem('session-ended')).toBeNull();

      await act(async () => { await latestContext?.logout(); });

      expect(localStorage.getItem('session-ended')).toMatch(/^\d+$/);
    });

    it('tells them after a deleted account too', async () => {
      await renderProvider();

      await act(async () => { latestContext?.forgetSession(); });

      expect(localStorage.getItem('session-ended')).toMatch(/^\d+$/);
    });

    it('ends the session here, without a request, when another tab says it ended', async () => {
      await renderProvider();
      const before = sent.length;

      await fromAnotherTab('session-ended', '1767000000000');

      expect(latestContext?.user).toBeNull();
      expect(localStorage.getItem('user')).toBeNull();
      expect(queryClient.clear).toHaveBeenCalled();
      expect(sent.slice(before)).toEqual([]);
    });

    it('does not pass the news back to the tab it came from', async () => {
      await renderProvider();

      await fromAnotherTab('session-ended', '1767000000000');

      expect(localStorage.getItem('session-ended')).toBeNull();
    });

    it('does nothing when it holds no session', async () => {
      await renderProvider({ me: () => fakeResponse(401, { message: 'Not signed in' }) });
      expect(latestContext?.user).toBeNull();
      vi.mocked(queryClient.clear).mockClear();

      await fromAnotherTab('session-ended', '1767000000000');

      expect(queryClient.clear).not.toHaveBeenCalled();
      expect(signOutRequests()).toBe(0);
    });

    it('ignores what other tabs store under other names', async () => {
      await renderProvider();

      await fromAnotherTab('analytics-consent', 'granted');
      await fromAnotherTab('session-ended', null);

      expect(latestContext?.user).toEqual(returningUser);
    });
  });

  it('the Profile tab forgets the session after a confirmed deletion instead of signing out', () => {
    const source = readFileSync(path.resolve(__dirname, '../../client/src/components/profile/ProfileTab.tsx'), 'utf8');
    const handler = source.slice(source.indexOf('const handleDelete'), source.indexOf('// Resend verification email mutation'));

    expect(handler).toContain("apiRequest('DELETE', '/api/users/me')");
    expect(handler).toContain('forgetSession()');
    expect(handler).not.toMatch(/\blogout\(/);
  });
});
