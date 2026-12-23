import {useEffect, useState} from 'react';
import {fetchSignupFull} from '@services/signupStatusApi';
import {useAppActive} from './useAppActive';

// One poller for the whole app, however many sign-up screens are mounted: the
// Profile, Terms and Location screens stay in the navigation stack together,
// and three timers would ask the server three times as often. Nothing is kept
// once the last screen unmounts (which a switch of server always causes), so
// one server's answer can never be shown for another.
type Listener = (full: boolean) => void;
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setInterval> | null = null;
let latest = false;
let generation = 0;

function check(): void {
  const asked = generation;
  fetchSignupFull().then(full => {
    if (asked !== generation) {
      return; // stopped (or restarted) while the request was in flight
    }
    latest = full;
    listeners.forEach(listener => listener(full));
  });
}

function subscribe(listener: Listener, intervalMs: number): () => void {
  listeners.add(listener);
  if (!timer) {
    check();
    timer = setInterval(check, intervalMs);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
      latest = false;
      generation++;
    }
  };
}

/**
 * Whether the active server is currently full, for the early notice on the
 * sign-up screens. Checks at once and then every `intervalMs`, only while the
 * app is in the foreground. A failed check reads as "not full".
 */
export function useSignupFull(intervalMs = 30_000): boolean {
  const [full, setFull] = useState(latest);
  const active = useAppActive();

  useEffect(() => {
    if (!active) {
      return;
    }
    setFull(latest);
    return subscribe(setFull, intervalMs);
  }, [active, intervalMs]);

  return full;
}
