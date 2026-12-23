import {useEffect, useState} from 'react';
import {fetchSignupFull} from '@services/signupStatusApi';
import {useAppActive} from './useAppActive';

/**
 * Whether the active server is currently full, for the early notice on the
 * sign-up screens. Checks at once and then every `intervalMs`, only while the
 * app is in the foreground. A failed check reads as "not full".
 */
export function useSignupFull(intervalMs = 30_000): boolean {
  const [full, setFull] = useState(false);
  const active = useAppActive();

  useEffect(() => {
    if (!active) {
      return;
    }
    let alive = true;
    const check = () => {
      fetchSignupFull().then(value => {
        if (alive) {
          setFull(value);
        }
      });
    };
    check();
    const timer = setInterval(check, intervalMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [active, intervalMs]);

  return full;
}
