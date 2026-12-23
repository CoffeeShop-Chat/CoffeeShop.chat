/** @vitest-environment jsdom */

// The same flow as signupHoldScreen.test.ts, but with the real TanStack Query
// mutation instead of a stand-in: the page must send exactly one request per
// try. A browser check on 2026-12-23 caught a successful retry being sent
// twice, with the second (refused) answer bringing the hold screen back.

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const authState = vi.hoisted(() => ({ user: null as unknown, listeners: new Set<() => void>() }));
const api = vi.hoisted(() => ({ request: null as any }));

vi.mock('@/contexts/UserContext', async () => {
  const react = await import('react');
  return {
    useUser: () => {
      const [, bump] = react.useState(0);
      react.useEffect(() => {
        const listener = () => bump((n: number) => n + 1);
        authState.listeners.add(listener);
        return () => { authState.listeners.delete(listener); };
      }, []);
      return {
        user: authState.user, authReady: true,
        setUser: (u: unknown) => { authState.user = u; authState.listeners.forEach((l) => l()); },
      };
    },
  };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/queryClient', () => ({ apiRequest: (...args: unknown[]) => api.request(...args) }));
vi.mock('@/components/ui/BrandedLoader', () => ({
  BrandedLoader: ({ label = 'loading' }: { label?: string }) => React.createElement('div', null, label),
}));
vi.mock('@/components/ui/ThemeToggle', () => ({ ThemeToggle: () => null }));
vi.mock('@/components/auth/LoginModal', () => ({ LoginModal: () => null }));
vi.mock('@/components/onboarding/LandingPage', () => ({
  LandingPage: ({ onStartBrewing }: { onStartBrewing: (data: unknown) => void }) =>
    React.createElement('button', {
      'data-testid': 'landing-page',
      onClick: () => onStartBrewing({ username: 'QuietMug214', interests: ['Music', 'Books'], ageAttested: true }),
    }, 'landing-page'),
}));
vi.mock('@/components/onboarding/OnboardingFlow', () => ({
  OnboardingFlow: ({ onComplete }: { onComplete: (data: unknown) => void }) =>
    React.createElement('button', {
      'data-testid': 'onboarding-flow',
      onClick: () => onComplete({ latitude: null, longitude: null, country: null, city: null }),
    }, 'onboarding-flow'),
}));
vi.mock('@/components/main/MainApp', () => ({ MainApp: () => React.createElement('div', null, 'main-app') }));
vi.mock('@/components/ui/alert-dialog', () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children);
  return {
    AlertDialog: () => null,
    AlertDialogAction: Passthrough, AlertDialogCancel: Passthrough, AlertDialogContent: Passthrough,
    AlertDialogDescription: Passthrough, AlertDialogFooter: Passthrough, AlertDialogHeader: Passthrough,
    AlertDialogTitle: Passthrough,
  };
});

import '../../client/src/components/onboarding/SignupHold';
import Home from '../../client/src/pages/home';

let root: Root | undefined;
let container: HTMLDivElement;
const byId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
const click = async (id: string) => {
  await act(async () => { byId(id)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
};
const seconds = async (n: number) => {
  for (let i = 0; i < n; i++) {
    await act(async () => { vi.advanceTimersByTime(1000); });
    await flush();
  }
};
const busy = () => Object.assign(new Error('503: All tables are occupied.'), { status: 503, code: 'SIGNUP_BUSY', retryAfterSeconds: 3 });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.stubGlobal('React', React);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  authState.user = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient();
  await act(async () => {
    root?.render(React.createElement(QueryClientProvider, { client }, React.createElement(Home)));
  });
  await flush();
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('sends one request per try and enters the app when a retry succeeds', async () => {
  api.request = vi.fn()
    .mockRejectedValueOnce(busy())
    .mockRejectedValueOnce(busy())
    .mockResolvedValueOnce({ json: async () => ({ user: { id: 'u1' } }) })
    .mockRejectedValue(busy());

  await click('landing-page');
  await click('onboarding-flow');
  expect(api.request).toHaveBeenCalledTimes(1);
  expect(byId('text-hold-status')?.textContent).toBe('Trying again in 0:03');

  await seconds(3);
  expect(api.request).toHaveBeenCalledTimes(2);
  expect(byId('text-hold-status')?.textContent).toBe('Still full. Tried 2 times so far.Trying again in 0:03');

  await seconds(3);
  expect(api.request).toHaveBeenCalledTimes(3);
  expect(byId('signup-hold-full')).toBeNull();
  expect(container.textContent).toContain('main-app');

  await seconds(10);
  expect(api.request).toHaveBeenCalledTimes(3);
});
