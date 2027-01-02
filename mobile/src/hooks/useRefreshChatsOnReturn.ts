import {useEffect} from 'react';
import {AppState, type AppStateStatus} from 'react-native';
import {queryClient} from '@services/queryClient';

// Data that normally arrives over the live connection while the app is open.
const LIVE_QUERY_KEYS = [['messages'], ['conversations'], ['unread-count'], ['friends'], ['friend-requests']];

/**
 * Reload the open chat and the conversation list each time the app comes back
 * on screen.
 *
 * While the app is off screen the phone pauses it, so a message that arrives
 * then is never handed to the open chat, and nothing else refetches: queries
 * here do not refetch on focus (`refetchOnWindowFocus: false`). The result was a
 * notification that led to a chat without the message in it (Pixel, 2026-12-25).
 * Invalidating refetches whatever is on screen and marks the rest stale.
 *
 * Mounted once, in `App.tsx`.
 */
export function useRefreshChatsOnReturn(): void {
  useEffect(() => {
    let last: AppStateStatus = AppState.currentState;
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active' && last !== 'active') {
        for (const queryKey of LIVE_QUERY_KEYS) {
          queryClient.invalidateQueries({queryKey});
        }
      }
      last = next;
    });
    return () => subscription.remove();
  }, []);
}
