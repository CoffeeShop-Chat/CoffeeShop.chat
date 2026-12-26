/**
 * The visitor's choice about Google Analytics, kept in this browser. Until the
 * choice is "yes" nothing is loaded from Google and no analytics cookie is set
 * (the loader in client/index.html reads the same key).
 */
import { useEffect, useSyncExternalStore } from 'react';

export type AnalyticsChoice = 'yes' | 'no' | null;

export const ANALYTICS_CONSENT_KEY = 'analytics-consent';

const listeners = new Set<() => void>();
// Used when the browser refuses storage: the choice then lasts for this page.
let unsaved: AnalyticsChoice = null;

export function analyticsChoice(): AnalyticsChoice {
  try {
    const saved = window.localStorage.getItem(ANALYTICS_CONSENT_KEY);
    return saved === 'yes' || saved === 'no' ? saved : unsaved;
  } catch {
    return unsaved;
  }
}

export function analyticsAllowed(): boolean {
  return analyticsChoice() === 'yes';
}

/** Google's cookies may sit on the host or any parent domain. */
export function removeAnalyticsCookies(): void {
  const names = document.cookie.split(';').map((c) => c.split('=')[0].trim()).filter((n) => /^_ga(_|$)/.test(n));
  if (names.length === 0) return;
  const labels = window.location.hostname.split('.');
  const domains = ['', ...labels.slice(0, -1).map((_, i) => `; domain=.${labels.slice(i).join('.')}`)];
  for (const name of names) {
    for (const domain of domains) document.cookie = `${name}=; path=/; max-age=0${domain}`;
  }
}

/** Bring Google Analytics in line with the current choice. */
function applyAnalyticsChoice(): void {
  const allowed = analyticsAllowed();
  const id = window.GA4_MEASUREMENT_ID;
  // Google's own off switch, for a script that is already running.
  if (id) (window as unknown as Record<string, unknown>)[`ga-disable-${id}`] = !allowed;
  if (allowed) window.startAnalytics?.();
  else removeAnalyticsCookies();
}

export function setAnalyticsChoice(choice: 'yes' | 'no'): void {
  unsaved = choice;
  try {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, choice);
  } catch {
    // Kept in memory only.
  }
  applyAnalyticsChoice();
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  // Another tab changed the choice.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== ANALYTICS_CONSENT_KEY && e.key !== null) return;
    if (e.key === null) unsaved = null;
    applyAnalyticsChoice();
    listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** `offered` is false where analytics never runs: no measurement ID, a private page or the admin panel. */
export function useAnalyticsConsent(): { choice: AnalyticsChoice; offered: boolean } {
  const choice = useSyncExternalStore(subscribe, analyticsChoice, () => null);
  return { choice, offered: typeof window !== 'undefined' && typeof window.startAnalytics === 'function' };
}

let openChats = 0;
const chatListeners = new Set<() => void>();

/** Marks a chat as open until the returned function is called. */
export function holdAnalyticsQuestion(): () => void {
  openChats += 1;
  chatListeners.forEach((l) => l());
  return () => {
    openChats -= 1;
    chatListeners.forEach((l) => l());
  };
}

export function analyticsQuestionHeld(): boolean {
  return openChats > 0;
}

/** For the chat screen: the question waits until the person leaves it. */
export function useHoldAnalyticsQuestion(): void {
  useEffect(holdAnalyticsQuestion, []);
}

export function useChatOpen(): boolean {
  return useSyncExternalStore(
    (l) => { chatListeners.add(l); return () => { chatListeners.delete(l); }; },
    analyticsQuestionHeld,
    () => false,
  );
}
