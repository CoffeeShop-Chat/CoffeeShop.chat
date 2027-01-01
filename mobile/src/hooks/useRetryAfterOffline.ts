import {useCallback, useEffect, useRef} from 'react';
import {AppState, type AppStateStatus} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import {useUser} from '@contexts/UserContext';
import {useWebSocket} from '@contexts/WebSocketContext';

type Query = {
  /** The last load failed. Not for a failed "Load more": that keeps its own button. */
  failed: boolean;
  /** A load is running. Not for "Load more". */
  loading: boolean;
  refetch: (options: {cancelRefetch: boolean}) => unknown;
};

/**
 * Try a failed query again when its tab is opened, when the app comes back on
 * screen, and when the live connection comes back.
 *
 * Queries in this app run once: no retry, never stale, no refetch on focus
 * (`services/queryClient.ts`), and tab screens stay mounted. A tab opened
 * without a connection therefore kept its error page after the phone was online
 * again (Pixel, 2027-01-01).
 *
 * Only those three events count, never the failure itself: a server that keeps
 * refusing would otherwise be asked without end. A query that is fine is left
 * alone.
 */
export function useRetryAfterOffline({failed, loading, refetch}: Query): void {
  const {user} = useUser();
  const {isConnected} = useWebSocket();
  // `refetch` ignores the query's own `enabled`, so being signed in is checked here.
  const wanted = failed && !!user;
  const latest = useRef({wanted, loading, refetch});
  latest.current = {wanted, loading, refetch};
  const focused = useRef(false);
  const cameBackDuringLoad = useRef(false);

  const retry = useCallback(() => {
    if (focused.current && latest.current.wanted) {
      // Two events often come together; the second joins the first one's request.
      latest.current.refetch({cancelRefetch: false});
    }
  }, []);

  // A load sent before the connection was back may still be waiting to fail.
  // Joining it would lose the event, so it is kept until that load has ended.
  const comeBack = useCallback(() => {
    if (latest.current.loading) {
      cameBackDuringLoad.current = true;
    } else {
      retry();
    }
  }, [retry]);

  useEffect(() => {
    if (!loading && cameBackDuringLoad.current) {
      // Cleared first: if this try fails too, nothing follows.
      cameBackDuringLoad.current = false;
      retry();
    }
  }, [loading, retry]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      retry();
      let last: AppStateStatus = AppState.currentState;
      const subscription = AppState.addEventListener('change', next => {
        if (next === 'active' && last !== 'active') {
          comeBack();
        }
        last = next;
      });
      return () => {
        focused.current = false;
        subscription.remove();
      };
    }, [retry, comeBack]),
  );

  const wasConnected = useRef(isConnected);
  useEffect(() => {
    if (isConnected && !wasConnected.current) {
      comeBack();
    }
    wasConnected.current = isConnected;
  }, [isConnected, comeBack]);
}
