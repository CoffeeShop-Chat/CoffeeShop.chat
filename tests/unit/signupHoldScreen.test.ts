/** @vitest-environment jsdom */

import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authState = vi.hoisted(() => ({ user: null as unknown }));
const mutation = vi.hoisted(() => ({
  options: null as any,
  mutate: null as any,
  isPending: false,
  rerender: () => {},
}));
const toast = vi.hoisted(() => ({ fn: null as any }));

vi.mock('@/contexts/UserContext', () => ({
  useUser: () => ({ user: authState.user, authReady: true, setUser: (u: unknown) => { authState.user = u; } }),
}));
vi.mock('@tanstack/react-query', () => ({
  useMutation: (options: unknown) => {
    mutation.options = options;
    return { isPending: mutation.isPending, mutate: mutation.mutate };
  },
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: toast.fn }) }));
vi.mock('@/lib/queryClient', () => ({ apiRequest: vi.fn() }));
vi.mock('@/components/ui/BrandedLoader', () => ({
  BrandedLoader: ({ label = 'loading' }: { label?: string }) => React.createElement('div', null, label),
}));
vi.mock('@/components/ui/ThemeToggle', () => ({ ThemeToggle: () => null }));
vi.mock('@/components/auth/LoginModal', () => ({
  LoginModal: ({ open }: { open: boolean }) => (open ? React.createElement('div', null, 'login-open') : null),
}));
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
vi.mock('@/components/main/MainApp', () => ({
  MainApp: () => React.createElement('div', null, 'main-app'),
}));
vi.mock('@/components/ui/alert-dialog', () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children);
  return {
    AlertDialog: () => null,
    AlertDialogAction: Passthrough, AlertDialogCancel: Passthrough, AlertDialogContent: Passthrough,
    AlertDialogDescription: Passthrough, AlertDialogFooter: Passthrough, AlertDialogHeader: Passthrough,
    AlertDialogTitle: Passthrough,
  };
});

// Loaded up front so the page's lazy import of it resolves at once.
import '../../client/src/components/onboarding/SignupHold';
import Home from '../../client/src/pages/home';

let root: Root | undefined;
let container: HTMLDivElement;
let visibility: ReturnType<typeof vi.spyOn> | undefined;

const byId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const click = async (id: string) => {
  await act(async () => { byId(id)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
};
const seconds = (n: number) => act(async () => {
  for (let i = 0; i < n; i++) vi.advanceTimersByTime(1000);
});
const busy = (retryAfterSeconds?: number) =>
  Object.assign(new Error('503: All tables are occupied.'), { status: 503, code: 'SIGNUP_BUSY', retryAfterSeconds });
const networkLimit = () =>
  Object.assign(new Error('429: Too many accounts created from this IP'), { status: 429, code: 'SIGNUP_NETWORK_LIMIT' });
const payload = () => mutation.mutate.mock.calls[0][0];
const refuse = async (error: Error) => {
  mutation.isPending = false;
  await act(async () => { mutation.options.onError(error, payload()); });
  await flush();
};
const setTab = async (state: 'visible' | 'hidden') => {
  visibility?.mockReturnValue(state);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
};

function Harness() {
  const [, setTick] = useState(0);
  mutation.rerender = () => setTick((n) => n + 1);
  return React.createElement(Home);
}

/** Landing page → onboarding → the first sign-up request is sent. */
async function signUp() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root?.render(React.createElement(Harness)); });
  await flush();
  await click('landing-page');
  await click('onboarding-flow');
  expect(mutation.mutate).toHaveBeenCalledTimes(1);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.stubGlobal('React', React);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  authState.user = null;
  mutation.mutate = vi.fn();
  mutation.isPending = false;
  toast.fn = vi.fn();
  visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  container.remove();
  visibility?.mockRestore();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sign-up refused because every place is taken', () => {
  it('keeps the answers, counts down and tries again with the same request', async () => {
    await signUp();
    await refuse(busy(60));

    expect(byId('signup-hold-full')?.textContent).toContain('All tables are full');
    expect(byId('signup-hold-full')?.textContent).toContain("We've kept your details.");
    expect(byId('row-choice-kept')?.textContent).toContain('Anywhere on earth');
    expect(byId('row-choice-kept')?.textContent).toContain('kept');
    expect(byId('text-hold-status')?.textContent).toBe('Trying again in 1:00');
    expect(toast.fn).not.toHaveBeenCalled();

    await seconds(18);
    expect(byId('text-hold-status')?.textContent).toBe('Trying again in 0:42');
    expect(mutation.mutate).toHaveBeenCalledTimes(1);

    await seconds(42);
    expect(mutation.mutate).toHaveBeenCalledTimes(2);
    expect(mutation.mutate.mock.calls[1][0]).toBe(payload());
    expect(payload()).toMatchObject({ username: 'QuietMug214', interests: ['Music', 'Books'], ageAttested: true });
  });

  it('shows the try in flight, then how many times it has tried', async () => {
    await signUp();
    await refuse(busy(60));
    await click('button-try-now');
    expect(mutation.mutate).toHaveBeenCalledTimes(2);

    mutation.isPending = true;
    await act(async () => { mutation.rerender(); });
    expect(byId('text-hold-status')?.textContent).toBe('Looking for a seat…');
    expect(byId('button-try-now')?.hasAttribute('disabled')).toBe(true);
    await seconds(120);
    expect(mutation.mutate).toHaveBeenCalledTimes(2);

    await refuse(busy(60));
    expect(byId('text-hold-status')?.textContent).toBe('Still full. Tried 2 times so far.Trying again in 1:00');
    expect(byId('button-try-now')?.hasAttribute('disabled')).toBe(false);
  });

  // The request library reports "finished" a moment before the answer is
  // applied to the page's own state. In that gap the countdown still reads
  // zero; the page must not take it as a reason to send again. Found in a
  // browser check on 2026-12-23: a successful retry was sent twice and the
  // second, refused answer brought this screen back over a created account.
  it('does not send again in the gap between a try finishing and its answer arriving', async () => {
    await signUp();
    await refuse(busy(5));
    await seconds(5);
    expect(mutation.mutate).toHaveBeenCalledTimes(2);

    mutation.isPending = true;
    await act(async () => { mutation.rerender(); });
    mutation.isPending = false;
    await act(async () => { mutation.rerender(); });
    await flush();
    expect(mutation.mutate).toHaveBeenCalledTimes(2);
    expect(byId('text-hold-status')?.textContent).toBe('Looking for a seat…');

    await act(async () => { mutation.options.onSuccess({ user: { id: 'u1' } }); });
    await flush();
    expect(mutation.mutate).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('main-app');
  });

  it('ignores a second press while a try is in flight', async () => {
    await signUp();
    await refuse(busy(60));
    await click('button-try-now');
    await click('button-try-now');
    expect(mutation.mutate).toHaveBeenCalledTimes(2);
  });

  it('uses the wait the server asked for', async () => {
    await signUp();
    await refuse(busy(5));
    expect(byId('text-hold-status')?.textContent).toBe('Trying again in 0:05');
    await seconds(5);
    expect(mutation.mutate).toHaveBeenCalledTimes(2);
  });

  it('does not retry from a hidden tab, and carries on when the tab returns', async () => {
    await signUp();
    await refuse(busy(60));
    await setTab('hidden');
    await seconds(300);
    expect(mutation.mutate).toHaveBeenCalledTimes(1);
    expect(byId('text-hold-status')?.textContent).toBe('Trying again in 1:00');

    await setTab('visible');
    await seconds(60);
    expect(mutation.mutate).toHaveBeenCalledTimes(2);
  });

  it('enters the app as soon as a try succeeds', async () => {
    await signUp();
    await refuse(busy(60));
    await act(async () => { mutation.options.onSuccess({ user: { id: 'u1' } }); });
    await flush();
    expect(byId('signup-hold-full')).toBeNull();
    expect(container.textContent).toContain('main-app');
  });

  it('opens sign-in for someone who already has an account', async () => {
    await signUp();
    await refuse(busy(60));
    expect(container.textContent).not.toContain('login-open');
    await click('button-have-account');
    expect(container.textContent).toContain('login-open');
  });

  it('starts over from the first page, dropping the held request', async () => {
    await signUp();
    await refuse(busy(60));
    await click('button-start-over');
    expect(byId('signup-hold-full')).toBeNull();
    expect(byId('landing-page')).not.toBeNull();
    await seconds(120);
    expect(mutation.mutate).toHaveBeenCalledTimes(1);
  });

  it('stays on the first page when a refusal arrives after starting over', async () => {
    await signUp();
    await refuse(busy(60));
    await click('button-try-now');
    await click('button-start-over');
    expect(byId('landing-page')).not.toBeNull();
    await refuse(busy(60));
    expect(byId('signup-hold-full')).toBeNull();
    expect(byId('landing-page')).not.toBeNull();
    expect(toast.fn).not.toHaveBeenCalled();
  });

  it('hands any other failure back to the existing handling', async () => {
    await signUp();
    await refuse(busy(60));
    await refuse(new Error('500: Failed to create user'));
    expect(byId('signup-hold-full')).toBeNull();
    expect(byId('onboarding-flow')).not.toBeNull();
    expect(toast.fn).toHaveBeenCalledWith(expect.objectContaining({ title: 'Failed to create profile' }));
  });
});

describe('sign-up refused by the per-address limit', () => {
  it('explains it, offers a manual retry and never retries by itself', async () => {
    await signUp();
    await refuse(networkLimit());

    const panel = byId('signup-hold-network');
    expect(panel?.textContent).toContain('busy network');
    expect(panel?.textContent).toContain('Your network is full for this hour');
    expect(panel?.textContent).toContain("This network address has reached this hour's limit. Your details are kept. Switch between Wi-Fi and mobile data, or come back within the hour.");
    expect(panel?.textContent).not.toContain('Trying again in');
    expect(byId('row-choice-kept')?.textContent).toContain('Anywhere on earth');

    await seconds(600);
    expect(mutation.mutate).toHaveBeenCalledTimes(1);

    await click('button-try-again');
    expect(mutation.mutate).toHaveBeenCalledTimes(2);
    expect(mutation.mutate.mock.calls[1][0]).toBe(payload());
  });

  it('moves between the two screens as the answers change', async () => {
    await signUp();
    await refuse(networkLimit());
    expect(byId('signup-hold-network')).not.toBeNull();
    await refuse(busy(60));
    expect(byId('signup-hold-network')).toBeNull();
    expect(byId('text-hold-status')?.textContent).toBe('Still full. Tried 2 times so far.Trying again in 1:00');
  });
});
