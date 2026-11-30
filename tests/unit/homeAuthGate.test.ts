/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authState = vi.hoisted(() => ({
  user: null as unknown,
  authReady: false,
}));

vi.mock('@/contexts/UserContext', () => ({
  useUser: () => ({
    user: authState.user,
    authReady: authState.authReady,
    setUser: vi.fn(),
    setSessionToken: vi.fn(),
  }),
}));
vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/queryClient', () => ({ apiRequest: vi.fn() }));
vi.mock('@/components/ui/BrandedLoader', () => ({
  BrandedLoader: ({ label = 'loading' }: { label?: string }) => React.createElement('div', null, label),
}));
vi.mock('@/components/onboarding/LandingPage', () => ({
  LandingPage: () => React.createElement('div', null, 'landing-page'),
}));
vi.mock('@/components/onboarding/OnboardingFlow', () => ({
  OnboardingFlow: () => React.createElement('div', null, 'onboarding-flow'),
}));
vi.mock('@/components/main/MainApp', () => ({
  MainApp: () => React.createElement('div', null, 'main-app'),
}));
vi.mock('@/components/ui/alert-dialog', () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children);
  return {
    AlertDialog: Passthrough,
    AlertDialogAction: Passthrough,
    AlertDialogCancel: Passthrough,
    AlertDialogContent: Passthrough,
    AlertDialogDescription: Passthrough,
    AlertDialogFooter: Passthrough,
    AlertDialogHeader: Passthrough,
    AlertDialogTitle: Passthrough,
  };
});

import Home from '../../client/src/pages/home';

let root: Root | undefined;

async function renderHome() {
  const container = document.createElement('div');
  root = createRoot(container);
  await act(async () => {
    root?.render(React.createElement(Home));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return container;
}

beforeEach(() => {
  vi.stubGlobal('React', React);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  authState.user = null;
  authState.authReady = false;
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = undefined;
  }
  vi.unstubAllGlobals();
});

describe('Home session loading gate', () => {
  it('renders a cached user immediately while validation runs', async () => {
    authState.user = { id: 'cached-user', username: 'cached_user', interests: [] };

    const container = await renderHome();

    expect(container.textContent).toContain('main-app');
    expect(container.textContent).not.toContain('Checking your table');
  });

  it('waits for validation when no cached user is available', async () => {
    const container = await renderHome();

    expect(container.textContent).toContain('Checking your table');
  });
});
